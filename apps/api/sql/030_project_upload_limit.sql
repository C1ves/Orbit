-- NULL follows the deployment default. The project quota is a separate
-- ceiling, controlled by the platform administrator.
ALTER TABLE projects ADD COLUMN upload_limit_mib bigint
  CHECK (upload_limit_mib BETWEEN 1 AND 8589934591);
