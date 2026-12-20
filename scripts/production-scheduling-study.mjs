// Optional, provider-free experiment for #702. Run with the same module hook
// as the Worker tests. No production bindings, uploaded prompts or live jobs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addAsset, PNG_1x1, setup } from "../tests/harness.mjs";
import { withDarkroom } from "../tests/support/darkroom-env.mjs";
import {
  createSongPlan,
  listSongPlans,
  updateSongPlan,
} from "../src/lib/song-plans.ts";
import {
  advanceGeneration,
  budgetSnapshot,
  cancelGeneration,
  createGeneration,
  createStoryboardFromSongPlan,
  dispatchGeneration,
  loadGeneration,
} from "../src/lib/jobs.mjs";

const image = {
  kind: "image",
  model: "studio-quick",
  aspect: "square",
  prompt: "Fictional still",
};
const music = {
  kind: "audio",
  model: "studio-score",
  durationSeconds: 10,
  prompt: "Fictional score",
};

// One tick represents a fake endpoint turn, not seconds of inference.
// Keep admission and execution in Studio. Apply pressure before admission.
async function burst(t, policy) {
  const { env, project } = await setup();
  withDarkroom(env);
  env.FAL_KEY = "fixture-only";
  let tick = 0,
    blockedUntil = 0,
    calls = 0;
  const running = new Set(),
    queued = [],
    events = [];
  env.AI = {
    run: async () => {
      if (running.has("image")) throw new Error("Fixture saturated");
      running.add("image");
      return { image: Buffer.from(PNG_1x1).toString("base64") };
    },
  };
  const provider = t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1 || tick < 2 || running.has("audio")) {
      const response = new Response("Busy", {
        status: 429,
        headers: { "Retry-After": "2" },
      });
      // Feed the proposed backoff path from the fake transport. Studio's
      // current provider error does not carry this header to the caller.
      blockedUntil = tick + Number(response.headers.get("Retry-After"));
      return response;
    }
    running.add("audio");
    const id = "fixture_" + calls,
      url = "https://queue.fal.run/model/requests/" + id;
    return Response.json({
      request_id: id,
      status_url: url + "/status",
      response_url: url,
    });
  });
  for (const owner of ["A", "B"]) {
    for (let i = 0; i < (owner === "A" ? 4 : 1); i++) {
      for (const spec of [image, music])
        queued.push({ owner, spec, key: "fixture_" + owner + i + spec.kind });
    }
  }
  const last = new Map();
  let prepared = 0;
  try {
    for (; (queued.length || prepared < 3) && tick < 20; tick++) {
      running.clear();
      // Independent CPU work uses no hosted lane.
      const cpu =
        prepared < 3 ? crypto.subtle.digest("SHA-256", PNG_1x1) : null;
      const batch = [];
      if (policy === "direct") batch.push(...queued.splice(0));
      else
        for (const lane of ["image", "audio"]) {
          if (lane === "audio" && tick < blockedUntil) continue;
          const candidates = queued.filter((row) => row.spec.kind === lane);
          if (!candidates.length) continue;
          const chosen =
            (policy === "fair" &&
              candidates.find((row) => row.owner !== last.get(lane))) ||
            candidates[0];
          last.set(lane, chosen.owner);
          batch.push(...queued.splice(queued.indexOf(chosen), 1));
        }
      await Promise.all(
        batch.map(async ({ owner, spec, key }) => {
          const { generation } = await createGeneration(env, project, {
            ...spec,
            clientRequestId: key,
          });
          const result = await dispatchGeneration(env, generation);
          if (result.status === "submitted")
            assert.equal(next(result, false), "waiting on provider · poll");
          events.push({ owner, lane: spec.kind, tick, status: result.status });
        }),
      );
      if (cpu) {
        assert.equal((await cpu).byteLength, 32);
        prepared++;
      }
    }
    assert.equal(queued.length, 0);
    assert.equal(events.length, 10);
    assert.equal(calls, 5);
    assert.equal(
      env.DB.db.prepare("SELECT count(*) n FROM generations").get().n,
      10,
    );
    const counts = Object.fromEntries(
      [...new Set(events.map((e) => e.status))].map((s) => [
        s,
        events.filter((e) => e.status === s).length,
      ]),
    );
    const second = events.filter((e) => e.owner === "B");
    console.log({
      policy,
      counts,
      lastStart: Math.max(...events.map((e) => e.tick)),
      second,
      prepared,
    });
    if (policy !== "direct") {
      assert.equal(counts.saved, 5);
      assert.equal(counts.submitted, 4);
      assert.equal(prepared, 3);
      assert.deepEqual(
        second.map((e) => e.tick),
        policy === "fair" ? [1, 2] : [4, 5],
      );
      assert.equal(
        events.filter((e) => e.lane === "audio" && e.tick === 1).length,
        0,
      );
    } else assert.deepEqual(counts, { failed: 5, unknown: 4, saved: 1 });
  } finally {
    provider.mock.restore();
  }
}
test("same burst under direct dispatch, capped FIFO and alternating creator lanes", async (t) => {
  for (const policy of ["direct", "fifo", "fair"]) await burst(t, policy);
});

