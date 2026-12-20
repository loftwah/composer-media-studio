import { normalizeSpeaker } from "./caption-speaker.ts";
import { fullSourceCaptionDownload } from "./clip-full-source-captions.ts";

// A reading-time estimate, without inspecting audio. Every line receives at
// least half a second. Round cumulative boundaries so there is no drift.
export function timeScript(
  text: string,
  startMs: number,
  endMs: number,
  readSpeakers = false,
) {
  if (
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(endMs) ||
    startMs < 0 ||
    endMs <= startMs
  )
    return { problem: "Choose a valid clip first." };
  if (text.length > 65536 || new TextEncoder().encode(text).length > 65536)
    return { problem: "Keep the script under 64 KB." };
  if (/^WEBVTT\b|-->|^\s*\[\d+:\d+/m.test(text))
    return {
      problem: "This already has timestamps. Use Paste captions below.",
    };
  const lines = text
    .split(/\r\n?|\n|\u2028|\u2029/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 100)
    return { problem: "Enter 1 to 100 lines." };
  // Bracketed stage directions stay literal unless the creator explicitly
  // selects speaker labels. Only parse the prefix, never a later aside.
  const speakers = lines.map(() => "");
  if (readSpeakers) {
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith("[")) continue;
      const match = /^\[([^\[\]]+)\]\s*(.*)$/.exec(lines[i]);
      const name = match && normalizeSpeaker(match[1]);
      if (!match || !name || /[<>]/.test(name) || !match[2])
        return {
          problem: `Check line ${i + 1}. Put a name of up to 80 plain characters in brackets, then add the words.`,
        };
      speakers[i] = name;
      lines[i] = match[2];
    }
  }
  const invalid = lines.findIndex(
    (s) => s.length > 300 || /[\x00-\x1f\x7f\ufffd]|<\/?[a-z][^>]*>/i.test(s),
  );
  if (invalid >= 0)
    return {
      problem: `Use up to 300 plain characters for caption ${invalid + 1}.`,
    };
  const extra = endMs - startMs - 500 * lines.length;
  if (extra < 0)
    return {
      problem: `Use fewer lines or extend the clip to at least ${lines.length / 2} seconds.`,
    };
  const weights = lines.map((s) => Array.from(s.replace(/\s/g, "")).length);
  const total = weights.reduce((a, b) => a + b, 0);
  let used = 0,
    edge = startMs;
  const cues = lines.map((line, i) => {
    const from = edge;
    used += weights[i];
    edge = startMs + 500 * (i + 1) + Math.round((extra * used) / total);
    return { startMs: from, endMs: edge, text: line, speaker: speakers[i] };
  });
  const output = fullSourceCaptionDownload(cues);
  if (!output || "problem" in output)
    return {
      problem: "Shorten the script so it fits in a 64 KB caption file.",
    };
  return { cues };
}
