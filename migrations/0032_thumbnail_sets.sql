-- One append-only history for each existing cut. No duplicate asset bytes.
CREATE TABLE thumbnail_sets (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cut_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  cut_sha256 TEXT NOT NULL,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, cut_id, revision)
);
