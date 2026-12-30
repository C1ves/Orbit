-- When an administrator accepts ownership the redundant role marker is
-- cleared. Their existing permissions have not decreased in that case.
CREATE OR REPLACE FUNCTION remove_management(p int, actor int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM projects WHERE id=p AND owner=actor) THEN RETURN; END IF;
 UPDATE agent_grants SET owner_scope=false, scopes=array_remove(scopes,'tasks:assign')
 WHERE project=p AND uid=actor AND owner_scope AND revoked IS NULL;
 UPDATE invites SET revoked=now() WHERE project=p AND issuer=actor AND revoked IS NULL
   AND consumed IS NULL AND expires>now();
 PERFORM pg_notify('orbit_demote',actor||':'||p);
END $$;
