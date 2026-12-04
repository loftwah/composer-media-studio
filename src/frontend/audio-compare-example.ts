import { encodeWav } from "../../public/wav.js";

export function createComparisonExample() {
  const sampleRate = 16_000;
  const length = 8 * sampleRate;
  const dry = new Float32Array(length);
  const notes = [261.63, 329.63, 392, 523.25, 440, 392, 329.63, 261.63];
  const noteFrames = sampleRate * 0.56;
  notes.forEach((frequency, index) => {
    const start = Math.round((index * 0.76 + 0.12) * sampleRate);
    for (let frame = 0; frame < noteFrames; frame++) {
      const time = frame / sampleRate;
      const phase = 2 * Math.PI * frequency * time;
      const envelope = Math.min(time / 0.012, 1, (noteFrames - frame) / 640) * Math.exp(-6 * time);
      dry[start + frame] = envelope * (0.42 * Math.sin(phase) + 0.13 * Math.sin(phase * 2));
    }
  });
  const delay = sampleRate * 0.24;
  const echo = dry.map((sample, frame) =>
    sample + 0.38 * (dry[frame - delay] ?? 0) + 0.16 * (dry[frame - 2 * delay] ?? 0)
  );

  const wav = (samples: Float32Array, name: string) =>
    new File([encodeWav({ numberOfChannels: 1, length, sampleRate, getChannelData: () => samples })], name, { type: "audio/wav" });
  return [wav(dry, "Example — Dry.wav"), wav(echo, "Example — Echo.wav")] as const;
}
