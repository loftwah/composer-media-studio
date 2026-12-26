// MIT. Preflight reads the saved source. Never send provider bytes or private notes in a preview.
import { z } from "zod";
import { HttpError, sha256Hex } from "./util.mjs";
import { getModel, validateSettings, videoBody } from "./providers.mjs";
import { shotPrompt, usesImage } from "./shot-direction.ts";
import { songPlanView } from "./song-plans.ts";

const key = z.string().regex(/^[a-z0-9_]{4,80}$/);
export const shotQuery = z
  .object({
    sceneId: key,
    expectedRevision: z.number().int().positive(),
    model: z.string().max(80),
    durationSeconds: z.number().positive().optional(),
  })
  .strict();

export async function inspectShot(env, project, planId, input, readImage) {
  const parsed = shotQuery.safeParse(input);
  if (!key.safeParse(planId).success || !parsed.success)
    throw new HttpError(400, "Choose a saved scene and a video model.");
  const {
    sceneId,
    expectedRevision,
    model: modelId,
    durationSeconds,
  } = parsed.data;
  const model = getModel(modelId);
  if (
    model.kind !== "video" ||
    model.restyle ||
    model.references !== 1 ||
    !model.durations?.length
  )
    throw new HttpError(
      400,
      "Choose a model that animates one starting frame.",
    );
  const row = await env.DB.prepare(
    "SELECT * FROM song_plans WHERE project_id=?1 AND id=?2",
  )
    .bind(project.id, planId)
    .first();
  if (!row) throw new HttpError(404, "Song plan unavailable.");
  if (row.revision !== expectedRevision)
    throw new HttpError(
      409,
      "Reload the changed plan before preparing a take.",
      "revision_conflict",
    );
  const plan = await songPlanView(row);
  const scene = plan.scenes.find((s) => s.id === sceneId);
  if (!scene?.referenceAssetId)
    throw new HttpError(400, "Choose a saved starting frame for this scene.");
  const image = await readImage(scene.referenceAssetId);
  const hash = await sha256Hex(image.bytes);
  if (hash !== image.asset.sha256 || image.bytes.length > 8 * 1024 * 1024)
    throw new HttpError(
      409,
      "Check the starting frame fingerprint and the 8 MiB size limit.",
      "reference_changed",
    );
  const choices = [...model.durations].sort((a, b) => a - b);
  const duration =
    durationSeconds ??
    choices.find((n) => n * 1000 >= scene.endMs - scene.startMs) ??
    choices.at(-1);
  const settings = validateSettings(model, {
    prompt: shotPrompt(scene, plan.look),
    durationSeconds: duration,
  });
  const body = videoBody(model, settings, {
    assetId: scene.referenceAssetId,
    sha256: hash,
  });
  const inputSha256 = await sha256Hex(
    new TextEncoder().encode(JSON.stringify([model.endpoint, body])),
  );
  return {
    planId,
    sceneId,
    revision: plan.revision,
    revisionDigest: plan.revisionDigest,
    model: model.id,
    endpoint: model.endpoint,
    body,
    inputSha256,
    frame: scene.shot?.frame ?? "unspecified",
    subject: scene.subjectOrigin ?? null,
    planning: scene.shot?.planning ?? [],
    usedIn: usesImage(plan.scenes, scene.referenceAssetId),
  };
}
