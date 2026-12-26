import { HttpError } from "./util.mjs";

// A bounded, read-only branch of All media. Never expose object keys.
// Ranking one record per fingerprint keeps duplicate-heavy projects bounded.
export async function checkReleaseFiles(env, project, hashes) {
  if (
    !Array.isArray(hashes) ||
    !hashes.length ||
    hashes.length > 36 ||
    hashes.some(
      (hash) => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash),
    ) ||
    new Set(hashes).size !== hashes.length
  )
    throw new HttpError(400, "Choose 1 to 36 distinct SHA-256 fingerprints.");
  const { results } = await env.DB.prepare(
    `
    WITH matches AS (
      SELECT id,sha256,bytes,r2_key,updated_at,
        count(*) OVER (PARTITION BY sha256) AS copies,
        row_number() OVER (PARTITION BY sha256 ORDER BY created_at DESC,id DESC) AS position
      FROM assets
      WHERE project_id=?1 AND deleted_at IS NULL AND sha256 IS NOT NULL
      AND sha256 IN (SELECT value FROM json_each(?2))
    )
    SELECT * FROM matches WHERE position=1
  `,
  )
    .bind(project, JSON.stringify(hashes))
    .all();
  const matches = new Map(results.map((item) => [item.sha256, item]));
  const items = [];
  for (let i = 0; i < hashes.length; i += 4) {
    items.push(
      ...(await Promise.all(
        hashes.slice(i, i + 4).map(async (sha256) => {
          const match = matches.get(sha256);
          if (!match) return { sha256, copies: 0, storage: "unmatched" };
          let storage = "unknown";
          try {
            const object = await env.MEDIA.head(match.r2_key);
            storage = !object
              ? "missing"
              : object.size === match.bytes
                ? "size-matched"
                : "size-mismatch";
          } catch {
            // A storage failure cannot establish that the object has gone.
          }
          return {
            sha256,
            id: match.id,
            copies: match.copies,
            bytes: match.bytes,
            updatedAt: match.updated_at,
            storage,
          };
        }),
      )),
    );
  }
  return { projectId: project, readOnly: true, items };
}
