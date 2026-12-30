-- Once a submission is visible to reviewers, file changes and unlinking
-- affect the library only. Keep the exact delivered snapshot on approval.
CREATE OR REPLACE FUNCTION freeze_submission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE submitted jsonb;
BEGIN
 IF NEW.action='approve' THEN
   SELECT artifacts INTO submitted FROM task_events
   WHERE task=NEW.task AND action='submit' ORDER BY version DESC LIMIT 1;
   IF jsonb_array_length(submitted)>0 THEN
     NEW.artifacts:=submitted;
     RETURN NEW;
   END IF;
 END IF;
 IF NEW.action IN ('submit','approve') THEN
   -- Also covers a review already in progress when version tracking landed.
   SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
     'file',l.file,'versionId',v.id,'number',v.number,
     'page',CASE WHEN l.source_version=v.id THEN l.source_page END
   )) ORDER BY l.file),'[]'::jsonb) INTO NEW.artifacts
   FROM task_files l JOIN file_versions v ON v.file=l.file
     AND v.id=coalesce(l.accepted_version,l.submitted_version,l.source_version)
   WHERE l.task=NEW.task;
 END IF;
 RETURN NEW;
END $$;
