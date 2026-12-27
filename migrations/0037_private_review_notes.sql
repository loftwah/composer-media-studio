-- Guest pages (including older Worker versions) only query review_feedback.
-- Project readers see both sources through the same inbox.
CREATE TABLE IF NOT EXISTS agent_review_notes (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES review_rooms(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  version_sha256 TEXT NOT NULL,
  reviewer_name TEXT NOT NULL,
  body TEXT NOT NULL,
  at_ms INTEGER,
  end_ms INTEGER,
  region_json TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
);
CREATE INDEX IF NOT EXISTS agent_review_room ON agent_review_notes(project_id,room_id,created_at);
CREATE VIEW IF NOT EXISTS project_review_feedback AS
 SELECT id,room_id,project_id,version_sha256,reviewer_name,body,at_ms,end_ms,region_json,created_at,resolved_at,resolved_by FROM review_feedback
 UNION ALL
 SELECT id,room_id,project_id,version_sha256,reviewer_name,body,at_ms,end_ms,region_json,created_at,resolved_at,resolved_by FROM agent_review_notes;
