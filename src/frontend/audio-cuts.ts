import { createTrimLowCut } from "./audio-trim-low-cut.ts";
import { trimWavFits } from "./local-audio-limits.ts";

export type Slice = {
  start: number;
  end: number;
  fadeIn: number;
  fadeOut: number;
  lowCut: boolean;
};
export type Cut = Slice & { name: string };
type Source = Pick<AudioBuffer, "sampleRate" | "length" | "numberOfChannels">;

export function cutPlan(cuts: Cut[], source: Source) {
  if (!Array.isArray(cuts) || !cuts.length || cuts.length > 12)
    throw Error("Use 1 to 12 cuts.");
  const { sampleRate, numberOfChannels } = source;
  let frames = 0;
  const rows = cuts.map((cut, index) => {
    if (
      !cut ||
      typeof cut.name !== "string" ||
      !cut.name.trim() ||
      cut.name.length > 48 ||
      /[\x00-\x1f\x7f]/.test(cut.name)
    )
      throw Error("Give each cut a name of up to 48 characters.");
    const { start, end, fadeIn, fadeOut, lowCut } = cut;
    if (
      ![start, end, fadeIn, fadeOut].every(Number.isFinite) ||
      typeof lowCut !== "boolean" ||
      start < 0 ||
      end > source.length / sampleRate ||
      start >= end
    )
      throw Error(`Check the start and end of cut ${index + 1}.`);
    if (fadeIn < 0 || fadeOut < 0 || fadeIn + fadeOut > end - start + 1e-9)
      throw Error(`Shorten the fades in cut ${index + 1}.`);
    const first = Math.round(start * sampleRate);
    const count = Math.round(end * sampleRate) - first;
    if (count < 1) throw Error("Choose a longer selection.");
    const offset = frames;
    frames += count;
    return {
      cut: { name: cut.name.trim(), start, end, fadeIn, fadeOut, lowCut },
      first,
      count,
      offset,
    };
  });
  if (
    frames > sampleRate * 60 ||
    !trimWavFits(frames, numberOfChannels) ||
    frames * numberOfChannels * 2 > 24 * 1024 * 1024
  )
    throw Error("Keep the sequence under 60 seconds and 24 MiB.");
  return { rows, frames };
}

export function readCutList(text: string, sha256: string, source: Source) {
  if (text.length > 16384) throw Error("Choose an edit list under 16 KB.");
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw Error("Choose a JSON edit list from Audio Trim.");
  }
  if (list?.schema !== "media-studio/audio-cuts" || list.version !== 1)
    throw Error("Choose a version 1 Audio Trim edit list.");
  if (!/^[a-f0-9]{64}$/.test(sha256) || list.sha256 !== sha256)
    throw Error(
      "This list belongs to a different recording. Choose its original audio first.",
    );
  return cutPlan(list.cuts, source).rows.map((row) => row.cut);
}

// Shared by single-selection loops, standalone WAV and sequence exports.
// Reset filter state at each edit, including when repeating the same cut.
export function copySlice(
  buffer: Pick<
    AudioBuffer,
    "getChannelData" | "sampleRate" | "numberOfChannels"
  >,
  result: Pick<AudioBuffer, "getChannelData">,
  first: number,
  frames: number,
  offset: number,
  { fadeIn, fadeOut, lowCut }: Slice,
) {
  const sampleRate = buffer.sampleRate;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const from = buffer.getChannelData(channel),
      to = result.getChannelData(channel);
    if (!lowCut && !fadeIn && !fadeOut) {
      to.set(from.subarray(first, first + frames), offset);
      continue;
    }
    const filter = lowCut ? createTrimLowCut(sampleRate) : null;
    for (let i = 0; i < frames; i++) {
      const elapsed = i / sampleRate;
      const gain = Math.min(
        1,
        fadeIn ? elapsed / fadeIn : 1,
        fadeOut ? (frames - 1 - i) / sampleRate / fadeOut : 1,
      );
      const sample = from[first + i];
      to[offset + i] = (filter ? filter(sample) : sample) * Math.max(0, gain);
    }
  }
}
