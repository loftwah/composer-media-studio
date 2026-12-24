import { useRef, useState } from 'react';
import {
  readLibrary,
  planDirection,
  type Library,
} from '../lib/reference-direction';
import './reference-direction.css';

type Scene = { spoken: string; visual: string };
type Draft = {
  title: string;
  brief: string;
  cta: string;
  audience: string;
  aspect: string;
  targetSeconds: number;
  scenes: Scene[];
};

function download(value: unknown, file: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2) + '\n'], {
      type: 'application/json',
    }),
  );
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function Direction({
  draft,
  projectId,
  busy,
  apply,
}: {
  draft: Draft;
  projectId: string;
  busy: boolean;
  apply: (scenes: Scene[]) => void;
}) {
  const [pack, setPack] = useState<Library | null>(null);
  const [failure, fail] = useState('');
  const [names, setNames] = useState('');
  const [choice, choose] = useState('');
  const [actual, measure] = useState('');
  const seq = useRef(0);
  const prior = useRef<Library | null>(null);
  function clear() {
    seq.current++;
    setPack(null);
    fail('');
    setNames('');
    choose('');
  }
  async function open(file: File) {
    clear();
    const pending = seq.current;
    try {
      if (file.size > 262144) throw Error('Choose a file up to 256 KiB.');
      const raw = await file.text();
      if (pending !== seq.current) return;
      const next = readLibrary(raw, projectId, prior.current ?? undefined);
      setPack(next);
      prior.current = next;
    } catch (e) {
      if (pending === seq.current)
        fail(e instanceof Error ? e.message : 'Could not read this file.');
    }
  }
  const query = {
    ...draft,
    projectId,
    influences: names
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    mode: pack ? 'suggest' : 'none',
    actualSeconds: actual ? Number(actual) : null,
    choice: choice || undefined,
  };
  let plan, error;
  try {
    plan = planDirection(pack, query);
  } catch (e) {
    error = (e as Error).message;
  }
  const scenes = plan?.timeline.map(({ visual, spoken, suggestion }) => ({
    visual: visual || suggestion || '',
    spoken,
  }));
  return (
    <details className="reference-direction">
      <summary>Plan shots from your brief</summary>
      <p>
        Write your scenes below. Start with your own ideas or choose a local
        direction file for {projectId}. Only the visual ideas you add to your
        draft travel with it when you save. Keep the downloaded plan private.
      </p>
      <div className="row">
        <label>
          Direction file
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void open(f);
            }}
          />
        </label>
        <label>
          Measured cut in seconds (optional)
          <input
            type="number"
            min="0.001"
            step="any"
            value={actual}
            onChange={(e) => measure(e.target.value)}
          />
        </label>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {pack && (
        <>
          <div className="row">
            <label>
              Influences, separated by commas
              <input
                value={names}
                onChange={(e) => setNames(e.target.value)}
                maxLength={400}
              />
            </label>
            <label>
              Treatment
              <select value={choice} onChange={(e) => choose(e.target.value)}>
                <option value="">Suggest from my brief</option>
                {pack.recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="quiet" onClick={clear}>
              Remove references
            </button>
          </div>
          <p className="small">
            Revision {pack.revision} ·{' '}
            {[...new Set(pack.studies.map((s) => s.creator))].join(', ')}
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {plan && (
        <>
          {pack && !plan.treatments.length && (
            <p>No match yet. Add detail to the brief or choose a treatment.</p>
          )}
          {plan.treatments.map(({ recipe: r, cues, names }) => (
            <section key={r.id}>
              <h3>{r.name}</h3>
              <small>
                {[...names, ...cues].join(' · ') || 'Selected by you'}
              </small>
              <p>
                {r.hook} {r.pacing} {r.packaging}
              </p>
              <p>{r.avoid}</p>
              <ol>
                {r.beats.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ol>
            </section>
          ))}
          {!!plan.sources.length && (
            <details>
              <summary>
                Evidence from {plan.distinctWorks} distinct works or samples
              </summary>
              {plan.sources.map((s) => (
                <section key={s.id}>
                  <h4>
                    {s.creator} · {s.surface} · {s.format}
                  </h4>
                  <small>
                    {s.anchor} · {s.atSeconds}s · {s.observedOn} · Sample of{' '}
                    {s.sampleSize}
                  </small>
                  <p>{s.observed}</p>
                  {s.metrics.map((m, i) => (
                    <p key={i}>
                      {m.median === null
                        ? 'Range'
                        : (m.samples === 1 ? '' : 'Median ') + m.median}{' '}
                      {m.range && (m.samples > 1 || m.median === null)
                        ? '(' + m.range.join(' to ') + ') '
                        : ''}{' '}
                      {m.unit} · {m.method} (n={m.samples})
                    </p>
                  ))}
                  <p>
                    Try this idea. {s.inference} {s.tradeoff}
                  </p>
                  <p>
                    {s.rights}{' '}
                    {s.missing.length
                      ? 'Unknown · ' + s.missing.join(', ')
                      : ''}
                  </p>
                </section>
              ))}
            </details>
          )}
          <p role="status">
            Target {plan.targetSeconds}s · {plan.words} words
            {plan.words
              ? ' · about ' + plan.estimatedSeconds + 's at 140 wpm'
              : ''}{' '}
            ·{' '}
            {plan.actualSeconds === null
              ? 'Cut unmeasured'
              : 'Cut ' +
                plan.actualSeconds +
                's (' +
                plan.difference!.toFixed(2) +
                's from target)'}
          </p>
          <ol>
            {plan.timeline.map((s, i) => (
              <li key={i}>
                {s.startMs / 1000}–{s.endMs / 1000}s ·{' '}
                {s.visual || s.suggestion || 'Visual open'} {s.spoken}
              </li>
            ))}
          </ol>
          <p className="small">{plan.review}</p>
          <div className="row">
            {scenes &&
              scenes.some((s, i) => s.visual !== draft.scenes[i].visual) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => apply(scenes)}
                >
                  Fill empty visual ideas
                </button>
              )}
            <button
              type="button"
              className="secondary"
              onClick={() => download(plan, 'shot-plan.json')}
            >
              Download shot plan
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => download(query, 'brief.json')}
            >
              Download brief
            </button>
          </div>
        </>
      )}
    </details>
  );
}
