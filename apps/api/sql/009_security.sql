-- Leave timestamps on imported accounts unknown. Only actual registrations set registered.
ALTER TABLE users
  ADD COLUMN disabled boolean NOT NULL DEFAULT false,
  ADD COLUMN reserved boolean NOT NULL DEFAULT false,
  ADD COLUMN registered timestamptz,
  ADD COLUMN last_login timestamptz,
  ADD COLUMN credential_state text NOT NULL DEFAULT 'active'
    CHECK (credential_state IN ('active','pending','temporary')),
  ADD COLUMN credential_expires timestamptz,
  ADD COLUMN credential_consumed timestamptz,
  ADD CONSTRAINT credential_window CHECK (
    (credential_state='temporary' AND credential_expires IS NOT NULL) OR
    (credential_state<>'temporary' AND credential_expires IS NULL AND credential_consumed IS NULL)
  );
-- An old account named "admin" may belong to a normal user. Only mark those
-- the previous application can positively identify as system-provisioned.
UPDATE users u SET reserved=true
WHERE lower(name)='admin' AND EXISTS (
  SELECT 1 FROM platform_audit WHERE action='初始化平台管理员 #' || u.id
);

ALTER TABLE sessions
  ADD COLUMN reauthenticated timestamptz,
  ADD COLUMN mfa_verified boolean NOT NULL DEFAULT false;
CREATE INDEX ON sessions(uid);

CREATE TABLE user_security(
  uid int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  password_changed timestamptz,
  reset_by int REFERENCES users ON DELETE SET NULL,
  reset_at timestamptz,
  reset_expires timestamptz,
  reset_completed timestamptz,
  recovery_digest text,
  mfa_secret bytea,
  mfa_last bigint
);
INSERT INTO user_security(uid) SELECT id FROM users;

-- These are never web sessions. Login, enrollment and one-time initialization
-- are separate purposes even if their short lifetimes overlap.
CREATE TABLE auth_grants(
  token text PRIMARY KEY,
  uid int NOT NULL REFERENCES users ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('password','enroll','factor')),
  expires timestamptz NOT NULL
);
CREATE INDEX ON auth_grants(uid);
CREATE INDEX ON auth_grants(expires);

CREATE TABLE auth_enrollments(
  uid int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  binding text NOT NULL,
  secret bytea NOT NULL,
  expires timestamptz NOT NULL
);
CREATE TABLE mfa_backups(
  uid int NOT NULL REFERENCES users ON DELETE CASCADE,
  digest text NOT NULL,
  PRIMARY KEY(uid,digest)
);

ALTER TABLE platform_audit
  DROP CONSTRAINT platform_audit_actor_fkey,
  ADD CONSTRAINT platform_audit_actor_fkey FOREIGN KEY(actor) REFERENCES users ON DELETE SET NULL,
  ADD COLUMN source text,
  ADD COLUMN target int,
  ADD COLUMN entity text,
  ADD COLUMN request_id text,
  ADD COLUMN reason text,
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX ON platform_audit(actor,created DESC);
CREATE INDEX ON platform_audit(entity,target,created DESC);
CREATE INDEX ON platform_audit(created DESC);
