import { useState, useEffect } from 'react';
const labels = {
  goal: 'What should change?',
  audience: 'Who is it for?',
  deliverables: 'What needs to ship?',
  criteria: 'How will we know it works?',
  avoid: 'What should we avoid?',
};
type Key = keyof typeof labels;
const keys = Object.keys(labels) as Key[];
export type Brief = Record<Key, string>;
type Entry = {
  revision: number;
  action: 'save' | 'accept' | 'decline' | 'propose';
  brief: Brief;
  reason: string;
  updatedAt: number;
};
export type Direction = {
  revision: number;
  current: Entry | null;
  pending: Entry | null;
  latest: Entry | null;
  history?: Entry[];
  creativeDirection: string;
};
const empty: Brief = { goal: '', audience: '', deliverables: '', criteria: '', avoid: '' };
const actions = { save: 'Saved', accept: 'Adopted', decline: 'Declined', propose: 'Agent proposed' };
const drafts = new Map<string, { brief: Brief; revision: number; reason: string }>();
export function ReadBrief({ brief, compare }: { brief: Brief; compare?: Brief }) {
  return (
    <dl className="brief-fields">
      {keys.map((key) =>
        compare && compare[key] === brief[key] ? null : brief[key] || compare?.[key] ? (
          <div key={key}>
            <dt>{labels[key]}</dt>
            {compare?.[key] && (
              <dd>
                <del>{compare[key]}</del>
              </dd>
            )}
            <dd>{brief[key] || 'Remove this field'}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
const plans = new Map<string, { entry: Entry; batchId: string; tasks: Step[] }>();
export function ProjectBrief({
  data,
  endpoint,
  canEdit,
  request,
  update,
  plan,
  sources = [],
  task,
}: {
  sources?: { id: string; name: string }[];
  task?: { title: string; reply: string; note: string; revision: number; id: string };
  data: Direction;
  endpoint: string;
  canEdit: boolean;
  request: (path: string, body?: unknown) => Promise<Direction>;
  update: (d: Direction) => void;
  plan?: () => void;
}) {
  const [reference, preview] = useState<{ criteria: string; avoid: string; revision: number }>();
  const [lesson, remember] = useState('');
  useEffect(() => remember(''), [task?.id, task?.revision]);
  async function loadReference(id: string) {
    preview(undefined);
    fail('');
    if (!id) return;
    lock(true);
    try {
      const response = await fetch('/api/projects/' + id + '/work/preferences');
      if (!response.ok) throw Error('Reopen Studio to check access to this brief.');
      const result = await response.json();
      if (!result.criteria && !result.avoid)
        throw Error('There are no saved criteria or exclusions in this brief.');
      preview(result);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const [planning, prepare] = useState<Entry | undefined>(plans.get(endpoint)?.entry);
  const [draft, set] = useState(drafts.get(endpoint));
  const [reason, explain] = useState({ revision: data.revision, value: '' });
  const [history, list] = useState<Entry[]>([]);
  const [busy, lock] = useState(false);
  const [message, say] = useState('');
  const [error, fail] = useState('');
  const { current, pending, revision } = data;
  const comment = reason.revision === revision ? reason.value : '';
  function edit(next?: typeof draft) {
    if (next) drafts.set(endpoint, next);
    else drafts.delete(endpoint);
    set(next);
    say('');
    fail('');
  }
  useEffect(() => {
    if (!draft && !comment && !planning) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [draft, comment, planning]);
  async function submit(action?: 'save' | 'accept' | 'decline') {
    lock(true);
    fail('');
    say('');
    try {
      const result = await request(
        endpoint,
        action
          ? {
              action,
              expectedRevision: action === 'save' ? draft?.revision : revision,
              reason: action === 'save' ? draft?.reason : comment,
              ...(action === 'save' ? { brief: draft?.brief } : {}),
            }
          : undefined,
      );
      update(result);
      if (action) {
        edit();
        list([]);
        say(
          action === 'decline'
            ? 'Proposal declined. The current brief stays in place.'
            : 'Brief saved for this studio.',
        );
      } else list(result.history ?? []);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function reuse(file?: File) {
    if (!file) return;
    try {
      if (file.size > 32768) throw Error();
      const value = JSON.parse(await file.text()).brief;
      if (
        !keys.every((key) => typeof value?.[key] === 'string' && value[key].length <= 600) ||
        !value.goal.trim()
      )
        throw Error();
      start(Object.fromEntries(keys.map((k) => [k, value[k]])) as Brief);
    } catch {
      fail('Choose a project brief JSON file downloaded from Studio.');
    }
  }
  function append(key: 'criteria' | 'avoid', value: string, reason: string) {
    const brief = draft?.brief ?? current?.brief ?? empty;
    const combined = [brief[key], value.trim()].filter(Boolean).join('\n');
    if (combined.length > 600) {
      fail(
        'Shorten the text or edit the existing field before combining it. Each field holds 600 characters.',
      );
      return;
    }
    edit({
      brief: { ...brief, [key]: combined },
      revision: draft?.revision ?? revision,
      reason: draft?.reason || reason,
    });
    remember('');
    requestAnimationFrame(() => document.getElementById('brief-' + key)?.focus());
  }
  const start = (brief: Brief = empty) => edit({ brief, revision, reason: '' });
  return (
    <section className="brief-sheet" aria-label="Project brief">
      <div className="spread">
        <h3>Project brief{current ? ' · ' + current.revision : ''}</h3>
        {canEdit && !draft && !pending && !planning && (
          <button className="secondary" onClick={() => start(current?.brief)}>
            {current ? 'Edit brief' : 'Write brief'}
          </button>
        )}
      </div>
      {current ? (
        <>
          <p className="brief-goal">{current.brief.goal}</p>
          <details>
            <summary>Audience, deliverables and criteria</summary>
            <ReadBrief brief={{ ...current.brief, goal: '' }} />
            {current.reason && <p>Why · {current.reason}</p>}
          </details>
        </>
      ) : (
        !draft &&
        !pending && (
          <p>
            {data.creativeDirection ||
              'Give everyone working here a shared goal and a way to judge the result.'}
          </p>
        )
      )}
      {pending && (
        <section className="work-response">
          <h3>Agent proposal</h3>
          <p>{pending.reason}</p>
          {current && keys.every((k) => current.brief[k] === pending.brief[k]) ? (
            <p>All fields match the current brief.</p>
          ) : (
            <ReadBrief brief={pending.brief} compare={current?.brief} />
          )}
          {canEdit && (
            <>
              <label>
                Reason for your decision
                <textarea
                  maxLength={600}
                  value={comment}
                  onChange={(e) => explain({ revision, value: e.target.value })}
                />
              </label>
              <div className="row">
                <button disabled={busy || !comment.trim()} onClick={() => submit('accept')}>
                  Adopt brief
                </button>
                <button
                  disabled={busy || !comment.trim()}
                  className="secondary"
                  onClick={() => submit('decline')}
                >
                  Decline proposal
                </button>
              </div>
              <small>
                This only changes the project brief. Publishing and spending permissions stay the same.
              </small>
            </>
          )}
        </section>
      )}
      {task && canEdit && !pending && !planning && (
        <details key={task.id} className="lesson">
          <summary>Keep a lesson from this task</summary>
          <p>{task.title}</p>
          {(task.reply || task.note) && <blockquote>{task.reply || task.note}</blockquote>}
          <label>
            What should carry forward?
            <textarea value={lesson} rows={2} maxLength={600} onChange={(e) => remember(e.target.value)} />
          </label>
          <div className="row">
            {(['criteria', 'avoid'] as const).map((key) => (
              <button
                type="button"
                key={key}
                className="secondary"
                disabled={busy || !lesson.trim()}
                onClick={() =>
                  append(key, lesson, 'From ' + task.title + ' · task revision ' + task.revision)
                }
              >
                {key === 'criteria' ? 'Add to draft criteria' : 'Add to draft exclusions'}
              </button>
            ))}
          </div>
          <small>Only the words you enter go into the draft. Review the brief before saving.</small>
        </details>
      )}
      {draft && canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit('save');
          }}
        >
          <fieldset disabled={busy}>
            <legend>Direction for this studio</legend>
            {sources.length > 0 && (
              <details>
                <summary>Reuse preferences from another studio</summary>
                <label>
                  Source studio
                  <select defaultValue="" onChange={(e) => void loadReference(e.target.value)}>
                    <option value="">Choose a studio…</option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                {reference && (
                  <>
                    <p>
                      From brief {reference.revision}. Choose the fields to copy. Everyone with access here
                      can read them once saved.
                    </p>
                    {(['criteria', 'avoid'] as const).map(
                      (key) =>
                        reference[key] && (
                          <div key={key}>
                            <p>{reference[key]}</p>
                            <button
                              type="button"
                              className="secondary"
                              disabled={draft.brief[key].includes(reference[key])}
                              onClick={() => append(key, reference[key], 'Reused project preferences')}
                            >
                              {key === 'criteria' ? 'Append criteria' : 'Append exclusions'}
                            </button>
                          </div>
                        ),
                    )}
                  </>
                )}
              </details>
            )}
            <div className="brief-fields">
              {keys.map((key) => (
                <label key={key}>
                  {labels[key]}
                  <textarea
                    maxLength={600}
                    id={'brief-' + key}
                    required={key === 'goal'}
                    rows={3}
                    placeholder={key === 'deliverables' ? 'One deliverable per line' : undefined}
                    value={draft.brief[key]}
                    onChange={(e) => edit({ ...draft, brief: { ...draft.brief, [key]: e.target.value } })}
                  />
                </label>
              ))}
              <label>
                Why this direction?
                <textarea
                  rows={3}
                  maxLength={600}
                  value={draft.reason}
                  onChange={(e) => edit({ ...draft, reason: e.target.value })}
                />
              </label>
            </div>
            {draft.revision !== revision && (
              <p role="alert">
                The brief changed while you were editing. Compare your draft with the current brief above.
                {!pending && (
                  <button type="button" className="secondary" onClick={() => edit({ ...draft, revision })}>
                    Keep my draft against the latest version
                  </button>
                )}
              </p>
            )}
            <div className="row">
              <button disabled={draft.revision !== revision || !draft.brief.goal.trim() || !!pending}>
                Save brief
              </button>
              <button className="quiet" type="button" onClick={() => edit()}>
                Cancel brief edit
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <div className="row">
        {plan && current && !draft && !planning && (
          <button className="secondary" onClick={() => prepare(current)}>
            Plan deliverables
          </button>
        )}
        {canEdit && !pending && !draft && !planning && (
          <details>
            <summary>Reuse a brief</summary>
            <label>
              Load only the five brief fields into a new draft
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  void reuse(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
          </details>
        )}
        {revision > 0 && (
          <button
            className="quiet"
            disabled={busy}
            aria-expanded={!!history.length}
            onClick={() => (history.length ? list([]) : submit())}
          >
            {history.length ? 'Hide brief history' : 'Brief history'}
          </button>
        )}
        {current && (
          <a
            download="project-brief.json"
            href={
              'data:application/json;charset=utf-8,' +
              encodeURIComponent(JSON.stringify({ brief: current.brief }, null, 2))
            }
          >
            Download private brief
          </a>
        )}
      </div>
      {planning && (
        <Planner
          entry={planning}
          endpoint={endpoint.replace('/brief', '/plan')}
          request={request}
          finish={(saved) => {
            plans.delete(endpoint);
            prepare(undefined);
            if (saved) {
              plan?.();
              say('Tasks saved. Open a task below to link a specific file or production.');
            }
          }}
        />
      )}
      {history.map((h) => (
        <details key={h.revision}>
          <summary>
            {h.revision} · {actions[h.action]} · {new Date(h.updatedAt).toLocaleDateString()}
          </summary>
          <p>{h.reason}</p>
          <ReadBrief brief={h.brief} />
          {canEdit && !pending && !draft && !planning && (
            <button
              className="secondary"
              onClick={() => {
                start(h.brief);
                list([]);
                requestAnimationFrame(() =>
                  document.querySelector<HTMLTextAreaElement>('.brief-sheet textarea')?.focus(),
                );
              }}
            >
              Use as new draft
            </button>
          )}
        </details>
      ))}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

type Step = { title: string; due: string; target: string; assigned: string };
const destinations = {
  library: 'Library',
  create: 'Create',
  assemble: 'Assemble',
  review: 'Review',
  publish: 'Publish',
  history: 'Jobs',
  settings: 'Settings',
};
function Planner({
  entry,
  endpoint,
  request,
  finish,
}: {
  entry: Entry;
  endpoint: string;
  request: (path: string, body?: unknown) => Promise<unknown>;
  finish: (saved: boolean) => void;
}) {
  const cacheKey = endpoint.replace('/plan', '/brief');
  const cached = plans.get(cacheKey);
  const [batchId] = useState(() => cached?.batchId ?? crypto.randomUUID().replaceAll('-', ''));
  const step = (title = ''): Step => ({ title, due: '', target: 'library', assigned: 'studio' });
  const [tasks, store] = useState(
    () =>
      cached?.tasks ??
      entry.brief.deliverables
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => step(t)),
  );
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  function write(tasks: Step[]) {
    plans.set(cacheKey, { entry, batchId, tasks });
    store(tasks);
  }
  function change(i: number, patch: Partial<Step>) {
    write(tasks.map((t, n) => (n === i ? { ...t, ...patch } : t)));
  }
  async function save() {
    lock(true);
    fail('');
    try {
      await request(endpoint, { batchId, expectedBriefRevision: entry.revision, tasks });
      finish(true);
    } catch (e) {
      fail((e as Error).message);
      lock(false);
    }
  }
  return (
    <form
      className="brief-plan"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy}>
        <legend>Plan from brief {entry.revision}</legend>
        <p>
          Edit each task before saving. Dates are reminders. Choosing Publish links to that section without
          sending anything.
        </p>
        {tasks.map((t, i) => (
          <div className="plan-step" key={i}>
            <label>
              Task {i + 1}
              <input
                required
                value={t.title}
                maxLength={120}
                onChange={(e) => change(i, { title: e.target.value })}
              />
              {t.title.length > 120 && <small>Shorten to 120 characters.</small>}
            </label>
            <label>
              Open in
              <select value={t.target} onChange={(e) => change(i, { target: e.target.value })}>
                {Object.entries(destinations).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Due
              <input type="date" value={t.due} onChange={(e) => change(i, { due: e.target.value })} />
            </label>
            <label>
              Assign to
              <select value={t.assigned} onChange={(e) => change(i, { assigned: e.target.value })}>
                <option value="studio">Studio editor</option>
                <option value="agent">Agent queue</option>
              </select>
            </label>
            <button
              className="quiet"
              type="button"
              aria-label={'Remove task ' + (i + 1)}
              onClick={() => write(tasks.filter((_, n) => i !== n))}
            >
              Remove
            </button>
          </div>
        ))}
        {tasks.length > 16 && <p role="alert">Keep up to 16 tasks in this plan.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={tasks.length >= 16}
            onClick={() => write([...tasks, step()])}
          >
            Add a task
          </button>
          <button
            disabled={
              !tasks.length ||
              tasks.length > 16 ||
              tasks.some((t) => !t.title.trim() || t.title.length > 120)
            }
          >
            Save {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
          </button>
          <button type="button" className="quiet" onClick={() => finish(false)}>
            Cancel plan
          </button>
        </div>
      </fieldset>
    </form>
  );
}
