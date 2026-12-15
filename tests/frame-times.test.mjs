import test from "node:test";
import assert from "node:assert/strict";
import { adjacentFrame, frameTimes } from "../src/frontend/frame-times.ts";
test("contact sheets sample inside the source trim with stable millisecond labels", () => {
  assert.deepEqual(frameTimes(1, 5, 4), [1.5, 2.5, 3.5, 4.5]);
  const times = frameTimes(0.5, 3.5, 8);
  assert.deepEqual(frameTimes(0, 0.004, 4), [0, 0.001, 0.002, 0.003]);
  assert.equal(times[0], 0.687);
  assert.equal(times[7], 3.312);
  assert.equal(frameTimes(120, 180, 8)[7], 176.25);
  for (const args of [
    [0, 61, 4],
    [1, 1, 8],
    [0, 1, 100],
    [-1, 3, 4],
    [0, NaN, 4],
    [0, 0.002, 8],
  ])
    assert.throws(() => frameTimes(...args));
});

test("source frame stepping uses presentation time and preserves irregular gaps", () => {
  const times = [0, 0.125, 0.375, 10 / 24, 11 / 24];
  assert.equal(adjacentFrame(times, 0, -1), null);
  assert.deepEqual(adjacentFrame(times, 0, 1), { index: 1, time: 0.125 });
  assert.deepEqual(adjacentFrame(times, 0.19, 1), { index: 2, time: 0.375 });
  assert.deepEqual(adjacentFrame(times, 0.375, -1), { index: 1, time: 0.125 });
  assert.deepEqual(adjacentFrame(times, 0.375, 1), { index: 3, time: 0.417 });
  assert.equal(adjacentFrame(times, 0.459, 1), null);
  assert.equal(adjacentFrame([], 0, 1), null);
  assert.equal(adjacentFrame(times, NaN, 1), null);
});
