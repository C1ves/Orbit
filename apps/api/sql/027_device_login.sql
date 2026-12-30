-- A short-lived consent is not an Agent grant. Only redemption creates the
-- project grant, after a fresh check of the approving session and membership.
CREATE TABLE device_authorizations(
 id uuid PRIMARY KEY,
 site text NOT NULL,
 device_hash text UNIQUE NOT NULL,
 user_hash text UNIQUE NOT NULL,
 device_name text NOT NULL,
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
 poll_after timestamptz NOT NULL DEFAULT clock_timestamp()+interval '3 seconds',
 poll_seconds int NOT NULL DEFAULT 3 CHECK (poll_seconds BETWEEN 3 AND 600),
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied')),
 consent jsonb,
 CHECK ((state='approved') = (consent IS NOT NULL))
);
CREATE INDEX device_expiry ON device_authorizations(expires);
-- A logout from the CLI may revoke only a credential issued through this flow.
ALTER TABLE agent_grants ADD COLUMN device_issued boolean NOT NULL DEFAULT false;
