// Unit tests for MCP tokens. No database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newToken, hashToken, userIdForToken, TokenError } = require('../../src/services/tokens');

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

// A fake of the tokens store: knows which hash belongs to which user, and records what it was asked.
function fakeTokens(byHash = {}, { error } = {}) {
  const asked = [];
  return {
    asked,
    async findUserIdByHash(hash) {
      asked.push(hash);
      if (error) throw error;
      return byHash[hash] ?? null;
    },
  };
}

async function refusal(promise) {
  const err = await promise.then(() => assert.fail('expected a refusal'), (e) => e);
  assert.ok(err instanceof TokenError, `expected a TokenError, got ${err}`);
  assert.equal(err.message, 'A valid MCP_TOKEN is required');
  return err;
}

test('AC-22 a missing or blank token is refused without asking the database', async () => {
  for (const token of [undefined, null, '', '   ']) {
    const tokens = fakeTokens();
    await refusal(userIdForToken({ tokens }, token));
    assert.deepEqual(tokens.asked, [], `token ${JSON.stringify(token)}`);
  }
});

test('AC-22 an unknown token is refused', async () => {
  const tokens = fakeTokens({ [hashToken('the-real-one')]: 3 });
  await refusal(userIdForToken({ tokens }, 'a-made-up-token'));
});

test('AC-22 a known token gives its owner, and the store is asked for the hash, never the token', async () => {
  const token = newToken();
  const tokens = fakeTokens({ [hashToken(token)]: 3 });
  assert.equal(await userIdForToken({ tokens }, token), 3);
  assert.deepEqual(tokens.asked, [hashToken(token)]);
});

test('AC-22 a database error is passed on, not reported as a bad token', async () => {
  const tokens = fakeTokens({}, { error: new Error('connection refused') });
  const err = await userIdForToken({ tokens }, newToken()).then(() => assert.fail('expected an error'), (e) => e);
  assert.ok(!(err instanceof TokenError));
  assert.equal(err.message, 'connection refused');
});
