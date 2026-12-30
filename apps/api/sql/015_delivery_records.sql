-- A returned assignment can be submitted many times. Preserve what the
-- reviewer actually received, even after a new revision or an unlink.
ALTER TABLE task_files ADD COLUMN source_version int, ADD COLUMN source_page int,
  ADD FOREIGN KEY(file,source_version) REFERENCES file_versions(file,id) DEFERRABLE INITIALLY DEFERRED,
  ADD CHECK(source_page IS NULL OR (source_page>0 AND source_version IS NOT NULL));
ALTER TABLE task_events ADD COLUMN artifacts jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE FUNCTION freeze_submission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action IN ('submit','approve') THEN
   SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('file',l.file,'versionId',v.id,
     'number',v.number,'page',l.source_page)) ORDER BY l.file),'[]'::jsonb) INTO NEW.artifacts
   FROM task_files l JOIN file_versions v ON v.file=l.file AND
     v.id=coalesce(l.accepted_version,l.submitted_version,l.source_version)
   WHERE l.task=NEW.task;
   IF NEW.action='approve' THEN
     NEW.artifacts:=NEW.artifacts||coalesce((
       SELECT jsonb_agg(item) FROM (
         SELECT artifacts FROM task_events WHERE task=NEW.task AND action='submit' ORDER BY version DESC LIMIT 1
       ) s CROSS JOIN LATERAL jsonb_array_elements(s.artifacts) item WHERE item?'document'
     ),'[]'::jsonb);
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER submitted_artifacts BEFORE INSERT ON task_events FOR EACH ROW EXECUTE FUNCTION freeze_submission();

ALTER TABLE document_versions ADD COLUMN agent int REFERENCES agent_grants;
CREATE FUNCTION resource_byline() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind='initial' AND nullif(current_setting('orbit.actor',true),'') IS NOT NULL THEN
    NEW.authors:=ARRAY[current_setting('orbit.actor')::int];
    NEW.agent:=nullif(current_setting('orbit.agent',true),'')::int;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER initial_byline BEFORE INSERT ON document_versions FOR EACH ROW EXECUTE FUNCTION resource_byline();
CREATE INDEX agent_ops_retention ON agent_operations(created);
CREATE INDEX request_by_time ON agent_requests(created,agent);
CREATE INDEX recent_work ON tasks(project,assignee,state,id) WHERE deleted IS NULL;
