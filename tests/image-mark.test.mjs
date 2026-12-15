import { test } from "node:test";
import assert from "node:assert/strict";
import { markDimensions, readMarkSettings, markSvg, traceMark } from "../src/frontend/image-mark.ts";

const options = { mode: "alpha", colour: "#133357", threshold: 128 };
function image(mask, width = 3, height = 3) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data[i * 4 + 3] = mask(i) ? 255 : 0;
  return { data, width, height };
}

test("every mixed three by three silhouette preserves holes, islands and diagonal corners", () => {
  for (let mask = 1; mask < 511; mask++) {
    const path = traceMark(image(i => mask & (1 << i)), options);
    const segments = [...path.matchAll(/M(\d+) (\d+)|H(\d+)|V(\d+)|Z/g)];
    let x, y;
    let result = 0;
    for (const [, mx, my, h, v] of segments) {
      if (mx) { x = Number(mx); y = Number(my); }
      if (h) x = Number(h);
      if (v) {
        for (let row = Math.min(y, Number(v)); row < Math.max(y, Number(v)); row++) {
          for (let col = 0; col < x; col++) result ^= 1 << (row * 3 + col);
        }
        y = Number(v);
      }
    }
    assert.equal(result, mask);
  }
});

test("small marks refuse blank, solid and excessive detail and never accept markup", () => {
  assert.throws(() => traceMark(image(() => true), options), /whole image/);
  assert.throws(() => traceMark(image(() => false), options), /No visible/);
  assert.throws(() => traceMark(image(i => i % 2, 121, 120), options), /many edges/);
  assert.throws(() => markSvg('M0 0"/><script>', options.colour, 3, 3));
  assert.throws(() => markSvg('M0 0Z', 'url(x)', 3, 3));
  assert.throws(() => readMarkSettings(JSON.stringify({ ...options, version: 1, source: "a" }), "b"));
  const data = image(() => true);
  data.data.fill(255);
  data.data.fill(0, 16, 19);
  assert.equal(traceMark(data, { ...options, mode: "dark" }), "M1 1H2V2H1V1Z");
  assert.match(traceMark(data, { ...options, mode: "light" }), /Z[M]/);
});

test("mark working copies preserve aspect and never enlarge small images", () => {
  assert.deepEqual(markDimensions(2048, 768), { width: 1024, height: 384 });
  assert.deepEqual(markDimensions(768, 2048), { width: 384, height: 1024 });
  assert.deepEqual(markDimensions(48, 48), { width: 48, height: 48 });
  assert.deepEqual(markDimensions(8192, 1), { width: 1024, height: 1 });
});
