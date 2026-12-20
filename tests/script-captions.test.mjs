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

import { markedScript } from "../src/frontend/script-marks.ts";
import { fullSourceCaptionDownload } from "../src/frontend/clip-full-source-captions.ts";

test("live marks keep silence, speakers and source times through undo and export", () => {
  const { cues } = timeScript("Hello\nWorld\nAgain", 1000, 9100);
  cues[0].speaker = "Sam";
  const original = structuredClone(cues);
  const marks = [
    { kind: "line", at: 1333 },
    { kind: "gap", at: 2170 },
    { kind: "line", at: 4010 },
    { kind: "line", at: 5100 },
    { kind: "gap", at: 8620 },
  ];
  const timed = markedScript(cues, marks);
  assert.equal(timed.complete, true);
  assert.equal(timed.active, false);
  assert.deepEqual(
    timed.cues.map((c) => [c.startMs, c.endMs]),
    [
      [1333, 2170],
      [4010, 5100],
      [5100, 8620],
    ],
  );
  assert.match(fullSourceCaptionDownload(timed.cues).vtt, /<v Sam>Hello/);
  assert.match(
    serializeClipCaptions(timed.cues, 1, 9.1, 0, "default", { voices: true }),
    /00:00.333 --> 00:01.170/,
  );
  const undone = markedScript(cues, marks.slice(0, -2));
  assert.equal(undone.complete, false);
  assert.equal(undone.active, true);
  assert.equal(undone.cues.at(-1).endMs, 9100);
  assert.deepEqual(cues, original);
});

test("live marks refuse backward taps, duplicate ends, missing lines and out-of-range times", () => {
  const { cues } = timeScript("First\nLast", 1000, 4000);
  const line = (at) => ({ kind: "line", at }),
    gap = (at) => ({ kind: "gap", at });
  for (const marks of [
    [line(999)],
    [line(4000)],
    [line(NaN)],
    [line(1001.5)],
    [gap(2111)],
    [line(1200), gap(1200)],
    [line(1200), line(1150)],
    [line(1200), gap(2000), gap(3000)],
    [line(1200), gap(2000), line(1900)],
    [line(1200), line(1400), line(1600)],
    [line(1200), gap(4001)],
  ])
    assert.throws(() => markedScript(cues, marks));
});

test("speaker prefixes are opt-in and do not add reading time or swallow stage directions", () => {
  const source = "[Sam] Wait\n[Lee Ann] Here [again]\nQuiet";
  const literal = timeScript(source, 0, 5000);
  assert.equal(literal.cues[0].text, "[Sam] Wait");
  const { cues } = timeScript(source, 0, 5000, true);
  assert.deepEqual(
    cues.map((c) => c.speaker),
    ["Sam", "Lee Ann", ""],
  );
  assert.deepEqual(
    cues.map((c) => ({ ...c, speaker: "" })),
    timeScript("Wait\nHere [again]\nQuiet", 0, 5000).cues,
  );
  assert.match(
    fullSourceCaptionDownload(cues).vtt,
    /<v Lee Ann>Here \[again\]/,
  );
  for (const bad of [
    "[] words",
    "[Sam]",
    "[broken",
    "[<tag>] no",
    "[" + "a".repeat(81) + "] long",
  ])
    assert.match(timeScript("Good\n" + bad, 0, 5000, true).problem, /line 2/);
});
