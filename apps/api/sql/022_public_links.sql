-- Public sharing IDs are stable across renames and independent of relational
-- IDs, which remain unchanged in rooms, task references and integrations.
CREATE FUNCTION orbit_link_key(target regclass, reserve boolean DEFAULT true)
RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  candidate text;
  occupied boolean;
BEGIN
  FOR attempt IN 1..8 LOOP
    -- The first six bytes of a v4 UUID are entirely random (48 bits).
    candidate := translate(encode(substring(uuid_send(gen_random_uuid()) FROM 1 FOR 6), 'base64'), '+/', '-_');
    -- Concurrent writers that picked the same candidate draw again. The
    -- unique constraint remains authoritative, including on manual imports.
    IF reserve AND NOT pg_try_advisory_xact_lock(hashtextextended(candidate, 2487)) THEN
      CONTINUE;
    END IF;
    EXECUTE format('SELECT EXISTS(SELECT FROM %s WHERE public_id=$1)', target)
      INTO occupied USING candidate;
    IF NOT occupied THEN RETURN candidate; END IF;
  END LOOP;
  RAISE EXCEPTION 'Cannot allocate public link ID';
END
$$;

DO $$
DECLARE
  entity text;
BEGIN
  FOREACH entity IN ARRAY ARRAY['projects', 'resources', 'tasks', 'project_files'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN public_id text UNIQUE CHECK (public_id ~ ''^[A-Za-z0-9_-]{8}$'')', entity);
    -- ALTER TABLE already holds an exclusive lock during the backfill.
    EXECUTE format('UPDATE %I SET public_id=orbit_link_key(%L, false)', entity, entity);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN public_id SET NOT NULL, ALTER COLUMN public_id SET DEFAULT orbit_link_key(%L)', entity, entity);
  END LOOP;
END
$$;
