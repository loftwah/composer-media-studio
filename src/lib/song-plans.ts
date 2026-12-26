// MIT. Durable, project-scoped editorial planning; no provider calls or spend.
import { readShot } from './shot-fields.ts';
import type { Shot } from './shot-direction.ts';
import { maxSongCaptions, readSongCaptionFields } from './song-caption-fields.ts';
import { HttpError, id, now, safeJson, sha256Hex, text } from './util.mjs';
import { readSongPlanPack, type PortableSongPlan } from './song-plan-pack.ts';

// Narrow structural seams for the D1 binding and the saved rows: only the
// members this module calls and the columns it reads are described. No
// Cloudflare types are imported and every annotation here is erased at runtime.
interface SongPlanStatement {
  bind(...values: unknown[]): SongPlanStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface SongPlanEnv {
  DB: { prepare(query: string): SongPlanStatement };
}
export interface SongPlanProject { id: string }
export interface SongAssetRow {
  kind: string;
  sha256: string;
  duration_ms: number | null;
  id: string;
}
export interface SongPlanRow {
  id: string;
  project_id: string;
  song_asset_id: string;
  song_sha256: string;
  spec_json: string;
  revision: number;
  created_at: number;
  updated_at: number;
}
export interface ReviewedReference {
  id: string;
  sha256: string | null;
}
export interface SubjectOrigin {
  subjectId: string;
  revision: number;
  name: string;
}
export type SongAspect = '16:9' | '9:16' | '1:1';
export interface SongPlanScene {
  shot?: Shot | null;
  id: string;
  startMs: number;
  endMs: number;
  direction: string;
  referenceAssetId: string | null;
  selectedTakeId: string | null;
  inPointMs?: number;
  takeNotes?: { assetId: string; note: string }[];
  subjectOrigin?: SubjectOrigin;
}
export interface CaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string;
}
export interface Captions {
  source: 'owner_supplied';
  rightsConfirmed: true;
  cues: CaptionCue[];
}
export interface SongPlanSpec {
  look?: string;
  title: string;
  treatment: string;
  aspect: SongAspect;
  startMs: number;
  endMs: number;
  rightsConfirmed: true;
  scenes: SongPlanScene[];
  /** Absent until captions are first saved. */
  captions?: Captions | null;
}
export interface SongPlanView extends SongPlanSpec {
  id: string;
  projectId: string;
  songAssetId: string;
  songSha256: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
}
export interface SongPlanRevisionView extends SongPlanView {
  revisionDigest: string;
}
/** The plan fields a create or replace request may carry, after validation. */
export interface SongPlanDraft {
  look?: string;
  title: string;
  treatment?: string | null;
  aspect: SongAspect;
  startMs: number;
  endMs: number;
  scenes: SongPlanScene[];
}
export interface CreateSongPlanInput extends SongPlanDraft {
  rightsConfirmed?: boolean;
  songAssetId: string;
  sceneCount: number;
}
export interface UpdateSongPlanInput extends SongPlanDraft {
  expectedRevision: number;
}
export interface ImportSongPlanInput {
  confirm: boolean;
  songRightsConfirmed: boolean;
  lyricsRightsConfirmed?: boolean;
  songAssetId: string;
  pack: unknown;
}
export interface CaptionCueInput {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string | null;
}
export interface CaptionDraft {
  source: string;
  rightsConfirmed: unknown;
  cues: CaptionCueInput[];
}
export interface CaptionSaveInput {
  expectedRevision: number;
  rightsConfirmed?: boolean;
  cues: CaptionCueInput[];
}

