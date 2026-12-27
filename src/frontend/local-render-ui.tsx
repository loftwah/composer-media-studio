import type { StoryboardAssets } from './assemble-assets';
import { useEffect, useRef, useState } from 'react';
import type { CompositionV1, MediaAssetV1 } from './contracts';
import './local-render.css';
import { resolveCaptionSnapshot, type CaptionSnapshot } from './local-captions';
import { createCaptionPainter, type CaptionStyle } from './caption-paint';
import { defaultFraming, framingNote, resolveFrame, type FrameAspect, type FrameFit, type FrameQuality, type Framing } from './local-framing';
import { localRenderDownloadName, resolveLocalRenderSnapshot, savedRevisionLabel } from './local-render-snapshot';

async function loadSavedSnapshot(projectId: string, composition: CompositionV1, signal: AbortSignal, withCaptions: boolean) {
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const [projectResponse, plansResponse] = await Promise.all([
    fetch(base, { credentials: 'same-origin', signal }),
    withCaptions ? fetch(`${base}/song-plans`, { credentials: 'same-origin', signal }) : Promise.resolve(null),
  ]);
  if (!projectResponse.ok || (plansResponse && !plansResponse.ok)) throw new Error('Could not check the saved storyboard and song plan. Try again.');
  const projectData = await projectResponse.json();
  const saved = resolveLocalRenderSnapshot(composition, projectData);
  if (!withCaptions) return { ...saved, captions: undefined };
  const planData = await plansResponse!.json();
  if (!Array.isArray(planData.plans)) throw new Error('Could not check the saved song plan. Try again.');
  const captions = resolveCaptionSnapshot(saved.composition, saved.assets, planData.plans.find((item: {id:string}) => item.id === saved.composition.originSongPlan?.id));
  return { ...saved, captions };
}

function CaptionSample({ captions, width, height, style }: { captions: CaptionSnapshot; width: number; height: number; style: CaptionStyle }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => { setIndex(0); }, [captions]);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) { setError('Caption preview is unavailable in this browser.'); return; }
    try {
      context.fillStyle = '#59626b'; context.fillRect(0, 0, width, height);
      const paint = createCaptionPainter(context, width, height, captions, style);
      paint(captions.cues[Math.min(index, captions.cues.length - 1)].startMs - captions.sourceStartMs);
      setError('');
    } catch (err) { setError((err as Error).message || 'Caption preview failed.'); }
  }, [captions, width, height, index, style]);
  return <div><label>Caption to preview<select value={Math.min(index, captions.cues.length - 1)} onChange={event => setIndex(Number(event.target.value))}>{captions.cues.map((cue, i) => <option key={cue.id} value={i}>Caption {i + 1}</option>)}</select></label><canvas ref={canvas} width={width} height={height} style={{ width: '100%', maxWidth: 640, height: 'auto', display: 'block' }} role="img" aria-label={`Saved caption ${Math.min(index + 1, captions.cues.length)}: ${captions.cues[Math.min(index, captions.cues.length - 1)].speaker ? `${captions.cues[Math.min(index, captions.cues.length - 1)].speaker}: ` : ''}${captions.cues[Math.min(index, captions.cues.length - 1)].text}`} />{error && <p className="notice" role="alert">{error}</p>}</div>;
}

