-- Ownership was immutable before this migration. An old creation time cannot be inferred.
ALTER TABLE projects ADD COLUMN creator integer REFERENCES users,
 ADD COLUMN created timestamptz, ADD COLUMN archived timestamptz,
 ADD COLUMN version integer NOT NULL DEFAULT 1;
UPDATE projects SET creator=owner;
ALTER TABLE projects ALTER COLUMN created SET DEFAULT now();
CREATE FUNCTION project_creator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.creator:=NEW.owner;
 RETURN NEW;
END $$;
CREATE TRIGGER first_owner BEFORE INSERT ON projects FOR EACH ROW EXECUTE FUNCTION project_creator();
ALTER TABLE projects ALTER COLUMN creator SET NOT NULL;
ALTER TABLE project_members ADD COLUMN left_at timestamptz;

ALTER TABLE sessions ADD COLUMN last_seen timestamptz;
CREATE INDEX recent_session ON sessions(uid,last_seen);
CREATE TABLE user_days(
 uid int NOT NULL REFERENCES users ON DELETE CASCADE,
 day date NOT NULL, PRIMARY KEY(day,uid)
);
CREATE INDEX days_per_account ON user_days(uid,day);
CREATE TABLE handovers(
 id serial PRIMARY KEY, project int NOT NULL REFERENCES projects, owner int NOT NULL REFERENCES users,
 candidate int NOT NULL REFERENCES users, proposer int NOT NULL REFERENCES users,
 exceptional boolean NOT NULL DEFAULT false, version int NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled','expired')),
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL DEFAULT now()+interval '48 hours',
 finished timestamptz, CHECK(owner<>candidate)
);
CREATE UNIQUE INDEX one_pending_handover ON handovers(project) WHERE status='pending';

-- An authorization ID is stable across key rotation and never reused for a new principal.
CREATE TABLE agent_grants(
 id serial PRIMARY KEY,
 project int NOT NULL REFERENCES projects, uid int NOT NULL REFERENCES users,
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 48),
 preset text NOT NULL CHECK (preset IN ('read','work','coordinate')),
 scopes text[] NOT NULL, owner_scope boolean NOT NULL,
 fingerprint text UNIQUE NOT NULL, hint text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL,
 last_used timestamptz, rotated timestamptz, revoked timestamptz,
 UNIQUE(project,uid,id)
);
CREATE INDEX delegation_account ON agent_grants(uid,project);
CREATE INDEX delegation_project ON agent_grants(project,id);
CREATE TABLE agent_requests(
 id bigserial PRIMARY KEY, request_id text NOT NULL, agent int REFERENCES agent_grants,
 created timestamptz NOT NULL DEFAULT now(), operation text NOT NULL, status int NOT NULL,
 duration int NOT NULL, code text
);
CREATE INDEX agent_usage ON agent_requests(agent,created);
CREATE INDEX agent_period ON agent_requests(created);
CREATE TABLE agent_operations(
 project int NOT NULL, uid int NOT NULL, agent int NOT NULL,
 operation text NOT NULL, key_hash text NOT NULL, digest text NOT NULL,
 result jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project,uid,agent,operation,key_hash),
 FOREIGN KEY(project,uid,agent) REFERENCES agent_grants(project,uid,id)
);
CREATE FUNCTION membership_revoked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.left_at IS NOT NULL THEN
   UPDATE agent_grants SET revoked=now() WHERE uid=OLD.uid AND project=OLD.project AND revoked IS NULL;
   UPDATE handovers SET status='cancelled',finished=now()
     WHERE candidate=OLD.uid AND project=OLD.project AND status='pending';
   PERFORM pg_notify('orbit_leave',OLD.uid||':'||OLD.project);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER member_left AFTER UPDATE OF left_at OR DELETE ON project_members
 FOR EACH ROW EXECUTE FUNCTION membership_revoked();
CREATE FUNCTION revoke_agent_stream() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('orbit_agent',NEW.id::text);
 RETURN NULL;
END $$;
CREATE TRIGGER agent_revoked AFTER UPDATE OF revoked,fingerprint,owner_scope ON agent_grants
 FOR EACH ROW EXECUTE FUNCTION revoke_agent_stream();

-- Web, Pi and external clients share writes. Transaction-local attribution is set by the server.
ALTER TABLE task_events ADD COLUMN agent int REFERENCES agent_grants;
ALTER TABLE comments ADD COLUMN agent int REFERENCES agent_grants;
ALTER TABLE file_versions ADD COLUMN agent int REFERENCES agent_grants;
ALTER TABLE resources ADD COLUMN agent int REFERENCES agent_grants;
ALTER TABLE task_files ADD COLUMN submitted_version int, ADD COLUMN agent int REFERENCES agent_grants,
 ADD FOREIGN KEY(file,submitted_version) REFERENCES file_versions(file,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE task_events ALTER COLUMN agent SET DEFAULT nullif(current_setting('orbit.agent',true),'')::int;
ALTER TABLE comments ALTER COLUMN agent SET DEFAULT nullif(current_setting('orbit.agent',true),'')::int;
ALTER TABLE file_versions ALTER COLUMN agent SET DEFAULT nullif(current_setting('orbit.agent',true),'')::int;
ALTER TABLE resources ALTER COLUMN agent SET DEFAULT nullif(current_setting('orbit.agent',true),'')::int;
ALTER TABLE task_files ALTER COLUMN agent SET DEFAULT nullif(current_setting('orbit.agent',true),'')::int;
