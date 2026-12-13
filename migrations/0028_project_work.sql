-- Keep the reasons behind changes. A work item is never an approval.
CREATE TABLE project_work (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('next','waiting','done')),
  target TEXT NOT NULL,
  due TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('agent','studio')),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(project_id,id,revision)
);
CREATE INDEX project_work_recent ON project_work(project_id,updated_at DESC);
