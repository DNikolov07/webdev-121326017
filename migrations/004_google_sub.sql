-- Existing password accounts remain unlinked until the owner confirms.
ALTER TABLE users ADD COLUMN google_sub text UNIQUE;
