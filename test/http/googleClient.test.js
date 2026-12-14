const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const { createGoogleClient } = require('../../src/googleClient');

const env = { GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fake',
  GOOGLE_REDIRECT_URI: 'https://webdev-121326017.onrender.com/auth/google/callback' };
const attempt = { state: 'state', nonce: 'nonce', verifier: 'v'.repeat(43) };

test('AC-34 Google is optional and redirect URI is pinned', () => {
  for (const patch of [{ GOOGLE_CLIENT_SECRET: ' ' }, { GOOGLE_CLIENT_ID: '' },
    { GOOGLE_REDIRECT_URI: 'http://localhost:3000/auth/google/callback' }, { GOOGLE_REDIRECT_URI: 'https://evil.invalid' }]) {
    assert.equal(createGoogleClient({ ...env, ...patch }, true), null);
  }
});

test('AC-35 local signed ID tokens and fake Google endpoints enforce OIDC and S256', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const now = Math.floor(Date.now()/1000);
  const claims = { sub: '1', iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID,
    nonce: attempt.nonce, exp: now + 300, iat: now };
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  let patch = {};
  let corrupt = false;
  const client = createGoogleClient(env, true, async (url, init) => {
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: '1' }] });
    }
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(init.body);
    assert.equal(body.get('code_verifier'), attempt.verifier);
    assert.equal(body.get('redirect_uri'), env.GOOGLE_REDIRECT_URI);
    const data = encode({ kid: '1', alg: 'RS256' }) + '.' + encode({ ...claims, ...patch });
    const signature = sign('sha256', Buffer.from(data), privateKey);
    if (corrupt) signature[0] ^= 1;
    return Response.json({ token_type: 'Bearer', access_token: 'private', id_token: data + '.' + signature.toString('base64url') });
  });
  const params = new URL(await client.start(attempt)).searchParams;
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.get('code_challenge'), createHash('sha256').update(attempt.verifier).digest('base64url'));
  assert.equal(params.get('state'), attempt.state);
  assert.equal(params.get('nonce'), attempt.nonce);
  assert.equal(params.get('redirect_uri'), env.GOOGLE_REDIRECT_URI);
  assert.deepEqual(await client.exchange('code', attempt), claims);
  for (patch of [{ iss: 'other' }, { aud: 'other' }, { azp: 'other' }, { exp: now - 1 }, { nonce: 'other' }]) {
    await assert.rejects(client.exchange('code', attempt));
  }
  patch = {};
  corrupt = true;
  await assert.rejects(client.exchange('code', attempt));
});
