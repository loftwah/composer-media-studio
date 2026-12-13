import { HttpError, id, now, text } from './util.mjs';

const sections = ['library', 'create', 'assemble', 'history', 'review', 'publish', 'settings'];
const tables = {
  asset: 'assets',
  song: 'song_plans',
  promo: 'promo_briefs',
  footage: 'footage_plans',
  page: 'publications',
};
const current = `NOT EXISTS (SELECT 1 FROM project_work newer WHERE newer.project_id=w.project_id AND newer.id=w.id AND newer.revision>w.revision)`;
const fields =
  'id, revision, title, note, stage, target, due, source, assigned, outcome, reply, updated_at AS updatedAt';

async function destination(env, project, target) {
  if (sections.includes(target)) return { section: target, available: true };
  const [kind, key] = target.split(':');
  if (!Object.hasOwn(tables, kind)) return { available: false };
  const projection =
    kind === 'asset'
      ? 'title,kind,sha256'
      : kind === 'page'
        ? 'title,listed,asset_id AS assetId'
        : "json_extract(spec_json,'$.title') AS title,revision";
  const live =
    kind === 'asset'
      ? ' AND deleted_at IS NULL'
      : kind === 'page'
        ? ' AND hidden=0 AND revoked_at IS NULL'
        : '';
  const record = await env.DB.prepare(
    `SELECT id,${projection} FROM ${tables[kind]} WHERE id=?1 AND project_id=?2${live}`,
  )
    .bind(key, project.id)
    .first();
  return { type: kind, available: !!record, ...record };
}

export async function projectWork(env, project, workId, inbox = false) {
  if (workId) {
    const result = await env.DB.prepare(
      `SELECT ${fields} FROM project_work WHERE project_id=?1 AND id=?2 ORDER BY revision DESC LIMIT 100`,
    )
      .bind(project.id, workId)
      .all();
    const task = result.results[0];
    if (!task) return { history: [] };
    return {
      history: result.results,
      task,
      destination: await destination(env, project, task.target),
      project: { id: project.id, name: project.name },
      next:
        task.assigned === 'agent' && task.stage !== 'done'
          ? {
              tool: 'studio_report_work',
              projectId: project.id,
              workId: task.id,
              expectedRevision: task.revision,
            }
          : null,
    };
  }
  const result = await env.DB.prepare(
    `SELECT ${fields} FROM project_work w WHERE project_id=?1 AND ${current}
    ${inbox ? "AND assigned='agent' AND stage!='done'" : ''}
    ORDER BY stage='done',outcome IN ('ready','blocked') DESC,due='',due,updated_at DESC LIMIT 201`,
  )
    .bind(project.id)
    .all();
  return { items: result.results.slice(0, 200), more: result.results.length > 200 };
}

export async function reportWork(env, project, workId, input) {
  const { outcome, expectedRevision } = input ?? {};
  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 1 ||
    !['working', 'ready', 'blocked'].includes(outcome)
  )
    throw new HttpError(400, 'Choose a result and provide the revision you opened.');
  const reply = text(input.reply, 1200, 'Agent report');
  const row = await env.DB.prepare(
    `INSERT INTO project_work(project_id,id,revision,title,note,stage,target,due,source,updated_at,assigned,outcome,reply)
    SELECT project_id,id,revision+1,title,note,'waiting',target,due,'agent',?4,?5,?6,?7 FROM project_work w
    WHERE project_id=?1 AND id=?2 AND revision=?3 AND stage!='done' AND assigned='agent' AND ${current}
    RETURNING ${fields}`,
  )
    .bind(
      project.id,
      workId,
      expectedRevision,
      now(),
      outcome === 'working' ? 'agent' : 'studio',
      outcome,
      reply,
    )
    .first();
  if (!row)
    throw new HttpError(
      409,
      'Read the task again. Only the latest revision assigned to an agent can receive a report.',
      'revision_conflict',
    );
  return { item: row };
}

