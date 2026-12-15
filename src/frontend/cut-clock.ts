import type { CaptionCue } from './local-captions';
import type { GenerationV1, MediaAssetV1 } from './contracts';

export type CutScene = {
  id: string;
  startMs: number;
  endMs: number;
  selectedTakeId: string | null;
  inPointMs?: number;
  direction: string;
  referenceAssetId: string | null;
  takeNotes?: { assetId: string; note: string }[];
};
export type CutPlan = {
  id: string;
  revision: number;
  revisionDigest?: string;
  title: string;
  aspect: string;
  startMs: number;
  endMs: number;
  songAssetId: string;
  songSha256: string;
  scenes: CutScene[];
};
export function checkClock(plan: CutPlan) {
  return (
    plan.scenes.length >= 2 &&
    plan.scenes.length <= 6 &&
    plan.scenes.at(-1)?.endMs === plan.endMs &&
    plan.endMs - plan.startMs <= 60000 &&
    plan.scenes.every(
      (s, i) =>
        Number.isSafeInteger(s.startMs) &&
        Number.isSafeInteger(s.endMs) &&
        s.startMs === (i ? plan.scenes[i - 1].endMs : plan.startMs) &&
        s.startMs < s.endMs,
    )
  );
}
export function coverage(scene: CutScene, video?: MediaAssetV1) {
  if (!video?.durationMs) return 'Choose a measured video';
  const start = scene.inPointMs ?? 0;
  if (!Number.isSafeInteger(start) || start < 0) return 'Check the in-point';
  const short = start + scene.endMs - scene.startMs - video.durationMs;
  return short > 0 ? `Short by ${short} ms` : '';
}
export function moveCut(scenes: CutScene[], left: number, ms: number) {
  if (
    !Number.isSafeInteger(ms) ||
    !scenes[left] ||
    !scenes[left + 1] ||
    ms <= scenes[left].startMs ||
    ms >= scenes[left + 1].endMs
  )
    return scenes;
  return scenes.map((s, i) =>
    i === left ? { ...s, endMs: ms } : i === left + 1 ? { ...s, startMs: ms } : s,
  );
}

// Ten-millisecond energy rises locate attacks without assuming constant tempo.
export function analyseSound(channels: Float32Array[], rate: number, start: number, end: number) {
  const peaks: number[] = Array(400).fill(0);
  const attacks: { ms: number; strength: number }[] = [];
  let baseline = 0;
  for (let ms = start; ms < end; ms += 10) {
    const first = Math.round((ms * rate) / 1000);
    const last = Math.min(channels[0].length, Math.round((Math.min(end, ms + 10) * rate) / 1000));
    let sum = 0,
      peak = 0;
    for (const channel of channels)
      for (let i = first; i < last; i++) {
        const v = channel[i];
        sum += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
    const pos = Math.floor(((ms - start) * peaks.length) / (end - start));
    peaks[pos] = Math.max(peaks[pos], peak);
    const rms = Math.sqrt(sum / Math.max(1, (last - first) * channels.length));
    const strength = rms - baseline;
    if (strength > 0.015 && rms > baseline * 1.45 && ms > start + 50) {
      const prior = attacks.at(-1);
      if (!prior || ms - prior.ms >= 100) attacks.push({ ms, strength });
      else if (prior.strength < strength) Object.assign(prior, { ms, strength });
    }
    baseline = baseline * 0.8 + rms * 0.2;
  }
  return { peaks, attacks };
}
export type SoundMap = ReturnType<typeof analyseSound>;

export function suggestCuts(scenes: CutScene[], sound: SoundMap, videos: MediaAssetV1[]) {
  let next = scenes;
  for (let i = 0; i < scenes.length - 1; i++) {
    const offset = (ms: number) => Math.abs(ms - scenes[i].endMs);
    const score = (a: SoundMap['attacks'][number]) => a.strength * (1 - offset(a.ms) / 400);
    const near = sound.attacks.filter((a) => offset(a.ms) <= 300).sort((a, b) => score(b) - score(a));
    for (const { ms } of near) {
      const changed = moveCut(next, i, ms);
      if (changed === next) continue;
      if (
        [changed[i], changed[i + 1]].some(
          (s) =>
            s.endMs - s.startMs < 250 ||
            (s.selectedTakeId &&
              coverage(
                s,
                videos.find((v) => v.id === s.selectedTakeId),
              )),
        )
      )
        continue;
      next = changed;
      break;
    }
  }
  return next;
}

export function subtitleTrack(cues: CaptionCue[], first: number, last: number) {
  const clock = (ms: number) => new Date(ms).toISOString().slice(11, 23);
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return (
    'WEBVTT\n\n' +
    cues
      .filter((c) => c.endMs > first && c.startMs < last)
      .map(
        (c) =>
          `${clock(Math.max(0, c.startMs - first))} --> ${clock(Math.min(last, c.endMs) - first)}\n${escape(c.speaker ? c.speaker + ': ' + c.text : c.text)}\n\n`,
      )
      .join('')
  );
}

// Match only explicit candidates. Reserve existing choices and use augmenting
// paths so a scene with several options can give up another scene's only fit.
export function matchEmptyScenes(scenes: CutScene[], assets: MediaAssetV1[], jobs: GenerationV1[]) {
  const used = new Set(scenes.map((s) => s.selectedTakeId));
  const candidates = scenes.map((s) => {
    if (s.selectedTakeId) return [];
    const reference = assets.find((a) => a.kind === 'image' && a.id === s.referenceAssetId);
    const matches = new Set(
      jobs
        .filter(
          (j) =>
            reference?.sha256 &&
            j.status === 'saved' &&
            j.kind === 'video' &&
            j.referenceAssetId === reference.id &&
            j.referenceSha256 === reference.sha256,
        )
        .map((j) => j.assetId),
    );
    const notes = new Map(s.takeNotes?.map((n) => [n.assetId, n.note]));
    return assets
      .filter(
        (a) =>
          a.kind === 'video' &&
          !used.has(a.id) &&
          a.durationMs &&
          a.durationMs <= 16000 &&
          a.durationMs >= s.endMs - s.startMs &&
          (notes.has(a.id) || matches.has(a.id)),
      )
      .map((a) => ({
        id: a.id,
        title: a.title,
        ms: a.durationMs!,
        shortlist: notes.has(a.id),
        note: notes.get(a.id),
      }))
      .sort((a, b) => Number(b.shortlist) - Number(a.shortlist) || a.ms - b.ms || a.id.localeCompare(b.id));
  });
  const owners = new Map<string, number>();
  function place(i: number, seen: Set<string>): boolean {
    for (const a of candidates[i]) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      const prior = owners.get(a.id);
      if (prior === undefined || place(prior, seen)) {
        owners.set(a.id, i);
        return true;
      }
    }
    return false;
  }
  candidates.forEach((_, i) => place(i, new Set()));
  return candidates.flatMap((list, index) => {
    const pick = list.find((a) => owners.get(a.id) === index);
    return pick ? [{ ...pick, index }] : [];
  });
}

