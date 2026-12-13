import { useEffect, useRef, useState } from 'react';
import type { MediaAssetV1 } from './contracts';
import type { CutPlan, CutScene } from './cut-clock';
import { checkClock } from './cut-clock';
import { recut, phraseCuts } from './story-order';
import './story-edit.css';

type Story = CutPlan & { treatment: string };
type Props = {
  draft: Story;
  assets: MediaAssetV1[];
  cues: { startMs: number; endMs: number; text: string }[];
  disabled: boolean;
  changed: boolean;
  blocked: boolean;
  apply: (patch: Partial<Story>) => void;
  save: () => void;
  alternate: (title: string) => void;
  preview: (ms: number) => void;
};

// Read both ends of the chosen source range. Release the decoder once drawn.
function Frames({ asset, shot }: { asset: MediaAssetV1; shot: CutScene }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState('Reading frames…');
  const start = shot.inPointMs ?? 0;
  const end = start + shot.endMs - shot.startMs;
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, 640, 180);
    setStatus('Reading frames…');
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    let frame = 0;
    const release = () => {
      clearTimeout(timer);
      video.onloadedmetadata = video.onseeked = video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };
    const fail = () => {
      setStatus('Check this clip in the player.');
      release();
    };
    video.onerror = fail;
    video.onloadedmetadata = () => {
      if (end <= start || end > video.duration * 1000 + 40 || !video.videoWidth) return fail();
      video.currentTime = Math.min(start + 1, end - 0.1) / 1000;
    };
    video.onseeked = () => {
      const w = video.videoWidth,
        h = video.videoHeight;
      const scale = Math.min(318 / w, 180 / h);
      try {
        context.drawImage(
          video,
          frame * 322 + (318 - w * scale) / 2,
          (180 - h * scale) / 2,
          w * scale,
          h * scale,
        );
      } catch {
        return fail();
      }
      if (frame++ === 0) video.currentTime = Math.max(start, end - 50) / 1000;
      else {
        setStatus('');
        release();
      }
    };
    const timer = window.setTimeout(fail, 15000);
    video.src = asset.file;
    return release;
  }, [asset.file, start, end]);
  return (
    <>
      <canvas
        ref={canvas}
        width={640}
        height={180}
        aria-label={asset.title + ' opening and closing frames'}
      />
      <small>{status || 'First and last frames · ' + asset.title}</small>
    </>
  );
}

const guides = {
  Story: [
    'Who are we following and what do they want?',
    'What gets in their way?',
    'What do they do about it?',
    'What changed because of that choice?',
  ],
  'Music video': [
    'Which image belongs to the opening phrase?',
    'What changes when the music shifts?',
    'What movement carries into the next phrase?',
    'How does the first image look different now?',
  ],
  'Product demo': [
    'Show the task that takes too long.',
    'Show the action that changes it.',
    'Follow the same example through the next step.',
    'Show the result someone can use.',
  ],
  Documentary: [
    'What question does the opening raise?',
    'Which detail challenges our first impression?',
    'What evidence connects the two?',
    'What can we now say with confidence?',
  ],
};

