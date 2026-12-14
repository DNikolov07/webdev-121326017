-- Serialize preflight with account writes. Never choose between existing identities.
SET LOCAL lock_timeout = '5s';
LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF lower('ABCDEFGHIJKLMNOPQRSTUVWXYZ') <> 'abcdefghijklmnopqrstuvwxyz'
     OR EXISTS (SELECT FROM users WHERE email = '' OR email ~ '[[:space:]]'
                OR octet_length(convert_to(email, 'UTF8')) <> char_length(email))
     OR EXISTS (SELECT FROM users GROUP BY lower(email) HAVING count(*) > 1)
  THEN
    RAISE EXCEPTION 'Incompatible user email data or collation. Review privately before migrating.';
  END IF;
END $$;

ALTER TABLE users ADD CONSTRAINT users_email_no_space
  CHECK (email <> '' AND email !~ '[[:space:]]');
CREATE UNIQUE INDEX users_email_lower_uidx ON users (lower(email));
