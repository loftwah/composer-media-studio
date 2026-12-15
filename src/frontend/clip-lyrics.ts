import { parseCaptionFile, type ImportedCue } from "./caption-import.ts";

// Line-timed and word-timed LRC. Repeated stamps replay the same line. A timestamp
// without words ends the preceding line without inventing a subtitle.
export function parseClipLyrics(
  source: string,
  durationMs: number,
): ImportedCue[] {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0)
    throw Error("Open a video before adding lyrics.");
  if (source.length > 65536) throw Error("Choose lyrics up to 64 KB.");
  const lines: { start: number; last: number }[] = [];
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
    if (!starts.length || /\[\s*\d+:/.test(text))
      throw Error(
        `Check line ${i + 1}. Start each lyric with a time like [00:12.50].`,
      );
    if (/<\d+:/.test(text)) {
      if (starts.length !== 1)
        throw Error(`Use one line time for word timings on line ${i + 1}.`);
      // A trailing stamp ends the last word. Preserve that silent interval
      // unless the next line starts at precisely the same time.
      const pieces = text.split(/<(\d{1,4}:[0-5]\d(?:\.\d{1,3})?)>/);
      if (pieces.some((piece) => /[<>]/.test(piece)))
        throw Error(
          `Check the word timestamps on line ${i + 1}. Use <00:12.50> before a word.`,
        );
      let at = starts[0];
      const words: { startMs: number; text: string }[] = [];
      for (let k = 0; k < pieces.length; k += 2) {
        if (k > 0) {
          const [m, s] = pieces[k - 1].split(":");
          const next = Number(m) * 60000 + Math.round(Number(s) * 1000);
          if (next < at || (next === at && (k > 2 || words.length > 0)))
            throw Error(`Put the word times in order on line ${i + 1}.`);
          at = next;
        }
        const word = pieces[k].trim();
        if (!word && k === 0) continue;
        if (
          word.length > 300 ||
          /[\x00-\x1f\x7f\ufffd\u2028\u2029]/.test(word) ||
          at > durationMs ||
          (word && at === durationMs)
        )
          throw Error(
            `Check the words and times on line ${i + 1}. Keep each cue inside the video and use up to 300 characters.`,
          );
        words.push({ startMs: at, text: word });
        if (entries.length + words.length > 201)
          throw Error("Use up to 100 lyrics and 101 breaks.");
      }
      lines.push({ start: starts[0], last: at });
      entries.push(...words);
      continue;
    }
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
      lines.push({ start: startMs, last: startMs });
      entries.push({ startMs, text });
    }
  }
  lines.sort((a, b) => a.start - b.start);
  if (lines.some((line, i) => lines[i + 1] && line.last > lines[i + 1].start))
    throw Error("Check the word times. A word extends past the next line.");
  entries.sort(
    (a, b) => a.startMs - b.startMs || a.text.length - b.text.length,
  );
  const cues: ImportedCue[] = [];
  for (const [i, { startMs, text }] of entries.entries()) {
    const endMs = entries[i + 1]?.startMs ?? durationMs;
    if (!text) continue;
    if (entries[i + 1]?.startMs === startMs)
      throw Error(
        "Two lyrics start at the same time. Combine them or change a timestamp.",
      );
    cues.push({ startMs, endMs, text, speaker: "" });
  }
  if (!cues.length || cues.length > 100)
    throw Error("Use 1 to 100 timed lyrics.");
  return cues;
}

function lyricStamp(ms: number) {
  const minutes = String(Math.floor(ms / 60000)).padStart(2, "0");
  const seconds = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `[${minutes}:${seconds}.${String(ms % 1000).padStart(3, "0")}]`;
}

// Derive both downloads from their exact WebVTT. Never offer a lossy file
// if the text looks like a control tag or a speaker label exceeds the bound.
export function clipLyricsFile(
  vtt: string | null,
  durationMs: number,
): string | null {
  if (!vtt) return null;
  try {
    const cues = parseCaptionFile(vtt, 0, durationMs, { voices: true });
    const lines = cues.map((cue) =>
      cue.speaker ? cue.speaker + ": " + cue.text : cue.text,
    );
    const output = cues
      .map(({ startMs, endMs }, i) => {
        const gap =
          cues[i + 1]?.startMs === endMs ? "" : lyricStamp(endMs) + "\n";
        return lyricStamp(startMs) + lines[i] + "\n" + gap;
      })
      .join("");
    if (new TextEncoder().encode(output).byteLength > 65536) return null;
    const check = parseClipLyrics(output, durationMs);
    if (
      check.length !== cues.length ||
      check.some(
        (cue, i) =>
          cue.startMs !== cues[i].startMs ||
          cue.endMs !== cues[i].endMs ||
          cue.text !== lines[i],
      )
    )
      return null;
    return output;
  } catch {
    return null;
  }
}