// A receipt is untrusted. Only read ranges and fingerprints. Project IDs,
// directions, captions, rights and notes always come from the current plan.
export function replayCut(plan: CutPlan, assets: MediaAssetV1[], text: string): CutScene[] {
  if (text.length > 32768) throw new Error('Choose a cut list up to 32 KiB.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Choose cut.json from a Studio release kit.');
  }
  if (
    data?.format !== 'media-studio.cut/v1' ||
    !Array.isArray(data.scenes) ||
    data.scenes.length !== plan.scenes.length ||
    data.startMs !== plan.startMs ||
    data.endMs !== plan.endMs ||
    data.songSha256 !== plan.songSha256 ||
    !/^[a-f0-9]{64}$/.test(plan.songSha256) ||
    !assets.some((a) => a.id === plan.songAssetId && a.kind === 'audio' && a.sha256 === plan.songSha256)
  )
    throw new Error('Use the same song, segment and number of scenes as the original cut.');
  const scenes = plan.scenes.map((scene, i) => {
    const row = data.scenes[i];
    if (!row || typeof row.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.sourceSha256))
      throw new Error(`Scene ${i + 1} has no valid source fingerprint.`);
    const candidates = assets.filter((a) => a.kind === 'video' && a.sha256 === row.sourceSha256);
    const take = candidates.find((a) => a.id === scene.selectedTakeId) ?? candidates[0];
    if (!take) throw new Error(`Scene ${i + 1} needs the original video in this project.`);
    const { startMs, endMs, trimStartMs, trimEndMs } = row;
    const updated = { ...scene, startMs, endMs, selectedTakeId: take.id, inPointMs: trimStartMs };
    if (
      ![startMs, endMs, trimStartMs, trimEndMs].every(Number.isSafeInteger) ||
      trimEndMs - trimStartMs !== endMs - startMs ||
      coverage(updated, take)
    )
      throw new Error(`Scene ${i + 1} has invalid source times.`);
    return updated;
  });
  if (!checkClock({ ...plan, scenes }))
    throw new Error('The cut needs continuous scene times without gaps or overlaps.');
  return scenes;
}

// The social formats can start on any scene. Their video clock starts at zero,
// while the editor is on the original song clock. Keep seeks inside this cut.
export function renderedSongTime(startMs: number, endMs: number, seconds: number) {
  return Math.max(startMs, Math.min(endMs - 1, startMs + Math.round(seconds * 1000)));
}
