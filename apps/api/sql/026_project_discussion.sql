-- Each existing project already defines its room and its audience. No
-- parallel membership, public channel or per-user copy of a message.
CREATE SEQUENCE space_revision_seq AS bigint;
CREATE TABLE space_messages (
 id serial PRIMARY KEY,
 project integer NOT NULL REFERENCES projects ON DELETE CASCADE,
 author integer NOT NULL REFERENCES users,
 body text NOT NULL CHECK (char_length(body) <= 4000),
 refs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(refs)='array' AND jsonb_array_length(refs)<=8),
 mentions integer[] NOT NULL DEFAULT '{}',
 reply integer,
 task integer,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 edited timestamptz,
 withdrawn timestamptz,
 version integer NOT NULL DEFAULT 1,
 revision bigint NOT NULL,
 UNIQUE (project,id),
 FOREIGN KEY(project,reply) REFERENCES space_messages(project,id),
 FOREIGN KEY(project,task) REFERENCES tasks(project,id) ON DELETE SET NULL (task),
 CHECK (reply IS NULL OR reply<id),
 CHECK (withdrawn IS NULL OR (body='' AND refs='[]' AND mentions='{}' AND reply IS NULL))
);
CREATE INDEX space_changes ON space_messages(project,revision);
CREATE INDEX space_replies ON space_messages(project,reply) WHERE reply IS NOT NULL;
CREATE INDEX space_mentions ON space_messages USING gin(mentions) WHERE withdrawn IS NULL;
CREATE INDEX space_task ON space_messages(project,task) WHERE task IS NOT NULL;

-- A receipt is private to the member. A monotone update cannot move a
-- second device backwards. Restoring a trashed project keeps this marker.
CREATE TABLE space_receipts (
 project integer NOT NULL, uid integer NOT NULL, through integer NOT NULL DEFAULT 0,
 PRIMARY KEY(project,uid),
 FOREIGN KEY(project,uid) REFERENCES project_members(project,uid) ON DELETE CASCADE
);

-- Writers already hold the project lock before allocating an id/revision.
-- PostgreSQL emits these invalidations only after commit. Text, titles,
-- object ids and credentials are never sent over the event streams.
CREATE FUNCTION space_message_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.revision := nextval('space_revision_seq');
 PERFORM pg_notify('orbit_inbox','project:'||NEW.project);
 RETURN NEW;
END $$;
CREATE TRIGGER space_track BEFORE INSERT OR UPDATE ON space_messages
 FOR EACH ROW EXECUTE FUNCTION space_message_changed();

CREATE FUNCTION space_read_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('orbit_inbox','user:'||NEW.uid);
 RETURN NULL;
END $$;
CREATE TRIGGER space_read AFTER INSERT OR UPDATE OF through ON space_receipts
 FOR EACH ROW EXECUTE FUNCTION space_read_changed();

CREATE FUNCTION space_membership_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- Membership grants access to history, but an entire project's history
 -- should not turn into notifications the moment a new teammate joins.
 IF NEW.left_at IS NULL AND (TG_OP='INSERT' OR OLD.left_at IS NOT NULL) THEN
   INSERT INTO space_receipts(project,uid,through)
     VALUES(NEW.project,NEW.uid,coalesce((SELECT max(id) FROM space_messages WHERE project=NEW.project),0))
     ON CONFLICT(project,uid) DO UPDATE SET through=excluded.through;
 END IF;
 PERFORM pg_notify('orbit_inbox','scope:'||NEW.uid);
 RETURN NULL;
END $$;
CREATE TRIGGER space_membership AFTER INSERT OR UPDATE OF left_at,access_epoch ON project_members
 FOR EACH ROW EXECUTE FUNCTION space_membership_changed();

CREATE FUNCTION space_project_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('orbit_inbox','project:'||NEW.id);
 RETURN NULL;
END $$;
CREATE TRIGGER space_project AFTER UPDATE OF archived,name ON projects
 FOR EACH ROW EXECUTE FUNCTION space_project_changed();
