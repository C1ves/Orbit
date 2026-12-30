-- NULL follows the deployment default. An expansion is a per-project floor.
ALTER TABLE projects ADD COLUMN storage_limit bigint
  CHECK (storage_limit > 0 AND storage_limit <= 9007199254740991);
