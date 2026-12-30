-- File kind is a browsing category. Preview eligibility belongs to each revision.
ALTER TABLE project_files DROP CONSTRAINT project_files_kind_check;
ALTER TABLE project_files ADD CONSTRAINT project_files_kind_check
  CHECK (kind IN ('folder','pdf','image','markdown','text','audio','video','office','archive','other'));
