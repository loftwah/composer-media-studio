import { useEffect, useState } from 'react';
import type { PublishProps } from './contracts';
type Link = {
  id: string;
  publicationId: string;
  title: string;
  label: string;
  kind: 'image' | 'video' | 'audio';
  active: boolean;
  channel: string;
  total: number;
  hits: number[];
  path: string | null;
  briefRevision: number;
  createdAt: number;
  retiredAt: number | null;
  sha256: string;
};
type Report = { links: Link[]; dates: string[]; more: boolean };
const channels = {
  profile: 'Creator profile',
  newsletter: 'Newsletter',
  social: 'Social',
  widget: 'Website widget',
  share: 'Share',
  other: 'Other',
};
const channelName = (key: string) => channels[key as keyof typeof channels] ?? key;
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
function html(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
function snippet(link: Link, origin: string) {
  const src = html(origin + link.path!.split('?')[0] + '/media');
  const name = html(link.title);
  const media =
    link.kind === 'image'
      ? '<img loading="lazy" alt="' + name + '" src="' + src + '" style="max-width:100%;height:auto">'
      : '<' +
        link.kind +
        ' controls preload="none" aria-label="' +
        name +
        '" src="' +
        src +
        '" style="width:100%"></' +
        link.kind +
        '>';
  return (
    '<figure>\n  ' +
    media +
    '\n  <figcaption><a href="' +
    html(origin + link.path) +
    '" rel="noreferrer">' +
    name +
    '</a></figcaption>\n</figure>'
  );
}
function Stats({ link, dates }: { link: Link; dates: string[] }) {
  const recent = sum(link.hits.slice(7)),
    prior = sum(link.hits.slice(0, 7));
  const max = Math.max(...link.hits, 1);
  return (
    <details>
      <summary>
        {recent} {recent === 1 ? 'request' : 'requests'} over 7 days · {link.total} all time
      </summary>
      <p>
        Previous 7 days ·{' '}
        {Date.parse(dates[6] + 'T23:59:59Z') < link.createdAt ? 'Link did not exist' : prior}
      </p>
      <div className="release-plot" aria-hidden="true">
        {link.hits.map((n, i) => (
          <span
            key={i}
            title={dates[i] + ' · ' + n}
            style={{ height: Math.max(2, (100 * n) / max) + '%', opacity: n ? (i < 7 ? 0.55 : 1) : 0.16 }}
          />
        ))}
      </div>
      <div className="spread">
        <small>{dates[0]}</small>
        <small>{dates[13]} UTC</small>
      </div>
      <details>
        <summary>Daily counts</summary>
        <table>
          <thead>
            <tr>
              <th>Date (UTC)</th>
              <th>Requests</th>
            </tr>
          </thead>
          <tbody>
            {dates.map((d, i) => (
              <tr key={d}>
                <td>{d}</td>
                <td>{Date.parse(d + 'T23:59:59Z') < link.createdAt ? '—' : link.hits[i]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <small>
        Created {new Date(link.createdAt).toLocaleDateString()} ·{' '}
        {link.briefRevision ? 'Brief ' + link.briefRevision : 'No brief saved'} · Media SHA-256{' '}
        {link.sha256}
      </small>
    </details>
  );
}
export function ReleaseLinks({ projectId, origin, canEdit, publications, onFollowUp }: PublishProps) {
  const pages = publications.filter((p) => !p.hidden);
  const [data, set] = useState<Report>();
  const [page, pick] = useState('');
  const [label, write] = useState('');
  const [channel, select] = useState('profile');
  const [busy, lock] = useState(true);
  const [error, fail] = useState('');
  const [message, say] = useState('');
  const [include, show] = useState(false);
  const [retire, confirm] = useState('');
  const [query, search] = useState('');
  const [expanded, expand] = useState(false);
  const [manual, reveal] = useState('');
  async function load(body?: unknown) {
    lock(true);
    say('');
    fail('');
    reveal('');
    try {
      const response = await fetch(
        '/api/projects/' + projectId + '/release-links',
        body
          ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {},
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.error?.message || 'Could not open release links.');
      set(result);
      confirm('');
      if (body) {
        if (!retire) {
          write('');
          search('');
          expand(true);
        }
        say(
          retire
            ? 'Counting stopped. The public page remains available.'
            : 'Link prepared. Nothing was sent.',
        );
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void load();
  }, [projectId]);
  const filtered = (data?.links ?? [])
    .filter(
      (l) =>
        (!page || page === l.publicationId) &&
        (include || l.active) &&
        [l.title, l.label, channelName(l.channel)]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase().trim()),
    )
    .sort((a, b) => sum(b.hits.slice(7)) - sum(a.hits.slice(7)));
  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      reveal('');
      say(what + ' copied.');
    } catch {
      reveal(text);
      say('Select and copy the text below.');
    }
  }
  return (
    <section className="release-links" aria-label="Release links">
      <div className="spread">
        <h3>Release links</h3>
        <button type="button" className="quiet" disabled={busy} onClick={() => load()}>
          Refresh counts
        </button>
      </div>
      <p>
        Compare visits to the same page from different channels. Counts include repeat requests and may
        include bots. No visitor identifiers are stored in these counts.
      </p>
      {busy && !data && <p role="status">Loading links…</p>}
      {pages.length > 0 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load({ publicationId: page, channel, label });
          }}
        >
          <fieldset disabled={busy} className="release-controls">
            <label>
              Published page
              <select
                value={page}
                onChange={(e) => {
                  pick(e.target.value);
                  say('');
                  reveal('');
                  confirm('');
                }}
              >
                <option value="">All pages</option>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} · {p.path}
                  </option>
                ))}
              </select>
            </label>
            {canEdit && page && (
              <>
                <label>
                  Channel
                  <select value={channel} onChange={(e) => select(e.target.value)}>
                    {Object.entries(channels).map(([key, name]) => (
                      <option key={key} value={key}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Private label
                  <input
                    maxLength={80}
                    required
                    value={label}
                    onChange={(e) => write(e.target.value)}
                    placeholder="Where will this link appear?"
                  />
                </label>
                <button disabled={!label.trim() || !!retire}>Prepare link</button>
              </>
            )}
          </fieldset>
        </form>
      ) : (
        <p>Release links become available when a published page is available.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div role="status">{message}</div>
      {manual && (
        <textarea readOnly aria-label="Copy manually" value={manual} onFocus={(e) => e.target.select()} />
      )}
      {data && data.links.length > 0 && (
        <div className="row">
          {data.links.length > 1 && (
            <input
              type="search"
              aria-label="Search release links"
              placeholder="Find a label, channel or page"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                confirm('');
              }}
            />
          )}
          {filtered.length > 0 && (
            <a
              download="private-release-report.json"
              href={
                'data:application/json;charset=utf-8,' +
                encodeURIComponent(JSON.stringify({ dates: data.dates, links: filtered }, null, 2))
              }
            >
              Download private report ({filtered.length})
            </a>
          )}
        </div>
      )}
      {data && data.links.some((l) => !l.active) && (
        <label className="row">
          <input type="checkbox" checked={include} onChange={(e) => show(e.target.checked)} />
          Include inactive links
        </label>
      )}
      {data && !filtered.length && pages.length > 0 && (
        <p>
          {page ? 'No matching links for this page.' : 'Choose a published page to prepare a channel link.'}
        </p>
      )}
      {data &&
        filtered.slice(0, expanded ? undefined : 4).map((l) => (
          <article key={l.id} className="release-item">
            <div className="spread">
              <strong>{l.label}</strong>
              <small>
                {channelName(l.channel)} · {l.title}
              </small>
            </div>
            <Stats link={l} dates={data.dates} />
            {l.path ? (
              <>
                <div className="row">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => copy(origin + l.path, 'Public link')}
                  >
                    Copy public link
                  </button>
                  {canEdit && onFollowUp && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        onFollowUp(
                          l.publicationId,
                          ('Review ' + l.label).slice(0, 120),
                          channelName(l.channel) +
                            ' · ' +
                            sum(l.hits.slice(7)) +
                            (sum(l.hits.slice(7)) === 1 ? ' page request from ' : ' page requests from ') +
                            data.dates[7] +
                            ' through ' +
                            data.dates[13] +
                            ' UTC. ' +
                            l.total +
                            ' all time. Link ' +
                            l.id +
                            '.',
                        )
                      }
                    >
                      Draft follow-up
                    </button>
                  )}
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => confirm(retire === l.id ? '' : l.id)}
                    hidden={!canEdit}
                  >
                    {retire === l.id ? 'Cancel' : 'Stop counting'}
                  </button>
                </div>
                {canEdit && retire === l.id && (
                  <div className="row">
                    <p>
                      This permanently stops counting for this label. Existing links still open the page.
                    </p>
                    <button disabled={busy} onClick={() => load({ retire: l.id })}>
                      Confirm stop
                    </button>
                  </div>
                )}
                <details>
                  <summary>Website embed</summary>
                  <p>
                    The player or image loads from Studio. Only visits through the caption link count. Check
                    display rights before installing.
                  </p>
                  <textarea
                    readOnly
                    rows={5}
                    value={snippet(l, origin)}
                    aria-label={'Embed for ' + l.label}
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => copy(snippet(l, origin), 'Embed code')}
                  >
                    Copy HTML
                  </button>
                </details>
              </>
            ) : (
              <p>{l.retiredAt ? 'Counting stopped' : 'Page unavailable for tracking'}</p>
            )}
          </article>
        ))}
      {filtered.length > 4 && (
        <button type="button" className="secondary" onClick={() => expand(!expanded)}>
          {expanded ? 'Show fewer' : 'Show all ' + filtered.length + ' links'}
        </button>
      )}
      {data?.more && <small>Showing up to 200 links, active first.</small>}
    </section>
  );
}
