-- An event contains identifiers, not task bodies, document text or private chat.
-- Allocate the event number under a per-project transaction lock. A later writer
-- cannot commit first and leave a hole behind a consumer's high-water mark.
CREATE TABLE project_events(
 id bigserial PRIMARY KEY, project int NOT NULL REFERENCES projects ON DELETE CASCADE,
 created timestamptz NOT NULL DEFAULT now(), source text NOT NULL DEFAULT 'web',
 actor int REFERENCES users, agent int REFERENCES agent_grants,
 action text NOT NULL, task int, version int, recipient int, comment int,
 resource int, file int, file_version int
);
CREATE INDEX project_changes ON project_events(project,id);
CREATE INDEX project_recency ON project_events(project,created);
CREATE INDEX activity_range ON project_events(created,source);
CREATE INDEX delivery_history ON project_events(task,id) WHERE task IS NOT NULL;
CREATE TABLE storage_days(
 day date NOT NULL, project int NOT NULL REFERENCES projects ON DELETE CASCADE,
 bytes bigint NOT NULL, observed timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project,day)
);
CREATE FUNCTION storage_total(p int) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT coalesce(sum(bytes),0)::bigint FROM file_versions v JOIN project_files f ON v.file=f.id
 WHERE f.project=p AND v.restored_from IS NULL
$$;
INSERT INTO storage_days(day,project,bytes)
 SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date,id,storage_total(id) FROM projects;
-- These are actual legacy operation timestamps. Unknown pre-migration sources are not assigned to people.
INSERT INTO project_events(project,created,source,actor,action,task,version)
 SELECT t.project,e.created,'legacy',e.actor,'task.'||e.action,e.task,e.version
 FROM task_events e JOIN tasks t ON t.id=e.task ORDER BY e.created;
INSERT INTO project_events(project,created,source,actor,action,task,comment)
 SELECT t.project,c.created,'legacy',c.author,'comment.add',c.task,c.id
 FROM comments c JOIN tasks t ON t.id=c.task ORDER BY c.created;
INSERT INTO project_events(project,created,source,action,resource)
 SELECT r.project,v.captured,'legacy','doc.edit',r.id
 FROM document_versions v JOIN resources r ON r.id=v.resource
 WHERE v.kind IN ('edit','restore') ORDER BY v.captured;
INSERT INTO project_events(project,created,source,actor,action,file,file_version)
 SELECT f.project,v.created,'legacy',v.author,'file.version',v.file,v.id
 FROM file_versions v JOIN project_files f ON f.id=v.file ORDER BY v.created;

CREATE FUNCTION record_event(p int, op text, actor_id int DEFAULT NULL, task_id int DEFAULT NULL,
 revision int DEFAULT NULL, assigned int DEFAULT NULL, comment_id int DEFAULT NULL,
 resource_id int DEFAULT NULL, file_id int DEFAULT NULL, edition int DEFAULT NULL) RETURNS void
 LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(72919,p);
 INSERT INTO project_events(project,source,actor,agent,action,task,version,recipient,comment,resource,file,file_version)
 VALUES(p,coalesce(nullif(current_setting('orbit.source',true),''),'web'),
   coalesce(actor_id,nullif(current_setting('orbit.actor',true),'')::int),
   nullif(current_setting('orbit.agent',true),'')::int,
   op,task_id,revision,assigned,comment_id,resource_id,file_id,edition);
END $$;

