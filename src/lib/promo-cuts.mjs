import { HttpError, now, safeJson } from "./util.mjs";
import { PAIR_IDS } from "../frontend/image-title-compare-plan.ts";

import { generationView } from "./library-views.ts";
import { listReviewRooms } from "./review-rooms.ts";
import { promoDesk, reviewAction, reviewCounts } from "../frontend/promo-desk.ts";

// Count the whole cut history, independent of the project inbox and its pages.
// Never send reviewer details, raw notes or access links with the summary.
async function exactReview(env, projectId, link) {
  const counts = await env.DB.prepare(
    `SELECT COUNT(*) FILTER (WHERE revoked_at IS NULL) AS total,
            COUNT(revoked_at) AS revokedCount,
            COUNT(*) FILTER (WHERE revoked_at IS NULL AND decision='approved') AS approvals,
            COUNT(*) FILTER (WHERE revoked_at IS NULL AND decision='changes_requested') AS changes,
            COUNT(*) FILTER (WHERE revoked_at IS NULL AND expires_at>?4) AS waiting,
            COALESCE(SUM(CASE WHEN revoked_at IS NULL THEN (
              SELECT COUNT(*) FROM project_review_feedback f WHERE f.room_id=r.id AND f.project_id=r.project_id
              AND f.version_sha256=r.asset_sha256 AND f.resolved_at IS NULL
            ) END),0) AS unresolved
     FROM review_rooms r WHERE project_id=?1 AND asset_id=?2 AND asset_sha256=?3`
  ).bind(projectId, link.cutId, link.cutSha256, now()).first();
  return reviewCounts(counts);
}

// A reader without an explicit cut gets the same inferred action as the desk.
// Keep the project view's 40-job window and never return prompts or room notes.
async function inferredAction(env, project, brief) {
  const query = async sql => (await env.DB.prepare(sql).bind(project.id).all()).results;
  const jobs = brief.scenes.some(scene => scene.spoken.trim())
    ? (await query("SELECT * FROM generations WHERE project_id=?1 ORDER BY created_at DESC LIMIT 40")).map(row => generationView(row))
    : [];
  const saved = jobs.some(job => job.status === "saved" && job.model === "studio-voice");
  const assets = saved ? await query("SELECT id,bytes FROM assets WHERE project_id=?1 AND deleted_at IS NULL") : [];
  const compositions = saved ? (await query("SELECT id,title,created_at,updated_at,spec_json FROM compositions WHERE project_id=?1 ORDER BY created_at DESC"))
    .map(row => ({ ...safeJson(row.spec_json, {}), id: row.id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at })) : [];
  const rooms = saved ? await listReviewRooms(env, project) : [];
  const { script, narration, storyboard, review, next } = promoDesk(brief, assets, compositions, jobs, rooms, false, project.id);
  return { next, review, inferred: {
    script: script.state, narration: narration.state, storyboard: storyboard.state,
    narrationJobId: narration.job?.id ?? null, takeId: narration.asset?.id ?? null,
    storyboardId: storyboard.composition?.id ?? null, renderJobId: storyboard.job?.id ?? null,
    cutId: storyboard.cut?.id ?? null,
  } };
}

export async function promoCut(env, project, briefId, candidateId = null) {
  const projectId = project.id;
  const { spec, ...saved } = await savedLink(env, project, briefId);
  const link = { projectId, briefId, ...saved };
  if (candidateId !== null) {
    link.candidate = await env.DB.prepare(
      `SELECT id AS cutId, sha256 AS cutSha256,
        COALESCE((SELECT MAX(revision) FROM thumbnail_sets WHERE project_id=?1 AND cut_id=?2),0) AS packageRevision
       FROM assets WHERE project_id=?1 AND id=?2 AND kind='video' AND deleted_at IS NULL`
    ).bind(projectId, candidateId).first();
    if (!link.candidate) throw new HttpError(404, "Cut unavailable.", "not_found");
  }
  if (!link.cutId) return { ...link, ...await inferredAction(env, project, JSON.parse(spec)) };
  if (!link.available || link.briefRevision !== link.currentBrief) {
    return { ...link, review: { state: "blocked" }, next: {
      text: "Check the saved brief and link a current cut before relying on review.",
    } };
  }
  const review = await exactReview(env, projectId, link);
  const packageChanged = link.packageRevision !== link.latestRevision;
  const next = review.state !== "approved" ? reviewAction(review, projectId) : {
    text: !link.preferred ? "Choose a title and still in the film’s thumbnail sets."
      : packageChanged ? "Check the newer thumbnail set, then update the link here."
      : `From thumbnail set v${link.packageRevision}, download preferred pair ${link.preferred.id.toUpperCase()} for handoff. Only the cut has review approval.`,
    link: { href: `#/a/${encodeURIComponent(projectId)}/${encodeURIComponent(link.cutId)}`, label: "Open film" },
  };
  return { ...link, review, next };
}

async function savedLink(env, project, briefId) {
  const link = await env.DB.prepare(
    `SELECT b.spec_json AS spec, b.revision AS currentBrief, c.revision, c.brief_revision AS briefRevision,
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
