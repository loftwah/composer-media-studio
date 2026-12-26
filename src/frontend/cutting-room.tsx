import { memo, useMemo, useEffect, useRef, useState } from 'react';
import type { GenerationV1, MediaAssetV1 } from './contracts';
import type { CaptionCue } from './local-captions';
import {
  matchEmptyScenes,
  analyseSound,
  checkClock,
  coverage,
  moveCut,
  suggestCuts,
  type SoundMap,
  type CutPlan,
  type CutScene,
} from './cut-clock';
import { CutRecovery } from './cut-recovery';
import { CutDelivery, type Delivery } from './cut-delivery';
import { paintMatte } from './cut-matte';
import './cutting-room.css';

const clock = (ms: number) => (ms / 1000).toFixed(3) + 's';
type Props = {
  delivery: Delivery;
  jump: { planId:string; revision:number; ms:number; watch?:boolean } | null;
  generations: GenerationV1[];
  plan: CutPlan;
  song: MediaAssetV1;
  assets: MediaAssetV1[];
  cues: CaptionCue[];
  disabled: boolean;
  dirty: boolean;
  exportBlocked: boolean;
  apply: (scenes: CutScene[]) => void;
  save: () => void;
};
export function CuttingRoom(props: Props) {
  const { plan, song } = props;
  if (!checkClock(plan))
    return <p role="status">Join the scene times without gaps or overlaps to preview this cut.</p>;
  if (song.sha256 !== plan.songSha256)
    return <p role="status">The song has changed. Reopen the project before previewing.</p>;
  return <Stage key={plan.startMs + '-' + plan.endMs + '-' + song.id} {...props} />;
}

// Playback updates the clock every 32 ms. The footage list only changes
// when the project library changes. Keep the selection on the live scene.
const FootageOptions = memo(function FootageOptions({ videos }: { videos: MediaAssetV1[] }) {
  return videos.map((v) => (
    <option key={v.id} value={v.id}>
      {v.title} · {v.durationMs ? clock(v.durationMs) : '?'} · {v.id.slice(-6)}
    </option>
  ));
});

