import { HttpError, now } from "./util.mjs";
import { CROP_ANCHOR_LABELS } from "../frontend/image-ops.ts";
import { PAIR_IDS, TITLE_MAX_LENGTH, ALT_MAX_LENGTH, HYPOTHESIS_MAX_LENGTH, NOTE_MAX_LENGTH } from "../frontend/image-title-compare-plan.ts";

function invalid() {
  throw new HttpError(400, "Check the thumbnail set and the selected pair.", "invalid_thumbnail_set");
}
function field(value, limit) {
  if (typeof value !== "string" || value.length > limit) invalid();
  return value;
}
function checkDraft(input) {
  const { selectedId, preferredId, pairs } = input ?? {};
  if (!PAIR_IDS.includes(selectedId) || (preferredId !== null && !PAIR_IDS.includes(preferredId))
      || !Array.isArray(pairs) || pairs.length !== 3) invalid();
  const clean = pairs.map(pair => {
    if (typeof pair?.anchor !== "string" || !Object.hasOwn(CROP_ANCHOR_LABELS, pair.anchor)) invalid();
    let image = null;
    if (pair.image !== null) {
      const { id, sha256 } = pair.image ?? {};
      if (typeof id !== "string" || !/^asset_[a-z0-9_]{1,80}$/.test(id)
          || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) invalid();
      image = { id, sha256 };
    }
    return { title: field(pair.title, TITLE_MAX_LENGTH), alt: field(pair.alt, ALT_MAX_LENGTH),
      hypothesis: field(pair.hypothesis, HYPOTHESIS_MAX_LENGTH), note: field(pair.note, NOTE_MAX_LENGTH),
      anchor: pair.anchor, image };
  });
  const complete = pair => pair.image && pair.title.trim();
  if (!clean.some(complete) || (preferredId && !complete(clean[PAIR_IDS.indexOf(preferredId)]))) invalid();
  return { selectedId, preferredId, pairs: clean };
}

export async function thumbnailHistory(env, project, cutId, before) {
  const cursor = before === null ? Number.MAX_SAFE_INTEGER : Number(before);
  if (!Number.isSafeInteger(cursor) || cursor < 1) invalid();
  const cut = await env.DB.prepare("SELECT sha256 FROM assets WHERE project_id=?1 AND id=?2 AND kind='video' AND deleted_at IS NULL")
    .bind(project.id, cutId).first();
  if (!cut) throw new HttpError(404, "This cut is unavailable.", "not_found");
  const { results } = await env.DB.prepare(
    `SELECT revision,cut_sha256 AS cutSha256,draft,created_at AS createdAt FROM thumbnail_sets
     WHERE project_id=?1 AND cut_id=?2 AND revision<?3 ORDER BY revision DESC LIMIT 11`,
  ).bind(project.id, cutId, cursor).all();
  return { cutSha256: cut.sha256, more: results.length > 10,
    history: results.slice(0,10).map(row => ({ ...row, draft: JSON.parse(row.draft) })) };
}

export async function saveThumbnailSet(env, project, cutId, input) {
  const { expectedRevision, cutSha256 } = input ?? {};
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0
      || typeof cutSha256 !== "string" || !/^[a-f0-9]{64}$/.test(cutSha256)) invalid();
  const draft = checkDraft(input.draft);
  // Check every reference in the inserting statement, even when a pair is
  // incomplete or two variants intentionally use the same thumbnail.
  const row = await env.DB.prepare(
    `INSERT INTO thumbnail_sets (project_id,cut_id,revision,cut_sha256,draft,created_at)
     SELECT ?1,?2,?3+1,?4,?5,?6
     WHERE ?3=COALESCE((SELECT MAX(revision) FROM thumbnail_sets WHERE project_id=?1 AND cut_id=?2),0)
       AND EXISTS (SELECT 1 FROM assets WHERE id=?2 AND project_id=?1 AND kind='video' AND sha256=?4 AND deleted_at IS NULL)
       AND NOT EXISTS (
         SELECT 1 FROM json_each(?5,'$.pairs') AS pair
         WHERE json_extract(pair.value,'$.image') IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM assets WHERE project_id=?1 AND kind='image' AND deleted_at IS NULL
             AND id=json_extract(pair.value,'$.image.id') AND sha256=json_extract(pair.value,'$.image.sha256')
         )
       ) RETURNING revision,created_at AS createdAt`,
  ).bind(project.id,cutId,expectedRevision,cutSha256,JSON.stringify(draft),now()).first();
  if (!row) throw new HttpError(409, "A file or the saved set changed. Keep a local draft and refresh the project before saving.", "revision_conflict");
  return { ...row, cutSha256, draft };
}