// Read-only projection. Completion is for the storyboard stage, never the film.
// The operator's pause signal is transient. On restart default to paused.
async function stage({ DB }, project, expected, paused = true) {
  const plan = (await listSongPlans({ DB }, project)).find(
    (row) => row.id === expected.id,
  );
  if (
    !plan ||
    plan.projectId !== expected.projectId ||
    plan.revisionDigest !== expected.revisionDigest
  )
    return "paused · reload changed production";
  const picks = plan.scenes.map((row) => row.selectedTakeId);
  const live = DB.db.prepare(
    "SELECT id FROM assets WHERE project_id=? AND deleted_at IS NULL AND kind='video'",
  );
  const available = new Set(live.all(project.id).map((row) => row.id));
  if (picks.some((id) => id && !available.has(id)))
    return "failed · replace missing take";
  const progress = picks.filter(Boolean).length + "/" + picks.length;
  const boards = DB.db
    .prepare("SELECT spec_json FROM compositions WHERE project_id=?")
    .all(project.id);
  for (const row of boards) {
    const board = JSON.parse(row.spec_json),
      origin = board.originSongPlan;
    if (
      origin?.id === plan.id &&
      origin.revision === plan.revision &&
      origin.songSha256 === plan.songSha256 &&
      board.shots.length === picks.length &&
      board.shots.every((shot, i) => shot.assetId === picks[i])
    )
      return "completed · storyboard " + progress;
  }
  if (paused) return "paused · confirm resume " + progress;
  if (picks.includes(null))
    return (
      "queued · choose take " + (picks.indexOf(null) + 1) + " · " + progress
    );
  return "queued · prepare storyboard " + progress;
}
test("resume only from the saved selection and matching storyboard receipt", async () => {
  const { env, project } = await setup();
  await addAsset(env, project, {
    id: "asset_song",
    kind: "audio",
    durationMs: 10000,
  });
  const plan = await createSongPlan(env, project, {
    songAssetId: "asset_song",
    rightsConfirmed: true,
    title: "Fictional film",
    aspect: "16:9",
    startMs: 0,
    endMs: 10000,
    sceneCount: 2,
  });
  assert.equal(
    await stage(env, project, plan, false),
    "queued · choose take 1 · 0/2",
  );
  for (const id of ["asset_take0", "asset_take1"]) {
    await addAsset(env, project, { id, kind: "video", durationMs: 5000 });
    await env.MEDIA.put("k-" + id, Uint8Array.of(1, 2, 3));
  }
  const ready = await updateSongPlan(env, project, plan.id, {
    ...plan,
    expectedRevision: 1,
    scenes: plan.scenes.map((s, i) => ({
      ...s,
      selectedTakeId: "asset_take" + i,
    })),
  });
  const restarted = { DB: env.DB, MEDIA: env.MEDIA };
  assert.match(await stage(restarted, project, plan, false), /reload changed/);
  assert.match(
    await stage(
      restarted,
      project,
      { ...ready, revisionDigest: "wrong" },
      false,
    ),
    /reload changed/,
  );
  assert.equal(
    await stage(restarted, project, ready),
    "paused · confirm resume 2/2",
  );
  assert.equal(
    await stage(restarted, project, ready, false),
    "queued · prepare storyboard 2/2",
  );
  await createStoryboardFromSongPlan(env, project, plan.id, {
    expectedRevision: ready.revision,
  });
  assert.equal(
    await stage(restarted, project, ready),
    "completed · storyboard 2/2",
  );
  assert.deepEqual(
    new Uint8Array(
      await (await restarted.MEDIA.get("k-asset_take1")).arrayBuffer(),
    ),
    Uint8Array.of(1, 2, 3),
  );
  env.DB.db.exec("UPDATE assets SET deleted_at=1 WHERE id='asset_take1'");
  assert.match(await stage(restarted, project, ready), /failed/);
});

// No queue state is a substitute for a Studio reservation or a dispatch lease.
function next(job, paused) {
  if (job.status === "unknown") return "uncertain · reconcile before retry";
  if (job.status === "cancelled") return "cancelled";
  if (job.status === "admitted")
    return paused ? "paused · no dispatch" : "queued · ready";
  if (job.status === "submitting")
    return paused
      ? "draining · submission outstanding"
      : "running · submitting";
  if (job.status === "submitted") return "waiting on provider · poll";
  return "inspect · " + job.status;
}
async function attempt(env, job, paused) {
  const current = await loadGeneration(env, job.id);
  if (next(current, paused) !== "queued · ready") return next(current, paused);
  return next(await dispatchGeneration(env, current), paused);
}
test("pause drains in-flight work, cancel unsent jobs and fence the stale submitter", async (t) => {
  const { env, project } = await setup();
  env.FAL_KEY = "fixture-only";
  const create = async (key) =>
    (await createGeneration(env, project, { ...music, clientRequestId: key }))
      .generation;
  const job = await create("fixture_first"),
    later = await create("fixture_later");
  const gate = Promise.withResolvers(),
    started = Promise.withResolvers();
  const provider = t.mock.method(globalThis, "fetch", async () => {
    started.resolve();
    return gate.promise;
  });
  const pending = attempt(env, job, false);
  await started.promise;
  const active = await loadGeneration(env, job.id);
  assert.equal(next(active, false), "running · submitting");
  assert.equal(next(active, true), "draining · submission outstanding");
  assert.equal(await attempt(env, later, true), "paused · no dispatch");
  assert.equal(next(await cancelGeneration(env, later), false), "cancelled");
  await dispatchGeneration(env, job);
  assert.equal(provider.mock.calls.length, 1);
  const reconnected = { ...env };
  env.DB.db
    .prepare("UPDATE generations SET updated_at=1 WHERE id=?")
    .run(job.id);
  const recovered = await advanceGeneration(reconnected, job);
  assert.equal(next(recovered, false), "uncertain · reconcile before retry");
  gate.reject(new Error("fixture lost connection"));
  await pending;
  await dispatchGeneration(reconnected, job);
  assert.equal(provider.mock.calls.length, 1);
  assert.equal(
    (await budgetSnapshot(reconnected, project.id)).reservedMicro,
    job.cost_reserved_micro,
  );
});
