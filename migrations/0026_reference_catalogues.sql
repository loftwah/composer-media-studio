-- Private observation snapshots. They have their own owner-only export route.
CREATE TABLE IF NOT EXISTS reference_catalogues (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  observed_on TEXT NOT NULL,
  members_count INTEGER NOT NULL,
  studies_count INTEGER NOT NULL,
  linked_count INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  PRIMARY KEY (project_id, digest)
);
