import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.mjs";
import { createSession } from "../src/lib/auth.mjs";
import { setup, addAsset } from "./harness.mjs";
import {
  readRelease,
  reconcileRelease,
} from "../src/frontend/release-files.ts";

const sha = "ab".repeat(32);
const use = {
  project: "spin",
  id: "art",
  title: "Spin",
  description: "Wheel",
  role: "Poster",
  credit: "Creator",
  hidden: false,
};
const row = {
  project: "spin",
  state: "listed",
  path: "/art.png",
  sha,
  uses: [use],
};
const file = (rows = [row], revision = "1".repeat(40)) =>
  readRelease({ revision, rows });
const scan = (data, prior) =>
  reconcileRelease(data, "spin", "prj_a", prior, new AbortController().signal);

test("explicit project check keeps identity through repeated revisions, a rename, withdrawal and renewed listing", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/library/search");
    const fields = JSON.parse(init.body);
    assert.deepEqual(Object.keys(fields), ["project", "fingerprints"]);
    assert.equal(fields.project, "prj_a");
    calls.push(fields.fingerprints);
    return Response.json({
      projectId: fields.project,
      readOnly: true,
      items: fields.fingerprints.map((sha256) => ({
        sha256,
        copies: 0,
        storage: "unmatched",
      })),
    });
  });
  const initial = await scan(file());
  assert.equal(initial.reuse, "unconfirmed");
  const repeated = await scan(file(), initial);
  assert.equal(repeated.items[0].change, "unchanged");
  const renamed = await scan(
    file([{ ...row, path: "/moved.png" }], "2".repeat(40)),
    repeated,
  );
  assert.equal(renamed.items[0].change, "renamed");
  const updated = await scan(
    file([
      { ...row, path: "/moved.png", uses: [{ ...use, credit: "Corrected" }] },
    ]),
    renamed,
  );
  assert.equal(updated.items[0].credit, "Corrected");
  assert.equal(updated.items[0].change, "updated");
  const withdrawn = await scan(
    file([{ ...row, state: "withdrawn", uses: [{ ...use, hidden: true }] }]),
    updated,
  );
  assert.equal(calls.length, 4);
  assert.deepEqual(withdrawn.items[0], {
    key: initial.items[0].key,
    state: "withdrawn",
    change: "withdrawn",
    match: undefined,
  });
  const restored = await scan(file(), withdrawn);
  assert.equal(restored.items[0].change, "restored");
  assert.equal(restored.items[0].key, initial.items[0].key);
  const changed = await scan(
    file([{ ...row, sha: "aa".repeat(32) }]),
    restored,
  );
  assert.equal(changed.items[0].change, "replaced");
  const absent = await scan(
    file([{ ...row, state: "unlisted", uses: [] }]),
    restored,
  );
  assert.equal(absent.items[0].state, "absent");
  await assert.rejects(scan(file(), { ...initial, project: "prj_b" }));
  await assert.rejects(scan(file([row, row])));
  assert.throws(() => file([{ ...row, sha: "bad" }]));
  const many = await scan(
    file(
      Array.from({ length: 38 }, (_, i) => ({
        ...row,
        sha: (i % 37).toString(16).padStart(64, "0"),
        uses: [{ ...use, id: "id" + i }],
      })),
    ),
  );
  assert.equal(many.duplicates, 1);
  assert.deepEqual(
    calls.slice(-2).map((c) => c.length),
    [36, 1],
  );
});

test("the real reader counts scoped copies, checks only the newest object and distinguishes storage errors", async () => {
  const { env, project } = await setup();
  const cookie = "studio_session=" + (await createSession(env));
  for (const id of ["asset_a", "asset_b"])
    await addAsset(env, project, { id, kind: "image" });
  await env.DB.prepare("UPDATE assets SET sha256=?1").bind(sha).run();
  const read = (args = {}, auth = cookie) =>
    worker.fetch(
      new Request("https://studio.test/api/library/search", {
        method: "POST",
        headers: {
          origin: "https://studio.test",
          cookie: auth,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          project: project.id,
          fingerprints: [sha],
          ...args,
        }),
      }),
      env,
    );
  const inspect = async () => (await (await read()).json()).items[0];
  assert.equal((await read({}, "")).status, 401);
  assert.equal((await read({ project: "" })).status, 403);
  assert.equal((await read({ fingerprints: [sha, sha] })).status, 400);
  assert.equal((await read({ fingerprints: Array(37).fill(sha) })).status, 400);
  assert.equal((await inspect()).storage, "missing");
  await env.MEDIA.put("k-asset_b", new Uint8Array(9));
  assert.equal((await inspect()).storage, "size-mismatch");
  await env.MEDIA.put("k-asset_b", new Uint8Array(10));
  const item = await inspect();
  assert.equal(item.storage, "size-matched");
  assert.equal(item.copies, 2);
  assert.equal(item.id, "asset_b");
  assert.ok(!JSON.stringify(item).includes("k-asset"));
  env.MEDIA.head = async () => {
    throw Error("store down");
  };
  assert.equal((await inspect()).storage, "unknown");
  await env.DB.prepare("UPDATE assets SET deleted_at=42").run();
  assert.equal((await inspect()).storage, "unmatched");
});
