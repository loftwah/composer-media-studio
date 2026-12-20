import { useState } from "react";
import type { ImportedCue } from "./caption-import";
import { correctedTrack, correctionRows } from "./caption-corrections";
import { clipTimeStamp } from "./clip-captions";

export function CaptionCorrections({ cues, visible, query, busy, apply }: {
  cues: ImportedCue[];
  visible: number[];
  query: string;
  busy: boolean;
  apply: (next: ImportedCue[], count: number) => void;
}) {
  const [replacement, setReplacement] = useState("");
  const [exact, setExact] = useState(false);
  const [excluded, setExcluded] = useState<number[]>([]);
  const changes = correctionRows(cues, visible, query, replacement, exact);
  const selected = changes.filter(row => !excluded.includes(row.index));
  const result = correctedTrack(cues, selected);
  return <details className="caption-corrections">
    <summary>Replace text in these captions</summary>
    <p className="trim-note">Only the cues shown by your filters can change. Check every occurrence in each selected cue. Speakers and times stay the same.</p>
    <label>Replace with
      <input value={replacement} disabled={busy} maxLength={300} autoComplete="off"
        onChange={event => setReplacement(event.currentTarget.value)} />
    </label>
    <label className="trim-low-cut"><input type="checkbox" disabled={busy} checked={exact}
      onChange={event => setExact(event.currentTarget.checked)} />Match case</label>
    {replacement.trim() && <>
      <p role="status">{changes.length ? `${selected.length} of ${changes.length} cues selected` : "No text would change. Check the spelling and case."}</p>
      {changes.length > 0 && <>
        <div className="caption-diffs">
          {changes.map(({index, before, after}) => <label key={index}>
            <input type="checkbox" checked={!excluded.includes(index)} disabled={busy}
              onChange={event => setExcluded(event.currentTarget.checked ? excluded.filter(i => i !== index) : [...excluded, index])} />
            <span><small>Cue {index + 1} · {clipTimeStamp(before.startMs)}{before.speaker && ` · ${before.speaker}`}</small>
              {excluded.includes(index) ? <span>{before.text}</span> : <><del>{before.text}</del><strong>{after.length > 300 ? after.slice(0, 300) + "…" : after}</strong></>}</span>
          </label>)}
        </div>
        {"problem" in result ? <p role="alert">{result.problem}</p> :
          <button type="button" disabled={busy} onClick={() => apply(result.cues, selected.length)}>
            Change {selected.length} {selected.length === 1 ? "cue" : "cues"}
          </button>}
      </>}
    </>}
  </details>;
}
