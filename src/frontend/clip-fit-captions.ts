import type { ImportedCue } from "./caption-import.ts";

// Use one clock for the entire track so adjacent boundaries stay identical.
// Refuse a fit if rounding to SRT precision would erase any word or pause.
export function fitClipCaptions(cues: readonly ImportedCue[], start: number, end: number) {
  const first = cues[0]?.startMs;
  const last = cues.at(-1)?.endMs;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
      start >= end || first === undefined || last === undefined || last <= first)
    return { problem: "Choose a longer clip." } as const;
  if (first === start && last === end) return { aligned: true } as const;
  const project = (ms: number) => start + Math.round((ms - first) * (end - start) / (last - first));
  const result: ImportedCue[] = [];
  for (const cue of cues) {
    const startMs = project(cue.startMs);
    const endMs = project(cue.endMs);
    const previous = result.at(-1);
    if (startMs >= endMs || (previous && startMs === previous.endMs && cue.startMs > cues[result.length - 1].endMs))
      return { problem: "Choose a longer clip to keep every caption and pause." } as const;
    result.push({ ...cue, startMs, endMs });
  }
  return { cues: result } as const;
}
