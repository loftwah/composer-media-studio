import { escapeHtml as esc, sha256Hex, HttpError } from './util.mjs';
import {
  listedPublicationJoin,
  listedPublicationPredicate,
  listedPublicationOrder,
} from './public-catalogue.ts';
import { reviewedCaptionFor } from './public-captions.ts';

// These are candidates only. The same visibility check as /gallery runs on every read.
const programs = [
  [
    'after-dark',
    'After dark',
    'A lantern, a desk lamp, a world under glass. Follow the light through five little films.',
    [
      ['9UX85ricWNKOeA96', 'Lantern garden'],
      ['lShH8lTmjm7F0qR-', 'Look What Grows'],
      ['KKxqXp1_5Po84FMU', 'A table for one'],
      ['Gs_0aKIkiriOHyLt', 'Miniature workshop'],
      ['WWMS3shJ_pGapR_i', 'Night Signal'],
    ],
  ],
  [
    'cut-paper',
    'Cut paper',
    'From a folded mountain to a working studio. A tour of the things paper can do.',
    [
      ['hvhyL90Wm1EXbrAE', 'Move the mountain'],
      ['fT2vGObWUuAfCQAx', 'The workbench'],
      ['IZQJamDc5xiMsLG7', 'Paper in motion'],
      ['1qjHzSyIrIAQ4Zuk', 'A PDF stays here'],
      ['QJfv0IO4U9iLXC5t', 'Cutting room'],
    ],
  ],
  [
    'in-print',
    'In print',
    'Woodblock waves, comic panels and a record sleeve. Watch the ink start to move.',
    [
      ['5xFh02VhvCRteXtb', 'Abyssjaw'],
      ['XrgIiuDDt6prdjGV', 'Ping!'],
      ['QXaKw_fL9cZenKCg', 'Across the ring'],
      ['EVaGOC_peleSRSHQ', 'Low Tide'],
      ['ZzeQzohCXB5OrylX', 'Pick the Original'],
    ],
  ],
];
export async function editionCatalogue(env) {
  const { results } = await env.DB.prepare(
    `SELECT p.slug,p.title,substr(p.description,1,700) AS description,a.kind,a.duration_ms AS ms,a.sha256,
 CASE WHEN d.publication_id IS NOT NULL THEN 'poster-preview' WHEN poster.id IS NOT NULL THEN 'poster' WHEN t.publication_id IS NOT NULL THEN 'thumb' WHEN a.kind='image' THEN 'media' END AS cover
 ${listedPublicationJoin}
 LEFT JOIN assets poster ON poster.id=p.poster_asset_id AND poster.project_id=p.project_id AND poster.kind='image' AND poster.deleted_at IS NULL
 LEFT JOIN publication_derivatives d ON d.publication_id=p.id AND d.kind='poster' AND d.source_sha256=poster.sha256
 LEFT JOIN publication_derivatives t ON t.publication_id=p.id AND t.kind='thumb'
 WHERE ${listedPublicationPredicate} ${listedPublicationOrder} LIMIT 500`,
  ).all();
  const works = await Promise.all(
    results
      .filter((w) => /^[A-Za-z0-9_-]+$/.test(w.slug))
      .map(async ({ slug, cover, sha256, ...work }) => {
        const key = (await sha256Hex(new TextEncoder().encode('edition/' + slug))).slice(0, 16);
        const path = '/p/' + slug;
        return {
          ...work,
          key,
          path,
          cover: cover ? path + '/' + cover : null,
          captions: work.kind === 'video' && !!reviewedCaptionFor(slug, sha256),
        };
      }),
  );
  const sets = programs
    .map(([id, title, intro, items]) => {
      const entries = items.flatMap(([slug, name]) => {
        const w = works.find((w) => w.path === '/p/' + slug);
        return w ? [{ key: w.key, name }] : [];
      });
      return {
        id,
        title,
        intro:
          entries.length === items.length ? intro : 'A selection from the public Media Studio gallery.',
        entries,
      };
    })
    .filter((s) => s.entries.length);
  if (!sets.length && works.length)
    sets.push({
      id: 'gallery',
      title: 'Studio picks',
      intro: 'A selection from the public Media Studio gallery.',
      entries: works.slice(0, 6).map((w) => ({ key: w.key, name: w.title })),
    });
  return { sets, works };
}

