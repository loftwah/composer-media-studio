CREATE TABLE project_briefs (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('save','propose','accept','decline')),
 brief TEXT NOT NULL CHECK(json_valid(brief)),
 reason TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(project_id, revision)
);
ALTER TABLE project_work ADD COLUMN brief_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE project_work ADD COLUMN batch_id TEXT;
CREATE INDEX project_work_batch ON project_work(project_id,batch_id) WHERE batch_id IS NOT NULL;
