import type { ImportedCue } from "./caption-import.ts";

export type ScriptMark = { kind: "line" | "gap"; at: number };

// Marks use the original video's clock. Starting another line closes the
// preceding one. An explicit stop leaves silence until the next line.
export function markedScript(lines: ImportedCue[], marks: ScriptMark[]) {
  const first = lines[0]?.startMs;
  const end = lines.at(-1)?.endMs;
  if (!lines.length || !Number.isSafeInteger(first) || !end || first >= end)
    throw new Error("Choose a valid clip first.");
  const cues: ImportedCue[] = [];
  let active = false;
  for (const { kind, at } of marks) {
    const prior = cues.at(-1);
    if (!Number.isSafeInteger(at) || at < first || at > end)
      throw new Error("Move the playhead inside your clip.");
    if (prior && at <= (active ? prior.startMs : prior.endMs))
      throw new Error("Move past your last mark or undo it first.");
    if (active && prior) cues[cues.length - 1] = { ...prior, endMs: at };
    if (kind === "gap") {
      if (!active) throw new Error("Start a line before ending it.");
      active = false;
    } else {
      if (at === end || cues.length >= lines.length)
        throw new Error("Move back into the clip to start a line.");
      cues.push({ ...lines[cues.length], startMs: at, endMs: end });
      active = true;
    }
  }
  return { cues, active, complete: cues.length === lines.length };
}
