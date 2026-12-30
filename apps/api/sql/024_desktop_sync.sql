-- A compact change index, independent from the human-facing activity feed.
-- Keep just the last marker per row, including tombstones. Existing projects
-- start at 0 and get a full snapshot on the first pull.
CREATE SEQUENCE desktop_change_stamp AS bigint;
CREATE TABLE desktop_changes(
 project int NOT NULL REFERENCES projects ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('task','resource','file')),
 item int NOT NULL, stamp bigint NOT NULL,
 PRIMARY KEY(project,kind,item)
);
CREATE INDEX desktop_pull ON desktop_changes(project,stamp);

CREATE FUNCTION desktop_mark(p int, k text, n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 -- Use the same transaction lock as record_event. Allocate *after* locking,
 -- so two writers cannot commit in reverse order past a reader's cursor.
 PERFORM pg_advisory_xact_lock(72919,p);
 INSERT INTO desktop_changes(project,kind,item,stamp)
 VALUES(p,k,n,nextval('desktop_change_stamp'))
 ON CONFLICT(project,kind,item) DO UPDATE SET stamp=EXCLUDED.stamp;
END $$;

CREATE FUNCTION desktop_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item record; p int; n int;
BEGIN
 IF TG_OP='DELETE' THEN item:=OLD; ELSE item:=NEW; END IF;
 CASE TG_TABLE_NAME
 WHEN 'tasks' THEN PERFORM desktop_mark(item.project,'task',item.id);
 WHEN 'resources' THEN PERFORM desktop_mark(item.project,'resource',item.id);
 WHEN 'project_files' THEN PERFORM desktop_mark(item.project,'file',item.id);
 WHEN 'comments' THEN
   SELECT project INTO p FROM tasks WHERE id=item.task;
   IF p IS NOT NULL THEN PERFORM desktop_mark(p,'task',item.task); END IF;
 WHEN 'conversations' THEN
   -- The per-user Pi link disappears even when the task itself did not change.
   FOR n IN SELECT id FROM tasks WHERE project=item.project AND origin->>'thread'=item.id::text LOOP
     PERFORM desktop_mark(item.project,'task',n);
   END LOOP;
 END CASE;
 RETURN NULL;
END $$;

CREATE TRIGGER desktop_task AFTER INSERT OR DELETE OR UPDATE ON tasks
 FOR EACH ROW EXECUTE FUNCTION desktop_change();
CREATE TRIGGER desktop_comment AFTER INSERT OR DELETE OR UPDATE ON comments
 FOR EACH ROW EXECUTE FUNCTION desktop_change();
CREATE TRIGGER desktop_resource AFTER INSERT OR DELETE OR UPDATE ON resources
 FOR EACH ROW EXECUTE FUNCTION desktop_change();
CREATE TRIGGER desktop_file AFTER INSERT OR DELETE OR UPDATE ON project_files
 FOR EACH ROW EXECUTE FUNCTION desktop_change();
CREATE TRIGGER desktop_conversation AFTER DELETE ON conversations
 FOR EACH ROW EXECUTE FUNCTION desktop_change();
