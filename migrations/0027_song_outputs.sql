-- Private filing information supplied by the editor. This is not a render
-- attestation and grants no rights, review approval or publication access.
CREATE TABLE song_outputs (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES song_plans(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  format TEXT NOT NULL CHECK(format IN ('film','vertical','square','landscape'))
);
CREATE INDEX song_outputs_plan ON song_outputs(project_id,plan_id,revision);
