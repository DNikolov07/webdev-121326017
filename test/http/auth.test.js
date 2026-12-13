// HTTP tests for sign-in and the page guard, against the seeded test database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');

let pool;
let app;

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
});

after(async () => {
  await app.close();
  await pool.end();
});

test('AC-10 a visitor who opens /groups without signing in lands on /login', async () => {
  const res = await app.request('/groups');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/login');

  const login = await app.request('/login');
  assert.equal(login.status, 200);
  assert.match(await login.text(), /<h1>Sign in<\/h1>/);
});

test('AC-13 a wrong password shows "Wrong e-mail or password" and sets no session cookie', async () => {
  const res = await app.request('/api/login', { method: 'POST', body: { email: 'ana@example.com', password: 'not-the-password' } });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Wrong e-mail or password' });
  assert.equal(res.headers.get('set-cookie'), null);
});

test('AC-13 an unknown e-mail gets the same message and no session cookie', async () => {
  const res = await app.request('/api/login', { method: 'POST', body: { email: 'nobody@example.com', password: SEED_PASSWORD } });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Wrong e-mail or password' });
  assert.equal(res.headers.get('set-cookie'), null);
});

test('a seeded account signs in, gets an httpOnly session cookie, and can open /groups', async () => {
  const res = await app.request('/api/login', { method: 'POST', body: { email: 'ana@example.com', password: SEED_PASSWORD } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.displayName, 'Ana Petrova');
  assert.match(res.headers.get('set-cookie'), /HttpOnly/i);

  const cookie = cookieFrom(res);
  const page = await app.request('/groups', { cookie });
  assert.equal(page.status, 200);

  const loginAgain = await app.request('/login', { cookie });
  assert.equal(loginAgain.status, 302);
  assert.equal(loginAgain.headers.get('location'), '/groups');
});

test('a malformed JSON body is answered with a readable 400, not a stack trace', async () => {
  const res = await fetch(`${app.base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json',
  });
  assert.equal(res.status, 400);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { error: 'That request could not be read.' });
  assert.doesNotMatch(text, /SyntaxError|\bat \S+ \(|node_modules|\.js:\d+/);
  assert.equal(res.headers.get('set-cookie'), null);
});
