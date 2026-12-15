type Timed = { startMs: number; endMs: number };

// Derive every boundary from the same song clock so rounding never accumulates.
export function beatGrid<T extends Timed>(scenes: T[], bpm: number, anchorMs: number, cut: number) {
  if (scenes.length < 2 || !Number.isFinite(bpm) || bpm < 30 || bpm > 300 || !Number.isSafeInteger(anchorMs) ||
      anchorMs < 0 || anchorMs > scenes.at(-1)!.endMs || !Number.isInteger(cut) || cut < 0 || cut >= scenes.length)
    return null;
  const times = [scenes[0].startMs];
  for (const [i, scene] of scenes.entries()) {
    if (!Number.isSafeInteger(scene.startMs) || !Number.isSafeInteger(scene.endMs) ||
        scene.startMs >= scene.endMs || (i && scene.startMs !== scenes[i-1].endMs)) return null;
    const move = i < scenes.length - 1 && (!cut || cut === i + 1);
    const beat = Math.round((scene.endMs - anchorMs) * bpm / 60000);
    const end = move ? anchorMs + Math.round(beat * 60000 / bpm) : scene.endMs;
    if (end <= times[i]) return null;
    times.push(end);
  }
  return scenes.map((s,i) => ({ ...s, startMs: times[i], endMs: times[i+1] }));
}

// Anchor the entire phrase to the selected start. Round only the final
// boundary so fractional tempos do not drift over a long run of beats.
export function phraseEnd(start: number, bpm: number, beats: number, duration: number, limit: number) {
  if (![start, bpm, duration, limit].every(Number.isFinite) || start < 0 ||
      bpm < 30 || bpm > 300 || !Number.isSafeInteger(beats) || beats < 1) return null;
  const end = Math.round(start * 1000 + beats * 60000 / bpm) / 1000;
  return end > duration || end - start > limit ? null : end;
}
