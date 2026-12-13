// Data access for MCP tokens. The only file that writes SQL about tokens.
// It only sees hashes: hashing the token is the service's job.

function createTokens(pool) {
  return {
    // The id of the user who owns this hash, or null if no token has it.
    async findUserIdByHash(tokenHash) {
      const { rows } = await pool.query('SELECT user_id FROM mcp_tokens WHERE token_hash = $1', [tokenHash]);
      return rows[0] ? rows[0].user_id : null;
    },

    async create(userId, tokenHash) {
      await pool.query('INSERT INTO mcp_tokens (user_id, token_hash) VALUES ($1, $2)', [userId, tokenHash]);
    },
  };
}

module.exports = { createTokens };
