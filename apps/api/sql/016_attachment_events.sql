-- Submission / return already has its own task event. Moving a pin in
-- task_files is not a second attachment, and must not generate a new link.
DROP TRIGGER activity_attachments ON task_files;
CREATE FUNCTION attachment_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
   PERFORM record_event(OLD.project,'file.unlink',task_id=>OLD.task,file_id=>OLD.file);
 ELSE
   PERFORM record_event(NEW.project,'file.link',task_id=>NEW.task,file_id=>NEW.file,
     edition=>coalesce(NEW.source_version,NEW.submitted_version));
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER activity_attachments AFTER INSERT OR DELETE ON task_files
 FOR EACH ROW EXECUTE FUNCTION attachment_event();