export async function saveWork(env, project, input, agent) {
  const fail = (message) => {
    throw new HttpError(400, message, 'invalid_work');
  };
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (k) => !['title', 'note', 'stage', 'target', 'due', 'id', 'expectedRevision', 'assigned'].includes(k),
    )
  )
    fail('Provide a project task.');
  const title = text(input.title, 120, 'Task');
  const note = text(input.note ?? '', 1200, 'Reason', { required: false });
  const { stage = 'next', due = '', target = 'library', expectedRevision = 0 } = input;
  if (!['next', 'waiting', 'done'].includes(stage)) fail('Choose a work status.');
  if (
    typeof due !== 'string' ||
    (due &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(due) ||
        !Number.isFinite(Date.parse(due)) ||
        new Date(due).toISOString().slice(0, 10) !== due))
  )
    fail('Choose a valid date.');
  if (typeof target !== 'string') fail('Choose a project destination.');
  if (!sections.includes(target)) {
    const match = /^(asset|song|promo|footage|page):([a-z0-9_]{1,80})$/.exec(target);
    if (!match) fail('Choose a project destination.');
    const [, kind, key] = match;
    const available =
      kind === 'asset'
        ? ' AND deleted_at IS NULL'
        : kind === 'page'
          ? ' AND revoked_at IS NULL AND hidden=0'
          : '';
    const exists = await env.DB.prepare(
      `SELECT 1 FROM ${tables[kind]} WHERE project_id=?1 AND id=?2${available}`,
    )
      .bind(project.id, key)
      .first();
    if (!exists) fail('That destination is no longer available in this studio.');
  }
  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    (expectedRevision === 0
      ? input.id !== undefined
      : typeof input.id !== 'string' || !/^work_[a-f0-9]{32}$/.test(input.id))
  )
    fail('Provide the work item and revision you opened.');
  const key = input.id ?? id('work');
  const assigned = input.assigned ?? 'studio';
  if (!['studio', 'agent'].includes(assigned) || (agent && input.assigned !== undefined))
    fail('Choose an assignee in Studio.');
  if (agent && stage === 'done')
    fail('Return the result with studio_report_work. Only a Studio editor can close a task.');
  if (agent && input.id) {
    const previous = await env.DB.prepare(
      'SELECT source,assigned,outcome FROM project_work WHERE project_id=?1 AND id=?2 AND revision=?3',
    )
      .bind(project.id, key, expectedRevision)
      .first();
    if (previous?.source !== 'agent' || previous.assigned === 'agent' || previous.outcome)
      throw new HttpError(
        409,
        'Use studio_report_work for delegated work. Only Studio editors can change this request.',
        'revision_conflict',
      );
  }
  const saved = await env.DB.prepare(
    `INSERT INTO project_work(project_id,id,revision,title,note,stage,target,due,source,updated_at,assigned)
    SELECT ?1,?2,?3+1,?4,?5,?6,?7,?8,?9,?10,?11 WHERE ?3=COALESCE((SELECT MAX(revision) FROM project_work WHERE project_id=?1 AND id=?2),0) RETURNING ${fields}`,
  )
    .bind(
      project.id,
      key,
      expectedRevision,
      title,
      note,
      stage,
      target,
      due,
      agent ? 'agent' : 'studio',
      now(),
      stage === 'done' ? 'studio' : assigned,
    )
    .first();
  if (!saved)
    throw new HttpError(
      409,
      'Someone updated this task. Check its history before saving again.',
      'revision_conflict',
    );
  return { item: saved };
}

export async function attentionIndex(env, projects) {
  if (!projects.length) return new Map();
  const result = await env.DB.prepare(
    `WITH visible AS (SELECT value FROM json_each(?1)), queue AS (
    SELECT project_id,'work' kind,title,due,stage,id,assigned,outcome FROM project_work w WHERE project_id IN visible AND stage!='done' AND ${current}
    UNION ALL SELECT project_id,'notes',count(*),'','','','studio','' FROM review_feedback WHERE project_id IN visible AND resolved_at IS NULL GROUP BY project_id
    UNION ALL SELECT project_id,'jobs',count(*),'','','','studio','' FROM generations WHERE project_id IN visible AND status IN ('admitted','submitting','submitted','running','provider_complete','saving','cancel_requested','unknown') GROUP BY project_id
     ) SELECT * FROM queue ORDER BY outcome IN ('ready','blocked') DESC,due='',due,project_id LIMIT 300`,
  )
    .bind(JSON.stringify(projects.map((p) => p.id)))
    .all();
  const index = new Map();
  for (const { project_id, ...row } of result.results) {
    if (!index.has(project_id)) index.set(project_id, []);
    index.get(project_id).push(row);
  }
  return index;
}
