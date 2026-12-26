-- Private editorial revisions. No copies of audio, prompts, lyrics or publication authority.
CREATE TABLE song_releases (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  state TEXT NOT NULL CHECK(state IN ('draft','proposed','declined','approved','withdrawn')),
  reason TEXT NOT NULL,
  spec TEXT NOT NULL CHECK(json_valid(spec)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(project_id,id,revision)
);
CREATE INDEX song_releases_recent ON song_releases(project_id,created_at DESC);