const fail: (message: string) => never = (message) => { throw new HttpError(400, message, 'invalid_song_plan'); };
const integer = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value)) fail(`${label} must be an integer number of milliseconds`);
  return value as number;
};
async function asset(env: SongPlanEnv, project: SongPlanProject, assetId: string, kind: string): Promise<SongAssetRow> {
  const row = await env.DB.prepare('SELECT * FROM assets WHERE id=?1 AND project_id=?2 AND deleted_at IS NULL').bind(assetId, project.id).first<SongAssetRow>();
  if (!row || row.kind !== kind) fail(`Choose a saved ${kind} asset from this project`);
  return row;
}
export function viewSongPlan(row: SongPlanRow): SongPlanView {
  return { id: row.id, projectId: row.project_id, songAssetId: row.song_asset_id, songSha256: row.song_sha256, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at, ...(safeJson(row.spec_json, {}) as SongPlanSpec) };
}
/** A revision identity that binds the integer revision to the exact saved
 * spec, so the workbench, the Director and MCP can prove they read the same
 * bytes rather than merely the same revision number. */
export async function songPlanRevisionDigest(row: SongPlanRow, spec: unknown = safeJson(row.spec_json, {})): Promise<string> {
  const identity = JSON.stringify({ format: 'media-studio.song-plan-revision/v1', planId: row.id, revision: row.revision, spec });
  return sha256Hex(new TextEncoder().encode(identity));
}
/** The async view carries the revision digest; `viewSongPlan` stays sync for
 * callers that only need the saved fields. */
