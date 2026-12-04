import assert from "node:assert/strict";
import { test } from "node:test";
import { createTrimLowCut, LOW_CUT_HZ } from "../src/frontend/audio-trim-low-cut.ts";

test("the trim low cut attenuates rumble and preserves the higher band", () => {
  const sampleRate = 48_000;
  const filter = createTrimLowCut(sampleRate);
  const frequencies = [20, LOW_CUT_HZ, 420];
  const bands = frequencies.map((hz) => ({ phaseStep: 2 * Math.PI * hz / sampleRate, sine: 0, cosine: 0 }));
  for (let frame = 0; frame < 2 * sampleRate; frame++) {
    const output = filter(bands.reduce((input, band) => input + 0.2 * Math.sin(band.phaseStep * frame), 0));
    if (frame < sampleRate) continue;
    for (const band of bands) {
      band.sine += output * Math.sin(band.phaseStep * frame);
      band.cosine += output * Math.cos(band.phaseStep * frame);
    }
  }
  const [rumble, cutoff, higher] = bands.map(({ sine, cosine }) => Math.hypot(sine, cosine) * 2 / (sampleRate * 0.2));
  assert(rumble > 0.21 && rumble < 0.23);
  assert(Math.abs(cutoff - Math.SQRT1_2) < 0.001);
  assert(Math.abs(higher - 1) < 0.001);
  assert.equal(createTrimLowCut(sampleRate)(0), 0);
});
