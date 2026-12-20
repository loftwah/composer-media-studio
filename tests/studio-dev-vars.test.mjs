import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linkLocalVars } from "../scripts/studio-dev-vars.mjs";

test("cf dev follows a rotating local file without copying it or overwriting an override", (t) => {
  const root = mkdtempSync(join(tmpdir(), "studio-dev-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "cloudflare"));
  const source = join(root, ".dev.vars");
  const target = join(root, "cloudflare/.dev.vars");
  linkLocalVars(root);
  assert.equal(existsSync(target), false);
  writeFileSync(source, "EXAMPLE=first");
  linkLocalVars(root);
  writeFileSync(source, "EXAMPLE=second");
  assert.equal(readFileSync(target, "utf8"), "EXAMPLE=second");
  unlinkSync(target);
  writeFileSync(target, "EXAMPLE=override");
  linkLocalVars(root);
  assert.equal(readFileSync(target, "utf8"), "EXAMPLE=override");
});
