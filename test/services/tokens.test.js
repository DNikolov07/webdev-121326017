// Unit tests for MCP tokens. No database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newToken, hashToken } = require('../../src/services/tokens');

test('AC-22 a new token is random, and only its SHA-256 hash is stored', () => {
  const a = newToken();
  const b = newToken();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/); // 32 bytes in base64url

  const hash = hashToken(a);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hashToken(a), hash, 'the same token always gives the same hash');
  assert.notEqual(hashToken(b), hash);
  assert.ok(!hash.includes(a), 'the hash does not contain the token');
});
