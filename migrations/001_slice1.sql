-- Slice 1: accounts, study groups and memberships (read-only in this slice; used to count free places).

CREATE TABLE users (
  id            serial PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  display_name  text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE groups (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  course_code text NOT NULL,
  max_members integer NOT NULL CHECK (max_members > 0),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  owner_id    integer NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX groups_course_code_idx ON groups (course_code);

CREATE TABLE memberships (
  group_id  integer NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id   integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);
