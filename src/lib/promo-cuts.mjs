import { HttpError, now } from "./util.mjs";
import { PAIR_IDS } from "../frontend/image-title-compare-plan.ts";

export async function promoCut(env, project, briefId) {
  const link = await env.DB.prepare(
    `SELECT b.revision AS currentBrief, c.revision, c.brief_revision AS briefRevision,
            c.cut_id AS cutId, c.cut_sha256 AS cutSha256, c.package_revision AS packageRevision,
            EXISTS (SELECT 1 FROM assets a WHERE a.id=c.cut_id AND a.project_id=b.project_id
                    AND a.kind='video' AND a.deleted_at IS NULL AND a.sha256=c.cut_sha256) AS available
     FROM promo_briefs b LEFT JOIN promo_cuts c ON c.project_id=b.project_id AND c.brief_id=b.id
     WHERE b.project_id=?1 AND b.id=?2 ORDER BY c.revision DESC LIMIT 1`
  ).bind(project.id, briefId).first();
  if (!link) throw new HttpError(404, "Brief unavailable.", "not_found");
  if (!link.cutId) return { ...link, revision: link.revision ?? 0 };
  const latest = await env.DB.prepare(
    `SELECT revision,cut_sha256,draft FROM thumbnail_sets
     WHERE project_id=?1 AND cut_id=?2 ORDER BY revision DESC LIMIT 1`
  ).bind(project.id, link.cutId).first();
  const result = { ...link, latestRevision: latest?.revision ?? 0, preferred: null };
  if (latest?.cut_sha256 !== link.cutSha256) return result;
  const { preferredId, pairs } = JSON.parse(latest.draft);
  const pair = pairs[PAIR_IDS.indexOf(preferredId)];
  if (pair?.image && await env.DB.prepare(
    "SELECT 1 FROM assets WHERE project_id=?1 AND id=?2 AND kind='image' AND sha256=?3 AND deleted_at IS NULL"
  ).bind(project.id, pair.image.id, pair.image.sha256).first()) {
    result.preferred = { id: preferredId, title: pair.title };
  }
  return result;
}

export async function savePromoCut(env, project, briefId, input) {
  const { expectedRevision, briefRevision, cutId, cutSha256, packageRevision } = input ?? {};
  if (![expectedRevision, briefRevision, packageRevision].every(n => Number.isSafeInteger(n) && n >= 0)
      || (cutId === null ? cutSha256 !== null || packageRevision !== 0
        : typeof cutId !== "string" || !/^asset_[a-z0-9_]{1,80}$/.test(cutId)
          || typeof cutSha256 !== "string" || !/^[a-f0-9]{64}$/.test(cutSha256))) {
    throw new HttpError(400, "Check the cut and versions.", "invalid_cut");
  }
  const saved = await env.DB.prepare(
    `INSERT INTO promo_cuts (project_id,brief_id,revision,brief_revision,cut_id,cut_sha256,package_revision,created_at)
     SELECT ?1,?2,?3+1,?4,?5,?6,?7,?8 WHERE
       EXISTS (SELECT 1 FROM promo_briefs WHERE project_id=?1 AND id=?2 AND revision=?4)
       AND ?3=COALESCE((SELECT MAX(revision) FROM promo_cuts WHERE project_id=?1 AND brief_id=?2),0)
       AND ?7=COALESCE((SELECT MAX(revision) FROM thumbnail_sets WHERE project_id=?1 AND cut_id=?5),0)
       AND (?5 IS NULL OR EXISTS (SELECT 1 FROM assets WHERE project_id=?1 AND id=?5 AND kind='video' AND sha256=?6 AND deleted_at IS NULL))
     RETURNING revision`
  ).bind(project.id, briefId, expectedRevision, briefRevision, cutId, cutSha256, packageRevision, now()).first();
  if (!saved) throw new HttpError(409, "The brief, cut or thumbnail set changed. Reload to check the latest versions.", "revision_conflict");
  return saved;
}
