import { srtForClipVtt } from './clip-captions';
import type { MediaAssetV1, CompositionV1 } from './contracts';
import type { CaptionCue } from './local-captions';
import type { FrameAspect, FrameFit, FrameQuality } from './local-framing';
import { checkClock, coverage, subtitleTrack, type CutPlan } from './cut-clock';
import { createZip } from './image-zip';
import { localAudioFits } from './local-audio-limits';
import { readAsset, renderLocalMp4 } from './local-render';

export async function decodeSong(song: MediaAssetV1, signal: AbortSignal) {
  if (!song.durationMs || song.durationMs > 300000 || song.bytes > 64 * 1024 * 1024)
    throw new Error('Use a song up to five minutes and 64 MiB for local analysis and export.');
  const bytes = await (await readAsset(song, signal)).arrayBuffer();
  signal.throwIfAborted();
  const context = new OfflineAudioContext(2, 1, 44100);
  const decoded = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  if (
    !localAudioFits({
      seconds: decoded.duration,
      channels: decoded.numberOfChannels,
      sourceRate: decoded.sampleRate,
      deviceRate: 44100,
    }) ||
    Math.abs(decoded.duration * 1000 - song.durationMs) > 100
  )
    throw new Error('The decoded audio differs from the saved song or exceeds the local audio limits.');
  return decoded;
}

function segment(source: AudioBuffer, start: number, end: number) {
  const length = Math.round((end - start) * 44.1);
  const first = Math.round(start * 44.1);
  if (first < 0 || first + length > source.length + 1) throw new Error('The recording ends before this cut.');
  const out = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: 44100 });
  for (let i = 0; i < 2; i++)
    out
      .getChannelData(i)
      .set(source.getChannelData(i % source.numberOfChannels).subarray(first, first + length));
  return out;
}

type RenderedRange = { start: number; end: number; track?: Blob };
export type CutFile = { name: string; blob: Blob; range?: RenderedRange };
export type ExportOptions = {
  fit: FrameFit | 'soft';
  quality: FrameQuality;
  kit: boolean;
  teaser: number;
  burn: boolean;
};

async function poster(blob: Blob, signal: AbortSignal) {
  const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await input.getPrimaryAudioTrack()))
      throw new Error('The export is missing video or audio.');
    const sample = await new CanvasSink(track).getCanvas(await track.getFirstTimestamp());
    signal.throwIfAborted();
    if (!sample) throw new Error('The exported picture could not be reopened.');
    const canvas = document.createElement('canvas');
    canvas.width = sample.canvas.width;
    canvas.height = sample.canvas.height;
    canvas.getContext('2d')!.drawImage(sample.canvas, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not save the poster.'))),
        'image/jpeg',
        0.94,
      ),
    );
  } finally {
    input.dispose();
  }
}

export async function exportCut(
  plan: CutPlan,
  assets: MediaAssetV1[],
  cues: CaptionCue[],
  options: ExportOptions,
  signal: AbortSignal,
  progress: (text: string) => void,
  ready: (file: CutFile) => void,
) {
  const song = assets.find((a) => a.id === plan.songAssetId && a.kind === 'audio');
  if (!song || song.sha256 !== plan.songSha256 || !checkClock(plan))
    throw new Error('Reopen the saved plan and check the song and scene times.');
  const shots = plan.scenes.map((s, i) => {
    const video = assets.find((a) => a.id === s.selectedTakeId && a.kind === 'video');
    const issue = coverage(s, video);
    if (issue || !video) throw new Error(`Scene ${i + 1} · ${issue}`);
    const trimStartMs = s.inPointMs ?? 0;
    return { assetId: video.id, trimStartMs, trimEndMs: trimStartMs + s.endMs - s.startMs };
  });
  progress('Decoding the selected song…');
  const decoded = await decodeSong(song, signal);
  const files: CutFile[] = [];
  const add = (name: string, blob: Blob, range?: RenderedRange) => {
    signal.throwIfAborted();
    const file = { name, blob, range };
    files.push(file);
    ready(file);
  };
  const versions: { name: string; aspect: FrameAspect; first: number; last: number }[] = [
    { name: 'film', aspect: plan.aspect as FrameAspect, first: 0, last: shots.length },
  ];
  if (options.kit) {
    const first = options.teaser;
    let last = first + 1;
    while (last < shots.length && plan.scenes[last].endMs - plan.scenes[first].startMs <= 15000) last++;
    for (const [name, aspect] of [
      ['landscape', '16:9'],
      ['vertical', '9:16'],
      ['square', '1:1'],
    ] as const) {
      if (aspect === plan.aspect) continue;
      versions.push({ name, aspect, first, last });
    }
  }
  for (const { name, aspect, first, last } of versions) {
    signal.throwIfAborted();
    const start = plan.scenes[first].startMs,
      end = plan.scenes[last - 1].endMs;
    const composition: CompositionV1 = {
      id: plan.id,
      title: plan.title,
      createdAt: 0,
      totalMs: end - start,
      shots: shots.slice(first, last),
      audioAssetId: null,
    };
    const captions = options.burn
      ? { planId: plan.id, revision: plan.revision, sourceStartMs: start, cues }
      : undefined;
    const mp4 = await renderLocalMp4(
      composition,
      assets,
      signal,
      (msg) => progress(name + ' · ' + msg),
      captions,
      { aspect, quality: options.quality, fit: options.fit === 'soft' ? 'contain' : options.fit },
      'classic',
      segment(decoded, start, end),
      options.fit === 'soft',
    );
    const vtt = cues.some((c) => c.endMs > start && c.startMs < end)
      ? subtitleTrack(cues, start, end) : null;
    const track = vtt ? new Blob([vtt], { type: 'text/vtt' }) : undefined;
    add(name + '.mp4', mp4, { start, end, track: options.burn ? undefined : track });
    if (track) {
      add(name + '.vtt', track);
      const srt = srtForClipVtt(vtt, end - start);
      if (srt) add(name + '.srt', new Blob([srt], { type: 'application/x-subrip' }));
    }
    if (options.kit) add(name + '.jpg', await poster(mp4, signal));
  }
  if (!options.kit) return;
  progress('Packing the files…');
  const receipt = {
    format: 'media-studio.cut/v1',
    revision: plan.revision,
    revisionDigest: plan.revisionDigest,
    songSha256: plan.songSha256,
    startMs: plan.startMs,
    endMs: plan.endMs,
    options,
    scenes: shots.map(({ assetId, ...range }, i) => ({
      ...range,
      sourceSha256: assets.find((a) => a.id === assetId)?.sha256,
      startMs: plan.scenes[i].startMs,
      endMs: plan.scenes[i].endMs,
    })),
    versions,
  };
  add('cut.json', new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }));
  const entries = [];
  for (const f of files) {
    signal.throwIfAborted();
    entries.push({ name: f.name, data: await f.blob.arrayBuffer() });
  }
  const zip = createZip(entries);
  if (!zip.ok) throw new Error(zip.error);
  add('release-kit.zip', new Blob([new Uint8Array(zip.bytes)], { type: 'application/zip' }));
}
