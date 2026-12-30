CREATE TABLE users(
 id serial PRIMARY KEY, name text NOT NULL, password text NOT NULL
);
CREATE UNIQUE INDEX users_lower ON users(lower(name));
CREATE TABLE sessions(
 token text PRIMARY KEY, uid int NOT NULL REFERENCES users ON DELETE CASCADE, expires timestamptz NOT NULL
);
CREATE INDEX ON sessions(expires);
CREATE TABLE projects(
 id serial PRIMARY KEY, name text NOT NULL, owner int NOT NULL REFERENCES users,
 timezone text NOT NULL DEFAULT 'Asia/Shanghai', next_num int NOT NULL DEFAULT 1
);
CREATE TABLE project_members(
 project int REFERENCES projects ON DELETE CASCADE, uid int REFERENCES users, PRIMARY KEY(project,uid)
);
CREATE TABLE invites(
 code text PRIMARY KEY, project int NOT NULL REFERENCES projects ON DELETE CASCADE,
 expires timestamptz NOT NULL DEFAULT now()+interval '7 days'
);
CREATE TABLE tasks(
 id serial PRIMARY KEY, project int NOT NULL REFERENCES projects, num int NOT NULL,
 title text NOT NULL, description text NOT NULL DEFAULT '', acceptance text NOT NULL DEFAULT '',
 assignee int, due date, state text NOT NULL DEFAULT 'todo' CHECK (state IN ('todo','doing','review','done')),
 version int NOT NULL DEFAULT 1, deleted timestamptz,
 FOREIGN KEY(project,assignee) REFERENCES project_members(project,uid),
 UNIQUE(project,num), UNIQUE(project,id)
);
CREATE TABLE comments(
 id serial PRIMARY KEY, task int NOT NULL REFERENCES tasks, author int NOT NULL REFERENCES users,
 body text NOT NULL, created timestamptz NOT NULL DEFAULT now(), edited timestamptz
);
CREATE INDEX ON comments(task);
CREATE TABLE task_events(
 task int REFERENCES tasks, version int, actor int NOT NULL REFERENCES users,
 action text NOT NULL, previous text, current text NOT NULL, reason text NOT NULL DEFAULT '',
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(task,version)
);
CREATE TABLE resources(
 id serial PRIMARY KEY, project int NOT NULL REFERENCES projects, name text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('doc','canvas')),
 snapshot bytea, revision int NOT NULL DEFAULT 0, UNIQUE(project,id)
);
CREATE TABLE task_links(
 project int NOT NULL, resource int NOT NULL, source text NOT NULL, task int NOT NULL,
 PRIMARY KEY(resource,source),
 FOREIGN KEY(project,resource) REFERENCES resources(project,id),
 FOREIGN KEY(project,task) REFERENCES tasks(project,id)
);
CREATE INDEX ON task_links(task);
CREATE TABLE operation_keys(
 project int NOT NULL, uid int NOT NULL, operation text NOT NULL, key uuid NOT NULL,
 digest text NOT NULL, result jsonb NOT NULL, PRIMARY KEY(project,uid,operation,key),
 FOREIGN KEY(project,uid) REFERENCES project_members(project,uid)
);
