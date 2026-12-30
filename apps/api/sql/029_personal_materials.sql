-- The personal workspace shows real edits, not new timestamps for old documents.
-- One indexed lookup per resource avoids scanning the collaborative edit history.
CREATE INDEX project_resource_recency ON project_events(project, resource, created DESC)
  WHERE resource IS NOT NULL AND action IN ('doc.edit','doc.create','canvas.edit','canvas.create');

CREATE INDEX live_file_recency ON project_files(project, updated DESC, id DESC)
  WHERE trashed IS NULL AND kind <> 'folder';
