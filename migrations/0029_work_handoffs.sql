-- An agent can report a result. Closing a returned task is a Studio action.
ALTER TABLE project_work ADD COLUMN assigned TEXT NOT NULL DEFAULT 'studio' CHECK(assigned IN ('studio','agent'));
ALTER TABLE project_work ADD COLUMN outcome TEXT NOT NULL DEFAULT '' CHECK(outcome IN ('','working','ready','blocked'));
ALTER TABLE project_work ADD COLUMN reply TEXT NOT NULL DEFAULT '';
