// Sample the centre of each equally spaced interval. Never request the end
// boundary, which may be the first frame of the following shot.
export function frameTimes(start: number, end: number, count: 4 | 8): number[] {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end - start > 60.00001 ||
    end > 180.001 ||
    ![4, 8].includes(count)
  )
    throw Error("Choose a valid clip of up to 60 seconds.");
  const from = Math.ceil(start * 1000),
    duration = Math.ceil(end * 1000) - from;
  if (duration < count) throw Error("Pick a longer range.");
  return Array.from(
    { length: count },
    (_, i) => (from + Math.floor(((i + 0.5) * duration) / count)) / 1000,
  );
}

// Select by presentation time, never by an assumed frame rate.
export function adjacentFrame(times: readonly number[], at: number, direction: -1 | 1) {
  if (!Number.isFinite(at)) return null;
  const next = times.findIndex(time => time > at + 0.0001);
  const index = (next === -1 ? times.length : next) + (direction === 1 ? 0 : -2);
  if (index < 0 || index >= times.length) return null;
  // A millisecond trim must land inside the chosen frame, not just before it.
  const roundedUp = Math.ceil(times[index] * 1000 - 1e-7) / 1000;
  return { index, time: roundedUp >= times[index + 1] ? times[index] : roundedUp };
}
