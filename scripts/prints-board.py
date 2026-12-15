#!/usr/bin/env python3
"""Turn a Prints board into a local timing proof and optional Studio song plan."""
import argparse
import base64
import hashlib
from html.parser import HTMLParser
from io import BytesIO
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import wave

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SIZES = {"16:9": (1280, 720), "9:16": (720, 1280), "1:1": (1080, 1080)}
MIB = 1024 * 1024
FPS = 25


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path, limit):
    require(path.is_file(), "Choose a local file.")
    with path.open("rb") as f:
        data = f.read(limit + 1)
    require(len(data) <= limit, f"File exceeds {limit // MIB} MiB.")
    return data


class BoardHTML(HTMLParser):
    """Extract only the inert data block. Never open links or run the page."""

    def __init__(self):
        super().__init__()
        self.data = None
        self.active = False

    def handle_starttag(self, tag, attrs):
        if tag == "script" and dict(attrs).get("id") == "prints-board":
            require(self.data is None and dict(attrs).get("type") == "application/json",
                    "Expected one Prints board JSON block.")
            self.active = True
            self.data = ""

    def handle_data(self, data):
        if self.active:
            self.data += data

    def handle_endtag(self, tag):
        if tag == "script":
            self.active = False


def parse(raw):
    text = raw.decode("utf-8-sig").strip()
    if text.startswith("<"):
        parser = BoardHTML()
        parser.feed(text)
        parser.close()
        require(parser.data and not parser.active, "Missing or incomplete Prints board.")
        text = parser.data
    board = json.loads(text)
    require(isinstance(board, dict) and board.get("format") == "prints-board/1",
            "Choose a prints-board/1 file.")
    shots = board.get("shots")
    require(isinstance(shots, list) and 1 <= len(shots) <= 12, "Choose 1 to 12 shots.")
    for i, shot in enumerate(shots, 1):
        require(isinstance(shot, dict) and type(shot.get("seconds")) is int
                and 1 <= shot["seconds"] <= 30
                and isinstance(shot.get("direction"), str) and len(shot["direction"]) <= 2000
                and isinstance(shot.get("image"), str)
                and shot["image"].startswith("data:image/jpeg;base64,"),
                f"Check shot {i}. Use 1–30 whole seconds, a direction and an embedded JPEG.")
    return shots


def prepare(shots, folder, work, size):
    cursor = 0
    scenes = []
    lines = []
    for i, shot in enumerate(shots, 1):
        data = base64.b64decode(shot["image"].split(",", 1)[1], validate=True)
        require(len(data) <= 2 * MIB, f"Shot {i} exceeds 2 MiB.")
        name = f"shot-{i:02d}"
        with Image.open(BytesIO(data), formats=["JPEG"]) as image:
            require(max(image.size) <= 1280, f"Shot {i} exceeds 1280 pixels.")
            frame = ImageOps.pad(ImageOps.exif_transpose(image).convert("RGB"), size,
                                 method=Image.Resampling.LANCZOS, color="#141519")
            frame.save(work / f"{name}.png")
        (folder / f"{name}.jpg").write_bytes(data)
        end = cursor + shot["seconds"] * 1000
        scenes.append(dict(startMs=cursor, endMs=end, direction=shot["direction"],
                           file=f"{name}.jpg", sha256=hashlib.sha256(data).hexdigest()))
        lines.extend([f"file {name}.png", f"duration {shot['seconds']}"])
        cursor = end
    # The concat demuxer needs a following packet to hold the last still.
    (work / "frames.txt").write_text("\n".join(lines + [lines[-2]]) + "\n", encoding="ascii")
    return scenes


def soundtrack(path, work, seconds):
    data = read(path, 32 * MIB)
    with wave.open(BytesIO(data), "rb") as f:
        rate, channels = f.getframerate(), f.getnchannels()
        require(f.getsampwidth() == 2 and channels in (1, 2) and 8000 <= rate <= 96000,
                "Choose a 16-bit mono or stereo PCM WAV.")
        pcm = f.readframes(rate * seconds)
        require(len(pcm) == rate * seconds * channels * 2,
                "The WAV ends before the last shot. Shorten the board or choose a longer song.")
    (work / "audio.raw").write_bytes(pcm)
    return hashlib.sha256(data).hexdigest(), ["-f", "s16le", "-ar", str(rate), "-ac", str(channels),
                                             "-i", "audio.raw", "-c:a", "aac", "-b:a", "192k"]


