import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  addMissing,
  retainedChunks,
} from "../scripts/lib/image-split-bridge.mjs";

test("the temporary bridge rejects unpinned graphs and expires without any output", () => {
  const graph = [
    { type: "chunk", fileName: "images-12345678.js", code: "export {}" },
  ];
  assert.throws(() => retainedChunks(graph, 0), /graph differs/);
  assert.deepEqual(
    retainedChunks(graph, Date.parse("2026-12-29T01:20:00Z")),
    [],
  );
});

test("an existing path wins and no entry, traversal or partial graph is staged", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-image-split-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of [
    "home.js",
    "images.js",
    "home.css",
    "../x-12345678.js",
    "index.html",
  ]) {
    assert.throws(
      () => addMissing([[name, Buffer.from("old")]], dir),
      /hashed/,
    );
  }
  const old = ["images-12345678.js", Buffer.from("old")];
  const current = "client-ABCDEFGH.js";
  writeFileSync(join(dir, current), "current");
  addMissing([old, [current, Buffer.from("different")]], dir);
  assert.deepEqual(readdirSync(dir), [current]);
  addMissing([old, [current, Buffer.from("current")]], dir);
  assert.equal(readFileSync(join(dir, old[0]), "utf8"), "old");
  assert.equal(readFileSync(join(dir, current), "utf8"), "current");
});
