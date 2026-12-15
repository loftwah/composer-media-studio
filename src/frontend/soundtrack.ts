import { AudioBufferSink, type InputAudioTrack } from "mediabunny";
import { localMixRange } from "./local-mix-range";

// The chunk crossing the left edge may start before the selection.
// Audio-only extraction and mixing must clip it and keep the same source clock.
export async function scheduleSoundtrack(
  original: InputAudioTrack, offline: OfflineAudioContext,
  first: number, duration: number, originalGain: number, signal: AbortSignal,
) {
  if (!await original.canDecode()) throw new Error("This browser cannot decode the original soundtrack. Try a different browser.");
  const channels = await original.getNumberOfChannels(), rate = await original.getSampleRate();
  if (!Number.isFinite(rate) || rate <= 0 || rate > 96000 || !Number.isInteger(channels) || channels < 1 || channels > 2) throw new Error("The original soundtrack exceeds this tool's local audio limits.");
  const originalVolume = offline.createGain(); originalVolume.gain.value = originalGain; originalVolume.connect(offline.destination);
  const sink = new AudioBufferSink(original);
  let present = false;
  let decodedBytes = 0, chunks = 0, precedingTimestamp: number | undefined;
  const addChunk = (sample: Awaited<ReturnType<AudioBufferSink["getBuffer"]>>) => {
    if (!sample) return;
    const {buffer, timestamp} = sample;
    if (!Number.isFinite(timestamp) || !Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.numberOfChannels > 2 || buffer.sampleRate > 96000) throw new Error("The original soundtrack has unsupported timing or format.");
    decodedBytes += buffer.length * buffer.numberOfChannels * 4; chunks++;
    if (decodedBytes > 64 * 1024 * 1024 || chunks > 5000) throw new Error("The original soundtrack exceeds this tool's local memory limit.");
    const range = localMixRange(timestamp, buffer.duration, first, duration);
    if (!range) return;
    present = true;
    const part = offline.createBufferSource(); part.buffer = buffer; part.connect(originalVolume); part.start(range.start, range.skip, range.duration);
  };
  const preceding = await sink.getBuffer(first); signal.throwIfAborted();
  if (preceding) { precedingTimestamp = preceding.timestamp; addChunk(preceding); }
  for await (const sample of sink.buffers(first, first + duration)) { signal.throwIfAborted(); if (sample.timestamp !== precedingTimestamp) addChunk(sample); }
  return present;
}
