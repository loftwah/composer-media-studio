import { useRef, useState } from 'react';
import type { MediaAssetV1 } from './contracts';

type Pick = { assetId: string; note: string };
type Selection = { selectedTakeId: string | null; takeNotes?: Pick[] };

export function TakeReview({ scene, videos, change, index }: {
  scene: Selection & { direction: string; startMs: number; endMs: number };
  videos: MediaAssetV1[];
  change: (patch: Partial<Selection & { direction: string }>) => void;
  index: number;
}) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState('');
  const notes = scene.takeNotes ?? [];
  const chosen = scene.selectedTakeId;
  const a = videos.find(v => v.id === chosen);
  const b = videos.find(v => v.id === other && v.id !== chosen);
  const length = scene.endMs - scene.startMs;
  const update = (takeNotes: Pick[]) => change({ takeNotes });
  return <details className="scene-media-review" name="studio-scene-media-review"
    onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Compare takes for scene {index + 1}{notes.length > 0 && ` · ${notes.length} shortlisted`}</summary>
    {open && <div className="take-review">
      {!videos.length ? <p>Save a video in this project to start a shortlist.</p> : <>
        <label>Compare with
          <select value={b?.id ?? ''} onChange={e => setOther(e.target.value)}>
            <option value="">Choose another video</option>
            {videos.filter(v => v.id !== chosen).map(v => <option key={v.id} value={v.id}>{v.title} · {v.id}</option>)}
          </select>
        </label>
        <Pair key={JSON.stringify([a?.id,b?.id,length])} a={a} b={b} length={length}
          pin={v => notes.some(n => n.assetId === v.id) ? null :
            <button type="button" className="secondary" disabled={notes.length >= 6}
              onClick={() => update([...notes, { assetId: v.id, note: '' }])}>Shortlist {v.title}</button>}
          choose={() => { if (b) { setOther(chosen ?? ''); change({ selectedTakeId: b.id }); } }} />
      </>}
      <p className="small">Shortlist up to six takes. Save the scene plan to keep your pick and notes for project collaborators and connected agents.</p>
      {notes.map(item => {
        const video = videos.find(v => v.id === item.assetId);
        const selected = item.assetId === chosen;
        const direction = [scene.direction, item.note.trim()].filter(Boolean).join('\n');
        const canAppend = item.note.trim() && !scene.direction.endsWith(item.note.trim());
        return <div className="take-note" key={item.assetId}>
          <label>{selected && 'Selected · '}{video?.title ?? 'Unavailable take'} · {item.assetId}
            <textarea aria-label={`Notes for ${item.assetId}`} maxLength={240} value={item.note}
              placeholder="What worked? What would you change?"
              onChange={e => update(notes.map(n => n === item ? { ...n, note: e.target.value } : n))} />
          </label>
          {item.note.trim() && <p className="small" role="status">{canAppend ?
            'The direction can go to a provider when you generate a take. It also travels with portable plans.' :
            'The direction ends with this note. Editing the note leaves the direction unchanged.'}</p>}
          <div className="row">
            {canAppend && (direction.length <= 1200 ?
              <button type="button" className="secondary" onClick={() => change({ direction })}>Append note to scene direction</button> :
              <p>Shorten the note or direction by {direction.length - 1200} characters to combine them.</p>)}
            {video && !selected && <button type="button" className="secondary" onClick={() => setOther(item.assetId)}>Compare</button>}
            <button type="button" className="secondary" onClick={() => update(notes.filter(n => n !== item))}>Remove from shortlist{item.note && ' and clear note'}</button>
          </div>
        </div>;
      })}
    </div>}
  </details>;
}

function Pair({ a, b, length, pin, choose }: {
  a?: MediaAssetV1; b?: MediaAssetV1; length: number;
  pin: (video: MediaAssetV1) => React.ReactNode; choose: () => void;
}) {
  const pair = useRef<HTMLDivElement>(null);
  const [durations, setDurations] = useState([0,0]);
  const [position, setPosition] = useState<number | null>(null);
  const limit = Math.min(length, ...durations) - 1;
  const [failed, setFailed] = useState<string[]>([]);
  return <div ref={pair} className="scene-media-grid">
    {[a,b].map((video,i) => video && <div key={video.id}>
      <strong>{i ? 'Alternative' : 'Selected'} · {video.title}</strong>
      {failed.includes(video.id) ? <p role="alert">Preview unavailable. Check this video in the library.</p> :
        <video controls playsInline muted preload="metadata" src={video.file} aria-label={video.title}
          onError={() => setFailed(ids => [...ids, video.id])}
          onSeeking={e => {
            const time = e.currentTarget.currentTime;
            setPosition(old => old !== null && Math.abs(time*1000-old) > 1 ? null : old);
          }}
          onPlay={e => {
            setPosition(null);
            pair.current?.querySelectorAll('video').forEach(v => { if (v !== e.currentTarget) v.pause(); });
          }}
          onLoadedMetadata={e => {
            const ms = Math.floor(e.currentTarget.duration * 1000);
            if (Number.isFinite(ms)) setDurations(values => values.map((d,j) => j === i ? ms : d));
          }} />}
      <p className="small">{video.source} · {video.id}{durations[i] > 0 && ` · ${durations[i]/1000}s`}
        {durations[i] > 0 && durations[i] < length && ' · shorter than this scene'}</p>
      {pin(video)}
      {i === 1 && <button type="button" onClick={choose}>Use this take</button>}
    </div>)}
    {limit > 0 && !failed.length && <label className="take-scrub">Match frames from clip start{position !== null && ` · ${(position/1000).toFixed(3)}s`}
      <input type="range" min="0" max={limit} step="1" value={position ?? 0} onChange={e => {
        const ms = e.target.valueAsNumber;
        setPosition(ms);
        pair.current?.querySelectorAll('video').forEach(v => { v.pause(); v.currentTime = ms/1000; });
      }} />
    </label>}
  </div>;
}
