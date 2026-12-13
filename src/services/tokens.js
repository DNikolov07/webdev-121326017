// Rules for MCP tokens. Knows nothing about HTTP or MCP.
const crypto = require('node:crypto');

/** A new random token: 32 bytes, URL-safe. Shown once, never stored. */
const newToken = () => crypto.randomBytes(32).toString('base64url');

/** What the database stores in place of the token. A fast hash is enough for a random 32-byte token. */
const hashToken = (token) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

/** A token that names nobody: missing, blank or unknown. The message is the same for each, on purpose. */
class TokenError extends Error {
  constructor() {
    super('A valid MCP_TOKEN is required');
    this.name = 'TokenError';
  }
}

/**
 * The id of the user who owns this token. A missing or blank token is refused without asking the store.
 * The store only ever sees the hash. Any other error from the store is passed on unchanged.
 * @param {{tokens: {findUserIdByHash(hash: string): Promise<number|null>}}} deps
 * @param {string|undefined} token
 * @returns {Promise<number>}
 * @throws {TokenError}
 */
async function userIdForToken({ tokens }, token) {
  if (typeof token !== 'string' || token.trim() === '') throw new TokenError();
  const userId = await tokens.findUserIdByHash(hashToken(token));
  if (userId === null) throw new TokenError();
  return userId;
}

module.exports = { newToken, hashToken, userIdForToken, TokenError };
