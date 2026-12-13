import { directorHandoff, currentDirectorHandoff } from './director-handoff.ts';
import { directorIdentity } from './director-identity';
import { ShotDoctor } from './shot-doctor';
import { useEffect, useRef, useState } from 'react';
import type { MediaAssetV1 } from './contracts';
import './scene-proposal-review.css';

// Three different ways to change a saved song plan live here, and each says what
// it costs and whether anything is saved:
//   1. the Studio Director (one bounded model request, proposes only),
//   2. a connected agent (a private brief built in this browser, then a typed
//      proposal pasted back),
//   3. the manual editor further down the plan.
// Nothing in this component saves a plan. Applying writes to the draft only.
// The Director's visible identity is installation configuration, never a
// hard-coded character; see director-identity.ts.

type Change = { sceneId: string; before: { direction: string; referenceAssetId: string | null }; after: { direction: string; referenceAssetId: string | null } };
type Review = {
  proposal: { projectId: string; planId: string; expectedRevision: number; changes: Change[] };
  reviewDigest: string;
  revision?: { id: string; revision: number; updatedAt: number; digest: string };
  director?: { model: string };
};
type SavedPlan = { id: string; revision: number; revisionDigest?: string; scenes: { id: string; direction: string; referenceAssetId: string | null; selectedTakeId: string | null; startMs: number; endMs: number }[] };
type Origin = 'director' | 'agent';

// Unsaved text is bounded and local: at most four plans, least recently used
// first out, in one sessionStorage record for this tab. A panel remount, plan
// switch or reload restores it. It is never written to the server; the pasted
// proposal is compared only on an explicit preview.
const DRAFT_STORAGE_KEY = 'studio.director.drafts.v1';
const DRAFT_PLAN_LIMIT = 4;
type PlanDraft = { proposal: string; intent: string; touchedAt: number };
const planDrafts = new Map<string, PlanDraft>();
let planDraftsLoaded = false;

function draftStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function draftText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

function persistPlanDrafts() {
  const storage = draftStorage();
  if (!storage) return;
  try {
    const entries = [...planDrafts.entries()]
      .sort((left, right) => right[1].touchedAt - left[1].touchedAt)
      .slice(0, DRAFT_PLAN_LIMIT);
    planDrafts.clear();
    for (const [key, value] of [...entries].reverse()) planDrafts.set(key, value);
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, entries: Object.fromEntries(entries) }));
  } catch {
    // A private mode or full quota must not break the editor; memory still works.
  }
}

function loadPlanDrafts() {
  if (planDraftsLoaded) return;
  planDraftsLoaded = true;
  const storage = draftStorage();
  if (!storage) return;
  try {
    const parsed = JSON.parse(storage.getItem(DRAFT_STORAGE_KEY) ?? 'null');
    const entries = parsed && typeof parsed === 'object' && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object'
      ? parsed.entries as Record<string, Partial<PlanDraft>>
      : {};
    const loaded: [string, PlanDraft][] = [];
    for (const [key, entry] of Object.entries(entries)) {
      if (!entry || typeof entry !== 'object') continue;
      const proposal = draftText(entry.proposal, 16384);
      const intent = draftText(entry.intent, 1200);
      if (!proposal && !intent) continue;
      const touchedAt = typeof entry.touchedAt === 'number' && Number.isFinite(entry.touchedAt) ? entry.touchedAt : 0;
      loaded.push([key, { proposal, intent, touchedAt }]);
    }
    loaded.sort((left, right) => left[1].touchedAt - right[1].touchedAt);
    for (const [key, value] of loaded.slice(-DRAFT_PLAN_LIMIT)) planDrafts.set(key, value);
    if (loaded.length > DRAFT_PLAN_LIMIT) persistPlanDrafts();
  } catch {
    planDrafts.clear();
  }
}

function readPlanDraft(key: string) {
  loadPlanDrafts();
  const value = planDrafts.get(key);
  if (!value) return { proposal: '', intent: '' };
  planDrafts.delete(key);
  planDrafts.set(key, { ...value, touchedAt: Date.now() });
  persistPlanDrafts();
  return { proposal: value.proposal, intent: value.intent };
}

