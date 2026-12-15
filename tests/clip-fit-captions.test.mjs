import test from "node:test";
import assert from "node:assert/strict";
import { fitClipCaptions } from "../src/frontend/clip-fit-captions.ts";

const cues = [
  { startMs: 1000, endMs: 2000, speaker: "A", text: "Wait" },
  { startMs: 3000, endMs: 4000, speaker: "B", text: "Now" },
  { startMs: 4000, endMs: 5000, speaker: "B", text: "Go" },
];

test("retime all captions, including off-screen cues, speech and gaps", () => {
  const copy = structuredClone(cues);
  const result = fitClipCaptions(cues, 5000, 7001);
  assert.deepEqual(result.cues, [
    { ...cues[0], startMs: 5000, endMs: 5500 },
    { ...cues[1], startMs: 6001, endMs: 6501 },
    { ...cues[2], startMs: 6501, endMs: 7001 },
  ]);
  assert.deepEqual(cues, copy);
  assert.equal(fitClipCaptions(result.cues, 5000, 7001).aligned, true);
});

test("reject fits that erase even a short pause or cue", () => {
  for (const end of [0, 1, 3, NaN]) assert.ok(fitClipCaptions(cues, 0, end).problem);
  assert.ok(fitClipCaptions([], 0, 1000).problem);
  assert.equal(fitClipCaptions([cues[0]], 0, 10000).cues[0].endMs, 10000);
});
