-- A model edit and a change of recipient are separate events. Preserve the
-- receiver labels already stored in private messages when upgrading.
ALTER TABLE ai_models ADD COLUMN receiver_revision int NOT NULL DEFAULT 1;
UPDATE ai_models SET receiver_revision=revision;

-- No prompts, names, scopes or attachment grants. Deleting a conversation
-- cannot make a different model look like a first, unchanged destination.
CREATE TABLE pi_receivers(
 project int NOT NULL, uid int NOT NULL, receiver text NOT NULL,
 PRIMARY KEY(project,uid),
 FOREIGN KEY(project,uid) REFERENCES project_members(project,uid) ON DELETE CASCADE
);
INSERT INTO pi_receivers(project,uid,receiver)
 SELECT DISTINCT ON (c.project,c.uid) c.project,c.uid,m.receiver
 FROM conversations c JOIN chat_messages m ON m.thread=c.id
 JOIN project_members pm ON pm.project=c.project AND pm.uid=c.uid
 WHERE m.role='user' AND pm.left_at IS NULL
 ORDER BY c.project,c.uid,m.id DESC;
