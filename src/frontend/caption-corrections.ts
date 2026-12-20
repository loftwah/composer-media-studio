import type { ImportedCue } from "./caption-import.ts";
import { validatedClipDraftTrack } from "./clip-manual-cue.ts";

// Literal text, never a regex or replacement template supplied by the editor.
// Only the active review rows are eligible, keyed by their full-source index.
export function correctionRows(cues: readonly ImportedCue[], visible: readonly number[], query: string, replacement: string, exact: boolean) {
  const find = query.trim();
  if (!find || !replacement.trim()) return [];
  const literal = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), exact ? "gu" : "giu");
  return visible.flatMap(index => {
    const cue = cues[index];
    if (!cue) return [];
    const after = cue.text.replace(literal, () => replacement.trim());
    return after === cue.text ? [] : [{ index, before: cue, after }];
  });
}

export function correctedTrack(cues: readonly ImportedCue[], rows: ReturnType<typeof correctionRows>) {
  if (!rows.length) return { problem: "Select a caption to change." };
  const next = [...cues];
  for (const {index, before, after} of rows) {
    if (next[index] !== before) return { problem: "The captions changed. Check the preview again." };
    if (after.length > 300) return { problem: `Cue ${index + 1} exceeds 300 characters. Shorten the correction or deselect that cue.` };
    next[index] = { ...before, text: after };
  }
  return validatedClipDraftTrack(next, 0);
}
