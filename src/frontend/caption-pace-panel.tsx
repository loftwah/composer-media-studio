import { useMemo, useState } from "react";
import { quickCues } from "./caption-pace";
import { validatedClipDraftTrack } from "./clip-manual-cue";
import { clipTimeStamp } from "./clip-captions";
import type { ImportedCue } from "./caption-import";

export function CaptionPace({cues, start, end, busy, apply}: {
  cues: ImportedCue[]; start: number; end: number; busy: boolean;
  apply: (next: ImportedCue[], count: number, timing: boolean) => void;
}) {
  const [rate,setRate] = useState(17);
  const rows = useMemo(() => quickCues(cues,start,end,rate),[cues,start,end,rate]);
  const [selected,setSelected] = useState<number[]>([]);
  const chosen = rows.filter(row => selected.includes(row.index) && row.until > row.to);
  const next = [...cues];
  for (const row of chosen) next[row.index] = {...row.cue,endMs:row.until};
  const result = chosen.length ? validatedClipDraftTrack(next,end) : null;
  return <details className="caption-corrections">
    <summary>Check reading time</summary>
    <p className="trim-note">Check every caption in this trim, including spaces. Try extending a short cue by up to two seconds before the next cue. Start times stay fixed.</p>
    <label>Characters per second
      <select disabled={busy} value={rate} onChange={event => {setRate(Number(event.currentTarget.value));setSelected([])}}>
        {[12,17,22].map(value => <option key={value}>{value}</option>)}
      </select>
    </label>
    <p role="status">{rows.length ? `${rows.length} of ${cues.filter(c=>c.startMs < end && c.endMs > start).length} cues exceed your pace.` : "No cues exceed your pace."}</p>
    {rows.length > 0 && <div className="caption-diffs">{rows.map(row =>
      <label key={row.index}>
        <input type="checkbox" checked={selected.includes(row.index)} disabled={busy || row.until <= row.to}
          onChange={event=>setSelected(event.currentTarget.checked ? [...selected,row.index] : selected.filter(i=>i!==row.index))}/>
        <span><small>{clipTimeStamp(row.from)} · {row.to-row.from} ms</small>
          {row.cue.text}
          <strong>{row.until === row.to ? "No gap. Shorten the text or adjust timing." :
            `Add ${row.until-row.to} ms${row.until < row.wanted ? " · still above your pace" : ""}`}</strong>
        </span>
      </label>)}</div>}
    {result && ("problem" in result ? <p role="alert">{result.problem}</p> :
      <button type="button" disabled={busy} onClick={()=>apply(result.cues,chosen.length,true)}>
        Extend {chosen.length} {chosen.length===1?"cue":"cues"}
      </button>)}
  </details>;
}
