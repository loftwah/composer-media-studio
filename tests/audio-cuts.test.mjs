import test from "node:test";
import assert from "node:assert/strict";
import { copySlice, cutPlan, readCutList } from "../src/frontend/audio-cuts.ts";

const source = { length: 4800000, sampleRate: 48000, numberOfChannels: 2 };
const clip = {
  name: "Hook",
  start: 1,
  end: 2,
  fadeIn: 0,
  fadeOut: 0,
  lowCut: false,
};
const sha256 = "a".repeat(64);
const list = {
  schema: "media-studio/audio-cuts",
  version: 1,
  sha256,
  cuts: [clip],
};

test("adjacent cuts round absolute sample boundaries once even when repeated", () => {
  const a = { ...clip, end: 1.10001 };
  const b = { ...clip, start: a.end };
  const plan = cutPlan([a, b, a], source);
  assert.equal(plan.rows[0].count + plan.rows[1].count, 48000);
  assert.deepEqual(
    plan.rows.map((r) => r.offset),
    [0, 4800, 48000],
  );
  assert.equal(plan.frames, 52800);
});

test("edit lists refuse other sources, future versions and invalid cuts before replacing a draft", () => {
  const read = (o) => readCutList(JSON.stringify(o), sha256, source);
  assert.deepEqual(read(list), [clip]);
  for (const bad of [
    { sha256: "b".repeat(64) },
    { version: 2 },
    { cuts: [] },
    { cuts: Array(13).fill(clip) },
    { cuts: [null] },
  ])
    assert.throws(() => read({ ...list, ...bad }));
  for (const change of [
    { start: null },
    { fadeIn: -1 },
    { lowCut: "true" },
    { fadeOut: 1.1 },
    { start: 2 },
    { end: 62 },
    { name: " " },
    { end: 101 },
  ]) {
    assert.throws(() => read({ ...list, cuts: [{ ...clip, ...change }] }));
  }
  assert.throws(() => readCutList("x".repeat(16385), sha256, source));
});

test("fades and per-channel filters restart at the join without changing source", () => {
  const output = [new Float32Array(16), new Float32Array(16)];
  const input = [new Float32Array(8).fill(0.8), new Float32Array(8)];
  const original = {
    numberOfChannels: 2,
    sampleRate: 48000,
    getChannelData: (i) => input[i],
  };
  const target = { getChannelData: (i) => output[i] };
  for (const offset of [0, 8])
    copySlice(original, target, 0, 8, offset, {
      ...clip,
      fadeIn: 0.01,
      fadeOut: 0.01,
      lowCut: true,
    });
  assert.deepEqual(output[0].slice(0, 8), output[0].slice(8));
  assert.ok(output[0][3] > 0);
  assert.ok(output[1].every((v) => v === 0));
  assert.equal(output[0][7], 0);
  assert.equal(output[0][8], 0);
  assert.deepEqual(input[0], new Float32Array(8).fill(0.8));
});

test("plain cuts copy the selected stereo range into the requested join", () => {
  const input = [
    Float32Array.of(0, -0.5, -0, 0.25, 1),
    Float32Array.of(1, 0.5, 0, -0.25, 0),
  ];
  const output = input.map(() => new Float32Array(6).fill(0.75));
  copySlice(
    { numberOfChannels: 2, sampleRate: 48000, getChannelData: i => input[i] },
    { getChannelData: i => output[i] },
    1, 3, 2,
    { fadeIn: 0, fadeOut: 0, lowCut: false },
  );
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(output[i], Float32Array.of(0.75, 0.75, ...input[i].slice(1, 4), 0.75));
  }
});
