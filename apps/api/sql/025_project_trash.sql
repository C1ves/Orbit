-- Archiving is read-only. Trash suspends all project access until its owner
-- explicitly restores or permanently deletes it, with no automatic expiry.
ALTER TABLE projects ADD COLUMN deleted_at timestamptz;
CREATE INDEX owner_project_trash ON projects(owner,deleted_at DESC,id DESC) WHERE deleted_at IS NOT NULL;

-- Retain anonymous request totals when a project and its grants are purged.
-- Platform audit records have independent numeric targets and remain intact.
ALTER TABLE agent_requests DROP CONSTRAINT agent_requests_agent_fkey,
 ADD FOREIGN KEY(agent) REFERENCES agent_grants(id) ON DELETE SET NULL;
