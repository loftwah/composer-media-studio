import { encodeWav } from "../../public/wav.js";

export function createComparisonExample() {
  const sampleRate = 16_000;
  const length = 8 * sampleRate;
  const format = { sampleRate, length, numberOfChannels: 1 };
  const dryAudio = new AudioBuffer(format);
  const dry = dryAudio.getChannelData(0);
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
  const echoAudio = new AudioBuffer(format);
  const echo = echoAudio.getChannelData(0);
  for (let frame = 0; frame < length; frame++) {
    echo[frame] = dry[frame] + 0.38 * (dry[frame - delay] ?? 0) + 0.16 * (dry[frame - 2 * delay] ?? 0);
  }

  const wav = (audio: AudioBuffer, name: string) => new File([encodeWav(audio)], name, { type: "audio/wav" });
  return [wav(dryAudio, "Example — Dry.wav"), wav(echoAudio, "Example — Echo.wav")] as const;
}
