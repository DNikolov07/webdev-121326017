-- Slice 4a: study sessions a group owner schedules. Members see the upcoming ones.
-- plan stays empty until slice 4b (the suggested plan).

CREATE TABLE sessions (
  id         serial PRIMARY KEY,
  group_id   integer NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  title      text NOT NULL,
  place      text NOT NULL,
  starts_at  timestamptz NOT NULL,
  plan       text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Two sessions of one group never start at the same instant (AC-25), even if the service had a bug.
  UNIQUE (group_id, starts_at)
);

-- "Upcoming" is a filter on starts_at, for one group and across a member's groups.
CREATE INDEX sessions_starts_at_idx ON sessions (starts_at);
