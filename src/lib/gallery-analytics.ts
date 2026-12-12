import { parseOutcomeWindow } from "./creator-outcomes.ts";
import {
  listedPublicationJoin,
  listedPublicationPredicate,
  type PublicCatalogueEnv,
} from "./public-catalogue.ts";

const day = 86400000;
const date = (time: number) => new Date(time).toISOString().slice(0, 10);

function selection(query: URLSearchParams) {
  if (
    Array.from(query.keys()).some(
      (key) =>
        !["from", "to", "days"].includes(key) || query.getAll(key).length !== 1,
    )
  )
    return null;
  if (!query.has("from") && !query.has("to")) return parseOutcomeWindow(query);
  const to = query.get("to") ?? "";
  const end = Date.parse(to);
  if (
    query.has("days") ||
    !Number.isFinite(end) ||
    !/^\d{4}-\d\d-\d\d$/.test(to) ||
    date(end) !== to
  )
    return null;
  return parseOutcomeWindow(
    new URLSearchParams({
      from: query.get("from") ?? "",
      until: date(end + day),
    }),
  );
}

export async function galleryAnalytics(
  env: PublicCatalogueEnv,
  url: URL,
  revision: string,
) {
  const window = selection(url.searchParams);
  if (!window)
    return Response.json({ error: "Invalid reporting dates" }, { status: 400 });
  const { fromMillis, toMillis, fromInclusive: from } = window;
  const days = (toMillis - fromMillis) / day;
  const rows = await env.DB.prepare(
    `
    SELECT a.kind AS kind, COUNT(*) AS n, CASE WHEN a.kind='video' AND a.mime IN ('video/mp4','video/webm')
      AND trim(p.title)<>'' AND p.created_at>=?1 AND p.created_at<?2 AND (
        EXISTS (SELECT 1 FROM assets poster WHERE poster.id=p.poster_asset_id AND poster.kind='image' AND poster.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM publication_derivatives d WHERE d.publication_id=p.id AND d.kind='thumb')
      ) THEN CAST((p.created_at-?1)/86400000 AS INTEGER) ELSE -1 END AS slot
    ${listedPublicationJoin} WHERE ${listedPublicationPredicate}
    GROUP BY a.kind,slot`,
  )
    .bind(fromMillis, toMillis)
    .all<{ kind: string; n: number; slot: number }>();
  const gallery = { image: 0, video: 0, audio: 0 };
  const daily = Array.from({ length: days }, (_, i) => ({
    date: date(fromMillis + i * day),
    value: 0,
  }));
  for (const { kind, n, slot } of rows.results) {
    if (kind === "image" || kind === "audio" || kind === "video")
      gallery[kind] += n;
    if (slot >= 0) daily[slot].value = n;
  }
  const generatedAt = new Date().toISOString();
  return Response.json(
    {
      schema: "woodhouse.portfolio-analytics/1",
      project: "media-studio",
      generatedAt,
      timezone: "UTC",
      period: { from, to: date(toMillis - day), days, complete: true },
      gallery,
      coverage: {
        startedAt: null,
        comparableFrom: null,
        through: generatedAt,
        quality: "exact",
        limitations: [
          "Only currently listed gallery pages count. Removing or relisting a film can change an earlier day. Gallery totals include all dates.",
        ],
      },
      metrics: [
        {
          key: "listed_films",
          label: "Listed films by upload date",
          unit: "count",
          quality: "exact",
          definition:
            "Currently listed films with a public video upload date, grouped by that UTC day. Each gallery page counts once.",
          daily,
          value: daily.reduce((sum, d) => sum + d.value, 0),
        },
      ],
      source: {
        endpoint: new URL("/api/portfolio-analytics", url.origin).href,
        revision,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
