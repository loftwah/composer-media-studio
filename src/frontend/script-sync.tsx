import { useEffect, useRef, useState, type RefObject } from "react";
import { markedScript, type ScriptMark } from "./script-marks.ts";
import { clipTimeStamp } from "./clip-captions.ts";
import type { ImportedCue } from "./caption-import.ts";

export function ScriptSync({
  lines,
  video,
  busy,
  apply,
}: {
  lines: ImportedCue[];
  video: RefObject<HTMLVideoElement | null>;
  busy: boolean;
  apply: (cues: ImportedCue[]) => void;
}) {
  const start = lines[0].startMs;
  const end = lines[lines.length - 1].endMs;
  const [marks, setMarks] = useState<ScriptMark[]>([]);
  const [clock, setClock] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState("");
  const playingHere = useRef(false);
  const { cues, active, complete } = markedScript(lines, marks);
  const next = lines[cues.length];
  const current = cues.find((cue) => clock >= cue.startMs && clock < cue.endMs);
  const percent = (at: number) => ((at - start) * 100) / (end - start);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    let frame = 0;
    function read() {
      if (!player) return;
      cancelAnimationFrame(frame);
      const now = Math.round(player.currentTime * 1000);
      if (playingHere.current && now >= end) {
        playingHere.current = false;
        player.pause();
        if (now > end) player.currentTime = end / 1000;
      }
      setClock(now);
      setPlaying(!player.paused);
      if (player.paused) playingHere.current = false;
      if (!player.paused) frame = requestAnimationFrame(read);
    }
    if (player.currentTime * 1000 < start || player.currentTime * 1000 >= end) {
      player.pause();
      player.currentTime = start / 1000;
    }
    const events = ["play", "pause", "seeked", "timeupdate"];
    events.forEach((name) => player.addEventListener(name, read));
    read();
    return () => {
      events.forEach((name) => player.removeEventListener(name, read));
      cancelAnimationFrame(frame);
      if (playingHere.current) player.pause();
    };
  }, [video, start, end]);

  function seek(at: number) {
    const player = video.current;
    if (!player) return;
    player.pause();
    player.currentTime = at / 1000;
    setClock(at);
    setProblem("");
  }
  function play() {
    const player = video.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    setProblem("");
    if (
      player.currentTime * 1000 < start ||
      Math.round(player.currentTime * 1000) >= end
    )
      seek(start);
    playingHere.current = true;
    void player.play().catch(() => {
      if (playingHere.current && player.paused)
        setProblem("Try Play on the original video.");
    });
  }
  function mark(kind: ScriptMark["kind"]) {
    const player = video.current;
    if (!player) return;
    const updated = [
      ...marks,
      { kind, at: Math.round(player.currentTime * 1000) },
    ];
    try {
      markedScript(lines, updated);
      setMarks(updated);
      setProblem("");
    } catch (error) {
      setProblem((error as Error).message);
    }
  }
  function undo() {
    const last = marks.at(-1);
    if (!last) return;
    seek(last.at);
    setMarks(marks.slice(0, -1));
  }
  const label = (line: ImportedCue) =>
    line.speaker ? line.speaker + " · " + line.text : line.text;
  return (
    <section className="sync-script" aria-label="Time captions by ear">
      <p>
        Start each line when you hear it. For a pause between lines, choose End
        line. The last line runs to the clip end unless you stop it sooner.
      </p>
      <div className="sync-monitor">
        <div>
          <span>
            {cues.length} of {lines.length} marked
          </span>
          <span>{clipTimeStamp(clock)}</span>
        </div>
        <strong>{current ? label(current) : "· · ·"}</strong>
        <div className="sync-track" aria-hidden="true">
          {cues.map((cue) => (
            <i
              key={cue.startMs}
              style={{
                left: percent(cue.startMs) + "%",
                width: percent(cue.endMs) - percent(cue.startMs) + "%",
              }}
            />
          ))}
          <b
            style={{ left: Math.max(0, Math.min(100, percent(clock))) + "%" }}
          />
        </div>
        <input
          type="range"
          aria-label="Seek in clip"
          min={start}
          max={end}
          step={1}
          value={Math.max(start, Math.min(end, clock))}
          aria-valuetext={clipTimeStamp(clock)}
          onChange={(e) => seek(e.target.valueAsNumber)}
          disabled={busy}
        />
      </div>
      <p role="status">
        {next
          ? "Next · " + label(next)
          : "All lines marked. Replay the clip to check the timing."}
      </p>
      <div className="sync-controls">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={play}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          disabled={busy || complete}
          onClick={() => mark("line")}
        >
          Start line {next ? cues.length + 1 : ""}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || !marks.length}
          onClick={undo}
        >
          Undo mark
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || !active}
          onClick={() => mark("gap")}
        >
          End line
        </button>
      </div>
      {problem && <p role="alert">{problem}</p>}
      {cues.length > 0 && (
        <details>
          <summary>
            Check {cues.length} {cues.length === 1 ? "line" : "lines"}
          </summary>
          <ol>
            {cues.map((cue) => (
              <li key={cue.startMs}>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => seek(cue.startMs)}
                >
                  {clipTimeStamp(cue.startMs)} – {clipTimeStamp(cue.endMs)}
                  <br />
                  {label(cue)}
                </button>
              </li>
            ))}
          </ol>
        </details>
      )}
      {complete && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            video.current?.pause();
            apply(cues);
          }}
        >
          Use my timings
        </button>
      )}
    </section>
  );
}
