import { useRef, useState } from 'react';
import { beatGrid } from './beat-grid';

type Scene = { id: string; startMs: number; endMs: number };
const timing = (scenes: Scene[]) => JSON.stringify(scenes.map(s => [s.id,s.startMs,s.endMs]));

export function BeatCuts<T extends Scene>({ scenes, onApply }: { scenes: T[]; onApply: (next: T[]) => void }) {
  const [tempo, setTempo] = useState('');
  const [anchor, setAnchor] = useState(String(scenes[0].startMs));
  const [cut, setCut] = useState(0);
  const [undo, setUndo] = useState<{ before: Scene[]; after: string } | null>(null);
  const taps = useRef<number[]>([]);
  const [count, setCount] = useState(0);
  function tap() {
    const now = performance.now();
    const last = taps.current.at(-1);
    taps.current = last && now-last <= 2000 ? [...taps.current.slice(-7), now] : [now];
    const n = taps.current.length;
    setCount(n);
    setTempo(n < 2 ? '' : (60000*(n-1)/(now-taps.current[0])).toFixed(2));
  }
  const preview = beatGrid(scenes, Number(tempo), anchor ? Number(anchor) : NaN, cut);
  const edits = preview?.flatMap((s,i) => s.endMs === scenes[i].endMs ? [] :
    [`Cut ${i+1} · ${scenes[i].endMs} → ${s.endMs} ms`]);
  return <details className="scene-media-review">
    <summary>Snap cuts to the beat</summary>
    <p>Play the song above and tap along, or enter the tempo. Set the beat time from the start of the song. The start and end of the segment stay fixed, as do the captions.</p>
    <div className="song-plan-times">
      <label>Tempo (BPM)<input type="number" min="30" max="300" step="any" value={tempo}
        onChange={e => { setTempo(e.target.value); setCount(0); taps.current = []; }} /></label>
      <label>Known beat (ms)<input type="number" min="0" step="1" value={anchor} onChange={e => setAnchor(e.target.value)} /></label>
    </div>
    <div className="row">
      <button type="button" className="secondary" onClick={tap}>Tap tempo{count > 0 && ` · ${count}`}</button>
      <label>Move<select value={cut} onChange={e => setCut(Number(e.target.value))}>
        <option value={0}>All cuts</option>
        {scenes.slice(1).map((s,i) => <option key={s.id} value={i+1}>Cut {i+1} only</option>)}
      </select></label>
    </div>
    <p role="status">{!tempo ? 'Enter 30–300 BPM or tap at least twice.' : !preview ?
      'Check the tempo and beat time. Each scene needs room between cuts.' :
      edits?.length ? edits.join(' · ') : 'The chosen cuts are on the grid.'}</p>
    <div className="row">
      <button type="button" disabled={!edits?.length} onClick={() => {
        if (preview) { setUndo({ before: scenes, after: timing(preview) }); onApply(preview); }
      }}>Apply timing to draft</button>
      {undo && undo.after === timing(scenes) && <button type="button" className="secondary" onClick={() => {
        onApply(scenes.map((s,i) => ({ ...s, startMs: undo.before[i].startMs, endMs: undo.before[i].endMs })));
        setUndo(null);
      }}>Undo beat timing</button>}
    </div>
  </details>;
}