function writePlanDraft(key: string, patch: Partial<Pick<PlanDraft, 'proposal' | 'intent'>>) {
  loadPlanDrafts();
  const current = planDrafts.get(key) ?? { proposal: '', intent: '', touchedAt: 0 };
  const next = { ...current, ...patch, touchedAt: Date.now() };
  planDrafts.delete(key);
  if (next.proposal || next.intent) planDrafts.set(key, next);
  while (planDrafts.size > DRAFT_PLAN_LIMIT) {
    const oldest = planDrafts.keys().next().value;
    if (oldest === undefined) break;
    planDrafts.delete(oldest);
  }
  persistPlanDrafts();
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Choose a reviewed scene-direction proposal from the Director or an agent. No model runs without an explicit ask, and nothing is saved here. */
export function SceneProposalReview({ projectId, plan, images, assets, changed, canEdit, onApply }: { projectId: string; plan: SavedPlan; assets: MediaAssetV1[]; images: { id: string; title: string }[]; changed: boolean; canEdit: boolean; onApply: (review: Review, acceptSceneIds: string[]) => boolean }) {
  const referenceName = (id: string | null) => id ? (images.find(image => image.id === id)?.title || `Unavailable reference (${id})`) : 'none';
  const key = `${projectId}:${plan.id}`;
  const [source, setSource] = useState(() => readPlanDraft(key).proposal);
  const [review, setReview] = useState<Review | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewInfo, setPreviewInfo] = useState('');
  const [applyError, setApplyError] = useState('');
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState<string[]>([]);
  const [receipt, setReceipt] = useState<{ kept: number; total: number } | null>(null);
  const [intent, setIntent] = useState(() => readPlanDraft(key).intent);
  const [selected, setSelected] = useState<string[]>(() => plan.scenes.slice(0, 1).map(scene => scene.id));
  const [activeSceneId, setActiveSceneId] = useState(plan.scenes[0]?.id);
  const [lastRequest, setLastRequest] = useState('');
  const activeIndex = plan.scenes.findIndex(scene => scene.id === activeSceneId);
  const activeScene = plan.scenes[activeIndex];
  const sceneTake = assets.find(asset => asset.id === activeScene?.selectedTakeId && asset.kind === 'video');
  const sceneStill = assets.find(asset => asset.id === activeScene?.referenceAssetId && asset.kind === 'image');
  const sceneLabel = selected.length === 1
    ? `Scene ${plan.scenes.findIndex(scene => scene.id === selected[0]) + 1}`
    : `${selected.length} scenes`;
  const [handoff, setHandoff] = useState<{ text: string; fingerprint: string } | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [ask, setAsk] = useState('');
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const [askInfo, setAskInfo] = useState('');
  const handoffFingerprint = JSON.stringify({ projectId, plan, selected, intent });
  const handoffCurrent = currentDirectorHandoff(handoff, handoffFingerprint, changed);
  const previewController = useRef<AbortController | null>(null);
  const askController = useRef<AbortController | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement | null>(null);
  const receiptLine = useRef<HTMLParagraphElement | null>(null);
  const focusReview = useRef(false);
  const focusReceipt = useRef(false);
  useEffect(() => () => { previewController.current?.abort(); askController.current?.abort(); }, []);
  useEffect(() => { if (changed) { setHandoff(null); setCopyStatus(''); } }, [changed]);
  useEffect(() => { if (!source.trim() && !intent.trim()) return; const warn = (event: BeforeUnloadEvent) => event.preventDefault(); window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [source, intent]);
  // A finished ask moves focus to the proposal, and applying moves it to the
  // receipt. While a request is in flight, focus stays on the ask control.
  useEffect(() => { if (review && focusReview.current) { focusReview.current = false; reviewHeading.current?.focus(); } }, [review]);
  useEffect(() => { if (receipt && focusReceipt.current) { focusReceipt.current = false; receiptLine.current?.focus(); } }, [receipt]);

  // The revision the last answer was read from, once the server has confirmed it.
  const readRevision = review?.revision?.revision ?? plan.revision;
  const readDigest = review?.revision?.digest ?? plan.revisionDigest;
  const keptCount = review ? review.proposal.changes.length - declined.length : 0;
  const directorProposal = origin === 'director' ? review : null;

  function selectScenes(ids: string[]) {
    setSelected(ids);
    setHandoff(null);
    setCopyStatus('');
    setAskError('');
    setAskInfo('');
    setReview(null);
    setOrigin(null);
    setLastRequest('');
  }

  async function preview() {
    if (busy || asking || changed) return;
    setPreviewError(''); setPreviewInfo(''); setReview(null); setOrigin(null); setReceipt(null); setAskInfo('');
    let input: unknown, oldDigest: string | undefined;
    try {
      const parsed = JSON.parse(source); const proposal = parsed?.proposal;
      if (proposal) {
        if (proposal.projectId !== projectId || proposal.planId !== plan.id || !Array.isArray(proposal.changes)) throw new Error('This proposal belongs to another plan.');
        input = { expectedRevision: proposal.expectedRevision, changes: proposal.changes.map((item: { sceneId: string; after: { direction: string; referenceAssetId: string | null } }) => ({ sceneId: item.sceneId, direction: item.after.direction, referenceAssetId: item.after.referenceAssetId })) };
        oldDigest = parsed.reviewDigest;
      } else input = parsed;
    } catch (error) { setPreviewError(error instanceof Error ? error.message : 'Paste a valid proposal.'); return; }
    const task = new AbortController(); previewController.current = task; setBusy(true);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/song-plans/${encodeURIComponent(plan.id)}/scene-proposal/preview`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), signal: task.signal });
      const data = await response.json(); if (!response.ok) throw new Error(data.error?.message || 'Could not preview the proposal.');
      if (oldDigest && oldDigest !== data.reviewDigest) throw new Error('The proposal or its references changed. Ask for a fresh preview.');
      setReview(data); setOrigin('agent'); setDeclined([]);
      setPreviewInfo(`${plural(data.proposal.changes.length, 'change')} ready to review below. Nothing has been applied, generated, saved or charged.`);
    } catch (error) { if (!task.signal.aborted) setPreviewError(error instanceof Error ? error.message : 'Could not preview the proposal.'); }
    finally { if (previewController.current === task) { previewController.current = null; setBusy(false); } }
  }

  function apply() {
    if (!review || asking || busy) return;
    setApplyError('');
    const accept = review.proposal.changes.filter(change => !declined.includes(change.sceneId)).map(change => change.sceneId);
    if (!accept.length) { setApplyError('Include at least one reviewed change to apply. Declining every change leaves the plan as it is.'); return; }
    if (changed || review.proposal.expectedRevision !== plan.revision || !onApply(review, accept)) { setApplyError('The plan or draft changed. Review again after saving or discarding your edits.'); return; }
    writePlanDraft(key, { proposal: '' }); setSource(''); setDeclined([]); setApplyError(''); setAskInfo(''); setPreviewInfo('');
    focusReceipt.current = true;
    setReceipt({ kept: accept.length, total: review.proposal.changes.length });
    setReview(null); setOrigin(null);
  }

  async function askDirector() {
    if (!canEdit || asking || busy || changed || !ask.trim() || !selected.length) return;
    const request = ask.trim();
    const previous = directorProposal ? {
      reviewDigest: directorProposal.reviewDigest,
      changes: directorProposal.proposal.changes.map(change => ({ sceneId: change.sceneId, direction: change.after.direction })),
    } : undefined;
    askController.current?.abort();
    const task = new AbortController(); askController.current = task;
    setAsking(true); setAskError(''); setAskInfo(''); setReceipt(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/song-plans/${encodeURIComponent(plan.id)}/director`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedRevision: plan.revision, request, sceneIds: selected, ...(previous ? { previous } : {}) }), signal: task.signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || `Creative direction could not answer (${response.status}).`);
      if (data.proposal?.expectedRevision !== plan.revision) throw new Error('The plan changed while the Director was thinking. Reload before applying anything.');
      focusReview.current = true;
      setReview(data); setOrigin('director'); setDeclined([]); setAsk(''); setLastRequest(request);
      setAskInfo(previous ? 'Revised proposal ready.' : 'Proposal ready.');
    } catch (error) {
      if (!task.signal.aborted && !changed) setAskError(error instanceof Error ? error.message : 'Creative direction could not answer.');
    } finally {
      if (askController.current === task) { askController.current = null; setAsking(false); }
    }
  }

  const proposalView = review && <section className="director-review" aria-labelledby="director-review-title" data-director="review">
      <div className="director-review-head">
        <h4 id="director-review-title" ref={reviewHeading} tabIndex={-1}>Review the proposal</h4>
        <p className="small">
          {origin === 'director' ? `From ${directorIdentity.reference}` : 'Pasted from your connected agent'}
          {origin === 'director' && review.director?.model ? <> · <code>{review.director.model}</code></> : null}
          {' · '}pinned to saved plan revision {review.proposal.expectedRevision}
          {review.revision ? <> · revision identity <code>{review.revision.digest.slice(0, 12)}</code></> : null}
        </p>
      </div>
      <p className="small">Choose the edits to apply. Save the scene plan to keep them.</p>
      <p className="director-status is-review" role="status">Keeping {keptCount} of {plural(review.proposal.changes.length, 'change')}. {declined.length ? `${plural(declined.length, 'declined change')} will keep the saved direction.` : 'Nothing has been applied to your draft yet.'}</p>
      <ol className="director-changes">{review.proposal.changes.map(change => {
        const refused = declined.includes(change.sceneId);
        const position = plan.scenes.findIndex(scene => scene.id === change.sceneId) + 1;
        return <li key={change.sceneId}>
          <label className="song-check"><input type="checkbox" disabled={asking || busy} checked={!refused} onChange={event => {
            const include = event.currentTarget.checked;
            setDeclined(current => include ? current.filter(id => id !== change.sceneId) : [...current, change.sceneId]);
            setApplyError('');
          }} /> Include this change to <strong>Scene {position}</strong></label>
          <p className="small">{refused ? 'Declined — this scene keeps its saved direction.' : 'Kept — applies to your draft only, not saved yet.'}</p>
          <dl><dt>Before</dt><dd>{change.before.direction || 'No direction'} · reference {referenceName(change.before.referenceAssetId)}</dd><dt>After</dt><dd>{change.after.direction || 'No direction'} · reference {referenceName(change.after.referenceAssetId)}</dd></dl>
        </li>;
      })}</ol>
      <div className="row">
        <button type="button" disabled={!canEdit || asking || busy || changed || review.proposal.expectedRevision !== plan.revision || keptCount === 0} onClick={apply}>Apply {keptCount} of {review.proposal.changes.length} {review.proposal.changes.length === 1 ? 'change' : 'changes'} to draft</button>
        {origin === 'director' && <button type="button" className="quiet" disabled={asking} onClick={() => {
          setReview(null); setOrigin(null); setAskInfo(''); setAskError(''); setLastRequest('');
        }}>Discard proposal</button>}
        {!canEdit && <span className="small">This connection can review a proposal; applying needs project edit access.</span>}
      </div>
      {applyError && <p className="director-alert" role="alert">{applyError}</p>}
    </section>;

  return <>
    <div className="director-workspace">
      {activeScene && <section className="director-stage" aria-labelledby="director-stage-title">
        <div className="spread">
          <h4 id="director-stage-title">Scene {activeIndex + 1}</h4>
          <p className="small">{activeScene.startMs / 1000}–{activeScene.endMs / 1000}s</p>
        </div>
        <div className="director-picture">
          {sceneTake ? <video key={sceneTake.id} controls playsInline preload="metadata" src={sceneTake.file} poster={sceneStill?.file} aria-label={`Play the saved take for scene ${activeIndex + 1}`} />
            : sceneStill ? <img src={sceneStill.file} alt={sceneStill.title} />
            : <p>No still or take for this scene yet.</p>}
        </div>
        <div className="spread director-picture-caption">
          <p className="small">{sceneTake ? 'Selected take' : sceneStill ? 'Reference still' : 'Scene preview'}</p>
          <button type="button" className="quiet" onClick={() => document.getElementById(`song-scene-${activeScene.id}`)?.focus()}>Edit scene {activeIndex + 1}</button>
        </div>
        <ol className="director-strip" aria-label="Scenes">
          {plan.scenes.map((scene, index) => {
            const still = assets.find(asset => asset.kind === 'image' && asset.id === scene.referenceAssetId);
            return <li key={scene.id}>
              <button type="button" className="secondary" disabled={asking || busy} aria-pressed={activeSceneId === scene.id} onClick={() => {
                setActiveSceneId(scene.id);
                if (!directorProposal && !ask.trim() && (selected.length !== 1 || selected[0] !== scene.id)) selectScenes([scene.id]);
              }}>
                {still && <img src={still.file} alt="" loading="lazy" />}
                <span>Scene {index + 1}</span>
              </button>
            </li>;
          })}
        </ol>
      </section>}
      <section className="director-panel" aria-labelledby="director-title" data-director="chat">
        <div className="director-head">
          <h4 id="director-title">{directorIdentity.title}</h4>
          <p className="small">Shape the direction for {sceneLabel.toLowerCase()}. Review the edit before applying it.</p>
        </div>
        {lastRequest && directorProposal && <div className="director-message"><strong>You</strong><p>{lastRequest}</p></div>}
        {origin === 'director' && proposalView}
        {askInfo && <p className="director-live" role="status">{askInfo}</p>}
        {canEdit && !review && !ask.trim() && <button type="button" className="secondary" disabled={asking || busy || changed}
          onClick={() => {
            selectScenes(plan.scenes.map(s => s.id));
            setAsk("Make the whole film readable with the sound off. Establish who or what we follow. Give each scene one visible change and connect its last image to the next opening. Show the consequence in the final shot. Keep the treatment, subjects and lyric timing intact.");
            setAskInfo("All scenes selected. Edit the request below before sending it.");
          }}>Plan the whole sequence</button>}
        <form className="director-ask" onSubmit={event => { event.preventDefault(); void askDirector(); }}>
          <label>{directorProposal ? 'Refine this proposal' : 'What should change?'}
            <textarea value={ask} maxLength={1200} disabled={!canEdit || asking || changed} aria-describedby="director-ask-cost"
              placeholder={directorProposal ? 'Keep the framing, but make the light colder.' : 'Hold the wide shot until the light turns.'}
              onChange={event => { setAsk(event.currentTarget.value); setAskError(''); setAskInfo(''); }} />
          </label>
          <div className="spread">
            <span className="small">{sceneLabel} · Revision {readRevision}</span>
            <button type="submit" aria-busy={asking || undefined} disabled={!canEdit || changed || asking || busy || !ask.trim() || !selected.length}>
              {asking ? 'Working…' : directorProposal ? 'Send follow-up' : 'Ask the Director'}
            </button>
          </div>
          <p className="small" id="director-ask-cost">{changed ? 'Save or discard your scene edits before sending another request.' : 'Direction only. No media generation or provider charge.'}</p>
          {asking && <p className="director-status is-asking" role="status"><span className="director-pulse" aria-hidden="true" />{directorProposal ? 'Revising the proposal…' : 'Preparing a proposal…'}</p>}
          {askError && <p className="director-alert" role="alert">{askError}</p>}
        </form>
        {activeScene && !selected.includes(activeScene.id) && !directorProposal && canEdit &&
          <button type="button" className="secondary" disabled={asking || busy} onClick={() => selectScenes([activeScene.id])}>Direct scene {activeIndex + 1}</button>}
        <details className="director-scope">
          <summary>Choose scenes and see what the Director reads</summary>
          <fieldset className="director-scenes" disabled={!canEdit || changed || asking || busy || Boolean(directorProposal)}>
            <legend>Scenes to include</legend>
            <div className="director-scene-list">{plan.scenes.map((scene, index) => <label key={scene.id} className="song-check">
              <input type="checkbox" checked={selected.includes(scene.id)} onChange={event => {
                const ids = event.currentTarget.checked ? [...selected, scene.id] : selected.filter(id => id !== scene.id);
                selectScenes(ids);
              }} /> Scene {index + 1}</label>)}</div>
          </fieldset>
          {directorProposal && <p className="small">Apply or discard this proposal before changing the scene selection.</p>}
          <p className="director-read">The treatment, saved timing, directions, reference and take titles, and overlapping caption text are included. {readDigest && <>Revision <code>{readDigest.slice(0, 12)}</code>.</>}</p>
        </details>
      </section>
    </div>

    <details className="director-agent" aria-labelledby="director-agent-title" data-director="agent" aria-busy={busy ? true : undefined}>
      <summary id="director-agent-title">Use a connected agent</summary>
      <div className="director-agent-head">
        <p className="small">Studio builds a private brief in this browser from the scenes you tick, and you take it to an agent with Studio access. This path is separate from {directorIdentity.reference}: Studio sends no message and charges nothing here; your agent may charge you under its own plan. Nothing is saved until you save the scene plan.</p>
      </div>
      <div className="director-agent-steps">
        <div className="director-step">
          <label>1. What would you like to change?<textarea value={intent} maxLength={1200} disabled={!canEdit || busy} onChange={event => { const value = event.currentTarget.value; setIntent(value); writePlanDraft(key, { intent: value }); setHandoff(null); setCopyStatus(''); }} /></label>
          {intent.trim() && <p className="small director-draft-note" data-director-draft="unsaved"><strong>Unsaved.</strong> Kept in this browser tab only; Studio does not send this text. Prepare the brief when you want to share it.</p>}
          <button type="button" className="secondary" disabled={!canEdit || changed || busy || !intent.trim() || !selected.length} onClick={() => { const text = directorHandoff(projectId, plan, selected, intent); if (text) { setHandoff({ text, fingerprint: handoffFingerprint }); setCopyStatus(''); } }}>Prepare private brief</button>
          {!selected.length && <p className="small">Tick at least one scene above.</p>}
        </div>
        <div className="director-step">
          {handoffCurrent
            ? <><label>2. Private brief — review before sharing<textarea readOnly value={handoffCurrent} rows={8} onFocus={event => event.currentTarget.select()} /></label><button type="button" className="secondary" onClick={() => { if (!navigator.clipboard) { setCopyStatus('Select the brief above and copy it manually.'); return; } void navigator.clipboard.writeText(handoffCurrent).then(() => setCopyStatus('Copied. Paste it into your connected agent.'), () => setCopyStatus('Copy failed. Select the brief above and copy it manually.')); }}>Copy brief</button>{copyStatus && <p className="small" role="status">{copyStatus}</p>}</>
            : <><p className="director-step-title">2. Private brief</p><p className="small">The brief appears here after you prepare it. It stays in this browser and includes the ticked saved directions and reference ids, which may be private. Share it only with an agent you trust.</p></>}
        </div>
        <div className="director-step">
          <label>3. Paste the agent's typed proposal<textarea value={source} disabled={busy} maxLength={16384} placeholder="Paste the proposal JSON your agent returned." onChange={event => { const value = event.currentTarget.value; writePlanDraft(key, { proposal: value }); setSource(value); setReview(null); setOrigin(null); setPreviewError(''); setPreviewInfo(''); }} /></label>
          {source.trim() && <p className="small director-draft-note" data-director-draft="unsaved"><strong>Unsaved.</strong> Kept in this browser tab only; it is sent only when you preview the proposal.</p>}
          <button type="button" className="secondary" aria-busy={busy ? true : undefined} disabled={asking || changed || !source.trim()} onClick={() => void preview()}>{busy ? 'Previewing…' : 'Preview proposal'}</button>
          <p className={previewInfo ? 'director-status is-proposed' : 'small'} role="status">{previewInfo || 'Preview compares the proposal with this saved plan. A review appears below; applying changes your draft only.'}</p>
          {changed && <p className="small">Save or discard your scene-plan edits before previewing a proposal.</p>}
          {previewError && <p className="director-alert" role="alert">{previewError}</p>}
        </div>
      </div>
    </details>
    {origin === 'agent' && proposalView}

    {receipt && <p className="director-receipt" data-director="applied" role="status" ref={receiptLine} tabIndex={-1}><strong>Applied to this draft — not saved.</strong> {receipt.kept} of {receipt.total} reviewed {receipt.total === 1 ? 'change is' : 'changes are'} in the draft now. Save the scene plan to keep {receipt.total === 1 ? 'it' : 'them'}. Nothing was generated or charged.</p>}

    <ShotDoctor projectId={projectId} plan={plan} />
  </>;
}
