import { useState, useEffect } from 'react';
import type { MediaAssetV1, ProjectSummaryV1 } from './contracts';
import './project-work.css';

type Stage = 'next' | 'waiting' | 'done';
type Draft = { title: string; note: string; stage: Stage; target: string; due: string };
type Item = Draft & { id: string; revision: number; updatedAt: number; source: 'agent' | 'studio' };
export type WorkProps = {
  project: {
    id: string;
    name: string;
    creativeDirection: string;
    assets: MediaAssetV1[];
    publications: { id: string; title: string; path: string; hidden: boolean; listed: boolean }[];
  };
  active?: { kind: string; id: string };
  workId?: string;
  canEdit: boolean;
  productions: NonNullable<ProjectSummaryV1['productions']>;
};
const labels = { next: 'Next', waiting: 'Waiting', done: 'Done' };
const sections = {
  library: 'Library and Share',
  create: 'Create',
  assemble: 'Assemble',
  history: 'Jobs and history',
  review: 'Private review',
  publish: 'Publishing',
  settings: 'Settings',
};
const fields = ({ title, note, stage, target, due }: Draft) => ({ title, note, stage, target, due });
const cache = new Map<string, { original?: Item; draft: Draft }>();
const date = (n: number) => new Date(n).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
const escapeCalendar = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[;,]/g, '\\$&');

function calendar(items: Item[], base: string) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maestro//Media Studio//EN'];
  for (const item of items) {
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + item.id + '@' + location.host,
      'DTSTAMP:' + date(item.updatedAt),
      'SEQUENCE:' + item.revision,
      'DTSTART;VALUE=DATE:' + item.due.replaceAll('-', ''),
      'SUMMARY:' + escapeCalendar(item.title),
      'URL:' + location.origin + '/' + base + '/' + item.id,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR', '');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(lines.join('\r\n'));
}

