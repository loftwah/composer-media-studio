ALTER TABLE project_work ADD COLUMN claim_owner TEXT;
ALTER TABLE project_work ADD COLUMN claim_until INTEGER NOT NULL DEFAULT 0;

CREATE TABLE release_links (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 publication_id TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
 asset_sha256 TEXT NOT NULL,
 channel TEXT NOT NULL,
 label TEXT NOT NULL,
 brief_revision INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 retired_at INTEGER,
 UNIQUE(project_id,publication_id,channel,label)
);
CREATE INDEX release_project ON release_links(project_id,created_at DESC);
CREATE TABLE release_requests (
 link_id TEXT NOT NULL REFERENCES release_links(id) ON DELETE CASCADE,
 day TEXT NOT NULL,
 hits INTEGER NOT NULL,
 PRIMARY KEY(link_id,day)
);
