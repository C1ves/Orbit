-- Global rows are retained for backup/history only. In particular, no project
-- receives a copy of a pre-upgrade connection or its encrypted credential.
ALTER TABLE ai_settings ADD COLUMN allowed_hosts text[];
ALTER TABLE ai_connections
  ADD COLUMN project int REFERENCES projects,
  ADD UNIQUE(project,id);
ALTER TABLE ai_models
  ADD COLUMN project int REFERENCES projects,
  ADD COLUMN thinking boolean, ADD COLUMN web_search boolean,
  ADD UNIQUE(project,id),
  ADD FOREIGN KEY(project,connection) REFERENCES ai_connections(project,id);
ALTER TABLE ai_calls
  ADD COLUMN project int REFERENCES projects,
  ADD COLUMN searches int NOT NULL DEFAULT 0 CHECK(searches>=0),
  ADD FOREIGN KEY(project,model) REFERENCES ai_models(project,id);
CREATE INDEX pi_calls_project_time ON ai_calls(project,created DESC);

CREATE TABLE project_pi(
  project int PRIMARY KEY REFERENCES projects,
  mode text NOT NULL DEFAULT 'off' CHECK(mode IN ('off','live')),
  "defaultModel" int, selectable boolean NOT NULL DEFAULT false,
  skills text[] NOT NULL DEFAULT ARRAY['weekly-report','task-breakdown','selection-to-tasks','progress','minutes','editing','retrospective'],
  FOREIGN KEY(project,"defaultModel") REFERENCES ai_models(project,id)
);
INSERT INTO project_pi(project) SELECT id FROM projects;
CREATE FUNCTION init_project_pi() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO project_pi(project) VALUES(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER project_pi_defaults AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION init_project_pi();

-- A historical destination is not proof of consent to a project's own model.
DELETE FROM pi_receivers;
ALTER TABLE pi_receivers ADD COLUMN scope text NOT NULL CHECK(scope IN ('message','project','discussion'));
ALTER TABLE chat_messages ADD COLUMN access_epoch int NOT NULL DEFAULT 0;
CREATE FUNCTION forget_project_receiver() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM pi_receivers WHERE project=OLD.project AND uid=OLD.uid;
  RETURN NULL;
END $$;
CREATE TRIGGER pi_consent_revoked AFTER UPDATE OF left_at ON project_members
 FOR EACH ROW WHEN (OLD.left_at IS DISTINCT FROM NEW.left_at)
 EXECUTE FUNCTION forget_project_receiver();
CREATE FUNCTION forget_account_receivers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM pi_receivers WHERE uid=NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER pi_access_disabled AFTER UPDATE OF disabled ON users
 FOR EACH ROW WHEN (NEW.disabled AND NOT OLD.disabled)
 EXECUTE FUNCTION forget_account_receivers();
