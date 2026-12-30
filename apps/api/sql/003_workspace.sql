ALTER TABLE ai_models ADD COLUMN tested timestamptz, ADD COLUMN failure text;
ALTER TABLE ai_settings ALTER COLUMN skills SET DEFAULT ARRAY['weekly-report','task-breakdown','selection-to-tasks','progress','minutes','editing','retrospective'];
UPDATE ai_settings SET skills=skills||ARRAY['progress','minutes','editing','retrospective'] WHERE cardinality(skills)>0;
CREATE INDEX ai_period ON ai_calls(created,model);
CREATE INDEX audit_period ON platform_audit(created);
CREATE TABLE conversations(
 id serial PRIMARY KEY, project integer NOT NULL, uid integer NOT NULL, title text NOT NULL,
 updated timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(project,uid) REFERENCES project_members ON DELETE CASCADE
);
CREATE INDEX conversation_owner ON conversations(uid,project,updated DESC);
CREATE TABLE chat_messages(
 id serial PRIMARY KEY, thread integer NOT NULL REFERENCES conversations ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('user','assistant')), body text NOT NULL, receiver text NOT NULL,
 data jsonb NOT NULL DEFAULT '{}', created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_history ON chat_messages(thread,id);
ALTER TABLE tasks ADD COLUMN origin jsonb;

