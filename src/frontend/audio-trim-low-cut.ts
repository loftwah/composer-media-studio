export const LOW_CUT_HZ = 42;

// A two-pole Butterworth high-pass using the W3C Audio EQ Cookbook.
// https://www.w3.org/TR/audio-eq-cookbook/#biquad-filter-formulae
// Keep one filter state per channel and export. No second PCM buffer is needed.
export function createTrimLowCut(sampleRate: number) {
  const omega = 2 * Math.PI * LOW_CUT_HZ / sampleRate;
  const cosine = Math.cos(omega);
  const alpha = Math.sin(omega) * Math.SQRT1_2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosine / a0;
  const a2 = (1 - alpha) / a0;
  const b0 = (1 + cosine) / (2 * a0);
  const b1 = -2 * b0;
  let delay1 = 0;
  let delay2 = 0;

  return (sample: number) => {
    const input = Number.isFinite(sample) ? sample : 0;
    const output = b0 * input + delay1;
    delay1 = b1 * input - a1 * output + delay2;
    delay2 = b0 * input - a2 * output;
    return output;
  };
}
