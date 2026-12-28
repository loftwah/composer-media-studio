// The editor exposes hundredths, but a decoded source can end between ticks.
// Preserve the selection's actual length while fitting both endpoints.
export function moveSelection(start: number, end: number, duration: number, target: number) {
  if (![start, end, duration, target].every(Number.isFinite) ||
      start < 0 || start >= end || end > duration) return null;
  const span = end - start;
  const last = duration - span;
  if (target >= last) return { start: last, end: duration };
  const first = Math.max(0, target);
  // Keep decimal input stable after repeated nudges.
  const clean = (value: number) => Math.round(value * 1e9) / 1e9;
  return { start: clean(first), end: Math.min(duration, clean(first + span)) };
}
