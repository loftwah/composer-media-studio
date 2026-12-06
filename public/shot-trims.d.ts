export const MAX_SHOTS: number;
export const MAX_SHOT_MS: number;
export const MAX_TOTAL_MS: number;
export function hasStoryboardDuration(durationMs: number | null | undefined): boolean;
export function shotRange(shot: { trimStartMs?: number; trimEndMs?: number; durationMs?: number }, asset: { durationMs: number | null } | undefined): { start: number; end: number; durationMs: number } | null;
