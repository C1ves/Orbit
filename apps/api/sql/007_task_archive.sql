ALTER TABLE tasks ADD COLUMN archived boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD CONSTRAINT archived_after_acceptance CHECK (NOT archived OR state = 'done');