export function LocalRenderer({ projectId, composition, storyboardAssets, canEdit, onAssetSaved }: { projectId: string; composition: CompositionV1; storyboardAssets: StoryboardAssets; canEdit: boolean; onAssetSaved: (asset: MediaAssetV1) => void }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ blob: Blob; url: string; caption: string; captioned: boolean; framing: string; receiptId: string | null; revision: string; changed: boolean; title: string; filename: string } | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'uncertain' | 'reauth'>('idle');
  const [savedAssetId, setSavedAssetId] = useState('');
  const [includeCaptions, setIncludeCaptions] = useState(false);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>('classic');
  const [captionSample, setCaptionSample] = useState<CaptionSnapshot | null>(null);
  const [captionSampleBusy, setCaptionSampleBusy] = useState(false);
  const captionSampleTask = useRef<AbortController | null>(null);
  const [framing, setFraming] = useState<Framing>(defaultFraming);
  const [expanded, setExpanded] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [readyPreviewKey, setReadyPreviewKey] = useState('');
  const [sourcePreviewError, setSourcePreviewError] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const preview = useRef<string | null>(null);
  const saveAttempt = useRef(false);
  useEffect(() => () => { controller.current?.abort(); captionSampleTask.current?.abort(); if (preview.current) URL.revokeObjectURL(preview.current); }, []);
  useEffect(() => { captionSampleTask.current?.abort(); setCaptionSample(null); setCaptionSampleBusy(false); }, [projectId, composition.id, composition.updatedAt]);
  const loadSample = async () => {
    captionSampleTask.current?.abort(); const task = new AbortController(); captionSampleTask.current = task;
    setError(''); setCaptionSample(null); setCaptionSampleBusy(true);
    try { const loaded = await loadSavedSnapshot(projectId, composition, task.signal, true); if (!task.signal.aborted) setCaptionSample(loaded.captions ?? null); }
    catch (err) { if (!task.signal.aborted) setError((err as Error).message || 'Could not preview captions.'); }
    finally { if (captionSampleTask.current === task) { captionSampleTask.current = null; setCaptionSampleBusy(false); } }
  };
  const start = async () => {
    if (busy || controller.current || saveState === 'saving') return;
    setError(''); setStatus('Checking the saved storyboard…'); setBusy(true);
    const task = new AbortController(); controller.current = task;
    const chosenFraming = { ...framing }, chosenCaptionStyle = captionStyle;
    try {
      const saved = await loadSavedSnapshot(projectId, composition, task.signal, includeCaptions);
      if (task.signal.aborted) return;
      const { composition: snapshot, assets: media, captions } = saved;
      if (saved.changed) setStatus('This card was showing an older save. Rendering the current saved storyboard…');
      let receiptId: string | null = null;
      if (canEdit) {
        setStatus('Recording the saved storyboard snapshot…');
        const receiptResponse = await fetch(`/api/projects/${encodeURIComponent(projectId)}/compositions/${encodeURIComponent(snapshot.id)}/local-render-receipts`, {
          method: 'POST', credentials: 'same-origin', signal: task.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ expectedUpdatedAt: snapshot.updatedAt, includeCaptions: Boolean(captions), framing: chosenFraming, ...(captions ? {captionStyle:chosenCaptionStyle} : {}) }),
        });
        const receiptData = await receiptResponse.json().catch(() => ({}));
        if (!receiptResponse.ok || typeof receiptData.receipt?.id !== 'string') throw new Error(receiptData.error?.message || 'Could not record this saved storyboard. Reload it and try again.');
        receiptId = receiptData.receipt.id;
      }
      const first = media.find(asset => asset.id === snapshot.shots[0]?.assetId);
      if (!first) throw new Error('The first clip is no longer available.');
      const frame = resolveFrame(chosenFraming, first);
      const { renderLocalMp4 } = await import('./local-render');
      const blob = await renderLocalMp4(snapshot, media, task.signal, setStatus, captions, chosenFraming, chosenCaptionStyle);
      if (task.signal.aborted) return;
      if (preview.current) URL.revokeObjectURL(preview.current);
      const url = URL.createObjectURL(blob); preview.current = url; saveAttempt.current = false; setSaveState('idle'); setSavedAssetId('');
      const frameDescription = framingNote(frame);
      const revision = savedRevisionLabel(snapshot);
      // The card may be stale; the fetched snapshot is what these bytes show.
      const savedTitle = snapshot.title.trim() || 'saved storyboard';
      const filename = localRenderDownloadName(snapshot, frame);
      const caption = `Browser MP4 from saved storyboard; ${revision}; ${frameDescription}${captions ? `; owner-confirmed captions (${chosenCaptionStyle === 'lower-third' ? 'lower-third' : 'classic'})` : ''}. ${receiptId ? 'Source evidence is in the private render receipt.' : 'No private render receipt was created.'}`;
      setResult({blob,url,caption,captioned:Boolean(captions),framing:frameDescription,receiptId,revision,changed:saved.changed,title:savedTitle,filename}); setStatus('MP4 ready to preview or download.');
    } catch (err) { if (task.signal.aborted) setStatus('Local render cancelled.'); else setError((err as Error).message || 'The local render failed.'); }
    finally { if (controller.current === task) controller.current = null; setBusy(false); }
  };
  const save = async () => {
    // An uncertain save may have committed; retrying with the same receipt and
    // bytes is idempotent because the receipt binds one output asset id. A
    // result with no receipt (for example one rendered read-only) has nothing
    // to reconcile against, so it is never retried after an unconfirmed save.
    const retryable = saveState === 'idle' || saveState === 'reauth' || (saveState === 'uncertain' && Boolean(result?.receiptId));
    if (!result || !retryable || saveAttempt.current) return;
    saveAttempt.current = true;
    setSaveState('saving'); setError('');
    const form = new FormData();
    form.set('file', new File([result.blob], 'studio-local-render.mp4', { type: 'video/mp4' }));
    form.set('title', `Local render — ${result.title}`.slice(0, 100).replace(/[\uD800-\uDBFF]$/, ''));
    form.set('caption', result.caption);
    if (result.receiptId) form.set('localRenderReceiptId', result.receiptId);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets`, { method: 'POST', credentials: 'same-origin', body: form });
      const data = await response.json().catch(() => ({}));
      // requireSession rejects this request before any asset write.
      if (response.status === 401 && data?.error?.code === 'unauthorized' && data?.signedIn === false) {
        saveAttempt.current = false;
        setSaveState('reauth');
        return;
      }
      if (!response.ok || !data.asset?.id) throw new Error(data?.error?.message ?? `Save could not be confirmed (${response.status}).`);
      onAssetSaved(data.asset); setSavedAssetId(data.asset.id); setSaveState('saved');
    } catch (err) { setError(`${(err as Error).message || 'Save could not be confirmed.'} Check the library before trying again; your download remains available.`); setSaveState('uncertain'); saveAttempt.current = false; }
  };
  const canRetryUncertain = saveState === 'uncertain' && Boolean(result?.receiptId);
  const firstAsset = storyboardAssets.all.get(composition.shots[0]?.assetId);
  const selectedShot = composition.shots[previewIndex] ?? composition.shots[0];
  const selectedAsset = storyboardAssets.videos.get(selectedShot?.assetId);
  const previewKey = `${composition.id}:${composition.updatedAt}:${selectedShot?.assetId}:${selectedShot?.trimStartMs ?? 0}`;
  const sourcePreviewReady = readyPreviewKey === previewKey;
  let frame: ReturnType<typeof resolveFrame> | null = null;
  try { if (firstAsset) frame = resolveFrame(framing, firstAsset); } catch { /* renderer reports missing dimensions */ }
  const resetSourcePreview = () => { setReadyPreviewKey(''); setSourcePreviewError(false); };
  return <details className="local-render" onToggle={event => setExpanded(event.currentTarget.open)}><summary>Render MP4 on this device</summary>
    <p className="small"><strong>Saved storyboard:</strong> {savedRevisionLabel(composition)} · {composition.shots.length} shots · {(composition.totalMs / 1000).toFixed(1)}s. The MP4 always reads this saved version from the server, even if this card is old.</p>
    <p className="small">Renders on this device from the saved clips and WAV soundtrack mix. No provider or generation charge. It uses H.264/AAC when your browser supports them and keeps other clip audio muted. Trim points select the nearest source frame at or before each 30 fps output frame; originals stay unchanged. AAC encoding can add a short tail. Maximum 6 clips, 60 seconds, 4K source frames and 128 MiB input.</p>
    <div className="local-framing"><div className="local-framing-fields"><label>Output quality<select value={framing.quality ?? "standard"} disabled={busy} onChange={event => setFraming(current => ({ ...current, quality: event.target.value as FrameQuality }))}><option value="standard">Standard</option><option value="hd">HD · 720p</option></select></label><label>Output frame<select value={framing.aspect} disabled={busy} onChange={event => setFraming(current => ({ ...current, aspect: event.target.value as FrameAspect }))}><option value="source">First shot orientation (default)</option><option value="16:9">Landscape 16:9</option><option value="9:16">Portrait 9:16</option><option value="1:1">Square 1:1</option></select></label><label>Fit inside frame<select value={framing.fit} disabled={busy} onChange={event => setFraming(current => ({ ...current, fit: event.target.value as FrameFit }))}><option value="contain">Show whole shot (may add bars)</option><option value="cover">Fill frame (centre crops edges)</option></select></label><label>Shot to inspect<select value={Math.min(previewIndex, Math.max(0, composition.shots.length - 1))} disabled={busy} onChange={event => { setPreviewIndex(Number(event.target.value)); resetSourcePreview(); }}>{composition.shots.map((shot, index) => <option key={`${shot.assetId}-${index}`} value={index}>Shot {index + 1}: {storyboardAssets.all.get(shot.assetId)?.title ?? 'Unavailable clip'}</option>)}</select></label></div>
      <p className="small"><strong>Previewing {savedRevisionLabel(composition)}.</strong> {framing.fit === 'cover' ? 'Fill removes edges where a shot has a different shape. Check each shot before rendering.' : 'Show whole shot keeps every edge; bars can appear where the shapes differ.'} HD may enlarge smaller source clips and uses more device resources. This source preview starts at the saved in-point; playback can continue beyond the selected end. Captions are added only to the final MP4.</p>
      {expanded && frame && selectedAsset ? <div className="local-framing-preview" style={{ aspectRatio: `${frame.width} / ${frame.height}` }}><video key={`${selectedAsset.id}-${selectedShot?.trimStartMs ?? 0}`} src={selectedAsset.file} controls muted playsInline preload="metadata" aria-label={`Framing preview for shot ${previewIndex + 1}: ${selectedAsset.title}`} style={{ objectFit: framing.fit }} onLoadedMetadata={event => { const start = (selectedShot?.trimStartMs ?? 0) / 1000; if (start > 0) event.currentTarget.currentTime = start; }} onLoadedData={() => { if (!(selectedShot?.trimStartMs ?? 0)) setReadyPreviewKey(previewKey); }} onSeeked={() => setReadyPreviewKey(previewKey)} onError={() => { setReadyPreviewKey(''); setSourcePreviewError(true); }}/></div> : <p className="small">A source preview is unavailable. Check the saved clips.</p>}
      {expanded && !sourcePreviewReady && !sourcePreviewError && frame && selectedAsset && <p role="status" className="small">Loading source preview…</p>}
      {expanded && sourcePreviewError && <p className="notice">The source preview could not be loaded. Check the clip before choosing a crop.</p>}
    </div>
    <p className="small">Renderer: <a href="/third-party/mediabunny.txt">Mediabunny licence and source</a>. Keep this page open while rendering. The result uses this saved version; later edits are not included.</p>
    {composition.originSongPlan ? <label className="local-caption-option"><input type="checkbox" checked={includeCaptions} disabled={busy || saveState === 'saving'} onChange={event=>{ setIncludeCaptions(event.target.checked); if (!event.target.checked) { captionSampleTask.current?.abort(); setCaptionSample(null); } }} /> Burn in saved captions from the linked song plan</label> : <p className="small">Captions can be burned in when this storyboard was made from a saved song plan.</p>}
    {includeCaptions && <p className="small">Uses only saved, permission-confirmed captions from the exact linked plan revision. Timing follows 30 fps video frames; overlapping cues and text that cannot fit are refused. The encoded MP4 is both the preview and download. The saved plan and storyboard are frozen at the start; later edits are not included. Captions are not transcription or lip sync.</p>}
    {includeCaptions && <div><label>Caption look<select value={captionStyle} disabled={busy} onChange={event=>setCaptionStyle(event.target.value as CaptionStyle)}><option value="classic">Classic subtitle</option><option value="lower-third">Left lower-third</option></select></label><p className="small">The sample and final MP4 use the same look. {canEdit ? 'If you save the MP4, its private receipt records this choice.' : 'This read-only render has no saved receipt.'}</p><button type="button" className="secondary" disabled={busy || captionSampleBusy} onClick={() => void loadSample()}>{captionSampleBusy ? 'Loading captions…' : 'Preview saved captions'}</button>{captionSample && frame && <><p className="small">Saved captions on a neutral background, using the same text layout and output frame as the MP4. This does not preview your footage. Rendering checks the saved revision again.</p><CaptionSample captions={captionSample} width={frame.width} height={frame.height} style={captionStyle} /></>}</div>}
    <div className="row"><button type="button" className="secondary" onClick={() => void start()} disabled={busy || saveState === 'saving' || (framing.fit === 'cover' && !sourcePreviewReady)}>Make local MP4</button>{busy && <button type="button" className="quiet" onClick={() => controller.current?.abort()}>Cancel</button>}</div>
    {status && <p role="status" className="small">{status}</p>}{error && <p role="alert" className="notice">{error}</p>}
    {result && <div className="local-render-result">
      <p className="small">
        <strong>Rendered from {result.revision}.</strong> {result.framing}. {result.captioned
          ? 'This preview and download contain the saved captions.'
          : 'This preview and download do not contain captions.'}
        {' '}Changed framing and caption-look settings apply to the next render.
      </p>
      {result.changed && <p className="notice warn">This card was showing an older save. The MP4 used the current saved storyboard, not the earlier preview.</p>}
      <video controls playsInline preload="metadata" src={result.url} aria-label={`Preview local render of ${result.title}`} />
      {canEdit && saveState === 'reauth' &&
        <p role="alert" className="notice">Your Studio session expired before the save. Keep this tab open and sign in in another tab. Then retry saving this MP4.</p>}
      <div className="row">
        <a className="button secondary" href={result.url} download={result.filename}>Download MP4</a>
        {canEdit && saveState === 'reauth' &&
          <a className="button secondary" href="/studio" target="_blank" rel="noopener noreferrer">Open Studio sign-in in another tab</a>}
        {canEdit && saveState !== 'saved' && <button type="button" className="secondary"
          disabled={busy || (saveState !== 'idle' && saveState !== 'reauth' && !canRetryUncertain)}
          onClick={() => void save()}>
          {saveState === 'saving' ? 'Saving…' : saveState === 'reauth' || canRetryUncertain ? 'Retry save to library' : 'Save to library'}
        </button>}
        {savedAssetId && <a href={`#/a/${encodeURIComponent(projectId)}/${encodeURIComponent(savedAssetId)}`}>Open saved video</a>}
      </div>
    </div>}
  </details>;
}
