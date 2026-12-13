import { HttpError, id, now, text } from './util.mjs';
const channels = ['profile', 'newsletter', 'social', 'widget', 'share', 'other'];
const day = 86400000;
export async function releases(env, project) {
  const start = Math.floor(now() / day) * day - 13 * day;
  const dates = Array.from({ length: 14 }, (_, i) => new Date(start + i * day).toISOString().slice(0, 10));
  const rows = await env.DB.prepare(
    `SELECT l.id,l.channel,l.label,l.publication_id AS publicationId,l.asset_sha256 AS sha256,l.brief_revision AS briefRevision,l.created_at AS createdAt,l.retired_at AS retiredAt,p.title,p.slug,p.asset_id AS assetId,a.kind,
 p.revoked_at IS NULL AND p.hidden=0 AND a.deleted_at IS NULL AND a.sha256=l.asset_sha256 AND l.retired_at IS NULL AS active,
 COALESCE(SUM(r.hits),0) AS total,json_group_object(r.day,r.hits) FILTER(WHERE r.day>=?2) AS daily
 FROM release_links l JOIN publications p ON p.id=l.publication_id AND p.project_id=l.project_id
 JOIN assets a ON a.id=p.asset_id AND a.project_id=p.project_id LEFT JOIN release_requests r ON r.link_id=l.id
 WHERE l.project_id=?1 GROUP BY l.id ORDER BY active DESC,l.created_at DESC LIMIT 201`,
  )
    .bind(project.id, dates[0])
    .all();
  return {
    channels,
    dates,
    more: rows.results.length > 200,
    links: rows.results.slice(0, 200).map(({ daily, slug, ...link }) => {
      const hits = JSON.parse(daily || '{}');
      return {
        ...link,
        active: Boolean(link.active),
        path: link.active ? '/p/' + slug + '?via=' + link.id : null,
        hits: dates.map((d) => hits[d] ?? 0),
      };
    }),
  };
}
export async function updateRelease(env, project, input) {
  if (input?.retire) {
    const key = text(input.retire, 64, 'Link');
    const retired = await env.DB.prepare(
      'UPDATE release_links SET retired_at=?3 WHERE project_id=?1 AND id=?2 AND retired_at IS NULL RETURNING id',
    )
      .bind(project.id, key, now())
      .first();
    if (!retired) throw new HttpError(409, 'This link is unavailable. Refresh to see the latest records.');
  } else {
    const publication = text(input?.publicationId, 80, 'Published page');
    const label = text(input?.label, 80, 'Private label');
    if (!channels.includes(input?.channel)) throw new HttpError(400, 'Choose a channel.');
    const row = await env.DB.prepare(
      `INSERT INTO release_links(id,project_id,publication_id,asset_sha256,channel,label,brief_revision,created_at)
 SELECT ?1,p.project_id,p.id,a.sha256,?2,?3,COALESCE((SELECT MAX(revision) FROM project_briefs WHERE project_id=?4 AND action IN ('save','accept')),0),?5
 FROM publications p JOIN assets a ON a.id=p.asset_id AND a.project_id=p.project_id WHERE p.project_id=?4 AND p.id=?6 AND p.revoked_at IS NULL AND p.hidden=0 AND a.deleted_at IS NULL
 ON CONFLICT(project_id,publication_id,channel,label) DO NOTHING RETURNING id`,
    )
      .bind(id('via'), input.channel, label, project.id, now(), publication)
      .first();
    if (!row)
      throw new HttpError(
        409,
        'Choose an available page and a new label for this channel. Refresh to check existing links.',
      );
  }
  return releases(env, project);
}

// Count only successful page GETs with an existing, live label. Never store a visitor identifier.
export async function recordRelease(env, url, request) {
  const via = url.searchParams.get('via');
  const match = url.pathname.match(/^\/p\/([a-zA-Z0-9_-]+)$/);
  if (
    request.method !== 'GET' ||
    !match ||
    !/^via_[a-f0-9]{32}$/.test(via ?? '') ||
    url.searchParams.getAll('via').length !== 1 ||
    request.headers.get('Sec-GPC') === '1' ||
    request.headers.get('DNT') === '1' ||
    /prefetch/i.test(request.headers.get('Sec-Purpose') || request.headers.get('Purpose') || '')
  )
    return;
  await env.DB.prepare(
    `INSERT INTO release_requests(link_id,day,hits)
 SELECT l.id,?1,1 FROM release_links l JOIN publications p ON p.id=l.publication_id AND p.project_id=l.project_id JOIN assets a ON a.id=p.asset_id AND a.project_id=p.project_id
 WHERE l.id=?2 AND p.slug=?3 AND l.retired_at IS NULL AND p.revoked_at IS NULL AND p.hidden=0 AND a.deleted_at IS NULL AND a.sha256=l.asset_sha256
 ON CONFLICT(link_id,day) DO UPDATE SET hits=hits+1`,
  )
    .bind(new Date().toISOString().slice(0, 10), via, match[1])
    .run();
}

export async function releaseIndex(env, projects) {
  if (!projects.length) return new Map();
  const { results } = await env.DB.prepare(
    `SELECT l.project_id AS projectId,COUNT(DISTINCT l.id) AS links,COALESCE(SUM(r.hits),0) AS requests
 FROM release_links l JOIN publications p ON p.id=l.publication_id AND p.project_id=l.project_id
 JOIN assets a ON a.id=p.asset_id AND a.project_id=p.project_id LEFT JOIN release_requests r ON r.link_id=l.id AND r.day>=?2
 WHERE l.project_id IN (SELECT value FROM json_each(?1)) AND l.retired_at IS NULL AND p.revoked_at IS NULL AND p.hidden=0 AND a.deleted_at IS NULL AND a.sha256=l.asset_sha256
 GROUP BY l.project_id`,
  )
    .bind(JSON.stringify(projects.map((p) => p.id)), new Date(now() - 6 * day).toISOString().slice(0, 10))
    .all();
  return new Map(results.map(({ projectId, ...metrics }) => [projectId, metrics]));
}
