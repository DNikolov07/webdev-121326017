const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../../src/app');

const cookie = res => res.headers.get('set-cookie').split(';')[0];
const location = res => res.headers.get('location');
const origin = 'https://webdev-121326017.onrender.com';

async function fixture(t, options = {}) {
  let now = 0;
  let exchanges = 0;
  let bindings = 0;
  const row = { id: 8, display_name: 'Student', password_hash: 'hash', google_sub: null };
  const pool = { async query(sql, params) {
    if (sql.includes('UPDATE')) {
      bindings++;
      if (row.google_sub) return { rows: [] };
      row.google_sub = params[0];
    } else if (sql.includes('WHERE google_sub') && !row.google_sub) return { rows: [] };
    return { rows: [row] };
  }};
  const google = {
    origin,
    start: async attempt => origin + '/fake?state=' + attempt.state,
    exchange: async (code, attempt) => {
      exchanges++;
      assert.ok(attempt.nonce && attempt.verifier);
      if (code !== 'good') throw Error('private provider error');
      return { sub: '123', email: 'a@example.org', email_verified: true };
    },
  };
  const app = createApp({ pool, google, production: true, sessionSecret: 'test only',
    now: () => now, compare: async p => p === 'ok', ...options });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const get = (path, sid = '', body, headers = {}, method = body ? 'POST' : 'GET') => fetch('http://127.0.0.1:' + server.address().port + path, {
    redirect: 'manual', headers: { cookie: sid, origin, 'x-forwarded-proto': 'https', ...headers },
    method, body,
  });
  async function begin() {
    const r = await get('/auth/google');
    assert.match(r.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
    const state = new URL(location(r)).searchParams.get('state');
    return { sid: cookie(r), path: '/auth/google/callback?state=' + state + '&code=good' };
  }
  async function pending() {
    const { sid, path } = await begin();
    const r = await get(path, sid);
    assert.equal(location(r), '/auth/google/link');
    const page = await get(location(r), sid);
    assert.equal(page.headers.get('referrer-policy'), 'same-origin');
    const csrf = (await page.text()).match(/name="csrf" value="([^"]+)"/)[1];
    return { sid, csrf };
  }
  return { get, begin, pending, expire: () => now += 301000, exchanges: () => exchanges, bindings: () => bindings };
}

test('AC-34 pending is anonymous, confirmation rotates sid, subject signs in next time', async t => {
  const { get, pending, begin, bindings } = await fixture(t);
  const { sid, csrf } = await pending();
  assert.equal((await get('/api/groups', sid)).status, 401);
  const post = () => get('/auth/google/link', sid, new URLSearchParams({ csrf, password: 'ok' }));
  const results = await Promise.all([post(), post()]);
  assert.equal(bindings(), 1);
  const success = results.find(r => location(r) === '/groups');
  assert.notEqual(cookie(success), sid);
  assert.equal(location(await get('/login', cookie(success))), '/groups');
  assert.equal((await get('/api/groups', sid)).status, 401);
  const next = await begin();
  const r = await get(next.path, next.sid);
  assert.equal(location(r), '/groups');
  assert.notEqual(cookie(r), next.sid);
});

test('AC-35 state is single-use, session-bound and short-lived', async t => {
  const f = await fixture(t);
  const { sid, path } = await f.begin();
  for (const bad of ['?code=good', '?state=bad&code=good', path.slice(path.indexOf('?')) + '&state=bad']) {
    await f.get('/auth/google/callback' + bad, sid);
  }
  await f.get(path);
  const expired = await f.begin();
  f.expire();
  await f.get(expired.path, expired.sid);
  assert.equal(f.exchanges(), 0);
  const a = await f.begin();
  await Promise.all([f.get(a.path, a.sid), f.get(a.path, a.sid)]);
  assert.equal(f.exchanges(), 1);
  for (const query of ['error=access_denied', 'code=bad', 'code=good&code=bad']) {
    const b = await f.begin();
    const r = await f.get(b.path.replace('code=good', query), b.sid);
    assert.equal(location(r), '/login?google=failed');
    assert.doesNotMatch(await r.text(), /private/);
    await f.get(b.path, b.sid);
  }
  assert.equal(f.exchanges(), 2);
});

