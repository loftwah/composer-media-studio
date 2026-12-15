import { test } from "node:test";
import assert from "node:assert/strict";
import { timeScript } from "../src/frontend/script-captions.ts";
import { serializeClipCaptions } from "../src/frontend/clip-captions.ts";

test("script estimates align to the original trim and round cumulative time exactly", () => {
  const { cues } = timeScript("  A\r\n\n東京 &\n🎬", 550, 4051);
  assert.deepEqual(
    cues.map((c) => [c.text, c.startMs, c.endMs]),
    [
      ["A", 550, 1450],
      ["東京 &", 1450, 3151],
      ["🎬", 3151, 4051],
    ],
  );
  assert.match(
    serializeClipCaptions(cues, 0.55, 4.051, 0),
    /00:02.601 --> 00:03.501/,
  );
});
test("untimed scripts protect timed imports and require room for every line", () => {
  for (const s of [
    "",
    "A\nB\nC",
    "X".repeat(301),
    "WEBVTT\n\nOne",
    "[00:03.40]Words",
    "00:00 --> 00:03",
    "<i>style</i>",
  ])
    assert.ok(timeScript(s, 0, 1000).problem);
  assert.equal(timeScript("A\nB", 0, 1000).cues.length, 2);
  assert.ok(timeScript("A", NaN, 1000).problem);
  assert.ok(timeScript("A\n".repeat(101), 0, 60000).problem);
});
