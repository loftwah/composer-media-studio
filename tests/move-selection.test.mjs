import { test } from "node:test";
import assert from "node:assert/strict";
import { moveSelection } from "../src/frontend/move-selection.ts";

test("moving a cut preserves its duration at both ends, including fractional source tails", () => {
  assert.deepEqual(moveSelection(1, 11, 30, 19.99), { start: 19.99, end: 29.99 });
  assert.deepEqual(moveSelection(1, 11, 30, -5), { start: 0, end: 10 });
  const tail = moveSelection(0, 10, 30.001, 21);
  assert.equal(tail.end, 30.001);
  assert.equal(tail.end - tail.start, 10);
  assert.deepEqual(moveSelection(tail.start, tail.end, 30.001, 0), { start: 0, end: 10 });
});

test("invalid draft bounds cannot be moved into a seemingly valid selection", () => {
  for (const args of [[NaN,5,10,0], [2,1,10,0], [0,0,1,0], [0,11,10,1], [0,1,5,Infinity]])
    assert.equal(moveSelection(...args), null);
});