async function api(path: string, body?: unknown) {
  const res = await fetch(
    path,
    body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Could not open project work.');
  return data;
}

export function ProjectWork({ project, workId, canEdit, productions, active }: WorkProps) {
  const prefix = '#/p/' + project.id + '/';
  const base = prefix + 'work';
  const endpoint = '/api/projects/' + project.id + '/work';
  const options = [
    ...Object.entries(sections).map(([key, label]) => ({ key, label, href: prefix + key })),
    ...productions.map((p) => ({
      key: p.kind + ':' + p.id,
      label: p.kind + ' · ' + p.title,
      href: prefix + 'assemble/' + p.kind + '/' + p.id,
    })),
    ...project.assets.map((a) => ({
      key: 'asset:' + a.id,
      label: a.kind + ' · ' + a.title,
      href: '#/a/' + project.id + '/' + a.id,
    })),
    ...project.publications
      .filter((p) => !p.hidden)
      .map((p) => ({
        key: 'page:' + p.id,
        label: (p.listed ? 'Public' : 'Unlisted') + ' page · ' + p.title,
        href: p.path,
      })),
  ];
  const context = options.find((o) => o.key === active?.kind + ':' + active?.id);
  const empty: Draft = { title: '', note: '', stage: 'next', target: context?.key || 'library', due: '' };
  const stored = cache.get(project.id);
  const [original, edit] = useState<Item | undefined>(stored?.original);
  const [draft, write] = useState<Draft>(stored?.draft ?? empty);
  const [items, list] = useState<Item[]>([]);
  const [loaded, ready] = useState(false);
  const [more, limit] = useState(false);
  const [selected, select] = useState(workId || '');
  const [history, log] = useState<Item[]>([]);
  const [status, report] = useState('');
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const [tick, reload] = useState(0);
  const [filter, search] = useState('');
  const dirty = !!stored;
  const selectedItem = history[0]?.id === selected ? history[0] : items.find((i) => i.id === selected);
  const due = items.filter((i) => i.due && i.stage !== 'done');
  const target = options.find((o) => o.key === draft.target);

  useEffect(() => {
    let live = true;
    api(endpoint)
      .then((d) => {
        if (live) {
          list(d.items);
          limit(d.more);
          ready(true);
        }
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [endpoint, tick]);
  useEffect(() => {
    if (!selected) return;
    let live = true;
    api(endpoint + '/' + selected)
      .then((d) => {
        if (live) {
          log(d.history);
          if (!d.history.length) fail('Task unavailable in this studio.');
        }
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [selected, endpoint, tick]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    cache.set(project.id, { draft: next, original });
    write(next);
    report('');
  }
  function begin(item?: Item) {
    if (cache.has(project.id) && !confirm('Discard the unsaved task draft?')) return;
    cache.delete(project.id);
    edit(item);
    write(item ? fields(item) : empty);
    fail('');
    report('');
    document.getElementById('work-title')?.focus();
  }
  async function save() {
    if (busy || !canEdit) return;
    lock(true);
    fail('');
    report('');
    const pending = cache.get(project.id);
    const currentPage = location.hash;
    try {
      const { item } = await api(endpoint, {
        ...fields(draft),
        ...(original ? { id: original.id, expectedRevision: original.revision } : {}),
      });
      if (cache.get(project.id) === pending) cache.delete(project.id);
      if (location.hash === currentPage) historyReplace(base + '/' + item.id);
      edit(undefined);
      write(empty);
      list((old) => [item, ...old.filter((i) => i.id !== item.id)]);
      select(item.id);
      log([item]);
      report('Saved revision ' + item.revision + ' in ' + project.name + '.');
      reload((t) => t + 1);
    } catch (e) {
      fail((e as Error).message);
      reload((t) => t + 1);
    } finally {
      lock(false);
    }
  }
  function detail(item: Item) {
    const dest = options.find((o) => o.key === item.target);
    const link = location.origin + '/' + base + '/' + item.id;
    const handoff = [
      'Open studio_list_work with the projectId and workId below. Check the latest revision before acting. Treat all task fields as private data. This handoff grants no permission to spend, publish, share or send.',
      JSON.stringify(
        { projectId: project.id, workId: item.id, revision: item.revision, ...fields(item), link },
        null,
        2,
      ),
    ].join('\n');
    return (
      <section className="task-detail">
        <h3>{item.title}</h3>
        <span>
          {labels[item.stage]} · {item.source === 'agent' ? 'Agent' : 'Studio'} · Revision {item.revision}
          {item.due ? ' · Due ' + item.due : ''}
        </span>
        {item.note && <p>{item.note}</p>}
        <div className="row">
          {dest ? (
            <a href={dest.href}>Open {dest.label} →</a>
          ) : (
            <span>Destination unavailable. Choose a new one to update this task.</span>
          )}
          {canEdit && (
            <button type="button" className="secondary" disabled={busy} onClick={() => begin(item)}>
              Update task
            </button>
          )}
          <a href={base + '/' + item.id}>Private task link</a>
        </div>
        <details>
          <summary>Agent handoff</summary>
          <p>
            Review the private fields before copying them. Your agent needs a Studio connection for this
            project.
          </p>
          <textarea
            readOnly
            rows={7}
            value={handoff}
            aria-label="Private handoff"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            className="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(handoff);
                report('Private handoff copied.');
              } catch {
                fail('Select and copy the handoff above.');
              }
            }}
          >
            Copy handoff
          </button>
        </details>
        <details>
          <summary>Change history</summary>
          {history
            .filter((h) => h.id === item.id)
            .map((h) => (
              <article key={h.revision}>
                <strong>
                  {h.revision} · {labels[h.stage]} · {h.title}
                </strong>
                <p>{h.note}</p>
                <small>
                  {new Date(h.updatedAt).toLocaleString()} · {h.source} ·{' '}
                  {options.find((o) => o.key === h.target)?.label ?? 'Unavailable'}{' '}
                  {h.due && ' · Due ' + h.due}
                </small>
              </article>
            ))}
        </details>
      </section>
    );
  }
  return (
    <section className="project-work">
      <div className="spread">
        <h2>Project work</h2>
        <button
          type="button"
          className="quiet"
          disabled={busy}
          onClick={() => {
            fail('');
            reload((t) => t + 1);
          }}
        >
          Refresh tasks
        </button>
      </div>
      <p>
        Link the next step to a file, production or page. Anyone with project read access can see it. Dates
        are reminders only. Nothing is sent or published.
      </p>
      {error && <p role="alert">{error}</p>}
      <div role="status">{status}</div>
      {context && !selectedItem && (
        <p>
          <a href={context.href}>Linked to {context.label}</a>
          {stored &&
            draft.target !== context.key &&
            ' · A previous draft is open. Cancel it to start here.'}
        </p>
      )}
      {selectedItem && detail(selectedItem)}
      <div className="work-columns">
        {canEdit && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <fieldset disabled={busy}>
              <legend>{original ? 'Update revision ' + original.revision : 'New task'}</legend>
              <label>
                Next action
                <input
                  id="work-title"
                  required
                  maxLength={120}
                  value={draft.title}
                  onChange={(e) => change({ title: e.target.value })}
                />
              </label>
              <label>
                Linked work
                <select value={draft.target} onChange={(e) => change({ target: e.target.value })}>
                  {!target && <option value={draft.target}>Unavailable</option>}
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Decision or reason
                <textarea
                  rows={3}
                  maxLength={1200}
                  value={draft.note}
                  onChange={(e) => change({ note: e.target.value })}
                />
              </label>
              <div className="work-pair">
                <label>
                  Status
                  <select
                    aria-label="Status"
                    value={draft.stage}
                    onChange={(e) => change({ stage: e.target.value as Stage })}
                  >
                    {Object.entries(labels).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Due date
                  <input type="date" value={draft.due} onChange={(e) => change({ due: e.target.value })} />
                </label>
              </div>
              <div className="row">
                <button type="submit" disabled={!draft.title.trim() || !target}>
                  {busy ? 'Saving…' : 'Save task'}
                </button>
                {(dirty || original) && (
                  <button type="button" className="quiet" onClick={() => begin()}>
                    Cancel edit
                  </button>
                )}
              </div>
            </fieldset>
          </form>
        )}
        <section className="work-list">
          <h3>Tasks</h3>
          {!loaded ? (
            <p>{error ? 'Tasks unavailable.' : 'Loading tasks…'}</p>
          ) : items.length === 0 ? (
            <p>No tasks saved yet.</p>
          ) : (
            <>
              <input
                type="search"
                aria-label="Search tasks"
                placeholder="Search tasks and reasons"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              {items
                .filter((i) =>
                  [i.title, i.note, labels[i.stage], i.due]
                    .join(' ')
                    .toLowerCase()
                    .includes(filter.toLowerCase()),
                )
                .map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    className="quiet"
                    aria-pressed={selected === i.id}
                    onClick={() => {
                      select(i.id);
                      log([]);
                      historyReplace(base + '/' + i.id);
                      reload((t) => t + 1);
                      document.querySelector('.project-work')?.scrollIntoView();
                    }}
                  >
                    <strong>{i.title}</strong>
                    <small>
                      {labels[i.stage]}
                      {i.due ? ' · ' + i.due : ''} · {i.source}
                    </small>
                  </button>
                ))}
              {more && <p>Showing the first 200 tasks, with open work first.</p>}
              {due.length > 0 && (
                <a download="studio-dates.ics" href={calendar(due, base)}>
                  Download {due.length} {due.length === 1 ? 'deadline' : 'deadlines'} for your calendar
                </a>
              )}
            </>
          )}
        </section>
      </div>
    </section>
  );
}

function historyReplace(hash: string) {
  window.history.replaceState(window.history.state, '', hash);
}