export async function editions(request, env, url, origin) {
  if (!['GET', 'HEAD'].includes(request.method)) throw new HttpError(405, 'Use GET or HEAD.');
  const data = await editionCatalogue(env);
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };

  const selection = url.searchParams.get('pick');
  const edition = url.searchParams.get('show');
  if (selection !== null) {
    if (!/^[a-f0-9]{16}(\.[a-f0-9]{16}){0,11}$/.test(selection))
      throw new HttpError(400, 'Invalid edition link.');
    const keys = [...new Set(selection.split('.'))];
    const entries = keys.flatMap((key) => {
      const w = data.works.find((w) => w.key === key);
      return w ? [{ key, name: w.title }] : [];
    });
    data.sets.unshift({
      id: 'shared',
      title: 'Shared edit',
      intro:
        entries.length < keys.length
          ? 'Some works are no longer listed.'
          : 'A personal selection from the Media Studio gallery.',
      entries,
    });
  }
  if (selection) {
    const match = data.sets.slice(1).find((s) => s.entries.map((e) => e.key).join('.') === selection);
    if (match)
      Object.assign(data.sets[0], { title: match.title, intro: match.intro, entries: match.entries });
  }
  const chosen = selection ? data.sets[0] : (data.sets.find((s) => s.id === edition) ?? data.sets[0]);
  const first = data.works.find((w) => w.key === chosen?.entries[0]?.key);
  const game =
    !selection && url.searchParams.get('play') === 'picks' && data.works.filter((w) => w.cover).length >= 8;
  const title = (game ? 'Pick four' : chosen?.title || 'Editions') + ' · Media Studio Editions';
  const link =
    origin + '/editions' + (selection ? '?pick=' + selection : chosen ? '?show=' + chosen.id : '');
  if (url.pathname === '/editions.json')
    return new Response(
      request.method === 'HEAD'
        ? null
        : JSON.stringify({
            ...data,
            selected: chosen?.id ?? null,
            shareUrl: chosen?.entries.length ? link : null,
          }),
      { headers: { ...headers, 'content-type': 'application/json' } },
    );
  const page = `<!doctype html><html lang="en"><head>
 <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
 <title>${esc(title)}</title><meta name="theme-color" content="#101012">
 <meta property="og:title" content="${esc(title)}"><meta property="og:type" content="website"><meta property="og:url" content="${esc(game ? origin + '/editions?play=picks' : link)}">
 <meta name="description" content="${esc(game ? 'Choose from four pairs of public works and compare picks with a friend.' : chosen?.intro || 'Explore public work from Media Studio.')}">
 <meta property="og:description" content="${esc(game ? 'Choose from four pairs of public works and compare picks with a friend.' : chosen?.intro || 'Explore public work from Media Studio.')}">
 ${first?.cover ? `<meta property="og:image" content="${esc(origin + first.cover)}"><meta property="og:image:alt" content="${esc(first.title)}"><meta name="twitter:card" content="summary_large_image"><link rel="preload" as="image" href="${esc(first.cover)}">` : ''}
 ${selection ? '<meta name="robots" content="noindex">' : ''}
 <link rel="icon" href="/brand/composer-icon-tile.svg"><link rel="preload" as="font" type="font/woff2" href="/brand/space-grotesk.woff2" crossorigin>
 <link rel="stylesheet" href="/editions.css"><script type="module" src="/editions.js"></script></head>
 <body><div id="stage"><a href="/gallery">Media Studio gallery</a><h1>${esc(chosen?.title || 'Editions')}</h1>
 ${chosen?.entries.map((entry) => `<p><a href="${data.works.find((w) => w.key === entry.key).path}">${esc(entry.name)}</a></p>`).join('') || '<p>No listed works available.</p>'}</div>
 <dialog id="player" aria-label="Edition viewer"></dialog><dialog id="share" aria-label="Share this edition"></dialog><div id="status" role="status"></div>
 <template id="catalogue">${esc(JSON.stringify(data))}</template></body></html>`;
  return new Response(request.method === 'HEAD' ? null : page, {
    headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
  });
}
