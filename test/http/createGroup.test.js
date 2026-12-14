const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');
const { createGroups } = require('../../src/data/groups');

let pool, app, owner, other, store;
const valid = { name: '  <Team> & friends  ', courseCode: ' abc5 ', maxMembers: 5 };

async function login(email) {
  const res = await app.request('/api/login', { method: 'POST', body: { email, password: SEED_PASSWORD } });
  const cookie = cookieFrom(res);
  const html = await (await app.request('/groups', { cookie })).text();
  const token = html.match(/id="create-csrf" value="([^"]+)"/)?.[1];
  return { cookie, token, html, id: (await res.json()).user.id };
}

before(async () => {
  pool = await freshTestDatabase();
  store = createGroups(pool);
  app = await startApp(pool);
  owner = await login('ana@example.com');
  other = await login('boris@example.com');
});

after(async () => {
  await app.close();
  await pool.end();
});

function post(body, session = owner, type = 'application/json', server = app) {
  const headers = { 'Content-Type': type };
  if (session.cookie) headers.Cookie = session.cookie;
  if (session.token) headers['X-CSRF-Token'] = session.token;
  return fetch(server.base + '/api/groups', {
    method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('AC-42 AC-45 labeled form uses a dedicated token stable across tabs', async () => {
  assert.match(owner.html, />\+ Create group<\/button>/);
  for (const id of ['create-name', 'create-course', 'create-capacity']) {
    assert.ok(owner.html.includes('for="' + id + '"'));
  }
  assert.match(owner.html, /min="1" max="100" step="1"/);
  assert.match(owner.token, /^[\w-]{43}$/);
  assert.notEqual(owner.token, owner.html.match(/name="csrf" value="([^"]+)"/)[1]);
  const again = await (await app.request('/groups', owner)).text();
  assert.ok(again.includes(owner.token));
});

test('AC-44 AC-45 reject anonymous, expired, wrong token, spoofed identity and malformed requests without writes', async () => {
  const before = await store.listActiveWithMemberCounts();
  assert.equal((await post('{', {})).status, 401);
  for (const token of [undefined, 'wrong', other.token]) {
    assert.equal((await post(valid, { ...owner, token })).status, 403);
  }
  for (const key of ['ownerId', 'owner_id', 'userId', 'organizerId', 'members', 'status', 'description']) {
    assert.equal((await post({ ...valid, [key]: other.id })).status, 400);
  }
  for (const maxMembers of [0, 101, 2.5, '5']) {
    const res = await post({ ...valid, maxMembers });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { field: 'maxMembers', error: 'Enter a whole number from 1 to 100.' });
  }
  assert.equal((await post('{')).status, 400);
  assert.equal((await post(valid, owner, 'text/plain')).status, 415);
  assert.equal((await post({ ...valid, name: 'x'.repeat(9000) })).status, 413);
  const temp = await login('carla@example.com');
  const csrf = temp.html.match(/name="csrf" value="([^"]+)"/)[1];
  const out = await fetch(app.base + '/logout', { method: 'POST', redirect: 'manual',
    headers: { Cookie: temp.cookie }, body: new URLSearchParams({ csrf }) });
  assert.equal(out.status, 303);
  assert.equal((await post(valid, temp)).status, 401);
  assert.deepEqual(await store.listActiveWithMemberCounts(), before);
});

test('AC-43 AC-48 AC-49 creation persists exactly one organizer membership and preserves permissions', async () => {
  const res = await post(valid);
  assert.equal(res.status, 201);
  const { group } = await res.json();
  assert.equal(res.headers.get('location'), '/api/groups/' + group.id);
  assert.deepEqual(group, { id: group.id, name: '<Team> & friends', courseCode: 'ABC5', freePlaces: 4 });
  const row = await store.findById(group.id);
  assert.equal(row.status, 'active');
  assert.equal(row.ownerId, owner.id);
  assert.equal(row.memberCount, 1);
  const path = '/api/groups/' + group.id;
  assert.equal((await (await app.request(path, owner)).json()).isOwner, true);
  assert.equal((await (await app.request(path, other)).json()).isOwner, false);
  assert.equal((await app.request(path + '/sessions', { ...other, method: 'POST', body: {} })).status, 403);
  assert.equal((await app.request(path + '/membership', { ...owner, method: 'DELETE' })).status, 403);
  const join = await app.request(path + '/join', { ...owner, method: 'POST' });
  assert.equal(join.status, 409);
  assert.equal((await join.json()).error, 'You are already in this group');
  const list = await app.request('/api/groups?courseCode=abc5', other);
  assert.deepEqual(await list.json(), { groups: [group], leaveableGroupIds: [] });
});

test('AC-49 capacities 1 and 100 include the organizer, and full groups refuse joins', async () => {
  for (const maxMembers of [1, 100]) {
    const res = await post({ ...valid, maxMembers });
    assert.equal(res.status, 201);
    const { group } = await res.json();
    assert.equal(group.freePlaces, maxMembers - 1);
    const join = await app.request('/api/groups/' + group.id + '/join', { ...other, method: 'POST' });
    assert.equal(join.status, maxMembers === 1 ? 409 : 201);
    if (maxMembers === 1) assert.equal((await join.json()).error, 'Group Full');
  }
});

test('AC-46 injected membership failure rolls back the real group insert and releases the client', async t => {
  let inserted, rolledBack, released;
  const server = await startApp({
    query: pool.query.bind(pool),
    async connect() {
      const client = await pool.connect();
      return {
        async query(sql, params) {
          if (/INSERT INTO memberships/i.test(sql)) throw new Error('injected membership failure');
          const result = await client.query(sql, params);
          if (/INSERT INTO groups/i.test(sql)) inserted = result.rows[0].id;
          if (sql === 'ROLLBACK') rolledBack = true;
          return result;
        },
        release() { client.release(); released = true; },
      };
    },
  });
  t.after(() => server.close());
  const loginRes = await server.request('/api/login', { method: 'POST',
    body: { email: 'ana@example.com', password: SEED_PASSWORD } });
  const cookie = cookieFrom(loginRes);
  const page = await (await server.request('/groups', { cookie })).text();
  const token = page.match(/id="create-csrf" value="([^"]+)"/)?.[1];
  const res = await post(valid, { cookie, token }, 'application/json', server);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Something went wrong on our side. Please try again.' });
  assert.ok(inserted && rolledBack && released);
  assert.equal(await store.findById(inserted), null);
});
