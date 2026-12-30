-- The file and its current revision are distinct identities. Links never use paths.
CREATE TABLE project_files (
  id serial PRIMARY KEY,
  project integer NOT NULL REFERENCES projects ON DELETE CASCADE,
  parent integer,
  owner integer NOT NULL REFERENCES users,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 180),
  kind text NOT NULL CHECK (kind IN ('folder','pdf','image','markdown','text','audio','video','office')),
  current_version integer,
  created timestamptz NOT NULL DEFAULT now(),
  updated timestamptz NOT NULL DEFAULT now(),
  trashed timestamptz,
  trash_root integer,
  UNIQUE (project,id),
  CHECK (parent IS DISTINCT FROM id),
  CHECK ((trashed IS NULL) = (trash_root IS NULL)),
  FOREIGN KEY(project,parent) REFERENCES project_files(project,id) ON DELETE SET NULL (parent)
);
CREATE UNIQUE INDEX live_file_name ON project_files(project,coalesce(parent,0),lower(name)) WHERE trashed IS NULL;
CREATE INDEX file_directory ON project_files(project,parent);
CREATE TABLE file_versions (
  id serial PRIMARY KEY,
  file integer NOT NULL REFERENCES project_files ON DELETE CASCADE,
  number integer NOT NULL CHECK (number > 0),
  author integer NOT NULL REFERENCES users,
  created timestamptz NOT NULL DEFAULT now(),
  bytes bigint NOT NULL CHECK (bytes >= 0),
  mime text NOT NULL,
  storage uuid NOT NULL,
  digest text NOT NULL,
  restored_from integer,
  conflict boolean NOT NULL DEFAULT false,
  UNIQUE(file,number),
  UNIQUE(file,id),
  FOREIGN KEY (file,restored_from) REFERENCES file_versions(file,id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE project_files ADD FOREIGN KEY (id,current_version)
  REFERENCES file_versions(file,id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE task_files (
  project integer NOT NULL,
  task integer NOT NULL,
  file integer NOT NULL,
  author integer NOT NULL REFERENCES users,
  accepted_version integer,
  PRIMARY KEY(task,file),
  FOREIGN KEY (project,task) REFERENCES tasks(project,id) ON DELETE CASCADE,
  FOREIGN KEY (project,file) REFERENCES project_files(project,id) ON DELETE CASCADE,
  FOREIGN KEY (file,accepted_version) REFERENCES file_versions(file,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX file_tasks ON task_files(project,file);
-- A committed deletion can safely be retried even if the disk was briefly unavailable.
CREATE TABLE file_cleanup (storage uuid PRIMARY KEY);
