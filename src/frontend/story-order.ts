type Timed = { startMs: number; endMs: number };

// Keep picture duration and trims with each shot. Audio stays on its original clock.
export function recut<T extends Timed>(scenes: T[], from: number, to: number | null): T[] {
  if (!scenes[from] || (to === null ? scenes.length <= 2 : !scenes[to])) return scenes;
  const result = scenes.slice();
  const [shot] = result.splice(from, 1);
  if (to !== null) result.splice(to, 0, shot);
  let startMs = scenes[0].startMs;
  return result.map((scene) => {
    const endMs = startMs + (scene.endMs - scene.startMs);
    const moved = { ...scene, startMs, endMs };
    startMs = endMs;
    return moved;
  });
}

export function phraseCuts(scenes: Timed[], cues: Timed[]) {
  return scenes.flatMap((scene, i) =>
    cues.some((c) => c.startMs < scene.endMs && c.endMs > scene.endMs) ? [i + 1] : [],
  );
}
