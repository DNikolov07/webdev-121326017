const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const data = { displayName: ' <Sam> ', email: ' New@Example.org ', password: 'a'.repeat(15), passwordConfirmation: 'a'.repeat(15) };

test('AC-76 AC-78 AC-81 AC-82 AC-85 independent registrations race, rotate sid, logout and login', async t => {
  const pool = await freshTestDatabase();
  t.after(() => pool.end());
  const app = await startApp(pool);
  t.after(app.close);
  const login = await app.request('/login');
  assert.equal(cookieFrom(login), null);
  assert.match(await login.text(), /href="\/register"/);
  const entries = await Promise.all([data, { ...data, email: 'new@example.org', password:'b'.repeat(16), passwordConfirmation:'b'.repeat(16) }].map(async body => {
    const page = await app.request('/register');
    const cookie = cookieFrom(page);
    const token = (await page.text()).match(/name="registration-csrf" content="([^"]+)"/)[1];
    return { body, cookie, token, submit: () => fetch(app.base+'/api/register', { method:'POST', headers: {
      cookie, 'content-type':'application/json', 'x-csrf-token':token }, body: JSON.stringify(body) }) };
  }));
  assert.notEqual(entries[0].cookie, entries[1].cookie);
  const results = await Promise.all(entries.map(e => e.submit()));
  assert.deepEqual(results.map(r => r.status).sort(), [201,409]);
  const i = results.findIndex(r => r.status === 201);
  const sid = cookieFrom(results[i]);
  assert.ok(sid && sid !== entries[i].cookie);
  assert.deepEqual(await results[1-i].json(), { error:'Unable to create this account. Try signing in.' });
  for (const { cookie } of entries) assert.equal((await app.request('/api/groups',{ cookie })).status,401);
  const { rows } = await pool.query("SELECT * FROM users WHERE lower(email)='new@example.org'");
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.email, 'new@example.org');
  assert.equal(row.google_sub,null);
  assert.equal(bcrypt.getRounds(row.password_hash),10);
  assert.ok(await bcrypt.compare(entries[i].body.password,row.password_hash));
  assert.ok(!await bcrypt.compare(entries[1-i].body.password,row.password_hash));
  assert.deepEqual(await results[i].json(), { user:{ id:row.id, displayName:'<Sam>' } });
  assert.equal((await app.request('/register',{cookie:sid})).headers.get('location'),'/groups');
  const html = await (await app.request('/groups',{ cookie:sid })).text();
  assert.match(html,/&lt;Sam&gt;/);
  assert.match(await (await app.request('/groups/1',{cookie:sid})).text(),/&lt;Sam&gt;/);
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  const tokens = [...html.matchAll(/id="(create|edit|close)-csrf" value="([^"]+)"/g)];
  const controls = Object.fromEntries(tokens.map(([, action, value]) => [action, value]));
  assert.equal(new Set([csrf, ...Object.values(controls)]).size, 4);
  const write = (route, method, token) => fetch(app.base + '/api/groups' + route, {
    method, headers: { cookie: sid, 'x-csrf-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Test', courseCode: 'AC82', maxMembers: 3 }),
  });
  assert.equal((await write('', 'POST', entries[i].token)).status, 403);
  const created = await write('', 'POST', controls.create);
  assert.equal(created.status, 201);
  const path = '/' + (await created.json()).group.id;
  assert.equal((await write(path, 'PUT', controls.edit)).status, 200);
  assert.equal((await write(path + '/close', 'POST', controls.close)).status, 200);
  const out = await fetch(app.base+'/logout',{method:'POST',redirect:'manual',headers:{cookie:sid},body:new URLSearchParams({csrf})});
  assert.equal(out.status,303);
  assert.equal((await app.request('/api/groups',{cookie:sid})).status,401);
  assert.equal((await app.request('/api/login',{method:'POST',body:{email:data.email,password:entries[i].body.password}})).status,200);
});

test('AC-78 AC-79 AC-85 fresh salts and explicit Google linking for a new password account', async t => {
  const pool = await freshTestDatabase();
  t.after(() => pool.end());
  let origin;
  const google = {
    get origin() { return origin; },
    start: async ({ state }) => origin + '/fake?state=' + state,
    exchange: async () => ({ sub: 'subject', email: 'NEW@example.org', email_verified: true }),
  };
  const server = require('../../src/app').createApp({ pool, sessionSecret: 'test only', google }).listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  origin = 'http://127.0.0.1:' + server.address().port;
  const get = (path, cookie = '', body, headers = {}) => fetch(origin + path, {
    redirect: 'manual', method: body ? 'POST' : 'GET', body, headers: { origin, cookie, ...headers },
  });
  const login = await (await get('/login')).text();
  assert.match(login, /Create account/);
  assert.match(login, /Sign in with Google/);
  const begin = async () => {
    const start = await get('/auth/google');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    return [cookieFrom(start), '/auth/google/callback?code=test&state=' + state];
  };
  const [first, callback] = await begin();
  assert.equal((await get(callback, first)).headers.get('location'), '/login?google=failed');
  for (const email of [data.email, 'second@example.org']) {
    const page = await get('/register');
    const token = (await page.text()).match(/name="registration-csrf" content="([^"]+)"/)[1];
    const headers = { 'x-csrf-token': token, 'content-type': 'application/json' };
    const created = await get('/api/register', cookieFrom(page), JSON.stringify({ ...data, email }), headers);
    assert.equal(created.status, 201);
    assert.equal((await get('/api/register', cookieFrom(created), '{}', headers)).status, 409);
  }
  const accounts = async () => (await pool.query(
    "SELECT id, password_hash, google_sub FROM users WHERE email IN ('new@example.org','second@example.org') ORDER BY id")).rows;
  const before = await accounts();
  assert.notEqual(before[0].password_hash, before[1].password_hash);
  const [pending, path] = await begin();
  assert.equal((await get(path, pending)).headers.get('location'), '/auth/google/link');
  assert.equal((await get('/register', pending)).headers.get('location'), '/login');
  assert.equal((await get('/api/register', pending, '{}')).status, 409);
  assert.deepEqual(await accounts(), before);
  const link = await (await get('/auth/google/link', pending)).text();
  const csrf = link.match(/name="csrf" value="([^"]+)"/)[1];
  const linked = await get('/auth/google/link', pending, new URLSearchParams({ csrf, password: data.password }));
  assert.equal(linked.headers.get('location'), '/groups');
  assert.deepEqual(await accounts(), [{ ...before[0], google_sub: 'subject' }, before[1]]);
  const [returning, url] = await begin();
  assert.equal((await get(url, returning)).headers.get('location'), '/groups');
});
