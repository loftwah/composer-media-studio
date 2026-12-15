import assert from "node:assert/strict";
import test from "node:test";
import { initial, effects, parseRecipe, pixelFrame, frameCount, size } from "../src/frontend/pixel-effect.ts";

test("pixel effects seek independently and every seed stays inside the frame", () => {
  for (const effect of Object.keys(effects)) {
    const recipe = { ...initial, effect };
    const first = Array.from({length: frameCount}, (_, i) => pixelFrame(recipe, i));
    for (let i = frameCount - 1; i >= 0; i--)
      assert.deepEqual(pixelFrame(parseRecipe(JSON.stringify(recipe)), i), first[i]);
    assert.notDeepEqual(pixelFrame({...recipe, seed: 842}, 2), first[2]);
    for (let seed = 1; seed <= 999; seed++) for (let i = 0; i < frameCount; i++) {
      const bytes = pixelFrame({...recipe, seed}, i);
      let visible = false;
      for (let p = 0; p < size * size; p++) {
        if (!bytes[4 * p + 3]) continue;
        assert.ok(p >= size && p < (size - 1) * size && p % size > 0 && p % size < size - 1);
        visible = true;
      }
      assert.equal(visible, effect === "beacon" || i !== frameCount - 1);
    }
  }
});

test("pixel recipes accept only bounded controls and a known version", () => {
  for (const change of [
    {effect: "__proto__"}, {delay: 0}, {delay: 25}, {seed: 1000}, {seed: 0},
    {seed: 1.5}, {colour: "red"}, {version: 2}, {script: "alert(1)"},
  ]) assert.throws(() => parseRecipe(JSON.stringify({...initial, ...change})));
});
