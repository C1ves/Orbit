-- Never enable external transmission when upgrading an old demonstration installation.
UPDATE ai_settings SET mode='off' WHERE mode='mock';
ALTER TABLE ai_settings DROP CONSTRAINT ai_settings_mode_check;
ALTER TABLE ai_settings ADD CONSTRAINT ai_settings_mode_check CHECK (mode IN ('off','live'));

