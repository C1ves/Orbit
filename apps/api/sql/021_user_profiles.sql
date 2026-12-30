-- Keep the login identifier and foreign keys of every existing account intact.
ALTER TABLE users
  ADD COLUMN nickname text CHECK (length(nickname) BETWEEN 1 AND 768),
  ADD COLUMN signature text NOT NULL DEFAULT '' CHECK (length(signature) <= 2048),
  ADD COLUMN avatar bytea CHECK (octet_length(avatar) <= 262144),
  ADD COLUMN profile_version int NOT NULL DEFAULT 1 CHECK (profile_version > 0);
