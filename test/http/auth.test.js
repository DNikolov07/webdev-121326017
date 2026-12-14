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

async function login(email = 'ana@example.com', server = app) {
  const res = await server.request('/api/login', {
    method: 'POST', body: { email, password: SEED_PASSWORD, displayName: 'Imposter' },
  });
  assert.equal(res.status, 200);
  return cookieFrom(res);
}

async function tokenFor(cookie, path = '/groups') {
  const html = await (await app.request(path, { cookie })).text();
  const token = html.match(/name="csrf" value="([\w-]{43})"/)?.[1];
  assert.ok(token, 'expected a 256-bit base64url form token');
  return token;
}

function logout(cookie, fields) {
  return fetch(app.base + '/logout', {
    method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams(fields),
  });
}

test('AC-36 AC-37 AC-41 branded pages show the session identity and native sign-out before main content', async () => {
  const page = await (await app.request('/login')).text();
  assert.match(page, /<title>Sign in · CoLearn<\/title>/);
  assert.match(page, /<body>[\s\S]*CoLearn/);
  assert.doesNotMatch(page, /Sign out/);
  const cookie = await login();
  for (const [path, title] of [['/groups', 'Study groups'], ['/groups/1', 'Study group']]) {
    const res = await app.request(path + '?displayName=Imposter', { cookie });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    assert.ok(html.includes('<title>' + title + ' · CoLearn</title>'));
    const header = html.match(/<header\b[^>]*>([\s\S]*?)<\/header>\s*<main/)?.[1];
    assert.match(header, /href="\/groups">CoLearn<\/a>/);
    assert.match(header, /Ana Petrova/);
    assert.doesNotMatch(header, /Imposter/);
    assert.match(header, /<form method="post" action="\/logout">[\s\S]*<button[^>]*type="submit">Sign out<\/button>/);
  }
  const other = await login('boris@example.com');
  assert.match(await (await app.request('/groups', { cookie: other })).text(), /Boris/);
});

test('AC-41 display names are escaped once and replacement syntax stays literal', async t => {
  const name = '<tag>&"\' $& $$ $` $\' {{csrf}} {{displayName}}';
  const server = await startApp({ query: async () => ({
    rows: [{ id: 1, display_name: name, password_hash: await require('bcrypt').hash(SEED_PASSWORD, 4) }],
  }) });
  t.after(() => server.close());
  const cookie = await login('ana@example.com', server);
  const html = await (await server.request('/groups', { cookie })).text();
  assert.ok(html.includes('&lt;tag&gt;&amp;&quot;&#39; $&amp; $$ $` $&#39; {{csrf}} {{displayName}}'));
  assert.doesNotMatch(html, /<tag>/);
});

test('AC-39 logout rejects missing, invalid and other-session tokens and keeps tabs valid', async () => {
  const cookie = await login();
  assert.equal((await logout(cookie, {})).status, 403);
  assert.equal((await logout(cookie, { csrf: 'invalid' })).status, 403);
  assert.equal((await app.request('/logout', { cookie })).status, 404);
  const token = await tokenFor(cookie);
  assert.equal(await tokenFor(cookie, '/groups/1'), token);
  const other = await tokenFor(await login());
  assert.notEqual(other, token);
  assert.equal((await logout(cookie, { csrf: other })).status, 403);
  assert.equal((await logout(cookie, { csrf: token })).status, 303);
});

test('AC-39 AC-40 logout expires sid, blocks old cookie replay and preserves independent sessions', async () => {
  const cookie = await login();
  const second = await login();
  const out = await logout(cookie, { csrf: await tokenFor(cookie) });
  assert.equal(out.status, 303);
  assert.equal(out.headers.get('location'), '/login');
  assert.match(out.headers.get('set-cookie'), /^sid=; Path=\/; Expires=.*1970.*HttpOnly; SameSite=Lax/);
  assert.equal((await app.request('/login', { cookie })).status, 200);
  for (const path of ['/groups', '/groups/1']) {
    const res = await app.request(path, { cookie });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');
  }
  for (const [method, path] of [
    ['GET', '/api/groups'], ['GET', '/api/groups/1'], ['POST', '/api/groups/1/join'],
    ['DELETE', '/api/groups/1/membership'], ['POST', '/api/groups/1/sessions'],
    ['POST', '/api/groups/1/sessions/suggest'], ['DELETE', '/api/sessions/1'],
  ]) {
    assert.equal((await app.request(path, { cookie, method })).status, 401, path);
  }
  assert.equal((await app.request('/groups', { cookie: second })).status, 200);
  assert.equal((await app.request('/groups', { cookie: await login() })).status, 200);
});

test('AC-39 session destruction failure does not report successful logout', async t => {
  const cookie = await login();
  const csrf = await tokenFor(cookie);
  t.mock.method(require('express-session').MemoryStore.prototype, 'destroy',
    (_id, callback) => callback(new Error('store unavailable')));
  const out = await logout(cookie, { csrf });
  assert.equal(out.status, 500);
  assert.equal(out.headers.get('location'), null);
  assert.equal(out.headers.get('set-cookie'), null);
  assert.equal((await app.request('/groups', { cookie })).status, 200);
});