export async function songPlanView(row: SongPlanRow): Promise<SongPlanRevisionView> {
  return { ...viewSongPlan(row), revisionDigest: await songPlanRevisionDigest(row) };
}
async function validateSpec(env: SongPlanEnv, project: SongPlanProject, song: SongAssetRow, input: SongPlanDraft, previousScenes: readonly SongPlanScene[] = [], newOrigins: SubjectOrigin[] = []): Promise<SongPlanSpec> {
  const startMs = integer(input.startMs, 'Start');
  const endMs = integer(input.endMs, 'End');
  if (startMs < 0 || endMs > (song.duration_ms as number) || endMs - startMs > 60000 || endMs - startMs < 2000) fail('Choose a 2–60 second segment within the saved song');
  const title = text(input.title, 80, 'Plan title');
  const treatment = text(input.treatment ?? '', 1200, 'Treatment', { required: false });
  const aspect = input.aspect;
  if (!['16:9', '9:16', '1:1'].includes(aspect)) fail('Choose a supported aspect ratio');
  if (!Array.isArray(input.scenes) || input.scenes.length < 2 || input.scenes.length > 6) fail('A plan needs two to six scenes');
  let cursor = startMs;
  const seen = new Set<string>();
  const scenes: SongPlanScene[] = [];
  for (const entry of input.scenes) {
    if (!entry || typeof entry !== 'object' || !/^[a-z0-9_]{4,80}$/.test(entry.id ?? '') || seen.has(entry.id)) fail('Each scene needs a unique stable ID');
    seen.add(entry.id);
    const from = integer(entry.startMs, 'Scene start');
    const to = integer(entry.endMs, 'Scene end');
    if (from !== cursor || to <= from || to > endMs) fail('Scenes must cover the segment in order without gaps or overlaps');
    const direction = text(entry.direction ?? '', 1200, 'Scene direction', { required: false });
    const referenceAssetId = entry.referenceAssetId || null;
    const selectedTakeId = entry.selectedTakeId || null;
    if (referenceAssetId) await asset(env, project, referenceAssetId, 'image');
    const take = selectedTakeId ? await asset(env, project, selectedTakeId, 'video') : null;
    const prior = previousScenes.find(scene => scene.id === entry.id);
    const raw = Object.hasOwn(entry, 'shot') ? entry.shot : prior?.shot;
    const shot = raw == null ? undefined : readShot(raw);
    if (raw != null && !shot) fail('Check the shot details and planning references');
    const inPointMs = Object.hasOwn(entry, 'inPointMs') ? integer(entry.inPointMs, 'Take in-point')
      : prior?.selectedTakeId === selectedTakeId ? prior.inPointMs ?? 0 : 0;
    if (inPointMs < 0 || (inPointMs && (!take?.duration_ms || inPointMs + to - from > take.duration_ms)))
      fail('Choose an in-point that leaves enough footage for the scene');
    // An older editor can change timing without discarding the shortlist.
    const notes = Object.hasOwn(entry, 'takeNotes') ? entry.takeNotes : prior?.takeNotes ?? [];
    if (!Array.isArray(notes) || notes.length > 6) fail('Keep up to six takes per scene');
    const takeNotes: NonNullable<SongPlanScene['takeNotes']> = [];
    for (const item of notes) {
      if (!item || typeof item.assetId !== 'string' || !/^[a-z0-9_]{1,80}$/.test(item.assetId)
        || typeof item.note !== 'string' || item.note.length > 240 || takeNotes.some(t => t.assetId === item.assetId))
        fail('Choose distinct takes with notes up to 240 characters');
      if (item.assetId !== selectedTakeId) await asset(env, project, item.assetId, 'video');
      takeNotes.push({ assetId: item.assetId, note: item.note });
    }
    const previous = prior?.subjectOrigin ?? null;
    const requested = Object.hasOwn(entry, 'subjectOrigin') ? entry.subjectOrigin : previous;
    let subjectOrigin: SubjectOrigin | null = null;
    if (requested !== null && requested !== undefined) {
      if (!requested || typeof requested !== 'object' || Array.isArray(requested) || Object.keys(requested).some(key => !['subjectId','revision','name'].includes(key)) || !/^sub_[a-z0-9_]{1,80}$/.test(requested.subjectId ?? '') || !Number.isSafeInteger(requested.revision) || requested.revision < 1) fail('Choose a valid subject version');
      if (previous && requested.subjectId === previous.subjectId && requested.revision === previous.revision) subjectOrigin = previous;
      else {
        const source = await env.DB.prepare(`SELECT s.spec_json FROM subject_versions s JOIN assets a ON a.id=s.reference_asset_id AND a.project_id=s.project_id AND a.kind='image' AND a.deleted_at IS NULL AND a.sha256=s.reference_sha256 WHERE s.subject_id=?1 AND s.project_id=?2 AND s.revision=?3`).bind(requested.subjectId,project.id,requested.revision).first<{ spec_json: string }>();
        if (!source) fail('Choose an available subject version from this project');
        const name = (safeJson(source.spec_json, {}) as { name?: unknown }).name;
        if (typeof name !== 'string' || !name) fail('The subject version is invalid');
        subjectOrigin = { subjectId: requested.subjectId, revision: requested.revision, name };
        newOrigins.push(subjectOrigin);
      }
    }
    scenes.push({ ...(shot ? {shot} : {}), id: entry.id, startMs: from, endMs: to, direction, referenceAssetId, selectedTakeId, ...(inPointMs ? {inPointMs} : {}), ...(takeNotes.length ? {takeNotes} : {}), ...(subjectOrigin ? {subjectOrigin} : {}) });
    cursor = to;
  }
  if (cursor !== endMs) fail('Scenes must cover the whole chosen segment');
  const look = text(input.look ?? '', 240, 'Shared look', {required:false});
  const refs = scenes.flatMap(scene => scene.shot?.planning ?? []);
  if (refs.length) {
    const {results}=await env.DB.prepare("SELECT id,sha256 FROM assets WHERE project_id=?1 AND kind='image' AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?2))")
      .bind(project.id, JSON.stringify(refs.map(r=>r.assetId))).all<{id:string;sha256:string}>();
    const available=new Map(results.map(r=>[r.id,r.sha256]));
    if (refs.some(ref=>available.get(ref.assetId)!==ref.sha256))
      throw new HttpError(409,'A planning image is missing or has changed. Choose an available project image.','reference_changed');
  }
  return { title, treatment, ...(look?{look}:{}), aspect, startMs, endMs, rightsConfirmed: true, scenes };
}
export async function createSongPlan(env: SongPlanEnv, project: SongPlanProject, input: CreateSongPlanInput): Promise<SongPlanRevisionView> {
  if (input.rightsConfirmed !== true) fail('Confirm you own the song or have permission to use it');
  const song = await asset(env, project, input.songAssetId, 'audio');
  if (!Number.isSafeInteger(song.duration_ms) || (song.duration_ms as number) <= 0 || !song.sha256) fail('The song needs a measured duration and fingerprint');
  const startMs = integer(input.startMs, 'Start');
  const endMs = integer(input.endMs, 'End');
  const count = input.sceneCount;
  if (!Number.isInteger(count) || count < 2 || count > 6) fail('Choose two to six suggested scenes');
  const scenes = Array.from({ length: count }, (_, i) => ({ id: id('scn'), startMs: startMs + Math.round((endMs-startMs)*i/count), endMs: startMs + Math.round((endMs-startMs)*(i+1)/count), direction: '', referenceAssetId: null, selectedTakeId: null }));
  const spec = await validateSpec(env, project, song, { ...input, scenes });
  const timestamp = now(), planId = id('plan');
  await env.DB.prepare('INSERT INTO song_plans(id,project_id,song_asset_id,song_sha256,spec_json,revision,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,1,?6,?6)').bind(planId, project.id, song.id, song.sha256, JSON.stringify(spec), timestamp).run();
  return songPlanView({ id: planId, project_id: project.id, song_asset_id: song.id, song_sha256: song.sha256, spec_json: JSON.stringify(spec), revision: 1, created_at: timestamp, updated_at: timestamp });
}
// A new private plan is inserted only if the explicitly selected matching song is still live.
export async function importSongPlan(env: SongPlanEnv, project: SongPlanProject, input: ImportSongPlanInput): Promise<SongPlanRevisionView> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key=>!['confirm','songRightsConfirmed','lyricsRightsConfirmed','songAssetId','pack'].includes(key)) || typeof input.songAssetId !== 'string' || !/^asset_[a-z0-9_]{1,80}$/.test(input.songAssetId) || input.confirm !== true || input.songRightsConfirmed !== true) fail('Review the plan and confirm permission to use the selected song');
  let pack: PortableSongPlan; try { pack = readSongPlanPack(input.pack); } catch { fail('This is not a supported portable song plan'); }
  if (pack.plan.captions.length && input.lyricsRightsConfirmed !== true) fail('Confirm permission to use the supplied captions');
  const song = await asset(env, project, input.songAssetId, 'audio');
  if (!song.sha256 || song.sha256.toLowerCase() !== pack.songSha256.toLowerCase()) fail('Choose the same saved song as the portable plan');
  if (!Number.isSafeInteger(song.duration_ms) || (song.duration_ms as number) < pack.plan.endMs) fail('The chosen song is too short for this plan');
  const scenes=pack.plan.scenes.map(s=>({id:id('scn'),startMs:s.startMs,endMs:s.endMs,direction:s.direction,referenceAssetId:null,selectedTakeId:null}));
  const spec=await validateSpec(env,project,song,{...pack.plan,scenes});
  if(pack.plan.captions.length) { const prefix=id('cue'); spec.captions=validateCaptions({source:'owner_supplied',rightsConfirmed:true,cues:pack.plan.captions.map((c,i)=>({...c,id:`${prefix}_${String(i).padStart(3,'0')}`}))},spec.startMs,spec.endMs); }
  const stamp=now(),planId=id('plan');
  const saved=await env.DB.prepare(`INSERT INTO song_plans(id,project_id,song_asset_id,song_sha256,spec_json,revision,created_at,updated_at)
    SELECT ?1,?2,?3,?4,?5,1,?6,?6 WHERE EXISTS (SELECT 1 FROM assets WHERE id=?3 AND project_id=?2 AND kind='audio' AND deleted_at IS NULL AND sha256=?4 AND duration_ms=?7) RETURNING *`).bind(planId,project.id,song.id,song.sha256,JSON.stringify(spec),stamp,song.duration_ms).first<SongPlanRow>();
  if(!saved) throw new HttpError(409,'The selected song changed. Review the import again.','song_changed');
  return songPlanView(saved);
}
// Save an alternate edit without touching the source, its review rooms or outputs.
export async function alternateSongPlan(env: SongPlanEnv, project: SongPlanProject, sourceId: string, input: UpdateSongPlanInput): Promise<SongPlanRevisionView> {
  const source = await env.DB.prepare('SELECT * FROM song_plans WHERE project_id=?1 AND id=?2').bind(project.id, sourceId).first<SongPlanRow>();
  if (!source) throw new HttpError(404, 'Song plan not found', 'not_found');
  if (!input || input.expectedRevision !== source.revision) throw new HttpError(409, 'The source changed. Reload before making another cut.', 'revision_conflict');
  const song = await asset(env, project, source.song_asset_id, 'audio');
  const previous = safeJson(source.spec_json, {}) as SongPlanSpec;
  const spec = await validateSpec(env, project, song, {look:previous.look,...input}, previous.scenes);
  if (!previous.rightsConfirmed || song.sha256 !== source.song_sha256 || spec.startMs < previous.startMs || spec.endMs > previous.endMs)
    fail('Keep the alternate within the original song segment');
  if (previous.captions) {
    const cues = previous.captions.cues.filter(c => c.startMs < spec.endMs && c.endMs > spec.startMs);
    if (cues.some(c => c.startMs < spec.startMs || c.endMs > spec.endMs)) fail('The edit cuts through a caption. Move the boundary between lines.');
    if (cues.length) spec.captions = validateCaptions({ ...previous.captions, cues }, spec.startMs, spec.endMs);
  }
  spec.scenes = spec.scenes.map(scene => ({ ...scene, id: id('scn') }));
  const result = await env.DB.prepare(`INSERT INTO song_plans(id,project_id,song_asset_id,song_sha256,spec_json,revision,created_at,updated_at)
    SELECT ?1,s.project_id,s.song_asset_id,s.song_sha256,?2,1,?3,?3 FROM song_plans s
    JOIN assets a ON a.id=s.song_asset_id AND a.project_id=s.project_id AND a.sha256=s.song_sha256 AND a.deleted_at IS NULL
    WHERE s.id=?4 AND s.project_id=?5 AND s.revision=?6 RETURNING *`)
    .bind(id('plan'),JSON.stringify(spec),now(),sourceId,project.id,source.revision).first<SongPlanRow>();
  if (!result) throw new HttpError(409,'Source changed. No new cut was saved.','revision_conflict');
  return songPlanView(result);
}

