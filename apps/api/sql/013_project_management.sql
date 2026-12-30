-- Epochs separate read-only snapshots and new memberships from stale offline edits.
ALTER TABLE projects ADD COLUMN epoch int NOT NULL DEFAULT 0;
ALTER TABLE project_members
 ADD COLUMN role text NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member')),
 ADD COLUMN joined timestamptz, ADD COLUMN version int NOT NULL DEFAULT 1,
 ADD COLUMN access_epoch int NOT NULL DEFAULT 0, ADD COLUMN removed boolean NOT NULL DEFAULT false;
ALTER TABLE project_members ALTER COLUMN joined SET DEFAULT now();
CREATE INDEX current_memberships ON project_members(uid,project) WHERE left_at IS NULL;
ALTER TABLE invites
 ADD COLUMN id serial UNIQUE NOT NULL, ADD COLUMN issuer int REFERENCES users,
 ADD COLUMN recipient int REFERENCES users, ADD COLUMN created timestamptz,
 ADD COLUMN revoked timestamptz, ADD COLUMN consumed timestamptz;
-- Legacy codes did not record an issuer. Only the then owner could create them.
UPDATE invites SET issuer=p.owner FROM projects p WHERE p.id=project;
ALTER TABLE invites ALTER COLUMN issuer SET NOT NULL, ALTER COLUMN created SET DEFAULT now();
CREATE INDEX invitation_project ON invites(project,expires);
CREATE INDEX invitation_author ON invites(issuer,project) WHERE revoked IS NULL;
ALTER TABLE handovers ADD COLUMN candidate_epoch int NOT NULL DEFAULT 0;
ALTER TABLE task_events ADD COLUMN previous_assignee int REFERENCES users, ADD COLUMN next_assignee int REFERENCES users;

CREATE FUNCTION remove_management(p int, actor int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 UPDATE agent_grants SET owner_scope=false, scopes=array_remove(scopes,'tasks:assign')
 WHERE project=p AND uid=actor AND owner_scope AND revoked IS NULL;
 UPDATE invites SET revoked=now() WHERE project=p AND issuer=actor AND revoked IS NULL
   AND consumed IS NULL AND expires>now();
 PERFORM pg_notify('orbit_demote',actor||':'||p);
END $$;
CREATE FUNCTION member_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role='admin' OR NEW.left_at IS NOT NULL THEN
    IF EXISTS(SELECT FROM projects WHERE id=NEW.project AND owner=NEW.uid) THEN
      RAISE EXCEPTION 'invalid owner membership' USING ERRCODE='23514';
    END IF;
 END IF;
 IF NEW.left_at IS DISTINCT FROM OLD.left_at THEN
   NEW.access_epoch:=OLD.access_epoch+1;
   NEW.role:='member';
   DELETE FROM operation_keys WHERE project=OLD.project AND uid=OLD.uid;
   UPDATE invites SET revoked=now() WHERE project=OLD.project AND recipient=OLD.uid AND revoked IS NULL;
 END IF;
 IF (OLD.role='admin' AND NEW.role='member') OR NEW.left_at IS NOT NULL THEN
   PERFORM remove_management(OLD.project,OLD.uid);
 END IF;
 NEW.version:=OLD.version+1;
 RETURN NEW;
END $$;
CREATE TRIGGER membership_change BEFORE UPDATE OF role,left_at ON project_members
 FOR EACH ROW EXECUTE FUNCTION member_transition();

CREATE FUNCTION account_disabled() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.disabled AND NOT OLD.disabled THEN
   UPDATE invites SET revoked=now() WHERE (issuer=NEW.id OR recipient=NEW.id)
     AND revoked IS NULL AND consumed IS NULL AND expires>now();
   UPDATE handovers SET status='cancelled',finished=now()
     WHERE candidate=NEW.id AND status='pending';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER cancel_disabled AFTER UPDATE OF disabled ON users FOR EACH ROW EXECUTE FUNCTION account_disabled();
CREATE INDEX project_audit ON platform_audit((details->>'project'),created DESC);
