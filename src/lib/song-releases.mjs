import { z } from "zod/v4";
import { HttpError, now } from "./util.mjs";

const key = z.string().regex(/^[a-z0-9_]{1,80}$/);
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const ref = z
  .object({
    planId: key,
    workId: key.optional(),
    workRevision: z.number().int().positive().optional(),
    revision: z.number().int().positive(),
    title: label,
  })
  .strict();
const draft = z
  .object({
    title: label,
    artist: label,
    edition: label,
    kind: z.enum(["single", "ep", "album", "compilation"]),
    tracks: z.array(ref).min(1).max(16),
    coverId: key.nullable(),
  })
  .strict();
const target = z.object({
  releaseId: z.string().regex(/^rel_[a-f0-9]{32}$/),
  expectedRevision: z.number().int().nonnegative(),
});
export const releaseProposal = target
  .extend({ spec: draft, reason: label })
  .strict();
const command = z.discriminatedUnion("action", [
  releaseProposal.extend({ action: z.literal("propose") }),
  target.extend({ action: z.literal("save"), spec: draft }).strict(),
  target
    .extend({ action: z.literal("approve"), rightsConfirmed: z.literal(true) })
    .strict(),
  target.extend({ action: z.literal("decline"), reason: label }).strict(),
  target.extend({ action: z.literal("withdraw") }).strict(),
  target
    .extend({
      action: z.literal("restore"),
      fromRevision: z.number().int().positive(),
    })
    .strict(),
]);
const invalid = () => {
  throw new HttpError(
    400,
    "Check the release details, track selection and revision.",
    "invalid_release",
  );
};
const conflict = () => {
  throw new HttpError(
    409,
    "This release or one of its sources changed. Reload before continuing.",
    "stale_release",
  );
};
const denied = () => {
  throw new HttpError(
    403,
    "This connection cannot make that release decision.",
    "forbidden",
  );
};
const unavailable = () => {
  throw new HttpError(
    409,
    "Check the song versions and saved files before approving.",
    "source_unavailable",
  );
};
const schema = "studio.release/1";
const read = (env, ...args) =>
  env.DB.prepare(
    "SELECT * FROM song_releases WHERE project_id=?1 AND id=?2 AND (?3=0 OR revision=?3) ORDER BY revision DESC LIMIT 1",
  )
    .bind(...args)
    .first();
const summary = (r) => ({
  releaseId: r.id,
  revision: r.revision,
  state: r.state,
  updatedAt: r.created_at,
  title: r.title,
});

export async function listReleases(env, projectId) {
  const { results } = await env.DB.prepare(
    `SELECT id,revision,state,created_at,json_extract(spec,'$.title') title
    FROM song_releases r WHERE project_id=?1 AND NOT EXISTS(SELECT 1 FROM song_releases n
    WHERE n.project_id=r.project_id AND n.id=r.id AND n.revision>r.revision)
    ORDER BY created_at DESC,id LIMIT 51`,
  )
    .bind(projectId)
    .all();
  return {
    schema,
    projectId,
    releases: results.slice(0, 50).map(summary),
    more: results.length > 50,
  };
}

// Resolve only songs and files belonging to this project. A plan pins one
// original recording. Other editions can select that same original by ID.
async function resolve(env, projectId, input) {
  const ids = input.tracks.map((t) => t.planId);
  if (new Set(ids).size !== ids.length) invalid();
  const { results } = await env.DB.prepare(
    `SELECT p.id planId,p.revision,p.song_asset_id assetId,p.song_sha256 sha256,
    a.duration_ms durationMs,a.mime,a.source,a.r2_key,a.bytes
    FROM song_plans p JOIN assets a ON a.project_id=p.project_id AND a.id=p.song_asset_id
    AND a.sha256=p.song_sha256 AND a.deleted_at IS NULL AND a.kind='audio'
    WHERE p.project_id=?1 AND p.id IN (SELECT value FROM json_each(?2))
    AND json_extract(p.spec_json,'$.rightsConfirmed')=1`,
  )
    .bind(
      projectId,
      JSON.stringify([
        ...ids,
        ...input.tracks.map((t) => t.workId ?? t.planId),
      ]),
    )
    .all();
  const files = [];
  const tracks = input.tracks.map((t) => {
    const row = results.find((r) => r.planId === t.planId);
    const work = results.find((r) => r.planId === (t.workId ?? t.planId));
    if (
      !work ||
      (t.workId && work.revision !== t.workRevision) ||
      !row ||
      row.revision !== t.revision ||
      !/^[a-f0-9]{64}$/.test(row.sha256)
    )
      unavailable();
    files.push(row);
    return {
      ...t,
      workId: work.planId,
      workRevision: work.revision,
      assetId: row.assetId,
      sha256: row.sha256,
      mime: row.mime,
      durationMs: row.durationMs,
      source: ["upload", "generation", "import", "generated"].includes(
        row.source,
      )
        ? row.source
        : "other",
    };
  });
  let cover = null;
  if (input.coverId) {
    const row = await env.DB.prepare(
      "SELECT id,sha256,r2_key,bytes FROM assets WHERE project_id=?1 AND id=?2 AND kind='image' AND deleted_at IS NULL",
    )
      .bind(projectId, input.coverId)
      .first();
    if (!row || !/^[a-f0-9]{64}$/.test(row.sha256)) unavailable();
    files.push(row);
    cover = { id: row.id, sha256: row.sha256 };
  }
  return {
    spec: {
      title: input.title,
      artist: input.artist,
      edition: input.edition,
      kind: input.kind,
      tracks,
      cover,
    },
    files,
  };
}