export async function listSongPlans(env: SongPlanEnv, project: SongPlanProject): Promise<SongPlanRevisionView[]> {
  const rows = await env.DB.prepare('SELECT * FROM song_plans WHERE project_id=?1 ORDER BY updated_at DESC').bind(project.id).all<SongPlanRow>();
  return Promise.all(rows.results.map(songPlanView));
}
export async function updateSongPlan(env: SongPlanEnv, project: SongPlanProject, planId: string, input: UpdateSongPlanInput, { reviewedReferences = null }: { reviewedReferences?: ReviewedReference[] | null } = {}): Promise<SongPlanRevisionView> {
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) fail('Provide the revision you last read');
  const row = await env.DB.prepare('SELECT * FROM song_plans WHERE id=?1 AND project_id=?2').bind(planId, project.id).first<SongPlanRow>();
  if (!row) throw new HttpError(404, 'Song plan not found', 'not_found');
  if (row.revision !== input.expectedRevision) throw new HttpError(409, `This plan changed to revision ${row.revision}. Reload it before applying your edit. Nothing was saved.`, 'revision_conflict');
  const song = await asset(env, project, row.song_asset_id, 'audio');
  if (song.sha256 !== row.song_sha256) throw new HttpError(409, 'The source song changed. Reload the plan.', 'song_changed');
  const previousSpec = safeJson(row.spec_json, {}) as SongPlanSpec, newOrigins: SubjectOrigin[] = [];
  const spec = await validateSpec(env, project, song, {look:previousSpec.look,...input}, previousSpec.scenes ?? [], newOrigins);
  const existingCaptions = previousSpec.captions;
  if (existingCaptions) spec.captions = validateCaptions(existingCaptions, spec.startMs, spec.endMs);
  let sql='UPDATE song_plans SET spec_json=?1, revision=revision+1, updated_at=?2 WHERE id=?3 AND project_id=?4 AND revision=?5';
  const args: unknown[] =[JSON.stringify(spec),now(),planId,project.id,input.expectedRevision];
  if (reviewedReferences) {
    sql += ' AND EXISTS (SELECT 1 FROM assets WHERE id=?6 AND project_id=?4 AND sha256=?7 AND deleted_at IS NULL)'; args.push(song.id,song.sha256);
    for (const reference of reviewedReferences) { const n=args.length+1; sql += ` AND EXISTS (SELECT 1 FROM assets WHERE id=?${n} AND project_id=?4 AND kind=\'image\' AND sha256 IS ?${n+1} AND deleted_at IS NULL)`; args.push(reference.id,reference.sha256); }
  }
  for (const origin of newOrigins) {
    const n=args.length+1;
    sql += ` AND EXISTS (SELECT 1 FROM subject_versions s JOIN assets a ON a.id=s.reference_asset_id AND a.project_id=s.project_id AND a.kind='image' AND a.deleted_at IS NULL AND a.sha256=s.reference_sha256 WHERE s.subject_id=?${n} AND s.project_id=?4 AND s.revision=?${n+1})`;
    args.push(origin.subjectId,origin.revision);
  }
  const updated = await env.DB.prepare(sql+' RETURNING *').bind(...args).first<SongPlanRow>();
  if (!updated) throw new HttpError(409, 'This plan changed while you were saving. Reload it and apply your edit again. Nothing was overwritten.', 'revision_conflict');
  return songPlanView(updated);
}