test('AC-35 no binding with wrong password, missing CSRF, foreign origin or expired proof', async t => {
  const f = await fixture(t);
  for (const fault of ['password','csrf','origin','expired']) {
    const { sid, csrf } = await f.pending();
    if (fault === 'expired') f.expire();
    const r = await f.get('/auth/google/link', sid, new URLSearchParams({
      csrf: fault === 'csrf' ? '' : csrf, password: fault === 'password' ? 'bad' : 'ok',
    }), fault === 'origin' ? { origin: 'https://example.org' } : {});
    assert.equal(location(r), '/login?google=failed');
  }
  assert.equal(f.bindings(), 0);
});

test('AC-34 disabled Google preserves password login and production requires HTTPS', async t => {
  const { get } = await fixture(t, { google: null });
  assert.equal((await get('/auth/google')).status, 404);
  assert.doesNotMatch(await (await get('/login')).text(), /Sign in with Google/);
  const post = (password, protocol) => get('/api/login', '', JSON.stringify({ email: 'a@example.org', password }),
    { 'content-type': 'application/json', 'x-forwarded-proto': protocol });
  assert.equal((await post('ok','http')).status, 403);
  assert.equal((await post('bad','https')).headers.get('set-cookie'), null);
  assert.equal((await post('ok','https')).status, 200);
});

test('AC-35 independent pending sessions cannot both bind the same account', async t => {
  const f = await fixture(t);
  const sessions = await Promise.all([f.pending(), f.pending()]);
  const results = await Promise.all(sessions.map(({ sid, csrf }) =>
    f.get('/auth/google/link', sid, new URLSearchParams({ csrf, password: 'ok' }))));
  assert.deepEqual(results.map(location).sort(), ['/groups', '/login?google=failed']);
});

test('AC-35 a failed authenticated session save destroys the fresh session', async () => {
  const { establishSession } = require('../../src/routes/auth');
  const req = { session: { regenerate(done) {
    req.session = {
      save(callback) { callback(new Error('store unavailable')); },
      destroy(callback) { delete req.session; callback(); },
    };
    done();
  } } };
  await assert.rejects(establishSession(req, { id: 8, displayName: 'Student' }));
  assert.equal(req.session, undefined);
});

test('AC-36 AC-38 AC-39 Google linking and returning login share the account header and secure logout', async t => {
  const { get, pending, begin } = await fixture(t);
  const { sid, csrf } = await pending();
  const link = await (await get('/auth/google/link', sid)).text();
  assert.match(link, /<title>Link Google · CoLearn<\/title>/);
  assert.match(link, /CoLearn password/);
  assert.doesNotMatch(link, /Sign out/);
  assert.equal(location(await get('/groups', sid)), '/login');
  const first = await get('/auth/google/link', sid, new URLSearchParams({ csrf, password: 'ok' }));
  async function check(session) {
    for (const path of ['/groups', '/groups/1']) {
      const html = await (await get(path, session)).text();
      assert.match(html, /<header\b[^>]*>[\s\S]*Student[\s\S]*Sign out[\s\S]*<\/header>/);
    }
    const page = await (await get('/groups', session)).text();
    const token = page.match(/name="csrf" value="([^"]+)"/)[1];
    const out = await get('/logout', session, new URLSearchParams({ csrf: token }));
    assert.equal(out.status, 303);
    assert.equal(location(out), '/login');
    assert.match(out.headers.get('set-cookie'), /^sid=; Path=\/; Expires=.*1970.*HttpOnly; Secure; SameSite=Lax/);
    assert.equal((await get('/api/groups', session)).status, 401);
  }
  await check(cookie(first));
  const next = await begin();
  await check(cookie(await get(next.path, next.sid)));
});

