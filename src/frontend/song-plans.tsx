import {ShotSheet} from './shot-sheet';
import {shotPrompt,suggestPilot,type Shot} from '../lib/shot-direction';
import {SongReleases} from "./song-releases";
import type { OwnerReviewRoomView } from "../lib/review-rooms";
import { captionPlayheadProposal } from './caption-playhead';
import { parseSongTime } from './song-time';
import { useEffect, useRef, useState } from 'react';
import type { AssembleProps, CompositionV1, MediaAssetV1 } from './contracts';
import './song-plans.css';
import { previewTakeFit } from './song-fit';
import { previewSceneDirections, type DirectionMode } from './scene-direction';
import { scenePlanChanged } from './song-plan-dirty';
import { nextCaptionSlot } from './caption-slot';
import { splitCaption } from './caption-split';
import { joinCaptions } from './caption-join';
import { shiftCaptionTimes } from './caption-shift';
import { captionDraftProblem } from './caption-draft';
import { listenFromCaption } from './caption-listen';
import { previewSceneReferences, type ReferenceMode } from './scene-reference';
import { SubjectLibrary, previewSubjectChanges } from './subject-library';
import { PromoSceneBridge } from './promo-scene-bridge';
import { TakeReview } from './take-review';
import { StoryEdit } from "./story-edit";
import { CuttingRoom } from './cutting-room';
import { BeatCuts } from './beat-cuts';
import { SceneMediaReview } from './scene-media-review';
import { captionsForScene } from './scene-caption-context';
import { SceneProposalReview } from './scene-proposal-review';
import { SongCutAudition } from './song-cut-audition';
import { CaptionImport } from './caption-import-ui';
import { SongPlanImport, downloadSongPlan } from './song-plan-portability';
import { parseLoftwahFmTrackLink } from '../lib/loftwahfm-track-link';
import { SceneTakePicker } from './scene-take-picker';

type Scene = { shot?:Shot|null; id: string; startMs: number; endMs: number; direction: string; referenceAssetId: string | null; selectedTakeId: string | null; inPointMs?: number; takeNotes?: { assetId: string; note: string }[]; subjectOrigin?: { subjectId: string; revision: number; name: string } | null };
type Cue = { id: string; startMs: number; endMs: number; text: string; speaker: string };
type Plan = { look?:string; id: string; songAssetId: string; songSha256: string; revision: number; revisionDigest?: string; title: string; treatment: string; aspect: string; startMs: number; endMs: number; scenes: Scene[]; captions?: { cues: Cue[] } | null };
const seconds = (ms: number) => String(ms / 1000);
const milliseconds = (s: string) => Math.round(Number(s) * 1000);
const copy = <T,>(value: T): T => structuredClone(value);
type DirectionDraft = { selectedIds: string[]; text: string; mode: DirectionMode };
type ReferenceDraft = { selectedIds: string[]; mode: ReferenceMode; assetId: string };
type CachedDraft = { saved: Plan | null; draft: Plan | null; cues: Cue[]; captionRights: boolean; directionDraft: DirectionDraft; referenceDraft: ReferenceDraft };
const emptyDirectionDraft = (): DirectionDraft => ({ selectedIds: [], text: '', mode: 'append' });
const emptyReferenceDraft = (): ReferenceDraft => ({ selectedIds: [], mode: 'set', assetId: '' });
const draftCache = new Map<string, CachedDraft>();

