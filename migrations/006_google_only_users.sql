-- Applied atomically by the migration runner. Keep diagnostics free of row data.
SET LOCAL lock_timeout = '5s';
LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE i.indrelid = 'users'::regclass AND i.indisvalid AND i.indisunique
        AND i.indisready AND i.indimmediate AND i.indpred IS NULL AND i.indnkeyatts = 1
        AND (c.relname, pg_get_indexdef(i.indexrelid, 1, true)) IN
          (('users_email_key','email'), ('users_google_sub_key','google_sub'),
           ('users_email_lower_uidx','lower(email)'))) <> 3 THEN
    RAISE EXCEPTION 'Incompatible credential schema or data. Review privately.';
  END IF;

  ALTER TABLE users
    ADD CONSTRAINT users_has_credential CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL),
    ADD CONSTRAINT users_password_format CHECK (password_hash IS NULL OR
      password_hash COLLATE "C" ~ '^[$]2[ab][$](0[4-9]|[12][0-9]|3[01])[$][./A-Za-z0-9]{53}$'),
    ADD CONSTRAINT users_google_subject_format CHECK (google_sub IS NULL OR
      google_sub COLLATE "C" ~ '^[!-~]{1,255}$');
EXCEPTION WHEN check_violation OR undefined_column THEN
  RAISE EXCEPTION 'Incompatible credential schema or data. Review privately.';
END $$;

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