function Stage({
  jump,
  delivery,
  plan,
  generations,
  song,
  assets,
  cues,
  disabled,
  dirty,
  exportBlocked,
  apply,
  save,
}: Props) {
  const { scenes, startMs, endMs } = plan;
  const audio = useRef<HTMLAudioElement>(null);
  const pictures = useRef<(HTMLVideoElement | null)[]>([]);
  const [at, setAt] = useState(startMs);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [message, setMessage] = useState('');
  const [fit, setFit] = useState<'cover' | 'contain' | 'soft'>('soft');
  const [preview, setPreview] = useState('');
  const aspect = preview || plan.aspect;
  const matte = useRef<HTMLCanvasElement>(null);
  const thumbs = useRef<(HTMLCanvasElement | null)[]>([]);
  const foreground = fit === 'soft' ? 'contain' : fit;
  const [loaded, setLoaded] = useState(0);
  const [sound, setSound] = useState<SoundMap>();
  const [analysing, setAnalysing] = useState(false);
  const task = useRef<AbortController | null>(null);
  const drag = useRef<CutScene[] | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ before: CutScene[]; after: CutScene[] }[]>([]);
  const [redo, setRedo] = useState<typeof undo>([]);
  const videos = useMemo(() => assets.filter((a) => a.kind === 'video'), [assets]);
  const matches = useMemo(() => matchEmptyScenes(scenes, assets, generations), [scenes, assets, generations]);
  const takes = scenes.map((s) => videos.find((v) => v.id === s.selectedTakeId));
  const issues = scenes.map((s, i) => coverage(s, takes[i]));
  const index = scenes.findIndex((s) => at < s.endMs);
  const scene = scenes[index],
    take = takes[index];
  const frame = assets.find((a) => a.id === scene.referenceAssetId && a.kind === 'image');
  const cue = cues.find((c) => c.startMs <= at && at < c.endMs);
  const span = endMs - startMs;
  const point = scene.inPointMs ?? 0;
  const maxPoint = Math.max(0, (take?.durationMs ?? 0) - scene.endMs + scene.startMs);
  const job = generations.find(
    (j) => take && j.assetId === take.id && j.status === 'saved' && j.kind === 'video',
  );
  const next = useMemo(() => (sound ? suggestCuts(scenes, sound, videos) : scenes), [scenes, sound, videos]);
  const changes = next.flatMap((s, i) =>
    s.endMs === scenes[i].endMs ? [] : [`Cut ${i + 1} · ${clock(scenes[i].endMs)} → ${clock(s.endMs)}`],
  );
  const canUndo = undo.at(-1)?.after === scenes,
    canRedo = redo.at(-1)?.before === scenes;
  const unavailable = issues.findIndex(Boolean);
  const sourceMs = at - scene.startMs + point;
  const short = take?.durationMs && sourceMs >= take.durationMs;
  const block = exportBlocked
    ? 'Save the scene plan and any caption changes before exporting.'
    : unavailable >= 0
      ? `Scene ${unavailable + 1} · ${issues[unavailable]}`
      : takes.some((v) => (v?.durationMs ?? 0) > 16000)
        ? 'The renderer accepts source clips of up to 16 seconds.'
        : '';

  const playhead = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!jump || jump.planId !== plan.id || jump.revision !== plan.revision || (dirty && !jump.watch)) return;
    pause();
    seek(startMs + jump.ms);
    if (jump.watch) {
      setLoop(false);
      void audio.current?.play().catch(()=>setMessage('Press Play cut to watch this transition.'));
    }
    playhead.current?.focus();
    playhead.current?.scrollIntoView({block: 'center'});
  }, [jump]);

  function pause() {
    audio.current?.pause();
    setPlaying(false);
  }
  function seek(ms: number) {
    const time = Math.max(startMs, Math.min(endMs - 1, Math.round(ms)));
    if (audio.current) audio.current.currentTime = time / 1000;
    setAt(time);
  }
  async function play() {
    if (!audio.current) return;
    setMessage('');
    if (at >= endMs - 1) seek(loop ? scene.startMs : startMs);
    else seek(at);
    try {
      await audio.current.play();
    } catch (e) {
      if ((e as Error).name !== 'AbortError')
        setMessage('Could not play the song. Check its file in the library.');
    }
  }
  function edit(after: CutScene[]) {
    if (disabled || after === scenes) return;
    pause();
    const before = drag.current ?? scenes;
    const steps = canUndo ? undo.slice(-29) : [];
    if (steps.at(-1)?.before === before) steps.pop();
    setUndo([...steps, { before, after }]);
    setRedo([]);
    apply(after);
  }
  function patch(fields: Partial<CutScene>) {
    edit(scenes.map((s, i) => (i === index ? { ...s, ...fields } : s)));
  }
  useEffect(() => {
    const player = audio.current;
    const hide = () => {
      if (document.hidden) player?.pause();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      player?.pause();
      task.current?.abort();
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  useEffect(() => {
    const player = audio.current;
    if (!playing || !player) return;
    let id = 0,
      last = -100;
    function tick() {
      if (!player || player.paused) return;
      const time = Math.floor(player.currentTime * 1000);
      if (loop && (time >= scene.endMs || time < scene.startMs - 2)) seek(scene.startMs);
      else if (time >= endMs) {
        pause();
        setAt(endMs - 1);
        return;
      } else if (Math.abs(time - last) >= 32) {
        setAt(Math.max(startMs, time));
        last = time;
      }
      id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, loop, scene, startMs, endMs]);
  useEffect(() => {
    pictures.current.forEach((v, i) => {
      if (!v) return;
      if (i !== index || short) {
        if (!v.paused) v.pause();
        return;
      }
      const offset = sourceMs / 1000;
      if (!v.seeking && Math.abs(v.currentTime - offset) > (playing ? 0.09 : 0.001)) v.currentTime = offset;
      if (playing && v.paused && !v.ended && !v.error && !v.seeking)
        void v.play().catch((e) => {
          if (e.name !== 'AbortError') {
            pause();
            setMessage('This clip could not play. Choose another take.');
          }
        });
      if (!playing && !v.paused) v.pause();
    });
  }, [index, sourceMs, playing, take, short, loaded]);
  useEffect(() => {
    pictures.current.forEach((video, i) => {
      const thumb = thumbs.current[i];
      if (!thumb || !video || video.readyState < 2 || video.seeking || thumb.dataset.drawn) return;
      const w = video.videoWidth,
        h = video.videoHeight,
        scale = Math.max(160 / w, 90 / h);
      if (!w || !h) return;
      const ctx = thumb.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, (160 - w * scale) / 2, (90 - h * scale) / 2, w * scale, h * scale);
      // A metadata-only decoder may expose dimensions before its first drawable frame.
      if (ctx.getImageData(80, 45, 1, 1).data[3]) thumb.dataset.drawn = 'true';
    });
    const v = pictures.current[index],
      background = matte.current?.getContext('2d');
    if (v && background && v.readyState >= 2 && !short)
      paintMatte(background, v, v.videoWidth, v.videoHeight);
  }, [at, index, loaded, aspect, fit, short, take]);
  async function analyse() {
    const controller = new AbortController();
    task.current = controller;
    setAnalysing(true);
    setMessage('');
    try {
      const { decodeSong } = await import('./cut-export');
      const decoded = await decodeSong(song, controller.signal);
      controller.signal.throwIfAborted();
      setSound(
        analyseSound(
          Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)),
          decoded.sampleRate,
          startMs,
          endMs,
        ),
      );
    } catch (e) {
      if (!controller.signal.aborted) setMessage((e as Error).message);
    } finally {
      setAnalysing(false);
    }
  }
  return (
    <section className="cut-room" aria-label="Rough cut">
      <div className="spread">
        <h4>Rough cut</h4>
        <span>
          {issues.filter((x) => !x).length} of {scenes.length} scenes covered · {span / 1000}s
        </span>
      </div>
      <audio
        ref={audio}
        preload="metadata"
        src={song.file}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          if (loop && audio.current) {
            seek(scene.startMs);
            void audio.current.play().catch(() => setMessage('Press Play cut to resume.'));
          } else {
            setAt(endMs - 1);
            setPlaying(false);
          }
        }}
      />
      <div className="cut-workspace">
        <div>
          <div className="cut-monitor">
            <div className="cut-frame" style={{ aspectRatio: aspect.replace(':', '/') }}>
              {fit === 'soft' && take && !short && (
                <canvas
                  key={take.id}
                  aria-hidden="true"
                  ref={matte}
                  width={aspect === '16:9' ? 30 : 16}
                  height={aspect === '9:16' ? 30 : 16}
                />
              )}
              {takes.map(
                (v, i) =>
                  v && (
                    <video
                      key={scenes[i].id + v.id}
                      data-cut-picture=""
                      muted
                      playsInline
                      ref={(node) => {
                        pictures.current[i] = node;
                      }}
                      preload="metadata"
                      src={v.file}
                      aria-label={`Scene ${i + 1} picture`}
                      style={{
                        objectFit: foreground,
                        visibility: i === index && !short ? 'visible' : 'hidden',
                      }}
                      onLoadedData={() => setLoaded((n) => n + 1)}
                      onCanPlay={() => setLoaded((n) => n + 1)}
                      onSeeked={() => {
                        if (!playing) setLoaded((n) => n + 1);
                      }}
                      onError={() => setBroken((old) => (old.includes(v.id) ? old : [...old, v.id]))}
                    />
                  ),
              )}
              {!take && frame && <img src={frame.file} alt={frame.title} style={{ objectFit: foreground }} />}
              {(!take || short || broken.includes(take.id)) && (
                <span className="cut-placeholder">
                  {short
                    ? 'Take ends here'
                    : take
                      ? 'Preview unavailable'
                      : frame
                        ? 'Reference still'
                        : scene.direction || 'Choose a take'}
                </span>
              )}
              {cue && (
                <span className="cut-caption">
                  {cue.speaker && cue.speaker + ': '}
                  {cue.text}
                </span>
              )}
            </div>
          </div>
          <div className="cut-transport">
            <button type="button" onClick={() => (playing ? pause() : void play())}>
              {playing ? 'Pause cut' : 'Play cut'}
            </button>
            <label className="song-check">
              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Loop scene
            </label>
            <span>
              {clock(at)} / {clock(endMs)}
            </span>
          </div>
          <div className="cut-clock">
            {sound && (
              <svg viewBox="0 0 400 64" preserveAspectRatio="none" aria-hidden="true">
                {sound.peaks.map((p, i) => (
                  <path key={i} d={`M${i} ${32 - p * 31}v${Math.max(1, p * 62)}`} stroke="currentColor" />
                ))}
              </svg>
            )}
            {scenes.slice(1).map((s) => (
              <i key={s.id} style={{ left: ((s.startMs - startMs) / span) * 100 + '%' }} />
            ))}
            <i className="cut-head" style={{ left: ((at - startMs) / span) * 100 + '%' }} />
            <input
              type="range"
              ref={playhead}
              aria-label="Song playhead"
              aria-valuetext={clock(at)}
              min={startMs}
              max={endMs - 1}
              step={1}
              value={at}
              onChange={(e) => seek(e.target.valueAsNumber)}
            />
          </div>
          {cues.length > 0 && (
            <div className="cut-cues" aria-hidden="true">
              {cues
                .filter((c) => c.endMs > startMs && c.startMs < endMs)
                .map((c) => (
                  <span
                    key={c.id}
                    style={{
                      left: (100 * (Math.max(startMs, c.startMs) - startMs)) / span + '%',
                      width: (100 * (Math.min(endMs, c.endMs) - Math.max(c.startMs, startMs))) / span + '%',
                    }}
                  >
                    {c.text}
                  </span>
                ))}
            </div>
          )}
          <div className="cut-strip">
            {scenes.map((s, i) => (
              <button
                type="button"
                key={s.id}
                style={{ flexGrow: s.endMs - s.startMs }}
                aria-label={`Jump to scene ${i + 1}${issues[i] ? ', ' + issues[i] : ''}`}
                aria-pressed={i === index}
                onClick={() => seek(s.startMs)}
              >
                <canvas
                  key={s.selectedTakeId}
                  aria-hidden="true"
                  ref={(node) => {
                    thumbs.current[i] = node;
                  }}
                  width="160"
                  height="90"
                />
                <span>
                  {i + 1}
                  {issues[i] ? ' *' : ''}
                </span>
              </button>
            ))}
          </div>
          <div className="row">
            <button
              type="button"
              className="secondary"
              disabled={analysing || !!sound}
              onClick={() => void analyse()}
            >
              {analysing ? 'Reading audio…' : sound ? 'Waveform ready' : 'Analyse song'}
            </button>
            {analysing && (
              <button type="button" className="secondary" onClick={() => task.current?.abort()}>
                Cancel analysis
              </button>
            )}
            {sound && <span>{sound.attacks.length} sharp rises in volume</span>}
          </div>
          {sound && (
            <>
              <p className="small">
                {changes.length
                  ? changes.join(' · ')
                  : 'No closer attacks fit the current footage within 300 ms of a cut.'}
              </p>
              {changes.length > 0 && (
                <button type="button" disabled={disabled} onClick={() => edit(next)}>
                  Align cuts to sound
                </button>
              )}
            </>
          )}
        </div>
        <div className="cut-inspector">
          <strong>
            Scene {index + 1} · {clock(scene.startMs)} – {clock(scene.endMs)}
          </strong>
          <label>
            Monitor frame
            <select value={preview} onChange={(e) => setPreview(e.target.value)}>
              <option value="">Film · {plan.aspect}</option>
              <option value="16:9">Landscape · 16:9</option>
              <option value="9:16">Vertical · 9:16</option>
              <option value="1:1">Square · 1:1</option>
            </select>
          </label>
          <label>
            Preview and export
            <select value={fit} onChange={(e) => setFit(e.target.value as typeof fit)}>
              <option value="soft">Soft background</option>
              <option value="contain">Fit whole picture</option>
              <option value="cover">Centre crop</option>
            </select>
          </label>
          {job && (
            <span className="small">
              {job.model} ·{' '}
              {job.costAllocatedMicro == null
                ? 'Allocation unknown'
                : `$${(job.costAllocatedMicro / 1000000).toFixed(4)} allocated (estimate)`}
            </span>
          )}
          <fieldset
            disabled={disabled}
            onPointerDown={(e) => {
              if (e.target instanceof HTMLInputElement && e.target.type === 'range') {
                drag.current = scenes;
                e.target.setPointerCapture(e.pointerId);
              }
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            <label>
              Scene footage
              <select
                value={scene.selectedTakeId ?? ''}
                onChange={(e) => patch({ selectedTakeId: e.target.value || null, inPointMs: 0 })}
              >
                <option value="">No take</option>
                <FootageOptions videos={videos} />
              </select>
            </label>
            {scene.takeNotes?.map((n) => {
              const v = videos.find((v) => v.id === n.assetId);
              return (
                v && (
                  <button
                    key={n.assetId}
                    type="button"
                    className="secondary"
                    aria-pressed={v.id === take?.id}
                    onClick={() => {
                      if (v.id !== take?.id) patch({ selectedTakeId: v.id, inPointMs: 0 });
                    }}
                  >
                    {v.title} · {n.note || v.id.slice(-6)}
                  </button>
                )
              );
            })}
            {issues[index] && <span role="status">{issues[index]}</span>}
            {take && (
              <label>
                Source in-point · {clock(point)}
                <input
                  type="range"
                  min={0}
                  max={Math.max(maxPoint, point)}
                  step={1}
                  value={point}
                  onChange={(e) => patch({ inPointMs: Math.min(maxPoint, e.target.valueAsNumber) })}
                />
              </label>
            )}
            {index < scenes.length - 1 && (
              <label>
                Cut to scene {index + 2} · {clock(scene.endMs)}
                <input
                  type="range"
                  min={scene.startMs + 1}
                  max={scenes[index + 1].endMs - 1}
                  step={1}
                  value={scene.endMs}
                  onChange={(e) => {
                    const ms = e.target.valueAsNumber;
                    edit(moveCut(scenes, index, ms));
                    if (ms <= at) seek(ms - 1);
                  }}
                />
              </label>
            )}
            <div className="row">
              <button
                type="button"
                className="secondary"
                disabled={!canUndo}
                onClick={() => {
                  const item = undo.at(-1)!;
                  pause();
                  apply(item.before);
                  setUndo(undo.slice(0, -1));
                  setRedo([...redo, item]);
                }}
              >
                Undo edit
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!canRedo}
                onClick={() => {
                  const item = redo.at(-1)!;
                  pause();
                  apply(item.after);
                  setRedo(redo.slice(0, -1));
                  setUndo([...undo, item]);
                }}
              >
                Redo edit
              </button>
              <button type="button" disabled={!dirty} onClick={save}>
                Save cut
              </button>
            </div>
          </fieldset>
          <p className="small">
            The clock follows the song. Picture playback is approximate. An asterisk marks a scene that needs
            footage or a trim. Save cut also saves your other scene edits.
          </p>
        </div>
      </div>
      {matches.length > 0 && (
        <details className="scene-media-review">
          <summary>
            Review matches for {matches.length} empty {matches.length === 1 ? 'scene' : 'scenes'}
          </summary>
          <p>Only clips long enough for the scene are included. Review any notes before applying.</p>
          {matches.map((m) => (
            <p key={m.id}>
              Scene {m.index + 1} · {m.title} · {clock(m.ms)} ·{' '}
              {m.shortlist ? 'Shortlisted' : 'Generated from the same still'} {m.note}
            </p>
          ))}
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              edit(
                scenes.map((s, i) => {
                  const match = matches.find((m) => m.index === i);
                  return match ? { ...s, selectedTakeId: match.id, inPointMs: 0 } : s;
                }),
              )
            }
          >
            Fill matched scenes in draft
          </button>
        </details>
      )}
      {message && <p role="alert">{message}</p>}
      <CutRecovery plan={plan} assets={assets} disabled={disabled} apply={edit} />
      <CutDelivery delivery={delivery}
        key={plan.revision}
        plan={plan}
        assets={assets}
        cues={cues}
        fit={fit}
        blocked={block}
        stop={pause}
        locate={ms => {
          pause();
          seek(ms);
          playhead.current?.focus({ preventScroll: true });
          playhead.current?.scrollIntoView({ block: 'center' });
        }}
      />
    </section>
  );
}