export function StoryEdit({
  draft,
  assets,
  cues,
  disabled,
  changed,
  blocked,
  apply,
  save,
  alternate,
  preview,
}: Props) {
  const [open, setOpen] = useState(
    () => !draft.treatment && draft.scenes.every((s) => !s.direction && !s.selectedTakeId),
  );
  const [mode, setMode] = useState<keyof typeof guides>('Story');
  const [title, setTitle] = useState((draft.title.slice(0, 63) + ' · Second cut').trim());
  const [history, record] = useState<CutScene[][]>([]);
  const shots = draft.scenes;
  const cuts = phraseCuts(shots, cues);
  const valid = checkClock(draft);
  function arrange(from: number, to: number | null) {
    const next = recut(shots, from, to);
    if (next === shots) return;
    record([...history.slice(-19), shots]);
    apply({ scenes: next, endMs: next[next.length - 1].endMs });
  }
  const repeated = shots.some(
    (s, i) => s.direction.trim() && s.direction.trim() === shots[i - 1]?.direction.trim(),
  );
  return (
    <details
      className="story-edit"
      open={open}
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
      }}
    >
      <summary>Story and shot order · {shots.length} scenes</summary>
      {open && (
        <div className="story-body">
          <label>
            What should someone understand by the end?
            <textarea
              rows={3}
              disabled={disabled}
              maxLength={1200}
              value={draft.treatment}
              placeholder="The lighthouse runs itself. Its keeper still turns up for work. Follow the orange light from the empty office to his walk along the pier."
              onChange={(e) => apply({ treatment: e.target.value })}
            />
          </label>
          <label>
            Prompts for this edit
            <select value={mode} onChange={(e) => setMode(e.target.value as keyof typeof guides)}>
              {Object.keys(guides).map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
          <p>
            Look at the last frame of one shot and the first of the next. What carries across the cut? Try
            leaving a shot out. If the ending still works, you may have a tighter film.
          </p>
          {!valid && <p role="alert">Fix gaps and overlaps in scene times before rearranging shots.</p>}
          {repeated && (
            <p role="status">Two neighbouring scenes have the same direction. What changes in the second?</p>
          )}
          {cuts.length > 0 && (
            <p role="status">
              A caption continues past scene {cuts.join(', ')}. Check the singer or speaker across the cut.
            </p>
          )}
          <ol className="story-grid">
            {shots.map((shot, i) => {
              const video = assets.find((a) => a.id === shot.selectedTakeId && a.kind === 'video');
              const reference = assets.find((a) => a.id === shot.referenceAssetId && a.kind === 'image');
              const prompt =
                guides[mode][i === 0 ? 0 : i === shots.length - 1 ? 3 : i < shots.length / 2 ? 1 : 2];
              const words = cues.filter((c) => c.startMs < shot.endMs && c.endMs > shot.startMs);
              return (
                <li key={shot.id}>
                  <strong>
                    {i + 1} · {shot.startMs / 1000}–{shot.endMs / 1000}s
                  </strong>
                  <div className="story-pair">
                    {video ? (
                      <Frames asset={video} shot={shot} />
                    ) : reference ? (
                      <>
                        <img src={reference.file} alt={reference.title} />
                        <small>Reference only</small>
                      </>
                    ) : (
                      <small>No picture selected</small>
                    )}
                  </div>
                  {words.length > 0 && <p>{words.map((c) => c.text).join(' ')}</p>}
                  <label>
                    {prompt}
                    <textarea
                      aria-label={'Scene ' + (i + 1) + ' direction'}
                      value={shot.direction}
                      disabled={disabled}
                      rows={4}
                      maxLength={1200}
                      placeholder="Describe one visible action and the image it leaves us with."
                      onChange={(e) =>
                        apply({
                          scenes: shots.map((s) => (s === shot ? { ...s, direction: e.target.value } : s)),
                        })
                      }
                    />
                  </label>
                  <div className="row">
                    <button
                      type="button"
                      className="secondary"
                      disabled={!valid}
                      onClick={() => preview(Math.max(draft.startMs, shot.startMs - 1000))}
                    >
                      {i ? 'Watch into scene ' + (i + 1) : 'Watch opening'}
                    </button>
                    {!disabled && (
                      <>
                        <button
                          type="button"
                          className="quiet"
                          disabled={!valid || i === 0}
                          onClick={() => arrange(i, i - 1)}
                        >
                          Earlier
                        </button>
                        <button
                          type="button"
                          className="quiet"
                          disabled={!valid || i === shots.length - 1}
                          onClick={() => arrange(i, i + 1)}
                        >
                          Later
                        </button>
                        <button
                          type="button"
                          className="quiet"
                          disabled={!valid || shots.length <= 2}
                          onClick={() => arrange(i, null)}
                        >
                          Leave out
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {!disabled && (
            <>
              <p role="status">
                {(draft.endMs - draft.startMs) / 1000}s · Shots keep their length. The song and captions stay
                at their original times. Leaving out a shot shortens the end.
              </p>
              <div className="row">
                <button
                  type="button"
                  className="secondary"
                  disabled={!history.length}
                  onClick={() => {
                    const last = history[history.length - 1];
                    if (!last) return;
                    apply({ scenes: last, endMs: last[last.length - 1].endMs });
                    record(history.slice(0, -1));
                  }}
                >
                  Restore previous scene draft
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!valid || !changed || cues.some((c) => c.endMs > draft.endMs)}
                  onClick={save}
                >
                  Update original plan
                </button>
              </div>
              {cuts.includes(shots.length) && (
                <p role="alert">
                  This ending splits a caption. Move the end between lines to save a new cut.
                </p>
              )}
              <label>
                New cut title
                <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <p>
                Save this draft as a separate production. The original stays as saved. Only whole captions
                inside this cut carry over. Reviews stay with their videos.
              </p>
              {blocked && <p>Finish pending caption, direction or reference edits before saving a copy.</p>}
              <button
                type="button"
                disabled={blocked || !valid || !title.trim() || cuts.includes(shots.length)}
                onClick={() => alternate(title.trim())}
              >
                Save as a new cut
              </button>
            </>
          )}
        </div>
      )}
    </details>
  );
}
