-- Keep the original Yjs bytes intact. Historical authors/timestamps are unknown
-- for existing resources; "initial" records the time the snapshot was captured.
CREATE TABLE document_versions (
 id serial PRIMARY KEY, resource int NOT NULL REFERENCES resources(id),
 captured timestamptz NOT NULL DEFAULT now(),
 kind text NOT NULL CHECK(kind IN ('initial','edit','named','before','restore')),
 title text, authors int[] NOT NULL DEFAULT '{}', snapshot bytea,
 added int, removed int, restored_from int REFERENCES document_versions(id)
);
CREATE INDEX document_timeline ON document_versions(resource,id DESC);
CREATE UNIQUE INDEX document_baseline ON document_versions(resource) WHERE kind='initial';
INSERT INTO document_versions(resource,kind,snapshot)
 SELECT id,'initial',snapshot FROM resources WHERE kind='doc';
-- A stable link id distinguishes an unlinked reference from a later link at
-- the same position. This table never recreates a removed task or link.
ALTER TABLE task_links ADD COLUMN ref_id serial UNIQUE;
CREATE TABLE document_anchor_log (
 ref_id int REFERENCES task_links(ref_id) ON DELETE CASCADE, source text NOT NULL,
 PRIMARY KEY(ref_id,source)
);
CREATE TABLE document_notes (
 id serial PRIMARY KEY, resource int NOT NULL REFERENCES resources(id), author int NOT NULL REFERENCES users(id),
 created timestamptz NOT NULL DEFAULT now(), start_key text NOT NULL, end_key text NOT NULL,
 quote text NOT NULL, body text NOT NULL, resolved boolean NOT NULL DEFAULT false
);
CREATE TABLE document_replies (
 id serial PRIMARY KEY, thread int NOT NULL REFERENCES document_notes(id),
 author int NOT NULL REFERENCES users(id), created timestamptz NOT NULL DEFAULT now(), body text NOT NULL
);
CREATE INDEX ON document_notes(resource);
CREATE INDEX ON document_replies(thread);

CREATE FUNCTION record_initial_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO document_versions(resource,kind,snapshot) VALUES(NEW.id,'initial',NEW.snapshot);
 RETURN NEW;
END;
$$;
CREATE TRIGGER initial_document AFTER INSERT ON resources FOR EACH ROW
 WHEN (NEW.kind = 'doc') EXECUTE FUNCTION record_initial_document();
