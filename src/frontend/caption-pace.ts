import type { ImportedCue } from "./caption-import.ts";

// This is a reading preference, not an accessibility certification. Never move
// the onset, cross the next cue, fill a long pause or extend beyond the trim.
export function quickCues(cues: readonly ImportedCue[], start: number, end: number, rate: number) {
  if (![12, 17, 22].includes(rate) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) return [];
  const segments = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, {granularity:"grapheme"}) : null;
  return cues.flatMap((cue, index) => {
    const from = Math.max(cue.startMs, start);
    const to = Math.min(cue.endMs, end);
    if (from >= to) return [];
    const count = segments ? Array.from(segments.segment(cue.text)).length : Array.from(cue.text).length;
    const wanted = from + Math.ceil(count * 1000 / rate);
    if (wanted <= to) return [];
    const until = Math.min(wanted, end, cues[index+1]?.startMs ?? end, to + 2000);
    return [{index, cue, from, to, until, wanted}];
  });
}
