"""Run with python3 tests/prints-board.py from the Studio checkout."""
import base64
import hashlib
from io import BytesIO
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
import wave

from PIL import Image

cli = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/prints-board.py"))


def shot(colour, seconds):
    image = BytesIO()
    Image.new("RGB", (100, 100), colour).save(image, format="JPEG")
    encoded = base64.b64encode(image.getvalue()).decode()
    return dict(seconds=seconds, direction=f"Hold {colour}", image="data:image/jpeg;base64," + encoded)


class BoardTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / "out"
        self.board = self.root / "board.json"
        self.data = dict(format="prints-board/1", shots=[shot("red", 1), shot("blue", 2)])
        self.write()
        self.audio = self.root / "song.wav"
        with wave.open(str(self.audio), "wb") as f:
            f.setparams((1, 2, 48000, 0, "NONE", ""))
            f.writeframes(b"\x00\x00" * 144000)

    def write(self):
        self.board.write_text(json.dumps(self.data))

    def produce(self, audio=None):
        return cli["produce"](self.board, self.out, "9:16", audio, "Test")

    def test_html_song_and_cut(self):
        self.board.write_text('<script type="application/json" id="prints-board">'
                              + json.dumps(self.data) + '</script><script>throw Error()</script>')
        result = self.produce(self.audio)
        self.assertTrue(result["songPlan"])
        plan = json.loads((self.out / "media-studio-song-plan.json").read_text())
        self.assertEqual(plan["songSha256"], hashlib.sha256(self.audio.read_bytes()).hexdigest())
        self.assertEqual(plan["plan"]["scenes"][1], dict(startMs=1000, endMs=3000, direction="Hold blue"))
        self.assertEqual((self.out / "shot-01.jpg").read_bytes(),
                         base64.b64decode(self.data["shots"][0]["image"].split(",")[1]))
        for time, channel in [("0.96", 0), ("1.00", 2)]:
            pixel = subprocess.check_output(["ffmpeg", "-v", "error", "-ss", time, "-i",
                                             self.out / "proof.mp4", "-vf", "crop=2:2",
                                             "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
            self.assertGreater(pixel[channel], 240)
        with self.assertRaises(FileExistsError):
            self.produce()

    def test_long_direction_keeps_proof_without_inventing_a_shorter_plan(self):
        direction = "x" * 1201
        self.data["shots"][0]["direction"] = direction
        self.write()
        result = self.produce(self.audio)
        self.assertFalse(result["songPlan"])
        self.assertEqual(result["shots"][0]["direction"], direction)
        self.assertTrue((self.out / "proof.mp4").exists())
        self.assertFalse((self.out / "media-studio-song-plan.json").exists())

    def test_json_without_song(self):
        self.assertFalse(self.produce()["songPlan"])
        self.assertFalse((self.out / "media-studio-song-plan.json").exists())

    def test_reject_bad_input_without_partial_output(self):
        self.data["shots"][1]["seconds"] = 3
        self.write()
        with self.assertRaisesRegex(ValueError, "WAV ends"):
            self.produce(self.audio)
        for bad in [dict(seconds=True), dict(seconds=31), dict(image="https://example.test/a"),
                    dict(image="data:image/jpeg;base64,YQ==")]:
            with self.subTest(bad=bad):
                self.data["shots"][0] = {**shot("red", 1), **bad}
                self.write()
                with self.assertRaises((ValueError, OSError)):
                    self.produce()
                self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
