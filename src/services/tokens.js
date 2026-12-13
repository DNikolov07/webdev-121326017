// Rules for MCP tokens. Knows nothing about HTTP or MCP.
const crypto = require('node:crypto');

/** A new random token: 32 bytes, URL-safe. Shown once, never stored. */
const newToken = () => crypto.randomBytes(32).toString('base64url');

/** What the database stores in place of the token. A fast hash is enough for a random 32-byte token. */
const hashToken = (token) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

module.exports = { newToken, hashToken };