def song_plan(folder, scenes, song_hash, aspect, title):
    plan = dict(title=title, aspect=aspect, treatment="", startMs=0, endMs=scenes[-1]["endMs"],
                captions=[], scenes=[{key: s[key] for key in ("startMs", "endMs", "direction")}
                                     for s in scenes])
    raw = json.dumps(dict(format="media-studio-song-plan", version=1,
                          songSha256=song_hash, plan=plan), ensure_ascii=False).encode()
    if len(raw) > 60 * 1024:
        return False
    # Use Studio's exact import contract. Never truncate a direction or invent a song binding.
    check = """import { readSongPlanPack } from './src/lib/song-plan-pack.ts';
import { readFileSync } from 'node:fs';
try { readSongPlanPack(JSON.parse(readFileSync(0, 'utf8'))); } catch { process.exit(2); }"""
    result = subprocess.run(["node", "--experimental-strip-types", "--input-type=module",
                             "-e", check], input=raw, cwd=ROOT, timeout=20)
    if result.returncode == 2:
        return False
    result.check_returncode()
    (folder / "media-studio-song-plan.json").write_bytes(raw)
    return True


def produce(board, output, aspect, song, title):
    raw = read(board, 36 * MIB)
    shots = parse(raw)
    seconds = sum(s["seconds"] for s in shots)
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    try:
        with TemporaryDirectory(dir=output) as temp:
            work = Path(temp)
            scenes = prepare(shots, output, work, SIZES[aspect])
            song_hash, audio = soundtrack(song, work, seconds) if song else (None, [])
            has_plan = bool(song and song_plan(output, scenes, song_hash, aspect, title))
            movie = output.resolve() / "proof.mp4"
            subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-n", "-f", "concat",
                            "-safe", "1", "-i", "frames.txt", *audio, "-vf", f"fps={FPS}",
                            "-t", str(seconds), "-c:v", "libx264", "-tune", "stillimage",
                            "-pix_fmt", "yuv420p", "-movflags", "+faststart", movie],
                           cwd=work, check=True, timeout=300)
            meta = json.loads(subprocess.check_output(
                ["ffprobe", "-v", "error", "-show_streams", "-of", "json", movie], timeout=20))
            video = next(s for s in meta["streams"] if s["codec_type"] == "video")
            require(int(video["nb_frames"]) == seconds * FPS and
                    (video["width"], video["height"]) == SIZES[aspect] and
                    any(s["codec_type"] == "audio" for s in meta["streams"]) == bool(song),
                    "The rendered picture or soundtrack did not match the board.")
            digest = hashlib.sha256()
            with movie.open("rb") as f:
                for block in iter(lambda: f.read(MIB), b""):
                    digest.update(block)
            receipt = dict(boardSha256=hashlib.sha256(raw).hexdigest(), shots=scenes,
                           songSha256=song_hash, aspect=aspect, seconds=seconds, songPlan=has_plan,
                           proofSha256=digest.hexdigest())
            (output / "shots.json").write_text(json.dumps(receipt, indent=2, ensure_ascii=False)
                                               + "\n", encoding="utf-8")
            return receipt
    except BaseException:
        shutil.rmtree(output)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    parser.add_argument("--output", type=Path, required=True, help="A new folder")
    parser.add_argument("--aspect", choices=SIZES, default="16:9")
    parser.add_argument("--song", type=Path, help="Optional 16-bit PCM WAV, starting at zero")
    parser.add_argument("--title", default="Prints storyboard")
    args = parser.parse_args()
    try:
        result = produce(args.board, args.output, args.aspect, args.song, args.title)
    except (OSError, ValueError, subprocess.SubprocessError, wave.Error, EOFError,
            Image.DecompressionBombError, RecursionError) as error:
        sys.exit(f"Could not build the Prints proof. {error}")
    print(f"Saved {result['seconds']} seconds to {args.output / 'proof.mp4'}")
    if result["songPlan"]:
        print("Import media-studio-song-plan.json in Assemble with the same WAV.")
    elif args.song:
        print("Studio declined the plan format. Keep 2–6 shots within 60 seconds, "
              "a title up to 80 characters and directions up to 1,200 characters each.")


if __name__ == "__main__":
    main()
