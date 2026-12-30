-- Only new grants may opt into the new preset. Existing scope snapshots,
-- including previously downgraded grants, remain unchanged.
ALTER TABLE agent_grants
  DROP CONSTRAINT agent_grants_preset_check,
  ADD CONSTRAINT agent_grants_preset_check CHECK (preset IN ('read','work','coordinate','full'));
