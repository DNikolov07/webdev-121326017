-- Slice 3: tokens the MCP server signs in with. Each token belongs to one user.
-- Only a SHA-256 hash of the token is stored, never the token itself.

CREATE TABLE mcp_tokens (
  id         serial PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
