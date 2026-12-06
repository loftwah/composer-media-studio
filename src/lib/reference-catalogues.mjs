// MIT. The offline catalogue and the Studio owner route use the same snapshot
// contract, validation, digest, search and SQLite queries. No URLs are fetched.
export const maxSnapshotBytes = 900 * 1024;
export const memberFields = 'playlist_position visible_position video_id title channel watch_url duration_display views_display availability_note'.split(' ');
export const studyFields = 'study_order priority origin playlist_position playlist_visible_position video_id title creator_or_publisher watch_url evidence_url views_display_when_observed duration_display_when_observed why_selected production_evidence original_experiment success_test study_status playlist_study_group playlist_test_split question_for_playback additional_original_experiment'.split(' ');
export const digestPattern = /^[a-f0-9]{64}$/;

export const insertCatalogue = `INSERT INTO reference_catalogues
  (project_id, digest, observed_on, members_count, studies_count, linked_count, snapshot_json)
  VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id,digest) DO NOTHING`;
export const listCatalogues = `SELECT digest, observed_on, members_count, studies_count, linked_count
  FROM reference_catalogues WHERE project_id=? ORDER BY observed_on DESC, digest`;
export const getCatalogue = 'SELECT snapshot_json FROM reference_catalogues WHERE project_id=? AND digest=?';

export class CatalogueError extends Error {}
function invalid(message) { throw new CatalogueError(message); }

function readRows(rows, fields, orderField, expected) {
  if (!Number.isSafeInteger(expected) || expected < 0 || !Array.isArray(rows) || rows.length !== expected)
    invalid('The observed count must match the supplied rows.');
  return rows.map((row, index) => {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== fields.length ||
        fields.some(field => typeof row[field] !== 'string' || row[field].length > 12000))
      invalid(`Unexpected or missing CSV fields at ${orderField} ${index + 1}.`);
    if (row[orderField] !== String(index + 1))
      invalid(`Expected contiguous ${orderField} ${index + 1} in original order.`);
    return Object.fromEntries(fields.map(field => [field, row[field]]));
  });
}

export async function prepareCatalogue(input) {
  if (!input || input.format !== 'studio-reference-catalogue/v1')
    invalid('Unsupported reference catalogue format.');
  const { observedOn, playlistSha256, studiesSha256, expectedMembers, expectedStudies } = input;
  if (typeof observedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(observedOn) ||
      !Number.isFinite(Date.parse(observedOn)) || !new Date(observedOn).toISOString().startsWith(observedOn))
    invalid('Supply the source observation date as YYYY-MM-DD.');
  if (typeof playlistSha256 !== 'string' || typeof studiesSha256 !== 'string' ||
      !digestPattern.test(playlistSha256) || !digestPattern.test(studiesSha256))
    invalid('Supply both original CSV digests.');
  if (!expectedMembers) invalid('An empty inventory cannot be imported.');
  const members = readRows(input.members, memberFields, 'playlist_position', expectedMembers);
  const studies = readRows(input.studies, studyFields, 'study_order', expectedStudies);
  let visible = 0;
  for (const member of members) {
    if (member.visible_position && member.visible_position !== String(++visible))
      invalid('Visible positions must be in the observed order.');
  }
  let linked = 0;
  for (const study of studies) {
    if (!study.playlist_position) {
      if (study.playlist_visible_position) invalid('An external reference cannot carry an unmatched visible position.');
      continue;
    }
    const member = members[Number(study.playlist_position) - 1];
    if (!member || member.playlist_position !== study.playlist_position ||
        member.video_id !== study.video_id || member.visible_position !== study.playlist_visible_position)
      invalid(`The playlist ordinal and video identity do not match at study ${study.study_order}.`);
    linked++;
  }
  const snapshot = { format: input.format, observedOn, playlistSha256, studiesSha256, expectedMembers, expectedStudies, members, studies };
  const json = JSON.stringify(snapshot);
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > maxSnapshotBytes) invalid('The reference snapshot exceeds the supported byte limit.');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
  return { digest, observedOn, expectedMembers, expectedStudies, linked, json };
}

export function searchCatalogue(snapshot, params) {
  const scope = params.get('scope') || 'studies';
  if (scope !== 'studies' && scope !== 'members') invalid('Choose studies or members.');
  const query = params.get('q') || '';
  if (query.length > 240) invalid('Search text exceeds 240 characters.');
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const after = Number(params.get('after') || 0);
  const limit = Number(params.get('limit') || 20);
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    invalid('Use a non-negative cursor and a limit from 1 to 100.');
  const rows = snapshot[scope];
  const results = [];
  for (let i = after; i < rows.length; i++) {
    const row = rows[i];
    const haystack = Object.values(row).join(' ').toLowerCase();
    if (!words.every(word => haystack.includes(word))) continue;
    if (results.length === limit) return { results, nextAfter: results.at(-1).ordinal };
    const member = scope === 'studies' && row.playlist_position ? snapshot.members[Number(row.playlist_position) - 1] : null;
    results.push({ ordinal: i + 1, record: row, ...(scope === 'studies' ? { membership: member } : {}) });
  }
  return { results, nextAfter: null };
}
