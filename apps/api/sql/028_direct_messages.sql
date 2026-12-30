-- A pair has a single lock, irrespective of which participant acts first.
-- Only 'friends' grants access to messages. Removing / blocking hides the
-- history immediately. Both participants must agree to be friends again
-- before either can see that history and their own previous read position.
CREATE SEQUENCE friend_request_seq AS integer;
CREATE TABLE direct_pairs (
  low_uid integer REFERENCES users ON DELETE CASCADE,
  high_uid integer REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (low_uid, high_uid),
  CHECK (low_uid < high_uid),
  friends boolean NOT NULL DEFAULT false,
  blocked_low boolean NOT NULL DEFAULT false,
  blocked_high boolean NOT NULL DEFAULT false,
  request_id integer,
  requester integer,
  requested timestamptz,
  CHECK (num_nonnulls(request_id,requester,requested) IN (0,3)),
  CHECK (requester IN (low_uid,high_uid)),
  CHECK (NOT friends OR request_id IS NULL),
  CHECK (NOT (blocked_low OR blocked_high) OR (NOT friends AND request_id IS NULL)),
  read_low integer NOT NULL DEFAULT 0,
  read_high integer NOT NULL DEFAULT 0,
  revision_low bigint NOT NULL DEFAULT 0,
  revision_high bigint NOT NULL DEFAULT 0,
  history_revision bigint NOT NULL DEFAULT 0
);
CREATE INDEX direct_pairs_high ON direct_pairs(high_uid,low_uid);
CREATE UNIQUE INDEX friend_request ON direct_pairs(request_id) WHERE request_id IS NOT NULL;

CREATE TABLE direct_messages (
  id serial PRIMARY KEY,
  low_uid integer NOT NULL,
  high_uid integer NOT NULL,
  sender integer NOT NULL CHECK (sender IN (low_uid,high_uid)),
  client_key uuid NOT NULL,
  request_digest text NOT NULL,
  body text NOT NULL CHECK (char_length(body) <= 4000),
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  edited timestamptz,
  withdrawn timestamptz,
  version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (low_uid,high_uid) REFERENCES direct_pairs ON DELETE CASCADE,
  UNIQUE (low_uid,high_uid,sender,client_key),
  CHECK ((withdrawn IS NULL AND body <> '') OR (withdrawn IS NOT NULL AND body = '' AND edited IS NULL))
);
CREATE INDEX direct_history ON direct_messages(low_uid,high_uid,id);
CREATE INDEX direct_unread ON direct_messages(low_uid,high_uid,sender,id) WHERE withdrawn IS NULL;

-- Writers lock the pair before allocating a message id so a later receipt
-- cannot overtake an earlier, uncommitted message. Each receipt advances
-- only that participant's revision, never the other person's.
CREATE FUNCTION direct_message_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE direct_pairs SET revision_low=revision_low+1,revision_high=revision_high+1,
    history_revision=history_revision+CASE WHEN TG_OP='UPDATE' THEN 1 ELSE 0 END
    WHERE low_uid=NEW.low_uid AND high_uid=NEW.high_uid;
  RETURN NULL;
END $$;
CREATE TRIGGER direct_message_change AFTER INSERT OR UPDATE ON direct_messages
  FOR EACH ROW EXECUTE FUNCTION direct_message_changed();

-- PostgreSQL delivers notifications after commit. Only the session owner
-- is addressed. The browser receives no peer id, message id or content.
CREATE FUNCTION direct_pair_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shared_change boolean := OLD.friends <> NEW.friends OR OLD.request_id IS DISTINCT FROM NEW.request_id;
BEGIN
  IF shared_change OR OLD.blocked_low <> NEW.blocked_low THEN
    PERFORM pg_notify('orbit_inbox','friends:'||NEW.low_uid);
  ELSIF OLD.revision_low <> NEW.revision_low THEN
    PERFORM pg_notify('orbit_inbox','social:'||NEW.low_uid);
  END IF;
  IF shared_change OR OLD.blocked_high <> NEW.blocked_high THEN
    PERFORM pg_notify('orbit_inbox','friends:'||NEW.high_uid);
  ELSIF OLD.revision_high <> NEW.revision_high THEN
    PERFORM pg_notify('orbit_inbox','social:'||NEW.high_uid);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER direct_pair_change AFTER UPDATE ON direct_pairs
  FOR EACH ROW EXECUTE FUNCTION direct_pair_changed();

-- No project membership is required. Recheck the contact list even when
-- a friend is disabled or changes their profile outside a shared project.
CREATE FUNCTION direct_contact_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('orbit_inbox','friends:'||
    CASE WHEN low_uid=NEW.id THEN high_uid ELSE low_uid END)
    FROM direct_pairs
    WHERE NEW.id IN (low_uid,high_uid)
      AND (friends OR request_id IS NOT NULL OR
        CASE WHEN low_uid=NEW.id THEN blocked_high ELSE blocked_low END);
  RETURN NULL;
END $$;
CREATE TRIGGER direct_contact_change AFTER UPDATE OF disabled,credential_state,profile_version,name ON users
  FOR EACH ROW WHEN (OLD.disabled <> NEW.disabled OR OLD.credential_state <> NEW.credential_state
    OR OLD.profile_version <> NEW.profile_version OR OLD.name <> NEW.name)
  EXECUTE FUNCTION direct_contact_changed();