// Caption timing is in source-song milliseconds. Export shifts it to the
// chosen segment's zero point; no external transcription service is used.
function validateCaptions(captions: CaptionDraft | null | undefined, startMs: number, endMs: number): Captions | null {
  if (!captions) return null;
  if (captions.source !== 'owner_supplied' || captions.rightsConfirmed !== true || !Array.isArray(captions.cues) || captions.cues.length > maxSongCaptions) fail('Confirm permission for the supplied lyrics and provide at most 100 cues');
  const seen = new Set<string>();
  const cues = captions.cues.map((cue): CaptionCue => {
    if (!cue || !/^[a-z0-9_]{4,80}$/.test(cue.id ?? '') || seen.has(cue.id)) fail('Each caption needs a unique stable ID');
    seen.add(cue.id);
    const fields = readSongCaptionFields(cue, startMs, endMs);
    switch (fields.problem) {
      case 'start': fail('Caption start must be an integer number of milliseconds');
      case 'end': fail('Caption end must be an integer number of milliseconds');
      case 'segment':
      case 'order': fail('Caption times must fit within the chosen song segment');
      case 'missing_words':
      case 'words': fail('Caption text must be a single line of up to 300 characters');
      case 'speaker': fail('Speaker must be a single line of up to 80 characters');
    }
    return { id: cue.id, startMs: fields.startMs, endMs: fields.endMs, text: fields.text, speaker: fields.speaker };
  }).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
  return { source: 'owner_supplied', rightsConfirmed: true, cues };
}
async function planRow(env: SongPlanEnv, project: SongPlanProject, planId: string): Promise<SongPlanRow> {
  const row = await env.DB.prepare('SELECT * FROM song_plans WHERE id=?1 AND project_id=?2').bind(planId, project.id).first<SongPlanRow>();
  if (!row) throw new HttpError(404, 'Song plan not found', 'not_found');
  return row;
}
export async function updateSongCaptions(env: SongPlanEnv, project: SongPlanProject, planId: string, input: CaptionSaveInput): Promise<SongPlanRevisionView> {
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) fail('Provide the revision you last read');
  const row = await planRow(env, project, planId);
  if (row.revision !== input.expectedRevision) throw new HttpError(409, `This plan changed to revision ${row.revision}. Reload it before applying your edit. Nothing was saved.`, 'revision_conflict');
  const song = await asset(env, project, row.song_asset_id, 'audio');
  if (song.sha256 !== row.song_sha256) throw new HttpError(409, 'The source song changed. Reload the plan.', 'song_changed');
  const spec = safeJson(row.spec_json, {}) as SongPlanSpec;
  spec.captions = validateCaptions({ source: 'owner_supplied', rightsConfirmed: input.rightsConfirmed, cues: input.cues }, spec.startMs, spec.endMs);
  const updated = await env.DB.prepare('UPDATE song_plans SET spec_json=?1, revision=revision+1, updated_at=?2 WHERE id=?3 AND project_id=?4 AND revision=?5 RETURNING *').bind(JSON.stringify(spec), now(), planId, project.id, input.expectedRevision).first<SongPlanRow>();
  if (!updated) throw new HttpError(409, 'This plan changed while you were saving. Reload it and apply your edit again. Nothing was overwritten.', 'revision_conflict');
  return songPlanView(updated);
}
// WebVTT parses character references; SRT readers such as FFmpeg show them
// literally. Keep ordinary ampersands in SRT while still neutralising markup.
const escapeCaption = (value: string, format: 'srt' | 'vtt'): string => (format === 'vtt' ? value.replaceAll('&', '&amp;') : value).replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function stamp(ms: number, format: 'srt' | 'vtt'): string {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, fraction = ms % 1000;
  const two: (n: number) => string = n => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)}${format === 'srt' ? ',' : '.'}${String(fraction).padStart(3, '0')}`;
}
// LRC is plain Unicode with a line-start stamp only. Fold every line break into
// a space so cue text cannot splice in an extra timestamp line, and rewrite any
// timestamp-shaped bracket to fullwidth so a literal [00:04.20] in the words is
// not parsed as a second cue. Ordinary brackets such as [Verse] stay as written;
// the ASCII line-start stamp below is generated separately and left untouched.
const lrcTimestampBracket = /\[(\s*[+-]?\d+:[^\]\r\n]*)\]/g;
const lrcText = (value: string): string => value.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ').replace(lrcTimestampBracket, '［$1］').trim();
function lrcStamp(ms: number): string {
  const centiseconds = Math.floor(ms / 10), m = Math.floor(centiseconds / 6000), s = Math.floor(centiseconds / 100) % 60;
  const two: (n: number) => string = n => String(n).padStart(2, '0');
  return `[${two(m)}:${two(s)}.${two(centiseconds % 100)}]`;
}
export async function exportSongCaptions(env: SongPlanEnv, project: SongPlanProject, planId: string, format: 'srt' | 'vtt' | 'lrc'): Promise<{ format: 'srt' | 'vtt' | 'lrc'; content: string; revision: number }> {
  if (!['srt', 'vtt', 'lrc'].includes(format)) fail('Choose SRT, WebVTT or LRC');
  const row = await planRow(env, project, planId);
  const song = await asset(env, project, row.song_asset_id, 'audio');
  if (song.sha256 !== row.song_sha256) throw new HttpError(409, 'The source song changed. Reload the plan.', 'song_changed');
  const spec = safeJson(row.spec_json, {}) as SongPlanSpec;
  const captions = validateCaptions(spec.captions, spec.startMs, spec.endMs);
  if (!captions || !captions.cues.length) throw new HttpError(404, 'This plan has no saved captions', 'not_found');
  if (format === 'lrc') return { format, content: `${captions.cues.map(cue => `${lrcStamp(cue.startMs-spec.startMs)}${cue.speaker ? lrcText(cue.speaker) + ': ' : ''}${lrcText(cue.text)}`).join('\n')}\n`, revision: row.revision };
  const blocks = captions.cues.map((cue, i) => `${format === 'srt' ? i + 1 : cue.id}\n${stamp(cue.startMs-spec.startMs, format)} --> ${stamp(cue.endMs-spec.startMs, format)}\n${cue.speaker ? escapeCaption(cue.speaker, format) + ': ' : ''}${escapeCaption(cue.text, format)}\n`).join('\n');
  return { format, content: `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${blocks}`, revision: row.revision };
}
