-- Keep earlier selections when an editor changes or unlinks a film.
CREATE TABLE promo_cuts (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  brief_id TEXT NOT NULL REFERENCES promo_briefs(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  brief_revision INTEGER NOT NULL,
  cut_id TEXT,
  cut_sha256 TEXT,
  package_revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, brief_id, revision)
);
