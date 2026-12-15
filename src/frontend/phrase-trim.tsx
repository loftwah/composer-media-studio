import { useState } from "react";
import { phraseEnd } from "./beat-grid";

export function PhraseTrim({
  start,
  end,
  duration,
  limit,
  disabled,
  apply,
}: {
  start: number;
  end: number;
  duration: number;
  limit: number;
  disabled: boolean;
  apply: (seconds: number) => void;
}) {
  const [tempo, setTempo] = useState("");
  const [beats, setBeats] = useState("8");
  const [undo, setUndo] = useState<{
    start: number;
    before: number;
    after: number;
  } | null>(null);
  const next = phraseEnd(start, Number(tempo), Number(beats), duration, limit);
  return (
    <details className="phrase-trim">
      <summary>Trim by beats</summary>
      <p className="trim-note">
        Set the start on a beat. Enter the song tempo and how many beats to
        keep.
      </p>
      <div className="clip-trim-point">
        <label>
          Tempo (BPM)
          <input
            type="number"
            min="30"
            max="300"
            step="any"
            value={tempo}
            onChange={(e) => setTempo(e.target.value)}
          />
        </label>
        <label>
          Number of beats
          <input
            type="number"
            min="1"
            step="1"
            value={beats}
            onChange={(e) => setBeats(e.target.value)}
          />
        </label>
      </div>
      <p className="trim-note" role="status">
        {!tempo || Number(tempo) < 30 || Number(tempo) > 300
          ? "Enter 30–300 BPM."
          : !Number.isInteger(Number(beats)) || Number(beats) < 1
            ? "Enter a whole number of beats."
            : next === null
              ? "Check the start or use fewer beats to fit the video and the 60-second limit."
              : `End at ${next.toFixed(3)} seconds · ${(next - start).toFixed(3)} seconds long`}
      </p>
      <div className="video-tool-actions">
        <button
          type="button"
          disabled={disabled || next === null || next === end}
          onClick={() => {
            if (next === null) return;
            setUndo(
              Number.isFinite(end) ? { start, before: end, after: next } : null,
            );
            apply(next);
          }}
        >
          Apply end time
        </button>
        {undo && start === undo.start && end === undo.after && (
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => {
              apply(undo.before);
              setUndo(null);
            }}
          >
            Undo end time
          </button>
        )}
      </div>
    </details>
  );
}
