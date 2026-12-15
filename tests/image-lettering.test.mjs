import { test } from "node:test";
import assert from "node:assert/strict";
import { fitLines } from "../src/frontend/image-lettering.ts";

test("picture lettering fits whole words without silently clipping a line", () => {
  const measure = value => Array.from(value).length;
  assert.deepEqual(fitLines(" ", 4, measure), []);
  assert.deepEqual(fitLines("  one  small   change  ", 20, measure), ["one small change"]);
  assert.deepEqual(fitLines("one small change", 10, measure), ["one small","change"]);
  assert.deepEqual(fitLines("a 🧰 box", 4, measure), ["a 🧰","box"]);
  assert.equal(fitLines("unbreakable line", 5, measure), null);
});