CREATE FUNCTION project_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p int; assigned int; item record; action_name text;
BEGIN
 IF TG_OP='DELETE' THEN item:=OLD; ELSE item:=NEW; END IF;
 CASE TG_TABLE_NAME
 WHEN 'task_events' THEN
   SELECT project,assignee INTO p,assigned FROM tasks WHERE id=item.task;
   IF item.action='submit' THEN SELECT owner INTO assigned FROM projects WHERE id=p; END IF;
   PERFORM record_event(p,'task.'||item.action,item.actor,item.task,item.version,assigned);
 WHEN 'comments' THEN
   SELECT project INTO p FROM tasks WHERE id=item.task;
   PERFORM record_event(p,'comment.'||CASE TG_OP WHEN 'INSERT' THEN 'add' WHEN 'UPDATE' THEN 'edit' ELSE 'delete' END,
     item.author,item.task,comment_id=>item.id);
 WHEN 'resources' THEN
   IF (TG_OP='INSERT' AND (item.snapshot IS NOT NULL OR nullif(current_setting('orbit.actor',true),'') IS NOT NULL))
      OR (TG_OP='UPDATE' AND (OLD.snapshot IS DISTINCT FROM NEW.snapshot OR OLD.name IS DISTINCT FROM NEW.name)) THEN
     PERFORM record_event(item.project,item.kind||CASE WHEN TG_OP='INSERT' THEN '.create' ELSE '.edit' END,
       revision=>item.revision,resource_id=>item.id);
   END IF;
 WHEN 'document_notes','document_replies' THEN
   IF TG_TABLE_NAME='document_notes' THEN assigned:=item.resource;
   ELSE SELECT resource INTO assigned FROM document_notes WHERE id=item.thread; END IF;
   SELECT project INTO p FROM resources WHERE id=assigned;
   PERFORM record_event(p,'doc.note',resource_id=>assigned);
 WHEN 'file_versions' THEN
   SELECT project INTO p FROM project_files WHERE id=item.file;
   PERFORM record_event(p,'file.version',item.author,file_id=>item.file,edition=>item.id);
   IF item.restored_from IS NULL THEN
     INSERT INTO storage_days(day,project,bytes) VALUES((now() AT TIME ZONE 'Asia/Shanghai')::date,p,storage_total(p))
       ON CONFLICT(project,day) DO UPDATE SET bytes=EXCLUDED.bytes,observed=now();
   END IF;
 WHEN 'project_files' THEN
   IF TG_OP='DELETE' THEN
     action_name:='file.purge';
     IF item.kind<>'folder' THEN
       INSERT INTO storage_days(day,project,bytes) VALUES((now() AT TIME ZONE 'Asia/Shanghai')::date,item.project,storage_total(item.project))
         ON CONFLICT(project,day) DO UPDATE SET bytes=EXCLUDED.bytes,observed=now();
     END IF;
   ELSIF OLD.trashed IS DISTINCT FROM NEW.trashed THEN
     action_name:=CASE WHEN NEW.trashed IS NULL THEN 'file.restore' ELSE 'file.trash' END;
   ELSIF OLD.name<>NEW.name OR OLD.parent IS DISTINCT FROM NEW.parent THEN action_name:='file.change';
   ELSE RETURN NULL; END IF;
   PERFORM record_event(item.project,action_name,file_id=>item.id);
 WHEN 'task_files' THEN
   IF TG_OP='UPDATE' AND NEW.submitted_version IS NOT DISTINCT FROM OLD.submitted_version THEN RETURN NULL; END IF;
   PERFORM record_event(item.project,CASE WHEN TG_OP='DELETE' THEN 'file.unlink' ELSE 'file.link' END,
     task_id=>item.task,file_id=>item.file,edition=>item.submitted_version);
 END CASE;
 RETURN NULL;
END $$;
CREATE TRIGGER activity_task AFTER INSERT ON task_events FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_comment AFTER INSERT OR UPDATE OR DELETE ON comments FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_document AFTER INSERT OR UPDATE OF name,snapshot ON resources FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_note AFTER INSERT OR UPDATE ON document_notes FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_reply AFTER INSERT ON document_replies FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_file AFTER INSERT ON file_versions FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_arrange AFTER UPDATE OF name,parent,trashed OR DELETE ON project_files FOR EACH ROW EXECUTE FUNCTION project_activity();
CREATE TRIGGER activity_attachments AFTER INSERT OR DELETE OR UPDATE ON task_files FOR EACH ROW EXECUTE FUNCTION project_activity();