test('AC-43 AC-45 pending Google proof cannot create, confirmed account becomes organizer', async t => {
  const writes = [];
  const pool = {
    async query(sql) { return { rows: sql.includes('WHERE google_sub') ? [] : [{ id: 8, display_name: 'Student', password_hash: 'hash', google_sub: null }] }; },
    async connect() {
      return {
        async query(sql, params) {
          if (params) writes.push(params);
          return { rows: [{ id: 9, name: 'Team', course_code: 'CS201', max_members: 5 }], rowCount: 1 };
        },
        release() {},
      };
    },
  };
  const { get, pending } = await fixture(t, { pool });
  const { sid, csrf } = await pending();
  const create = (session, token) => get('/api/groups', session,
    JSON.stringify({ name: 'Team', courseCode: 'CS201', maxMembers: 5 }),
    { 'Content-Type': 'application/json', 'X-CSRF-Token': token });
  assert.equal((await create(sid, csrf)).status, 401);
  const session = cookie(await get('/auth/google/link', sid, new URLSearchParams({ csrf, password: 'ok' })));
  const html = await (await get('/groups', session)).text();
  const token = html.match(/id="create-csrf" value="([^"]+)"/)[1];
  assert.equal((await create(session, token)).status, 201);
  assert.deepEqual(writes, [['Team', 'CS201', 5, 8], [9, 8]]);
});

test('AC-53 Google pending cannot edit, confirmed organizer can edit only their group', async t => {
  let owner = 8;
  const pool = {
    async query(sql) {
      return { rows: sql.includes('WHERE google_sub') ? [] :
        [{ id: 8, display_name: 'Student', password_hash: 'hash', google_sub: null }] };
    },
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('FOR UPDATE')) return { rows: [{ id: 1, status: 'active', owner_id: owner, max_members: 5 }] };
          if (sql.includes('count(*)')) return { rows: [{ n: 1 }] };
          if (sql.includes('UPDATE groups')) return { rows: [{ id: 1, name: 'Team', course_code: 'CS1', max_members: 2 }] };
          return {};
        },
        release() {},
      };
    },
  };
  const { get, pending } = await fixture(t, { pool });
  const { sid, csrf } = await pending();
  const edit = (session, token) => get('/api/groups/1', session,
    JSON.stringify({ name: 'Team', courseCode: 'CS1', maxMembers: 2 }),
    { 'Content-Type': 'application/json', 'X-CSRF-Token': token }, 'PUT');
  assert.equal((await edit(sid, csrf)).status, 401);
  const session = cookie(await get('/auth/google/link', sid, new URLSearchParams({ csrf, password: 'ok' })));
  const html = await (await get('/groups', session)).text();
  const token = html.match(/id="edit-csrf" value="([^"]+)"/)[1];
  assert.equal((await edit(session, token)).status, 200);
  owner = 9;
  assert.equal((await edit(session, token)).status, 403);
});

test('AC-61 pending Google session cannot close and linked session has a separate token', async t => {
  const { get, pending } = await fixture(t);
  const { sid, csrf } = await pending();
  const close = (session, token) => get('/api/groups/0/close', session, undefined, { 'X-CSRF-Token': token }, 'POST');
  assert.equal((await close(sid, csrf)).status, 401);
  const session = cookie(await get('/auth/google/link', sid, new URLSearchParams({ csrf, password: 'ok' })));
  const html = await (await get('/groups', session)).text();
  const token = html.match(/id="close-csrf" value="([^"]+)"/)[1];
  assert.match(token, /^[\w-]{43}$/);
  assert.equal((await close(session, html.match(/id="edit-csrf" value="([^"]+)"/)[1])).status, 403);
  assert.equal((await close(session, token)).status, 404);
});
