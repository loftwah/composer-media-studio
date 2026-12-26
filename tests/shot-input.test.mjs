import { test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { setup, addAsset, PNG_1x1 } from "./harness.mjs";
import { previewShot, createGeneration } from "../src/lib/jobs.mjs";
import {
  createSongPlan,
  updateSongPlan,
  listSongPlans,
} from "../src/lib/song-plans.ts";
import { usesImage, suggestPilot } from "../src/lib/shot-direction.ts";
import { videoBody } from "../src/lib/providers.mjs";

test("scope one shot to the chosen frame and record the exact admitted request", async () => {
  const { env, project } = await setup();
  await addAsset(env, project, {
    id: "asset_song",
    kind: "audio",
    durationMs: 12000,
  });
  await addAsset(env, project, {
    id: "asset_taken",
    kind: "video",
    durationMs: 4000,
  });
  const sha256 = hash("sha256", PNG_1x1);
  for (const id of ["asset_left", "asset_right", "asset_plate"]) {
    await addAsset(env, project, { id, kind: "image" });
    await env.DB.prepare("UPDATE assets SET sha256=?1 WHERE id=?2")
      .bind(sha256, id)
      .run();
    await env.MEDIA.put("k-" + id, PNG_1x1);
  }
  const start = await createSongPlan(env, project, {
    title: "Light",
    songAssetId: "asset_song",
    sceneCount: 3,
    treatment: "Private ending",
    aspect: "16:9",
    startMs: 0,
    endMs: 12000,
    rightsConfirmed: true,
  });
  const planning = [{ role: "location", assetId: "asset_plate", sha256 }];
  const scenes = start.scenes.map((s, i) => ({
    ...s,
    direction: ["Paper lands", "Enter", "Share light"][i],
    referenceAssetId: i === 0 ? "asset_plate" : "asset_left",
    selectedTakeId: i === 0 ? "asset_taken" : null,
    shot: {
      cast: ["Empty", "One", "Two"][i],
      frame: i === 0 ? "plate" : "staged",
      ...(i === 2 ? { weather: "Rain", planning, defect: "Private note" } : {}),
    },
  }));
  const save = (plan) =>
    updateSongPlan(env, project, plan.id, {
      ...plan,
      expectedRevision: plan.revision,
    });
  const p = await save({ ...start, scenes, look: "Blue" });
  assert.deepEqual((await listSongPlans(env, project))[0], p);
  assert.equal(suggestPilot(p.scenes), 3);
  assert.deepEqual(usesImage(p.scenes, "asset_plate"), [1, 3]);
  const check = (plan, i, model = "hailuo-standard") =>
    previewShot(env, project, plan.id, {
      expectedRevision: plan.revision,
      sceneId: plan.scenes[i].id,
      model,
    });
  const before = await Promise.all([0, 1, 2].map((i) => check(p, i)));
  for (const [i, item] of before.entries()) {
    assert.equal(item.body.prompt.includes("Rain"), i === 2);
    assert.match(item.body.prompt, /Blue/);
    assert.doesNotMatch(item.body.prompt, /Private/);
    assert.equal(item.body.image_url.assetId, scenes[i].referenceAssetId);
  }
  const repaired = await save({
    ...p,
    scenes: p.scenes.map((s, i) =>
      i !== 2
        ? s
        : {
            ...s,
            referenceAssetId: "asset_right",
            shot: { ...s.shot, cast: "Pair" },
          },
    ),
  });
  await assert.rejects(check(p, 2), (e) => e.status === 409);
  const after = await Promise.all([0, 1, 2].map((i) => check(repaired, i)));
  assert.deepEqual(
    after.slice(0, 2).map((x) => x.inputSha256),
    before.slice(0, 2).map((x) => x.inputSha256),
  );
  assert.notEqual(after[2].inputSha256, before[2].inputSha256);
  assert.equal(repaired.scenes[0].selectedTakeId, "asset_taken");
  assert.equal(
    (await check(repaired, 2, "h3-max-turbo")).body.prompt_expansion_mode,
    "disabled",
  );
  assert.ok((await check(repaired, 2, "kling-standard")).body.negative_prompt);
  const linked = {
    kind: "video",
    clientRequestId: "req_scoped",
    model: after[2].model,
    prompt: after[2].body.prompt,
    durationSeconds: 6,
    referenceAssetId: "asset_right",
    shot: {
      planId: p.id,
      sceneId: p.scenes[2].id,
      revision: repaired.revision,
    },
  };
  await assert.rejects(
    createGeneration(env, project, { ...linked, prompt: "different" }),
    (e) => e.status === 409,
  );
  const job = await createGeneration(env, project, linked);
  assert.deepEqual(
    videoBody(job.model, job.settings, { assetId: "asset_right", sha256 }),
    after[2].body,
  );
  assert.equal(
    JSON.parse(job.generation.request_json).shot.inputSha256,
    after[2].inputSha256,
  );
  const revised = await save({ ...repaired, look: "Tangerine" });
  for (let i = 0; i < 3; i++)
    assert.match((await check(revised, i)).body.prompt, /Tangerine/);
  assert.equal((await createGeneration(env, project, linked)).created, false);
  await assert.rejects(
    createGeneration(env, project, { ...linked, clientRequestId: "req_stale" }),
    (e) => e.status === 409,
  );
  await assert.rejects(
    save({
      ...revised,
      scenes: scenes.map((s) => ({
        ...s,
        shot: { planning: [{ ...planning[0], assetId: "other_image" }] },
      })),
    }),
    (e) => e.status === 409,
  );
  await env.MEDIA.delete("k-asset_right");
  await assert.rejects(check(revised, 2), (e) => e.status === 410);
});
