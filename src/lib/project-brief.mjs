import { HttpError, text, now } from './util.mjs';
const columns = 'revision,action,brief,reason,updated_at AS updatedAt';
const entry = (row) => (row ? { ...row, brief: JSON.parse(row.brief) } : null);

export async function projectBrief(env, project, history = false) {
  const { results } = await env.DB.prepare(
    `SELECT ${columns} FROM project_briefs WHERE project_id=?1 ORDER BY revision DESC LIMIT ${history ? 40 : 1}`,
  )
    .bind(project.id)
    .all();
  const latest = entry(results[0]);
  const current =
    latest && ['save', 'accept'].includes(latest.action)
      ? latest
      : latest
        ? entry(
            await env.DB.prepare(
              `SELECT ${columns} FROM project_briefs WHERE project_id=?1 AND action IN ('save','accept') ORDER BY revision DESC LIMIT 1`,
            )
              .bind(project.id)
              .first(),
          )
        : null;
  return {
    revision: latest?.revision ?? 0,
    current,
    pending: latest?.action === 'propose' ? latest : null,
    latest,
    creativeDirection: project.creative_direction,
    ...(history ? { history: results.map(entry) } : {}),
  };
}

export async function changeBrief(env, project, input, agent) {
  const { expectedRevision, action, brief } = input ?? {};
  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    !(agent ? ['propose'] : ['save', 'accept', 'decline']).includes(action)
  )
    throw new HttpError(400, 'Choose a valid brief action and revision.');
  const reason = text(input.reason, 600, 'Reason', { required: action !== 'save' });
  const decision = action === 'accept' || action === 'decline';
  const data = decision
    ? null
    : JSON.stringify(
        Object.fromEntries(
          ['goal', 'audience', 'deliverables', 'criteria', 'avoid'].map((key) => [
            key,
            text(brief?.[key] ?? '', 600, key, { required: key === 'goal' }),
          ]),
        ),
      );
  // Read the proposal from storage inside the same statement that decides it.
  const row = await env.DB.prepare(
    `INSERT INTO project_briefs(project_id,revision,action,brief,reason,updated_at)
 SELECT ?1,?2+1,?3,COALESCE(?4,previous.brief),?5,?6
 FROM (SELECT COALESCE(MAX(revision),0) AS rev FROM project_briefs WHERE project_id=?1) head
 LEFT JOIN project_briefs previous ON previous.project_id=?1 AND previous.revision=head.rev
 WHERE head.rev=?2 AND (COALESCE(previous.action,'')='propose')=(?3 IN ('accept','decline'))
 RETURNING revision`,
  )
    .bind(project.id, expectedRevision, action, data, reason, now())
    .first();
  if (!row)
    throw new HttpError(
      409,
      'The brief changed or a proposal needs a decision. Read the latest version before trying again.',
      'revision_conflict',
    );
  return projectBrief(env, project, true);
}