async function request(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(data?.error?.message ?? `Request failed (${response.status})`) as Error & { status: number; code?: string }; error.status = response.status; error.code = data?.error?.code; throw error; }
  return data;
}
export function TimeField({ label, value, onCommit, disabled }: { disabled?: boolean; label: string; value: number; onCommit: (n: number) => void }) {
  const [message, setMessage] = useState('');
  return <label>{label} <span className="small">seconds</span><input type="number" min="0" step="0.001" disabled={disabled} defaultValue={seconds(value)} key={value} onChange={() => setMessage('')} onBlur={e => { const next = parseSongTime(e.currentTarget.value); if (next === null) { e.currentTarget.value = seconds(value); setMessage('Time unchanged. Enter a non-negative time accurate to a millisecond.'); return; } setMessage(''); onCommit(next); }} />{message && <span className="small" role="status">{message}</span>}</label>;
}
export function TakeRangePreview({ take, index, startMs, endMs, valid, sourceFootage = false }: { take: MediaAssetV1; index: number; startMs: number; endMs: number; valid: boolean; sourceFootage?: boolean }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const active = useRef(false);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const [status, setStatus] = useState('');
  function waitFor(player: HTMLVideoElement, event: 'loadedmetadata' | 'seeked', signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => finish(new Error('Preview timed out')), 15000);
      const finish = (error?: Error) => { window.clearTimeout(timer); player.removeEventListener(event, done); player.removeEventListener('error', failed); signal.removeEventListener('abort', cancelled); error ? reject(error) : resolve(); };
      const done = () => finish();
      const failed = () => finish(new Error('Preview could not load'));
      const cancelled = () => finish(new Error('Preview cancelled'));
      player.addEventListener(event, done, { once: true }); player.addEventListener('error', failed, { once: true }); signal.addEventListener('abort', cancelled, { once: true });
    });
  }
  useEffect(() => {
    generation.current++;
    pending.current?.abort();
    if (active.current) {
      active.current = false;
      video.current?.pause();
      setStatus('The range changed. Preview it again.');
    }
  }, [take.id, startMs, endMs, valid]);
  useEffect(() => () => { generation.current++; pending.current?.abort(); active.current = false; video.current?.pause(); }, []);
  async function playRange() {
    const player = video.current;
    if (!player || !valid) return;
    const request = ++generation.current;
    pending.current?.abort();
    const task = new AbortController(); pending.current = task;
    setStatus('Loading selected portion…'); active.current = true;
    try {
      if (player.readyState < 1) { const ready = waitFor(player, 'loadedmetadata', task.signal); player.load(); await ready; }
      if (request !== generation.current) return;
      if (!Number.isFinite(player.duration) || endMs / 1000 > player.duration + 0.001) throw new Error('Clip duration changed');
      if (Math.abs(player.currentTime - startMs / 1000) > 0.001) {
        player.currentTime = startMs / 1000;
        if (player.seeking) await waitFor(player, 'seeked', task.signal);
      }
      if (request !== generation.current) return;
      await player.play();
      if (request !== generation.current) { player.pause(); return; }
      if (player.currentTime + 0.1 < startMs / 1000) { active.current = false; player.pause(); throw new Error('Clip did not seek'); }
      if (active.current) setStatus('Playing the selected portion.');
    } catch {
      if (request !== generation.current) return;
      active.current = false;
      setStatus('The preview could not play. Check the clip and try again.');
    }
  }
  return <div className="song-take-preview"><video ref={video} controls playsInline preload="none" src={take.file} aria-label={`${sourceFootage ? 'Original footage' : 'Original take'} for scene ${index + 1}`} onTimeUpdate={event => { if (active.current && event.currentTarget.currentTime >= endMs / 1000) { active.current = false; event.currentTarget.pause(); event.currentTarget.currentTime = endMs / 1000; setStatus('Selected portion finished.'); } }} onEnded={() => { if (active.current) { generation.current++; active.current = false; setStatus('Selected portion finished.'); } }} onPause={() => { if (active.current) { generation.current++; pending.current?.abort(); active.current = false; setStatus('Preview paused.'); } }} onError={() => { generation.current++; active.current = false; setStatus('The preview could not load. Check the clip and try again.'); }}/><button type="button" className="secondary" disabled={!valid} onClick={() => void playRange()}>Preview selected portion</button><p className="small">{sourceFootage ? 'The browser preview is approximate and uses the original footage and its audio. It does not change or render the source.' : 'The browser preview is approximate and uses the original clip’s audio. The local MP4 renderer mutes clip audio.'}</p>{status && <p className="small" role="status">{status}</p>}</div>;
}
function SceneCaptionContext({ scene, cues, changed, index }: { scene: Scene; cues: Cue[]; changed: boolean; index: number }) {
  const matching = captionsForScene(scene, cues);
  return <details className="scene-caption-context"><summary>Captions in scene {index + 1} ({matching.length})</summary>
    <p className="small">{changed ? 'Showing unsaved caption edits.' : 'Showing saved captions.'} Times are from the start of the song; a caption may cross a scene boundary.</p>
    {matching.length ? <ol>{matching.map(cue => <li key={cue.id}><span className="small">{seconds(cue.startMs)}–{seconds(cue.endMs)}s{cue.speaker ? ` · ${cue.speaker}` : ''}</span><span>{cue.text || 'Empty caption'}</span></li>)}</ol> : <p>No timed captions overlap this scene.</p>}
    <button type="button" className="quiet" onClick={() => { const heading = document.getElementById('song-captions-heading'); heading?.scrollIntoView({ block:'start' }); heading?.focus({ preventScroll:true }); }}>Go to captions</button>
  </details>;
}
export function SongPlans({ shotModels=[], canPublish, requestedId, projectId, assets, canEdit, onStoryboard, onAssetSaved, onSceneTakeDraft, generations }: { canPublish?: boolean; requestedId?: string;
  projectId: string;
  assets: MediaAssetV1[];
  canEdit: boolean;
  onStoryboard: (composition: CompositionV1) => void;
  onAssetSaved: (asset: MediaAssetV1) => void;
  shotModels?: AssembleProps['shotModels'];
  onSceneTakeDraft: AssembleProps['onSceneTakeDraft'];
  generations: AssembleProps['generations'];
}) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/song-plans`;
  const songs = assets.filter(a => a.kind === 'audio' && a.durationMs && a.durationMs >= 2000);
  const images = assets.filter(a => a.kind === 'image');
  const videos = assets.filter(a => a.kind === 'video');
  const [reviews, setReviews] = useState<OwnerReviewRoomView[]>([]);
  const [reviewError, setReviewError] = useState(false);
  const [jump, setJump] = useState<{planId:string; revision:number; ms:number; watch?:boolean} | null>(null);
  const openedAt = globalThis.location?.hash;
  const [premise,setPremise] = useState('');
  const [outputs, setOutputs] = useState<{planId:string;assetId:string;revision:number;format:string}[]>([]);
  const hasOutputs = outputs.length > 0;
  useEffect(() => {
    if (!hasOutputs) return;
    let active = true;
    request(`/api/projects/${encodeURIComponent(projectId)}/review-rooms`)
      .then(data => { if (active) { setReviews(data.rooms); setReviewError(false); } })
      .catch(() => { if (active) setReviewError(true); });
    return () => { active = false; };
  }, [projectId, hasOutputs]);
  const [models,setModels]=useState<Record<string,string>>({});
  const [plans, setPlans] = useState<Plan[]>([]);
  const cached = draftCache.get(projectId);
  const [saved, setSaved] = useState<Plan | null>(cached?.saved ?? null);
  const [draft, setDraft] = useState<Plan | null>(cached?.draft ?? null);
  const [cues, setCues] = useState<Cue[]>(cached?.cues ?? []);
  const [songId, setSongId] = useState(songs[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('0');
  const [end, setEnd] = useState(seconds(Math.min(songs[0]?.durationMs ?? 30000, 60000)));
  const [count, setCount] = useState('4');
  const [rights, setRights] = useState(false);
  const [trackUrl, setTrackUrl] = useState('');
  const parsedTrack = parseLoftwahFmTrackLink(trackUrl);
  const [trackRights, setTrackRights] = useState(false);
  const [importingTrack, setImportingTrack] = useState(false);
  const [trackStatus, setTrackStatus] = useState('');
  const [trackError, setTrackError] = useState('');
  const [captionRights, setCaptionRights] = useState(cached?.captionRights ?? false);
  const [captionOffset, setCaptionOffset] = useState('');
  const [showCaptionShift, setShowCaptionShift] = useState(false);
  const captionAudio = useRef<HTMLAudioElement | null>(null);
  const captionListen = useRef<AbortController | null>(null);
  const captionListenCue = useRef<{ id: string; startMs: number; endMs: number } | null>(null);
  const [captionAudioError, setCaptionAudioError] = useState('');
  const [captureError, setCaptureError] = useState<{ cueId: string; message: string } | null>(null);
  const [playheadCapture, setPlayheadCapture] = useState<{ planId: string; revision: number; songFile: string; cue: Cue; edge: 'startMs'|'endMs'; value: number } | null>(null);
  const [cutInterrupt,setCutInterrupt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  const [storyboardId, setStoryboardId] = useState<string | null>(null);
  const [audioRole, setAudioRole] = useState<'' | 'music' | 'voice' | 'effect'>('');
  const [trimConsent, setTrimConsent] = useState(false);
  const [showFitPreview, setShowFitPreview] = useState(false);
  const [directionDraft, setDirectionDraft] = useState<DirectionDraft>(cached?.directionDraft ?? emptyDirectionDraft());
  const [showDirectionPreview, setShowDirectionPreview] = useState(false);
  const [referenceDraft, setReferenceDraft] = useState<ReferenceDraft>(cached?.referenceDraft ?? emptyReferenceDraft());
  const [showReferencePreview, setShowReferencePreview] = useState(false);
  const pilot = draft && suggestPilot(draft.scenes);
  const changedPlan = Boolean(draft && saved && scenePlanChanged(draft, saved));
  useEffect(() => { setTrimConsent(false); }, [saved?.id, saved?.revision]);
  const changedCues = Boolean(saved && JSON.stringify(cues) !== JSON.stringify(saved.captions?.cues ?? []));
  const changedDirection = Boolean(directionDraft.text.trim() || directionDraft.selectedIds.length);
  const changedReference = Boolean(referenceDraft.selectedIds.length || referenceDraft.assetId || referenceDraft.mode === 'clear');
  const latestDraft = useRef<Plan|null>(draft); latestDraft.current=draft;
  const latest = useRef<CachedDraft>({ saved, draft, cues, captionRights, directionDraft, referenceDraft });
  latest.current = { saved, draft, cues, captionRights, directionDraft, referenceDraft };
  useEffect(() => () => { draftCache.set(projectId, copy(latest.current)); }, [projectId]);
  useEffect(() => { if (!(changedPlan || changedCues || changedDirection || changedReference)) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [changedPlan, changedCues, changedDirection, changedReference]);
  const open = (plan: Plan) => { setPlayheadCapture(null); setCaptureError(null); setSaved(copy(plan)); setDraft(copy(plan)); setCues(copy(plan.captions?.cues ?? [])); setCaptionOffset(''); setShowCaptionShift(false); setCaptionRights(Boolean(plan.captions)); setConflict(false); setStoryboardId(null); setAudioRole(''); setShowFitPreview(false); setDirectionDraft(emptyDirectionDraft()); setShowDirectionPreview(false); setReferenceDraft(emptyReferenceDraft()); setShowReferencePreview(false); };
  const refresh = async (selectId?: string) => { const data = await request(base); const list: Plan[] = data.plans; setPlans(list); if (selectId) { const found = list.find(p => p.id === selectId); if (found) open(found); } };
  useEffect(() => { let alive = true; setLoading(true); request(base).then(data => { if (!alive) return;
      setPlans(data.plans);
      setOutputs(data.outputs ?? []);
      if (!requestedId) return;
      const target = (data.plans as Plan[]).find(p => p.id === requestedId);
      if (!target) { setError('This production is unavailable. Check the link or return to your studios.'); return; }
      if (changedPlan || changedCues || changedDirection || changedReference) {
        if (saved?.id !== requestedId) setError('Another draft has unsaved edits. Save it before opening this production.');
        return;
      }
      open(target); }).catch(e => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoading(false); }); return () => { alive = false; }; }, [base]);
  const run = async (operation: () => Promise<void>) => { setBusy(true); setError(''); setMessage(''); try { await operation(); } catch (e) { const err = e as Error & { status?: number; code?: string }; setError(['storyboard_changed', 'take_changed'].includes(err.code ?? '') ? err.message : err.status === 409 ? 'This plan changed elsewhere. Your edits are still here; reload the saved plan to review the latest version.' : err.message); setConflict(err.status === 409 && !['storyboard_changed', 'take_changed'].includes(err.code ?? '')); } finally { setBusy(false); } };
  const savedScenes = (updated: Plan) => { setStoryboardId(null); setPlans(current => current.map(p => p.id === updated.id ? updated : p)); setSaved(copy(updated)); setDraft(copy(updated)); };
  const savePlan = () => {
    if (!draft || !saved || !canEdit || busy || conflict || !changedPlan) return;
    void run(async () => {
      const { title, treatment, aspect, startMs, endMs, scenes } = draft;
      const result = await request(`${base}/${saved.id}`, 'PATCH', {
        expectedRevision: saved.revision, title, treatment, look:draft.look, aspect, startMs, endMs, scenes,
      });
      savedScenes(result.plan);
      setMessage('Scene plan saved.');
    });
  };
  const savedCaptions = (updated: Plan) => { setPlans(current => current.map(p => p.id === updated.id ? updated : p)); setSaved(copy(updated)); setDraft(current => current && ({ ...current, revision: updated.revision, revisionDigest: updated.revisionDigest, captions: copy(updated.captions) })); setCues(copy(updated.captions?.cues ?? [])); };
  const changeScene = (index: number, patch: Partial<Scene>) => setDraft(current => current && ({ ...current, scenes: current.scenes.map((scene, i) => i === index ? { ...scene, ...(patch.selectedTakeId !== undefined && patch.selectedTakeId !== scene.selectedTakeId ? {inPointMs:0} : {}), ...patch } : scene) }));
  const changeCue = (index: number, patch: Partial<Cue>) => setCues(current => current.map((cue, i) => i === index ? { ...cue, ...patch } : cue));
  const mayLeave = () => !(changedPlan || changedCues || changedDirection || changedReference) || window.confirm('Discard unsaved changes to this plan?');
  const importTrack = async () => {
    if (!canEdit || !parsedTrack.ok || !trackRights || importingTrack || busy) return;
    setImportingTrack(true);
    setTrackStatus('');
    setTrackError('');
    try {
      const { asset } = await request(`/api/projects/${encodeURIComponent(projectId)}/assets/loftwahfm`, 'POST', {
        url: trackUrl, rightsConfirmed: trackRights,
      }) as { asset: MediaAssetV1 };
      onAssetSaved(asset);
      setSongId(asset.id);
      setStart('0');
      setEnd(seconds(Math.min(asset.durationMs ?? 30000, 60000)));
      setRights(false);
      setTrackRights(false);
      setTrackUrl('');
      setTrackStatus(`${asset.title} is saved in this project and selected for your next plan.`);
    } catch (error) {
      setTrackError(error instanceof Error ? error.message : 'Studio could not confirm the import. Try the same link again.');
    } finally {
      setImportingTrack(false);
    }
  };
  const selectedSong = songs.find(song => song.id === songId);
  const pastedTrack = trackUrl.trim() !== '';
  const takeReview = draft?.scenes.map((scene, index) => {
    const take = videos.find(video => video.id === scene.selectedTakeId);
    const startMs = scene.inPointMs ?? 0;
    return { index, scene, take, sceneMs: scene.endMs - scene.startMs, startMs };
  }) ?? [];
  const unreadyTakes = takeReview.filter(({ take, sceneMs, startMs }) =>
    !take?.durationMs || take.durationMs < sceneMs || take.durationMs > 16000
    || !Number.isSafeInteger(startMs) || startMs < 0 || startMs + sceneMs > take.durationMs
  );
  const unreadyTakeCount = unreadyTakes.length;
  const firstUnreadyTake = unreadyTakes[0];
  const invalidTakes = unreadyTakeCount > 0;
  const trimmedTakes = takeReview.filter(({ take, sceneMs, startMs }) => take?.durationMs && Number.isSafeInteger(startMs) && (startMs > 0 || take.durationMs > sceneMs));
  const nextStoryboardStep = firstUnreadyTake
    ? ` Check the take and in-point for scene ${firstUnreadyTake.index + 1} first.`
    : !audioRole
      ? ' Choose an audio role next.'
      : trimmedTakes.length > 0 && !trimConsent
        ? ' Confirm the selected portions next.'
        : '';
  const fit = showFitPreview && draft ? previewTakeFit(draft, videos, cues, saved?.captions?.cues ?? []) : null;
  const captionSlot = draft ? nextCaptionSlot(draft.startMs, draft.endMs, cues) : null;
  const shiftedCaptions = showCaptionShift && saved ? shiftCaptionTimes(cues, captionOffset, saved.startMs, saved.endMs) : null;
  const captionProblem = saved ? captionDraftProblem(cues, saved.startMs, saved.endMs) : null;
  const planSong = songs.find(song => song.id === saved?.songAssetId);
  useEffect(() => { const player = captionAudio.current; setCaptionAudioError(''); return () => { captionListen.current?.abort(); captionListenCue.current = null; player?.pause(); }; }, [saved?.id, saved?.revision, saved?.startMs, saved?.endMs, planSong?.id, planSong?.file]);
  useEffect(() => { const target = captionListenCue.current; if (!target) return; const cue = cues.find(item => item.id === target.id); if (cue && cue.startMs === target.startMs && cue.endMs === target.endMs) return; captionListenCue.current = null; captionListen.current?.abort(); }, [cues]);
  const capturePlayhead = (cue: Cue, edge: 'startMs'|'endMs') => {
    const player = captionAudio.current;
    if (!player || !saved || !planSong?.file || player.readyState < 1 || player.seeking) { setPlayheadCapture(null); setCaptureError({cueId: cue.id, message:'Wait for the song to load and finish seeking before capturing its position.'}); return; }
    const proposal = captionPlayheadProposal(cue, edge, player.currentTime, saved.startMs, saved.endMs);
    if (!proposal) { setPlayheadCapture(null); setCaptureError({cueId: cue.id, message:'That position must stay inside the song segment and leave the caption end after its start.'}); return; }
    setCaptureError(null); setPlayheadCapture({ planId: saved.id, revision: saved.revision, songFile: planSong.file, cue: copy(cue), edge, value: proposal.value });
  };
  const applyPlayhead = () => {
    const capture = playheadCapture;
    if (!capture || !saved || capture.planId !== saved.id || capture.revision !== saved.revision || capture.songFile !== planSong?.file) { setPlayheadCapture(null); return; }
    setCues(current => current.map(cue => JSON.stringify(cue) === JSON.stringify(capture.cue) && captionPlayheadProposal(cue, capture.edge, capture.value / 1000, saved.startMs, saved.endMs) ? { ...cue, [capture.edge]: capture.value } : cue));
    setPlayheadCapture(null);
    setMessage('Timing applied to your draft. Save captions when ready.');
  };
  const canListenToCue = (cue: Cue) => Boolean(
    saved && planSong?.durationMs &&
    Number.isSafeInteger(cue.startMs) && Number.isSafeInteger(cue.endMs) &&
    cue.startMs >= saved.startMs && cue.startMs >= 0 &&
    cue.endMs > cue.startMs && cue.endMs <= saved.endMs &&
    cue.endMs <= planSong.durationMs,
  );
  const listenFromCue = async (cue: Cue) => {
    const player = captionAudio.current;
    const duration = planSong?.durationMs;
    if (!player || !duration || !canListenToCue(cue)) return;
    captionListen.current?.abort();
    const task = new AbortController();
    captionListen.current = task;
    captionListenCue.current = { id: cue.id, startMs: cue.startMs, endMs: cue.endMs };
    setCaptionAudioError('');
    try {
      await listenFromCaption(player, cue.startMs, duration, task.signal, cue.endMs);
    } catch {
      if (!task.signal.aborted) setCaptionAudioError('Could not play this caption. Try the song controls above.');
    } finally {
      if (captionListen.current === task) {
        captionListen.current = null;
        captionListenCue.current = null;
      }
    }
  };
  if (requestedId && loading) return <p role="status">Opening production…</p>;
  if (requestedId && (saved?.id !== requestedId || !plans.some(plan => plan.id === requestedId))) {
    return <p role="alert">{error || 'This production could not be opened.'} <a href={`#/p/${projectId}/assemble`}>Open saved work and drafts</a></p>;
  }
  return <section className="song-plans" aria-labelledby={requestedId ? "song-plan-active" : "song-plans-title"} onPlayCapture={event=>{const target=event.target;if(!(target instanceof HTMLMediaElement))return;if(target.hasAttribute('data-cut-picture'))return;if(!target.hasAttribute('data-song-cut-audition'))setCutInterrupt(value=>value+1);if(target!==captionAudio.current)captionListen.current?.abort();event.currentTarget.querySelectorAll<HTMLMediaElement>('audio,video').forEach(media=>{if(media!==target && !media.paused)media.pause();});}}>
    {!requestedId && <div className="song-plans-heading"><div><h2 id="song-plans-title">Plan a music video</h2><p>Choose a song, shape its scenes and prepare captions. Planning is free; it does not generate or render video.</p></div></div>}
    {error && <p className="notice" role="alert">{error} {conflict && saved && <button type="button" className="secondary" disabled={busy} onClick={() => { if (window.confirm('Discard unsaved edits and load the latest saved plan?')) void run(async () => { await refresh(saved.id); setMessage('Loaded the latest saved plan.'); }); }}>Reload saved plan</button>}</p>}
    {message && <p className="notice calm" role="status">{message}</p>}
    {loading ? <p>Loading saved plans…</p> : <>
      <SongReleases projectId={projectId} plans={plans} assets={assets} canEdit={canEdit} canPublish={canPublish}/>
      {!canEdit && <p className="small">This connection can view and download plans; editing requires project edit access.</p>}
      {(!requestedId || requestedId !== saved?.id) && <div className="song-plan-columns">
        <details className="song-plan-setup" open={!saved}><summary>Start with a song</summary>
        {canEdit && <details className="song-plan-portability">
          <summary>Import a LoftwahFM track</summary>
          <p className="small">Paste a direct MP3 link from <a href="https://fm.loftwah.com/" target="_blank" rel="noreferrer">LoftwahFM</a>. Studio keeps a private copy and its source link in this project.</p>
          <form className="stack" onSubmit={event => { event.preventDefault(); void importTrack(); }}>
            <fieldset disabled={importingTrack || busy}>
              <label>LoftwahFM MP3 link<input type="url" required maxLength={800} value={trackUrl} aria-describedby="loftwahfm-track-link-status" aria-invalid={pastedTrack && !parsedTrack.ok} onChange={event => { setTrackUrl(event.target.value); setTrackRights(false); setTrackError(''); setTrackStatus(''); }} /></label>
              <p id="loftwahfm-track-link-status" className="small" role="status">
                {!pastedTrack ? null : parsedTrack.ok
                  ? `MP3 link recognised for ${parsedTrack.title}. Confirm permission to import.`
                  : parsedTrack.reason === 'too-long'
                    ? 'This audio link is too long to keep with a track. Use a shorter one.'
                    : 'Paste a direct LoftwahFM MP3 link, such as https://fm.loftwah.com/media/album/Track.mp3.'}
              </p>
              <label className="song-check"><input type="checkbox" checked={trackRights} onChange={event => setTrackRights(event.target.checked)} /> I own this track or have permission to use it.</label>
              <button type="submit" className="secondary" disabled={!parsedTrack.ok || !trackRights || importingTrack || busy}>{importingTrack ? 'Importing track…' : 'Import and select track'}</button>
            </fieldset>
          </form>
          {trackError && <p className="notice" role="alert">{trackError}</p>}
          <p className="small" role="status">{importingTrack ? 'Copying the MP3 into this project…' : trackStatus}</p>
        </details>}
        {songs.length === 0 ? <p>No measured audio yet. Upload an MP3 or WAV in the library, then return here.</p> : <form className="stack" onSubmit={e => { e.preventDefault(); if (!mayLeave()) return; void run(async () => { const result = await request(base, 'POST', { songAssetId: songId, rightsConfirmed: rights, title, treatment: premise, aspect: '16:9', startMs: milliseconds(start), endMs: milliseconds(end), sceneCount: Number(count) }); setPlans(current => [result.plan, ...current]); open(result.plan); setTitle(''); setPremise(''); setRights(false); setMessage('Plan saved. Adjust the suggested scenes below.'); }); }}>
          <fieldset disabled={!canEdit || busy}><label>Song<select value={songId} onChange={e => { const id = e.target.value; setSongId(id); setRights(false); setStart('0'); setEnd(seconds(Math.min(songs.find(s => s.id === id)?.durationMs ?? 30000, 60000))); }}>{songs.map(song => <option key={song.id} value={song.id}>{song.title} · {seconds(song.durationMs ?? 0)}s</option>)}</select></label>
          {selectedSong && <audio controls preload="none" src={selectedSong.file} aria-label={`Listen to ${selectedSong.title}`} />}
          <label>Plan title<input required maxLength={80} value={title} onChange={e => setTitle(e.target.value)} placeholder="My music video" /></label>
          <label>Film idea<textarea maxLength={1200} value={premise} onChange={e=>setPremise(e.target.value)} placeholder="Who or what do we follow? What changes by the end? Which detail ties the shots together?" /></label>
          <div className="song-plan-times"><label>Start <span className="small">seconds</span><input required type="number" min="0" step="0.001" value={start} onChange={e => setStart(e.target.value)} /></label><label>End <span className="small">seconds</span><input required type="number" min="0" step="0.001" value={end} onChange={e => setEnd(e.target.value)} /></label><label>Scenes<select value={count} onChange={e => setCount(e.target.value)}>{[2,3,4,5,6].map(n => <option key={n}>{n}</option>)}</select></label></div>
          <p className="small">Choose 2–60 seconds. The even scene divisions are suggestions, not beat or lyric detection.</p><label className="song-check"><input type="checkbox" checked={rights} required onChange={e => setRights(e.target.checked)} /> I own this song or have permission to use it.</label><button type="submit" disabled={!rights || !songId}>Create plan</button></fieldset>
        </form>}</details>
        <div><h3>Saved plans</h3>{plans.length === 0 ? <p>No saved song plans yet.</p> : <ul className="song-plan-list">{plans.map(plan => <li key={plan.id}><button type="button" className="secondary" aria-pressed={saved?.id === plan.id} onClick={() => { if (mayLeave()) { open(plan); setError(''); setMessage(''); requestAnimationFrame(() => document.getElementById('song-plan-active')?.focus()); } }}><strong>{plan.title}</strong><span>{plan.scenes.length} scenes · revision {plan.revision}</span></button></li>)}</ul>}</div>
      </div>}
      <details open={!requestedId}><summary>Import a plan or manage subjects</summary>
      <SongPlanImport key={projectId} projectId={projectId} assets={assets} canEdit={canEdit && !busy} onImported={value=>{const plan=value as Plan;setPlans(current=>[plan,...current.filter(item=>item.id!==plan.id)]);}} />
      <SubjectLibrary projectId={projectId} planId={draft?.id ?? null} scenes={draft?.scenes ?? []} images={images} canEdit={canEdit} conflict={conflict} onApply={(subject, proposal) => setDraft(current => { if (!current) return current; const result = previewSubjectChanges(current.scenes, subject, proposal, images); if (result.error) return current; const edits = new Map(result.edits.map(edit => [edit.id, edit])); return { ...current, scenes: current.scenes.map(scene => { const edit = edits.get(scene.id); return edit ? { ...scene, direction: edit.after, referenceAssetId: edit.afterRef, subjectOrigin: {subjectId: subject.id, revision: subject.revision, name: subject.name} } : scene; }) }; })}/>
      </details>
      {draft && saved && <div className="song-editor"><div className="song-editor-heading"><div><h3 id="song-plan-active" tabIndex={-1} className={requestedId ? "production-title" : undefined}>{saved.title}</h3><p className="small">Revision {saved.revision}{saved.revisionDigest ? <> · revision identity <code>{saved.revisionDigest.slice(0,12)}</code></> : null} · source times are measured from the beginning of the song.</p></div><span className="small">{changedPlan || changedCues || changedDirection || changedReference ? 'Unsaved changes' : 'Saved'}</span></div>
        {!requestedId && <a href={`#/p/${projectId}/assemble/song/${saved.id}`}>Open this production</a>}
        {draft.treatment && <p className="film-idea">{draft.treatment}</p>}
        <StoryEdit key={'story:'+saved.id+':'+saved.revision} draft={draft} assets={assets} cues={cues} disabled={!canEdit || busy || conflict}
          changed={changedPlan} blocked={changedCues || changedDirection || changedReference}
          preview={ms=>setJump({planId:saved.id,revision:saved.revision,ms:ms-draft.startMs,watch:true})}
          apply={patch=>setDraft(current=>current && {...current,...patch})} save={savePlan}
          alternate={title=>void run(async()=>{
            const {treatment,aspect,startMs,endMs,scenes}=draft;
            const {plan}=await request(`${base}/${saved.id}/alternate`,'POST',{expectedRevision:saved.revision,title,treatment,look:draft.look,aspect,startMs,endMs,scenes});
            setPlans(current=>[plan,...current]);
            if (latestDraft.current !== draft || location.hash !== openedAt) {
              setMessage('New cut saved. Find it under Recent productions.');
              return;
            }
            open(plan);
            requestAnimationFrame(()=>{if(location.hash===openedAt) location.hash=`#/p/${projectId}/assemble/song/${plan.id}`;});
          })} />
        {outputs.some(o => o.planId === saved.id) && <div className="song-outputs">
          <h4>Saved videos</h4>
          {reviewError && <p role="alert">Could not load feedback. Open Review to try again.</p>}
          {outputs.filter(o => o.planId === saved.id).map(o => <div key={o.assetId}><div className="row">
            <a href={`#/a/${projectId}/${o.assetId}`}>{assets.find(a=>a.id===o.assetId)?.title || o.format}</a>
            <span>Revision {o.revision}{o.revision !== saved.revision ? ' · earlier cut' : ''}</span>
            {canEdit && <button type="button" className="secondary" data-action="review-asset" data-id={o.assetId}>Prepare review</button>}
            {canPublish && <button type="button" className="secondary" data-action="publish-asset" data-id={o.assetId}>Prepare public page</button>}
          </div>
          {reviews.filter(room => room.assetId === o.assetId && room.sha256 === assets.find(a=>a.id===o.assetId)?.sha256).map(room =>
            <details key={room.id}>
              <summary>{room.versionLabel} · {room.decision.replaceAll('_',' ')} · {room.unresolvedCount} open {room.unresolvedCount === 1 ? "note" : "notes"}{room.status !== 'open' && ' · ' + room.status}</summary>
              {room.decisionNote && <p>{room.decisionNote}</p>}
              {room.feedback.map(note => <p key={note.id}>
                <strong>{note.author}</strong> {note.resolvedAt ? ' · resolved' : ''} {note.body}{' '}
                {note.atMs !== null && (o.format === 'film' && o.revision === saved.revision && !changedPlan && planSong ?
                  <button type="button" className="secondary" onClick={()=>setJump({planId:saved.id,revision:saved.revision,ms:note.atMs!})}>Go to {note.atMs / 1000}s in cut</button>
                  : <span> · {note.atMs/1000}s in saved video</span>)}
              </p>)}
              <a href={`#/p/${projectId}/review`}>Manage review</a>
            </details>)}
          </div>)}
        </div>}
        {planSong && <CuttingRoom jump={jump} delivery={{projectId,canEdit,onSaved:(asset,format)=>{
          onAssetSaved(asset);
          setOutputs(old=>[{planId:saved.id,assetId:asset.id,revision:saved.revision,format},...old.filter(o=>o.assetId!==asset.id)]);
        }}} key={draft.id} plan={draft} generations={generations} song={planSong} assets={assets} cues={cues}
          disabled={!canEdit || busy || conflict} dirty={changedPlan} exportBlocked={changedPlan || changedCues || busy || conflict}
          save={savePlan} apply={scenes => setDraft({ ...draft, scenes })} />}
        <SceneProposalReview key={`${saved.id}:${saved.revision}`} projectId={projectId} plan={saved} images={images} assets={assets} changed={changedPlan} canEdit={canEdit && !busy && !conflict} onApply={(review,acceptSceneIds)=>{const current=latestDraft.current;if(!current || current.id!==saved.id || current.revision!==review.proposal.expectedRevision || scenePlanChanged(current,saved)) return false;const accepted=new Set(acceptSceneIds), snapshot=JSON.stringify(current), edits=new Map(review.proposal.changes.filter(change=>accepted.has(change.sceneId)).map(change=>[change.sceneId,change.after]));setDraft(previous=>!previous || JSON.stringify(previous)!==snapshot ? previous : {...previous,scenes:previous.scenes.map(scene=>edits.has(scene.id)?{...scene,...edits.get(scene.id)!}:scene)});setMessage(`${acceptSceneIds.length} of ${review.proposal.changes.length} reviewed changes applied to your draft. Save the scene plan when ready.`);return true;}} />
        <fieldset disabled={!canEdit || busy} className="song-editor-fields"><label>Plan title<input maxLength={80} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label><label>Treatment<textarea maxLength={1200} value={draft.treatment} onChange={e => setDraft({ ...draft, treatment: e.target.value })} placeholder="What should the viewer understand by the end?" /></label><label>Frame<select value={draft.aspect} onChange={e => setDraft({ ...draft, aspect: e.target.value })}><option value="16:9">Landscape 16:9</option><option value="9:16">Portrait 9:16</option><option value="1:1">Square 1:1</option></select></label>
        <button type="button" className="secondary" onClick={()=>{try{downloadSongPlan(saved);setMessage('Portable saved plan downloaded. Text may contain private information; media, references, takes and subject links are omitted.');}catch(e){setError((e as Error).message);}}}>Download portable saved plan</button><p className="small">This text pack omits staging, the shared look and planning images. Use the project archive to keep them. The song fingerprint may identify the audio; text can contain sensitive information. Media, references, takes and subject links are omitted.</p><h4>Scenes</h4><p className="small">Keep scene times contiguous. Save the plan to prepare a take from a scene’s direction and reference still.</p>{planSong && <SongCutAudition song={planSong} scenes={draft.scenes} startMs={draft.startMs} endMs={draft.endMs} interruptToken={cutInterrupt} onStart={()=>{captionListen.current?.abort();captionAudio.current?.pause();}} />}
        <label>Shared look · every scene<input disabled={!canEdit||busy} maxLength={240} value={draft.look??''} placeholder="Palette, texture and persistent light" onChange={e=>setDraft({...draft,look:e.target.value})}/></label>
        <p className="small">Keep the story in Treatment. It stays out of video prompts. Changing the shared look affects all {draft.scenes.length} scenes and keeps the selected takes. Use Save as a new cut to keep a separate copy.</p>
        {pilot&&<p>Try <a href={'#song-scene-'+draft.scenes[pilot-1].id} onClick={e=>{e.preventDefault();document.getElementById('song-scene-'+draft.scenes[pilot-1].id)?.focus()}}>scene {pilot}</a> first. It has the most staging details and planning images among scenes waiting for a take.</p>}
        <BeatCuts key={draft.id} scenes={draft.scenes} onApply={scenes => setDraft({ ...draft, scenes })} />
        <ol className="song-scenes">{draft.scenes.map((scene, index) => {
          const reference = images.find(image => image.id === scene.referenceAssetId);
          const prompt = shotPrompt(scene,draft.look);
          const model = models[scene.id] ?? shotModels[0]?.id ?? 'hailuo-standard';
          const cantPrepare = prompt.length>1800 || !scene.direction.trim() || !reference || scene.endMs <= scene.startMs;
          return <li key={scene.id} id={`song-scene-${scene.id}`} tabIndex={-1}>
            <strong>Scene {index + 1}</strong>
            <div className="song-plan-times">
              <TimeField label="Start" value={scene.startMs} onCommit={n => changeScene(index, { startMs: n })}/>
              <TimeField label="End" value={scene.endMs} onCommit={n => changeScene(index, { endMs: n })}/>
            </div>
            {shotModels.length>0 && <label>Video model for scene {index+1}<select value={model} onChange={e=>setModels({...models,[scene.id]:e.target.value})}>
              {shotModels.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
            </select></label>}
            <ShotSheet key={draft.id+':'+saved.revision+':'+scene.id+':'+model} scene={scene} scenes={draft.scenes} images={images} look={draft.look} locked={!canEdit||busy} dirty={changedPlan||conflict}
              edit={shot=>changeScene(index,{shot})} inspect={()=>request(`${base}/${saved.id}/shot-input`,'POST',{sceneId:scene.id,expectedRevision:saved.revision,model})}/>
            <label>Direction<textarea maxLength={1200} value={scene.direction} onChange={e => changeScene(index, { direction: e.target.value })} placeholder="Describe this scene" /></label>
            <div className="song-plan-times">
              <label>Reference still<select value={scene.referenceAssetId ?? ''} onChange={e => changeScene(index, { referenceAssetId: e.target.value || null })}>
                <option value="">None</option>{images.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select></label>
              <SceneTakePicker sceneNumber={index + 1} reference={reference} videos={videos} generations={generations}
                selectedId={scene.selectedTakeId} onChange={selectedId => changeScene(index, { selectedTakeId: selectedId })} />
            </div>
            <TakeReview key={draft.id + ':' + scene.id} scene={scene} videos={videos} index={index} change={patch => changeScene(index, patch)} />
            <SceneMediaReview index={index} referenceId={scene.referenceAssetId} takeId={scene.selectedTakeId} assets={assets}/>
            {canEdit && <div className="row">
              <button type="button" className="secondary" disabled={cantPrepare || changedPlan || conflict}
                aria-label={`${scene.selectedTakeId ? 'Prepare another take' : 'Prepare a take'} for scene ${index + 1}`}
                onClick={() => {
                  if (!reference) return;
                  const error = onSceneTakeDraft({
                    planTitle: saved.title, sceneNumber: index + 1, direction: prompt, model,
                    shot:{planId:saved.id,sceneId:scene.id,revision:saved.revision},
                    referenceAssetId: reference.id, durationMs: scene.endMs - scene.startMs,
                  });
                  setError(error ?? '');
                }}>
                {scene.selectedTakeId ? 'Prepare another take' : 'Prepare a take'}
              </button>
              <span className="small">{conflict ? 'Reload the saved plan.' : changedPlan ? 'Save scene changes first.' : cantPrepare ? 'Add a direction, reference still and valid times.' : 'Review the video settings and estimate in Create.'}</span>
            </div>}
            {scene.subjectOrigin && <div className="small">
              <p>Linked subject history: {scene.subjectOrigin.name} · version {scene.subjectOrigin.revision}. This editor-supplied link does not prove how it was used or guarantee likeness.</p>
              <button type="button" className="quiet" onClick={() => changeScene(index, { subjectOrigin: null })}>Remove subject history from scene {index + 1}</button>
            </div>}
            <SceneCaptionContext scene={scene} cues={cues} changed={changedCues} index={index}/>
          </li>;
        })}</ol>
        <PromoSceneBridge key={draft.id} projectId={projectId} planId={draft.id} revision={saved.revision} scenes={draft.scenes} canEdit={canEdit} conflict={conflict} onApply={(edits,targetKey)=>{const current=latestDraft.current;if(!current||JSON.stringify({id:current.id,revision:current.revision,scenes:current.scenes})!==targetKey)return false;const map=new Map(edits.map(edit=>[edit.id,edit.after]));setDraft(previous=>{if(!previous||JSON.stringify({id:previous.id,revision:previous.revision,scenes:previous.scenes})!==targetKey)return previous;return {...previous,scenes:previous.scenes.map(scene=>map.has(scene.id)?{...scene,direction:map.get(scene.id)!}:scene)};});return true;}} />
        <div className="scene-direction-editor" data-director="manual"><h4>Edit directions together</h4><p className="small">Choose scenes and write your own direction. Review each change before applying it to this draft. Free, and nothing is generated; nothing is saved until you save the scene plan.</p>
          <fieldset className="scene-direction-selection"><legend>Scenes to change</legend>{draft.scenes.map((scene, index) => <label className="song-check" key={scene.id}><input type="checkbox" checked={directionDraft.selectedIds.includes(scene.id)} onChange={e => { const checked = e.currentTarget.checked; setDirectionDraft(current => ({ ...current, selectedIds: checked ? [...current.selectedIds, scene.id] : current.selectedIds.filter(id => id !== scene.id) })); setShowDirectionPreview(false); }} /> Scene {index + 1} <span className="small">{seconds(scene.startMs)}–{seconds(scene.endMs)}s</span></label>)}</fieldset>
          <label>Direction for selected scenes<textarea maxLength={1200} value={directionDraft.text} onChange={e => { setDirectionDraft(current => ({ ...current, text: e.target.value })); setShowDirectionPreview(false); }} placeholder="For example: use brighter light" /></label>
          <label>How to apply<select value={directionDraft.mode} onChange={e => { const mode = e.target.value as DirectionMode; setDirectionDraft(current => ({ ...current, mode })); setShowDirectionPreview(false); }}><option value="append">Add to each existing direction</option><option value="replace">Replace each existing direction</option></select></label>
          <button type="button" className="secondary" onClick={() => setShowDirectionPreview(true)}>Preview direction changes</button>
          {showDirectionPreview && (() => { const preview = previewSceneDirections(draft.scenes, directionDraft.selectedIds, directionDraft.text, directionDraft.mode); return <div className="scene-direction-preview" aria-live="polite">{preview.error ? <p>{preview.error}</p> : <><p>Only the directions below will change. Scene timing, references and selected takes stay as they are.</p><ol>{preview.edits.map(edit => <li key={edit.id}><strong>Scene {draft.scenes.findIndex(scene => scene.id === edit.id) + 1}</strong><dl><dt>Before</dt><dd>{edit.before || 'No direction yet'}</dd><dt>After</dt><dd>{edit.after}</dd></dl></li>)}</ol><button type="button" disabled={conflict} onClick={() => { setDraft(current => { if (!current) return current; const next = previewSceneDirections(current.scenes, directionDraft.selectedIds, directionDraft.text, directionDraft.mode); if (next.error) return current; const edits = new Map(next.edits.map(edit => [edit.id, edit.after])); return { ...current, scenes: current.scenes.map(scene => edits.has(scene.id) ? { ...scene, direction: edits.get(scene.id)! } : scene) }; }); setDirectionDraft(emptyDirectionDraft()); setShowDirectionPreview(false); setMessage('Directions applied to your draft. Save the scene plan when ready.'); }}>Apply directions to draft</button></>}</div>; })()}
        </div>
        <div className="scene-direction-editor"><h4>Change references together</h4><p className="small">Choose scenes and a saved still from this studio, or explicitly clear their references. Review each change before applying it to this draft. Takes, timing and directions stay unchanged.</p>
          <fieldset className="scene-direction-selection"><legend>Scenes for reference change</legend>{draft.scenes.map((scene, index) => <label className="song-check" key={scene.id}><input type="checkbox" checked={referenceDraft.selectedIds.includes(scene.id)} onChange={e => { const checked = e.currentTarget.checked; setReferenceDraft(current => ({ ...current, selectedIds: checked ? [...current.selectedIds, scene.id] : current.selectedIds.filter(id => id !== scene.id) })); setShowReferencePreview(false); }} /> Scene {index + 1} <span className="small">{seconds(scene.startMs)}–{seconds(scene.endMs)}s</span></label>)}</fieldset>
          <label>Reference action<select value={referenceDraft.mode} onChange={e => { setReferenceDraft(current => ({ ...current, mode: e.target.value as ReferenceMode, assetId: '' })); setShowReferencePreview(false); }}><option value="set">Use a saved still</option><option value="clear">Clear references</option></select></label>
          {referenceDraft.mode === 'set' && <label>Saved still<select value={referenceDraft.assetId} onChange={e => { setReferenceDraft(current => ({ ...current, assetId: e.target.value })); setShowReferencePreview(false); }}><option value="">Choose a still from this studio</option>{images.map(asset => <option key={asset.id} value={asset.id}>{asset.title}</option>)}</select></label>}
          <div className="row"><button type="button" className="secondary" onClick={() => setShowReferencePreview(true)}>Preview reference changes</button>{changedReference && <button type="button" className="quiet" onClick={() => { setReferenceDraft(emptyReferenceDraft()); setShowReferencePreview(false); }}>Clear reference proposal</button>}</div>
          {showReferencePreview && (() => { const preview = previewSceneReferences(draft.scenes, referenceDraft.selectedIds, referenceDraft.mode, referenceDraft.assetId, images.map(asset => asset.id)); const label = (id: string | null) => id ? images.find(asset => asset.id === id)?.title ?? 'Unavailable still' : 'None'; return <div className="scene-direction-preview" aria-live="polite">{preview.error ? <p>{preview.error}</p> : <><p>Only these scene references will change.</p><ol>{preview.edits.map(edit => <li key={edit.id}><strong>Scene {draft.scenes.findIndex(scene => scene.id === edit.id) + 1}</strong><dl><dt>Before</dt><dd>{label(edit.before)}</dd><dt>After</dt><dd>{label(edit.after)}</dd></dl></li>)}</ol><button type="button" disabled={conflict} onClick={() => { const current = previewSceneReferences(draft.scenes, referenceDraft.selectedIds, referenceDraft.mode, referenceDraft.assetId, images.map(asset => asset.id)); if (current.error) return; const edits = new Map(current.edits.map(edit => [edit.id, edit.after])); setDraft(previous => previous && ({ ...previous, scenes: previous.scenes.map(scene => edits.has(scene.id) ? { ...scene, referenceAssetId: edits.get(scene.id)! } : scene) })); setReferenceDraft(emptyReferenceDraft()); setShowReferencePreview(false); setMessage('References applied to your draft. Save the scene plan when ready.'); }}>Apply references to draft</button></>}</div>; })()}
        </div>
        <div className="song-fit"><h4>Fit scenes to selected takes</h4><p className="small">Preview contiguous source times using each take’s measured length. No clips are trimmed or altered.</p><button type="button" className="secondary" onClick={() => setShowFitPreview(current => !current)} aria-expanded={showFitPreview} aria-controls="take-fit-preview">{showFitPreview ? 'Hide timing preview' : 'Preview take timing'}</button>
          {fit && <div id="take-fit-preview" className="song-fit-preview" aria-live="polite">
            {'detail' in fit ? <p>{fit.detail}</p> : <><p>{fit.status === 'exact' ? 'The selected takes exactly fill this song segment.' : `The takes finish at ${seconds(fit.endMs)}s, ${seconds(fit.differenceMs)}s before the current segment end (${seconds(draft.endMs)}s).`}</p>
              <ol>{fit.scenes.map((scene, index) => <li key={scene.id}>Scene {index + 1}: {seconds(draft.scenes[index].startMs)}–{seconds(draft.scenes[index].endMs)}s → <strong>{seconds(scene.startMs)}–{seconds(scene.endMs)}s</strong> <span className="small">({seconds(scene.durationMs)}s take)</span></li>)}</ol>
              {fit.status === 'captions' ? <p>Saved or unsaved captions extend beyond the proposed end. Adjust and save those captions before shortening the segment.</p> : <><p className="small">{fit.status === 'shorter' ? 'Applying also shortens the selected song segment to the proposed end. The original song and takes stay unchanged.' : 'The song segment stays the same. Your other draft edits stay in place.'} Save the scene plan afterwards.</p><button type="button" disabled={conflict} onClick={() => { setDraft(current => { if (!current) return current; const next = previewTakeFit(current, videos, cues, saved.captions?.cues ?? []); if (next.status !== 'exact' && next.status !== 'shorter') return current; return { ...current, endMs: next.endMs, scenes: current.scenes.map((scene, index) => ({ ...scene, startMs: next.scenes[index].startMs, endMs: next.scenes[index].endMs })) }; }); setShowFitPreview(false); setMessage('Timing applied to your draft. Save the scene plan when ready.'); }}>{fit.status === 'shorter' ? 'Apply timing and shorter segment' : 'Apply timing to draft'}</button></>}
            </>}
          </div>}
        </div>
        <button type="button" disabled={!changedPlan || conflict} onClick={savePlan}>Save scene plan</button></fieldset>
        <div className="song-storyboard"><h4>Prepare the storyboard</h4><p className="small">Choose a saved take for every scene and an in-point within each take. The scene length sets the out-point. Originals stay unchanged. The selected audio segment becomes a soundtrack track: mix it in the storyboard before rendering. Saved captions can be burned into a matching storyboard’s local MP4 or downloaded separately. Saving a storyboard is free and does not render. In-points are kept in this draft and the saved storyboard, not in the song plan.</p>
          <label>Audio role<select value={audioRole} disabled={!canEdit || busy} onChange={event => { setAudioRole(event.target.value as typeof audioRole); setStoryboardId(null); }}><option value="">Choose a role</option><option value="music">Music</option><option value="voice">Narration</option><option value="effect">Sound effect</option></select></label>
          {takeReview.map(({ index, scene, take, sceneMs, startMs }) => <div className="song-take-range" key={scene.id}><strong>Scene {index + 1}: {take?.title ?? 'Choose a take above'}</strong>{take?.durationMs && <><TakeRangePreview key={take.id} take={take} index={index} startMs={startMs} endMs={startMs + sceneMs} valid={Number.isSafeInteger(startMs) && startMs >= 0 && take.durationMs <= 16000 && startMs + sceneMs <= take.durationMs}/><TimeField disabled={!canEdit || busy || conflict} label={`In point for scene ${index+1}`} value={startMs} onCommit={n => { changeScene(index,{inPointMs:n}); setTrimConsent(false); setStoryboardId(null); }}/><p className="small">{Number.isSafeInteger(startMs) && startMs >= 0 && startMs + sceneMs <= take.durationMs ? `Keep ${seconds(startMs)}–${seconds(startMs + sceneMs)}s of ${seconds(take.durationMs)}s.` : `Choose an in-point from 0 to ${seconds(Math.max(0, take.durationMs - sceneMs))}s.`}</p></>}</div>)}
          {invalidTakes && <p className="notice">Every scene needs a selected take of at most 16 seconds and a valid in-point that leaves enough footage for the scene.</p>}
          {trimmedTakes.length > 0 && <label className="song-check"><input type="checkbox" checked={trimConsent} onChange={event => setTrimConsent(event.target.checked)} /> I want to use the selected portions in the storyboard.</label>}
          <p id="song-storyboard-readiness" className="small" role="status">
            {takeReview.length - unreadyTakeCount} of {takeReview.length} scenes ready.{nextStoryboardStep}
          </p>
          <button type="button" className="secondary" aria-describedby="song-storyboard-readiness" disabled={!canEdit || busy || conflict || changedPlan || changedReference || invalidTakes || !audioRole || (trimmedTakes.length > 0 && !trimConsent)} onClick={() => void run(async () => { const sceneStarts = takeReview.map(({ scene, startMs }) => ({ sceneId: scene.id, startMs })); const result = await request(`${base}/${saved.id}/storyboard`, 'POST', { expectedRevision: saved.revision, audioRole, ...(trimmedTakes.length ? { allowTrim: true } : {}), ...(sceneStarts.some(item => item.startMs !== 0) ? { sceneStarts } : {}) }); onStoryboard(result.composition); setStoryboardId(result.composition.id); setTrimConsent(false); setMessage(result.created ? 'Storyboard saved. Open it below and mix the soundtrack before rendering.' : 'This selection already has a storyboard. Open it below.'); })}>Make storyboard from saved plan</button>{changedPlan && <p className="small">Save scene changes first.</p>}{changedReference && <p className="small">Apply or clear the reference proposal first.</p>}{storyboardId && <button type="button" className="quiet" data-action="compose-load" data-id={storyboardId}>Open storyboard</button>}</div>
        <div id="song-captions-editor" className="song-captions"><h4 id="song-captions-heading" tabIndex={-1}>Captions</h4><p className="small">Enter your own words and timings. Download saved captions as SRT, WebVTT or LRC, or burn them into a local MP4 from a matching saved storyboard. LRC keeps line-start timestamps only; downloads are timed from the start of this segment.</p>{planSong ? <><audio key={`${saved.id}:${planSong.id}:${planSong.file}`} ref={captionAudio} controls preload="metadata" src={planSong.file} aria-label={`Listen to plan song ${planSong.title}`} onError={() => setCaptionAudioError('Could not load the plan song.')} /><p className="small">Listen or seek, then capture a caption start or end from the song position. Playback timing is approximate. Review and apply the captured value to your draft, then save captions.</p>{captionAudioError && <p role="status" className="small">{captionAudioError}</p>}</> : <p className="small">The plan song is unavailable; captions can still be edited.</p>}<CaptionImport key={`${saved.id}:${saved.revision}`} planId={saved.id} revision={saved.revision} startMs={saved.startMs} endMs={saved.endMs} cues={cues} canEdit={canEdit && !busy && !conflict} onReplace={(target,imported)=>{const current=latest.current;const song=current.saved;if(!song || JSON.stringify({planId:song.id,revision:song.revision,startMs:song.startMs,endMs:song.endMs,cues:current.cues})!==target)return false;setCues(previous=>JSON.stringify(previous)===JSON.stringify(current.cues)?imported:previous);setCaptionRights(false);setMessage('Captions added to your draft. Check timing and permission, then save captions.');return true;}} /><fieldset disabled={!canEdit || busy}><details><summary>Shift all caption timings</summary><p className="small">Move every draft caption earlier or later by the same amount. Text, speakers, durations and gaps stay the same; the shift must fit the saved song segment.</p><label>Shift in seconds <span className="small">use a minus sign to move earlier</span><input type="number" step="0.001" value={captionOffset} onChange={e => { setCaptionOffset(e.target.value); setShowCaptionShift(false); }} /></label><button type="button" className="secondary" onClick={() => setShowCaptionShift(true)}>Preview shift</button>{showCaptionShift && (shiftedCaptions ? <div><p className="small">Review the source-song times below. Applying changes the draft only; save captions when ready.</p><ol>{shiftedCaptions.map((cue, i) => <li key={cue.id}>Caption {i + 1}: {seconds(cues[i].startMs)}–{seconds(cues[i].endMs)}s → {seconds(cue.startMs)}–{seconds(cue.endMs)}s</li>)}</ol><button type="button" disabled={conflict} onClick={() => { setCues(current => shiftCaptionTimes(current, captionOffset, saved.startMs, saved.endMs) ?? current); setShowCaptionShift(false); setMessage('Caption timing shifted in your draft. Save captions when ready.'); }}>Apply shift to draft</button></div> : <p role="status" className="small">Enter a non-zero shift of up to three decimal places that keeps every caption inside the saved song segment.</p>)}</details><ol className="song-scenes">{cues.map((cue, index) => <li key={cue.id}><strong>Caption {index + 1}</strong>{planSong && <button type="button" className="secondary" aria-label={`Listen to caption ${index + 1}`} disabled={!canListenToCue(cue)} onClick={() => void listenFromCue(cue)}>Listen to caption</button>}<div className="song-plan-times"><TimeField label="Start" value={cue.startMs} onCommit={n => changeCue(index, { startMs: n })}/><TimeField label="End" value={cue.endMs} onCommit={n => changeCue(index, { endMs: n })}/></div>{planSong && <div>{captureError?.cueId === cue.id && <p role="status" className="small">{captureError.message}</p>}<button type="button" className="secondary" aria-label={`Capture song position for caption ${index + 1} start`} onClick={() => capturePlayhead(cue, 'startMs')}>Capture start</button> <button type="button" className="secondary" aria-label={`Capture song position for caption ${index + 1} end`} onClick={() => capturePlayhead(cue, 'endMs')}>Capture end</button>{playheadCapture?.cue.id === cue.id && playheadCapture.planId === saved.id && playheadCapture.revision === saved.revision && playheadCapture.songFile === planSong.file && JSON.stringify(playheadCapture.cue) === JSON.stringify(cue) && <p>Use {seconds(playheadCapture.value)}s for the {playheadCapture.edge === 'startMs' ? 'start' : 'end'}? <button type="button" className="secondary" disabled={conflict} onClick={applyPlayhead}>Apply to draft</button> <button type="button" className="quiet" onClick={() => setPlayheadCapture(null)}>Cancel</button></p>}</div>}<label>Words<input required maxLength={300} value={cue.text} onChange={e => changeCue(index, { text: e.target.value })}/></label><label>Speaker <span className="small">optional</span><input maxLength={80} value={cue.speaker} onChange={e => changeCue(index, { speaker: e.target.value })}/></label><button type="button" className="secondary" aria-label={`Split caption ${index + 1}`} disabled={cues.length >= 100 || !splitCaption(cue, `${cue.id}_preview`)} onClick={() => { const parts = splitCaption(cue, `cue_${crypto.randomUUID().replaceAll('-', '')}`); if (parts) setCues(current => current.flatMap((item, i) => i === index ? parts : [item])); }}>Split caption</button><button type="button" className="secondary" aria-label={`Join caption ${index + 1} with next`} disabled={!joinCaptions(cue, cues[index + 1])} onClick={() => setCues(current => { const joined = joinCaptions(current[index], current[index + 1]); return joined ? current.flatMap((item, i) => i === index ? [joined] : i === index + 1 ? [] : [item]) : current; })}>Join with next</button><button type="button" className="quiet" onClick={() => setCues(current => current.filter((_, i) => i !== index))}>Remove caption</button></li>)}</ol><button type="button" className="secondary" disabled={cues.length >= 100} onClick={() => { const slot = captionSlot ?? { startMs: draft.startMs, endMs: Math.min(draft.startMs + 2000, draft.endMs) }; setCues(current => [...current, { id: `cue_${crypto.randomUUID().replaceAll('-', '')}`, ...slot, text: '', speaker: '' }]); }}>Add caption</button>{!captionSlot && cues.length < 100 && <p className="small">No free time remains. A new caption will overlap; adjust the timing if needed.</p>}<p className="small">New captions use an open time window as a starting point. Split divides words and time roughly in half; adjust both to match the audio. Splitting needs at least two words, two milliseconds and room for another caption. Join works for adjacent captions with matching speakers and no gap or overlap; it keeps their combined time.</p><label className="song-check"><input type="checkbox" checked={captionRights} onChange={e => setCaptionRights(e.target.checked)} /> I own these words or have permission to use them.</label><button type="button" disabled={!captionRights || !changedCues || conflict || Boolean(captionProblem)} onClick={() => void run(async () => { const result = await request(`${base}/${saved.id}/captions`, 'PATCH', { expectedRevision: saved.revision, rightsConfirmed: captionRights, cues }); savedCaptions(result.plan); setMessage('Captions saved.'); })}>Save captions</button>{captionProblem && <p role="status" className="small">{captionProblem}</p>}</fieldset>
        {(changedPlan || changedCues || changedDirection || changedReference) && <button type="button" className="quiet" onClick={() => { if (window.confirm('Discard unsaved edits to this plan?')) open(saved); }}>Discard unsaved edits</button>}
        {Boolean(saved.captions?.cues.length) && <p className="song-downloads">Download saved captions: <a href={`${base}/${saved.id}/captions?format=srt&download=1`}>SRT</a> · <a href={`${base}/${saved.id}/captions?format=vtt&download=1`}>WebVTT</a> · <a href={`${base}/${saved.id}/captions?format=lrc&download=1`}>LRC</a>{changedCues && <span className="small"> (downloads do not include unsaved edits)</span>}</p>}</div>
      </div>}
    </>}
  </section>;
}
