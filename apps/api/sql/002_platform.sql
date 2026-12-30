ALTER TABLE users ADD COLUMN admin boolean NOT NULL DEFAULT false;
CREATE TABLE ai_connections (
 id serial PRIMARY KEY, name text NOT NULL, chat text NOT NULL, messages text NOT NULL,
 secret text, enabled boolean NOT NULL
);
CREATE TABLE ai_models (
 id serial PRIMARY KEY, connection int NOT NULL REFERENCES ai_connections,
 name text NOT NULL, upstream text NOT NULL,
 protocol text NOT NULL CHECK(protocol IN ('openai-completions','anthropic-messages')),
 enabled boolean NOT NULL, capabilities jsonb, revision int NOT NULL DEFAULT 1,
 UNIQUE(connection,protocol,upstream)
);
CREATE TABLE ai_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), mode text CHECK(mode IN ('off','mock','live')),
 "defaultModel" int REFERENCES ai_models, selectable boolean NOT NULL DEFAULT false,
 skills text[] NOT NULL DEFAULT ARRAY['weekly-report','task-breakdown','selection-to-tasks'],
 quota int NOT NULL DEFAULT 30 CHECK(quota>0)
);
INSERT INTO ai_settings DEFAULT VALUES;
CREATE TABLE ai_calls (
 id serial PRIMARY KEY, uid int NOT NULL REFERENCES users, model int REFERENCES ai_models,
 mode text NOT NULL, skill text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 result text NOT NULL DEFAULT '执行中', duration int, tokens int
);
CREATE INDEX ON ai_calls(uid,created);
CREATE TABLE platform_audit (
 id serial PRIMARY KEY, actor int REFERENCES users, action text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), result text NOT NULL
);
