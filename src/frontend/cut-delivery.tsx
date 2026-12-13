import { useEffect, useRef, useState } from 'react';
import type { MediaAssetV1 } from './contracts';
import type { CaptionCue } from './local-captions';
import type { CutFile, ExportOptions } from './cut-export';
import type { CutPlan } from './cut-clock';

export type Delivery = {
  projectId: string;
  canEdit: boolean;
  onSaved: (asset: MediaAssetV1, format: string) => void;
};

function Download({ file, plan, delivery }: { file: CutFile; plan: CutPlan; delivery: Delivery }) {
  const { revision } = plan;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  async function save() {
    if (saving || saved || !plan.revisionDigest || !delivery.canEdit) return;
    setSaving(true);
    setError('');
    const format = file.name.split('.')[0]!;
    const form = new FormData();
    form.set('file', new File([file.blob], file.name, { type: 'video/mp4' }));
    form.set('title', `${plan.title.slice(0,65).replace(/[\uD800-\uDBFF]$/, '')} · ${format} · r${revision}`);
    form.set('songPlanId', plan.id);
    form.set('songDigest', plan.revisionDigest);
    form.set('songFormat', format);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(delivery.projectId)}/assets`, {method:'POST', body:form});
      const data = await response.json();
      if (!response.ok || !data.asset?.id) throw new Error(data.error?.message || 'Save could not be confirmed.');
      delivery.onSaved(data.asset, format);
      setSaved(data.asset.id);
    } catch (e) {
      setError((e as Error).message + ' The download is still available.');
    } finally {
      setSaving(false);
    }
  }
  const [url, setUrl] = useState('');
  useEffect(() => {
    const value = URL.createObjectURL(file.blob);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [file]);
  return (
    <div className="cut-file">
      {url && file.name.endsWith('.mp4') && (
        <video controls playsInline preload="metadata" src={url} aria-label={'Rendered ' + file.name} />
      )}
      {url && file.name.endsWith('.jpg') && <img src={url} alt={file.name + ' opening frame'} />}
      <a href={url} download={`r${revision}-${file.name}`}>
        {file.name} · {Math.max(1, Math.round(file.blob.size / 1024))} KB
      </a>
      {delivery.canEdit && plan.revisionDigest && file.name.endsWith('.mp4') && (saved ?
        <div className="row">
          <a href={`#/a/${delivery.projectId}/${saved}`}>Open saved video</a>
          <button type="button" data-action="review-asset" data-id={saved}>Prepare review</button>
        </div> :
        <button type="button" className="secondary" disabled={saving} onClick={()=>void save()}>
          {saving ? 'Saving…' : 'Save to studio'}
        </button>)}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function CutDelivery({
  delivery,
  plan,
  assets,
  cues,
  blocked,
  fit,
  stop,
}: {
  delivery: Delivery;
  plan: CutPlan;
  assets: MediaAssetV1[];
  cues: CaptionCue[];
  blocked: string;
  fit: ExportOptions['fit'];
  stop: () => void;
}) {
  const [quality, setQuality] = useState<ExportOptions['quality']>('hd');
  const [teaser, setTeaser] = useState(0);
  const [burn, setBurn] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<CutFile[]>([]);
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      job.current?.abort();
    },
    [],
  );
  async function start(kit: boolean) {
    if (blocked || job.current) return;
    stop();
    const task = new AbortController();
    job.current = task;
    setWorking(true);
    setFiles([]);
    setMessage('Opening the local renderer…');
    try {
      const { exportCut } = await import('./cut-export');
      task.signal.throwIfAborted();
      await exportCut(
        plan,
        assets,
        cues,
        { fit, quality, teaser, burn, kit },
        task.signal,
        (text) => {
          if (!task.signal.aborted) setMessage(text);
        },
        (file) => setFiles((old) => [...old, file]),
      );
      setMessage(
        `Revision ${plan.revision} · ${quality === 'hd' ? 'HD' : 'Standard'} · ${fit === 'cover' ? 'Centre crop' : fit === 'soft' ? 'Soft background' : 'Fit'} · Ready to download`,
      );
    } catch (e) {
      setMessage(task.signal.aborted ? 'Export cancelled.' : (e as Error).message);
    } finally {
      job.current = null;
      setWorking(false);
    }
  }
  return (
    <details className="scene-media-review cut-delivery">
      <summary>Export film and release kit</summary>
      <p>
        Render the saved cut with the song only. The kit covers landscape, square and vertical formats. It
        includes opening frames and a cut list with source fingerprints. The film keeps its full length. The
        other two formats start at your chosen scene. Clips include whole scenes up to 15 seconds, or the
        first scene if longer.
      </p>
      <p className="small">
        Download the files you want to keep before leaving or changing revisions.
        {delivery.canEdit && ' Save individual videos to this studio for review. Saving keeps them private.'}
      </p>
      <fieldset disabled={working}>
        <div className="song-plan-times">
          <label>
            Output size
            <select value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)}>
              <option value="hd">HD · 720 px short edge</option>
              <option value="standard">Standard · 360 px or 480 square</option>
            </select>
          </label>
          <label>
            Start social clips at
            <select value={teaser} onChange={(e) => setTeaser(Number(e.target.value))}>
              {plan.scenes.map((s, i) => (
                <option key={s.id} value={i}>
                  Scene {i + 1} · {s.startMs / 1000}s
                </option>
              ))}
            </select>
          </label>
        </div>
        {cues.length > 0 && (
          <label className="song-check">
            <input type="checkbox" checked={burn} onChange={(e) => setBurn(e.target.checked)} /> Burn captions
            into video. The kit also includes matching WebVTT files.
          </label>
        )}
        {blocked && <p role="status">{blocked}</p>}
        <div className="row">
          <button type="button" disabled={!!blocked} onClick={() => void start(false)}>
            Render film
          </button>
          <button type="button" disabled={!!blocked} onClick={() => void start(true)}>
            Build release kit
          </button>
        </div>
      </fieldset>
      {working && (
        <button type="button" className="secondary" onClick={() => job.current?.abort()}>
          Cancel export
        </button>
      )}
      <p role="status">{message}</p>
      <div className="cut-downloads">
        {files.map((file) => (
          <Download key={file.name} file={file} plan={plan} delivery={delivery} />
        ))}
      </div>
    </details>
  );
}