async function status(env, projectId, spec) {
  try {
    const current = await resolve(env, projectId, {
      ...spec,
      coverId: spec.cover?.id,
    });
    if (JSON.stringify(current.spec) !== JSON.stringify(spec)) return "changed";
    const verified = await Promise.all(
      current.files.map(
        async (file) =>
          (await env.MEDIA.head(file.r2_key))?.size === file.bytes,
      ),
    );
    return verified.every(Boolean) ? "present" : "missing";
  } catch (e) {
    return e instanceof HttpError ? "changed" : "unchecked";
  }
}

export async function releaseView(env, projectId, releaseId) {
  const row = await read(env, projectId, releaseId, 0);
  if (!row)
    throw new HttpError(404, "Release not found in this project.", "not_found");
  const spec = JSON.parse(row.spec);
  const availability = await status(env, projectId, spec);
  const history = await env.DB.prepare(
    `SELECT id,revision,state,created_at,json_extract(spec,'$.title') title
    FROM song_releases WHERE project_id=?1 AND id=?2 ORDER BY revision DESC LIMIT 20`,
  )
    .bind(projectId, releaseId)
    .all();
  return {
    schema,
    projectId,
    ...summary({ ...row, title: spec.title }),
    spec,
    reason: row.reason,
    availability,
    ready: row.state === "approved" && availability === "present",
    history: history.results.map(summary),
  };
}

export async function changeRelease(env, projectId, input, { agent, publish }) {
  const parsed = command.safeParse(input);
  if (!parsed.success) invalid();
  const { data: c } = parsed;
  if (
    (agent && c.action !== "propose") ||
    (["approve", "withdraw"].includes(c.action) && !publish)
  )
    denied();
  const old = await read(env, projectId, c.releaseId, 0);
  if ((old?.revision ?? 0) !== c.expectedRevision) conflict();
  let state, spec;
  if (c.action === "save" || c.action === "propose") {
    if (old?.state === "proposed") conflict();
    state = c.action === "save" ? "draft" : "proposed";
    spec = (await resolve(env, projectId, c.spec)).spec;
  } else {
    if (!old) conflict();
    spec = JSON.parse(old.spec);
    if (c.action === "restore") {
      const previous = await read(env, projectId, c.releaseId, c.fromRevision);
      if (!previous || old.state === "proposed") conflict();
      spec = JSON.parse(previous.spec);
      state = "draft";
    } else if (c.action === "decline") {
      if (old.state !== "proposed") conflict();
      state = "declined";
    } else if (c.action === "withdraw") {
      state = "withdrawn";
    } else {
      if (!["draft", "proposed"].includes(old.state)) conflict();
      if ((await status(env, projectId, spec)) !== "present") unavailable();
      state = "approved";
    }
  }
  const result = await env.DB.prepare(
    `INSERT INTO song_releases(project_id,id,revision,state,reason,spec,created_at)
    SELECT ?1,?2,?3+1,?4,?5,?6,?7 WHERE ?3=(SELECT COALESCE(MAX(revision),0) FROM song_releases WHERE project_id=?1 AND id=?2)
    RETURNING revision`,
  )
    .bind(
      projectId,
      c.releaseId,
      c.expectedRevision,
      state,
      c.reason ?? "",
      JSON.stringify(spec),
      now(),
    )
    .first();
  if (!result) conflict();
  return releaseView(env, projectId, c.releaseId);
}
