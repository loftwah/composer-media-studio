import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, addAsset } from "./harness.mjs";
import { saveThumbnailSet, thumbnailHistory } from "../src/lib/thumbnail-sets.mjs";

const cutId = "asset_film", cutSha256 = "a".repeat(64);
const still = { id: "asset_photo", sha256: "b".repeat(64) };
async function projectCut() {
  const { env, project } = await setup();
  await addAsset(env, project, { id: cutId, kind: "video" });
  await addAsset(env, project, { id: still.id, kind: "image" });
  await env.DB.prepare("UPDATE assets SET sha256=CASE WHEN kind='video' THEN ?1 ELSE ?2 END")
    .bind(cutSha256, still.sha256).run();
  const pair = { image: still, title: "Working title", alt: "Cloud", hypothesis: "Try a wider view", note: "Retain this crop", anchor: "top" };
  const empty = { ...pair, image: null, title: "" };
  const draft = { selectedId: "b", preferredId: "a", pairs: [pair, { ...pair, title: "Another", anchor: "right" }, empty] };
  const save = (changes = {}) => saveThumbnailSet(env, project, cutId, { expectedRevision: 0, cutSha256, draft, ...changes });
  const read = before => thumbnailHistory(env, project, cutId, before ?? null);
  return { env, draft, save, read };
}

test("project thumbnail revisions preserve alternatives, crops and preference without accepting stale writes", async () => {
  const { draft, save, read } = await projectCut();
  const results = await Promise.allSettled([save(), save()]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.status, 409);
  const old = structuredClone(draft);
  draft.pairs[0].title = "A different title";
  draft.pairs[1].url = "ignored";
  for (let expectedRevision = 1; expectedRevision <= 10; expectedRevision++) await save({ expectedRevision });
  const { history, more } = await read();
  assert.equal(history.length, 10);
  assert.equal(more, true);
  assert.equal(history[0].revision, 11);
  assert.equal(history[0].draft.pairs[1].url, undefined);
  assert.deepEqual((await read("2")).history[0].draft, old);
});

test("cross-project, missing, replaced and wrong-kind files cannot be attached to a cut", async () => {
  const { env, save, draft, read } = await projectCut();
  await assert.rejects(save({ cutSha256: "c".repeat(64) }), { status: 409 });
  await assert.rejects(save({ draft: { ...draft, preferredId: "c" } }), { status: 400 });
  await env.DB.prepare("INSERT INTO projects(id,name,slug,created_at,updated_at) VALUES ('prj_other','Another','another',1,1)").run();
  await addAsset(env, { id: "prj_other" }, { id: "asset_other", kind: "image" });
  await env.DB.prepare("UPDATE assets SET sha256=?1 WHERE id='asset_other'").bind(still.sha256).run();
  const original = draft.pairs[1].image;
  for (const image of [{ ...still, id: "asset_other" }, { ...still, id: "asset_missing" }, { ...still, sha256: cutSha256 }, { id: cutId, sha256: cutSha256 }]) {
    draft.pairs[1].image = image;
    await assert.rejects(save(), { status: 409 });
  }
  draft.pairs[1].image = original;
  await env.DB.prepare("UPDATE assets SET deleted_at=2 WHERE id=?1").bind(still.id).run();
  await assert.rejects(save(), { status: 409 });
  assert.equal((await read()).history.length, 0);
});
