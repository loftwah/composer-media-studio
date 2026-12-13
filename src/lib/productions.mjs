// Only project ids already authorised by the caller enter this index.
export async function productionIndex(env, projects) {
  const index = new Map();
  if (!projects.length) return index;
  const { results } = await env.DB.prepare(`
    WITH visible AS (SELECT value FROM json_each(?1)), recent AS (
      SELECT project_id,id,revision,updated_at,spec_json,'song' kind FROM song_plans WHERE project_id IN visible
      UNION ALL
      SELECT project_id,id,revision,updated_at,spec_json,'footage' FROM footage_plans WHERE project_id IN visible
      UNION ALL
      SELECT project_id,id,revision,updated_at,spec_json,'promo' FROM promo_briefs WHERE project_id IN visible
      ORDER BY updated_at DESC,id LIMIT 100
    )
    SELECT project_id,id,revision,updated_at AS updatedAt,kind,
      json_extract(spec_json,'$.title') title,json_array_length(spec_json,'$.scenes') scenes,
      (SELECT count(*) FROM json_each(spec_json,'$.scenes') WHERE json_extract(value,'$.selectedTakeId') IS NOT NULL) picked,
      (SELECT count(*) FROM song_outputs o JOIN assets a ON a.id=o.asset_id AND a.project_id=o.project_id
        WHERE o.project_id=recent.project_id AND o.plan_id=recent.id AND o.revision=recent.revision AND a.deleted_at IS NULL) outputs
    FROM recent WHERE json_valid(spec_json) ORDER BY updated_at DESC,id
  `).bind(JSON.stringify(projects.map(p => p.id))).all();
  for (const {project_id, ...item} of results) {
    if (!index.has(project_id)) index.set(project_id, []);
    index.get(project_id).push(item);
  }
  return index;
}
