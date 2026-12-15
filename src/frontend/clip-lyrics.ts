import type { ImportedCue } from "./caption-import.ts";

// Plain, line-timed LRC. Repeated stamps replay the same line. A timestamp
// without words ends the preceding line without inventing a subtitle.
export function parseClipLyrics(
  source: string,
  durationMs: number,
): ImportedCue[] {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0)
    throw Error("Open a video before adding lyrics.");
  if (source.length > 65536) throw Error("Choose lyrics up to 64 KB.");
  const entries: { startMs: number; text: string }[] = [];
  for (const [i, raw] of source.split(/\r\n?|\n/).entries()) {
    let text = raw.trim();
    if (!text || /^\[(ar|al|ti|by|au|length|re|ve|la):[^\]]*\]$/i.test(text))
      continue;
    if (/^\[offset:/i.test(text)) {
      if (/^\[offset:\s*[+-]?0+\]$/i.test(text)) continue;
      throw Error("Remove the LRC offset and adjust the timing in Video Clip.");
    }
    const starts: number[] = [];
    for (;;) {
      const stamp = /^\[(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?\]/.exec(text);
      if (!stamp) break;
      starts.push(
        (Number(stamp[1]) * 60 + Number(stamp[2])) * 1000 +
          Number((stamp[3] || "").padEnd(3, "0")),
      );
      if (starts.length + entries.length > 201)
        throw Error("Use up to 100 lyrics and 101 breaks.");
      text = text.slice(stamp[0].length).trimStart();
    }
    if (!starts.length || /\[\s*\d+:|<\d+:/.test(text))
      throw Error(
        `Check line ${i + 1}. Start each lyric with a time like [00:12.50] and remove word timings.`,
      );
    if (
      text.length > 300 ||
      /[\x00-\x1f\x7f\ufffd\u2028\u2029]|<\/?[a-z][^>]*>/i.test(text)
    )
      throw Error(`Use up to 300 plain characters on line ${i + 1}.`);
    for (const startMs of starts) {
      if (startMs > durationMs || (startMs === durationMs && text))
        throw Error(
          `Line ${i + 1} starts outside this video. Check the timestamp.`,
        );
      entries.push({ startMs, text });
    }
  }
  entries.sort((a, b) => a.startMs - b.startMs);
  const cues: ImportedCue[] = [];
  for (const [i, { startMs, text }] of entries.entries()) {
    const endMs = entries[i + 1]?.startMs ?? durationMs;
    if (entries[i + 1]?.startMs === startMs)
      throw Error(
        "Two lyrics start at the same time. Combine them or change a timestamp.",
      );
    if (text) cues.push({ startMs, endMs, text, speaker: "" });
  }
  if (!cues.length || cues.length > 100)
    throw Error("Use 1 to 100 timed lyrics.");
  return cues;
}
