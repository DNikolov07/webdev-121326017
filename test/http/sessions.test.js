// HTTP tests for study sessions, against the seeded test database.
// Ana owns "Algorithms exam prep", Boris is a member of it, Carla is in no group.
// Each test counts rows in sessions directly, because the criteria are about rows, not just responses.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD, GROUPS, SESSIONS } = require('../../scripts/seed');

let pool;
let app;
const cookies = {};
let groupId; // Algorithms exam prep
let closedId; // Old networks group

async function signIn(name) {
  const res = await app.request('/api/login', { method: 'POST', body: { email: `${name}@example.com`, password: SEED_PASSWORD } });
  assert.equal(res.status, 200);
  cookies[name] = cookieFrom(res);
}

async function idOf(name) {
  const { rows } = await pool.query('SELECT id FROM groups WHERE name = $1', [name]);
  assert.equal(rows.length, 1, `seeded group "${name}"`);
  return rows[0].id;
}

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  for (const name of ['ana', 'boris', 'carla']) await signIn(name);
  groupId = await idOf('Algorithms exam prep');
  closedId = await idOf('Old networks group');
});

after(async () => {
  await app.close();
  await pool.end();
});

async function totalRows() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions');
  return rows[0].n;
}

async function rowsForGroup(id) {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE group_id = $1', [id]);
  return rows[0].n;
}

// A whole minute some days from now, so it is in the future and clear of the seeded sessions.
const daysFromNow = (days) => new Date(Math.floor((Date.now() + days * 86400000) / 60000) * 60000);

// The same instant written with a +02:00 offset instead of Z.
function withPlusTwo(date) {
  return `${new Date(date.getTime() + 2 * 3600000).toISOString().slice(0, 19)}+02:00`;
}

const schedule = (id, body, cookie) => app.request(`/api/groups/${id}/sessions`, { method: 'POST', body, cookie });
const remove = (id, cookie) => app.request(`/api/sessions/${id}`, { method: 'DELETE', cookie });
const groupPage = (id, cookie) => app.request(`/api/groups/${id}`, { cookie });

const seededFor = (index) => SESSIONS.filter((s) => s.group === index);
const algorithms = GROUPS.findIndex((g) => g.name === 'Algorithms exam prep');

test('AC-27 the group page API shows the owner the upcoming sessions sorted by time, no past one, and isOwner true; a member gets isOwner false', async () => {
  const seeded = seededFor(algorithms);
  assert.ok(seeded.some((s) => s.inDays < 0), 'the seed has a past session');
  assert.ok(seeded.filter((s) => s.inDays > 0).length >= 2, 'the seed has two future sessions');
  const expected = seeded.filter((s) => s.inDays > 0).sort((a, b) => a.inDays - b.inDays).map((s) => s.title);

  const res = await groupPage(groupId, cookies.ana);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.isOwner, true);
  assert.deepEqual(body.group, { id: groupId, name: 'Algorithms exam prep', courseCode: 'CS201', freePlaces: 3 });
  assert.deepEqual(body.sessions.map((s) => s.title), expected);
  for (const s of body.sessions) {
    assert.equal(typeof s.place, 'string');
    assert.ok(Date.parse(s.startsAt) > Date.now(), `${s.title} is upcoming`);
  }

  const asBoris = await (await groupPage(groupId, cookies.boris)).json();
  assert.equal(asBoris.isOwner, false);
  assert.deepEqual(asBoris.sessions, body.sessions);
});

test('AC-27 the /groups/:id page is served to a signed-in user and sends a visitor to /login', async () => {
  const page = await app.request(`/groups/${groupId}`, { cookie: cookies.boris });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<script src="\/group.js">/);

  const visitor = await app.request(`/groups/${groupId}`);
  assert.equal(visitor.status, 302);
  assert.equal(visitor.headers.get('location'), '/login');
});

test('AC-23 the owner who schedules a session with a title, a place and a future start time gets 201 and one row for that group', async () => {
  const totalBefore = await totalRows();
  const groupBefore = await rowsForGroup(groupId);
  const startsAt = daysFromNow(10);

  const res = await schedule(groupId, { title: ' Dynamic programming ', place: 'Library room 2', startsAt: startsAt.toISOString() }, cookies.ana);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.message, 'Session scheduled');
  assert.equal(body.session.groupId, groupId);
  assert.equal(body.session.title, 'Dynamic programming');
  assert.equal(body.session.place, 'Library room 2');
  assert.equal(Date.parse(body.session.startsAt), startsAt.getTime());

  assert.equal(await rowsForGroup(groupId), groupBefore + 1, 'one new row for that group');
  assert.equal(await totalRows(), totalBefore + 1, 'and no other');
  const { rows } = await pool.query('SELECT title, place, starts_at, plan FROM sessions WHERE id = $1', [body.session.id]);
  assert.equal(rows[0].title, 'Dynamic programming');
  assert.equal(rows[0].starts_at.getTime(), startsAt.getTime());
  assert.equal(rows[0].plan, null);
});

test('AC-24 an empty title, an empty place or a start time in the past gets 400 with a readable message and no row', async () => {
  const future = daysFromNow(12).toISOString();
  const cases = [
    [{ title: '', place: 'Room 1', startsAt: future }, 'Title is required'],
    [{ title: 'Trees', place: '   ', startsAt: future }, 'Place is required'],
    [{ title: 'Trees', place: 'Room 1', startsAt: daysFromNow(-1).toISOString() }, 'Start time must be in the future'],
    [{ title: 'Trees', place: 'Room 1', startsAt: '2027-01-10T18:00' }, 'Start time must be a date and time with a time zone'],
    [{ title: 'Trees', place: 'Room 1' }, 'Start time must be a date and time with a time zone'],
  ];
  const totalBefore = await totalRows();
  for (const [body, message] of cases) {
    const res = await schedule(groupId, body, cookies.ana);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: message });
  }
  assert.equal(await totalRows(), totalBefore, 'no row added');
});

test('AC-24 a body that is not valid JSON gets 400 and no row', async () => {
  const totalBefore = await totalRows();
  const res = await fetch(`${app.base}/api/groups/${groupId}/sessions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookies.ana }, body: '{"title": ',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'That request could not be read.' });
  assert.equal(await totalRows(), totalBefore);
});

test('AC-25 scheduling at the same start time as another session of the group gets 409, also with another offset, and no second row', async () => {
  const startsAt = daysFromNow(14);
  const first = await schedule(groupId, { title: 'Heaps', place: 'Room 1', startsAt: startsAt.toISOString() }, cookies.ana);
  assert.equal(first.status, 201);
  const totalBefore = await totalRows();

  for (const written of [startsAt.toISOString(), withPlusTwo(startsAt)]) {
    const res = await schedule(groupId, { title: 'Heaps again', place: 'Room 2', startsAt: written }, cookies.ana);
    assert.equal(res.status, 409, written);
    assert.deepEqual(await res.json(), { error: 'There is already a session at that time' });
  }
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE group_id = $1 AND starts_at = $2', [groupId, startsAt]);
  assert.equal(rows[0].n, 1, 'still one row at that time');
  assert.equal(await totalRows(), totalBefore);
});

test('AC-26 a signed-in member who is not the owner gets 403 "Only the group owner can do this" for scheduling and removing, and sessions is unchanged', async () => {
  const { rows } = await pool.query('SELECT id FROM sessions WHERE group_id = $1 ORDER BY id LIMIT 1', [groupId]);
  const sessionId = rows[0].id;
  const snapshot = async () => (await pool.query('SELECT id, title, place, starts_at FROM sessions ORDER BY id')).rows;
  const before = await snapshot();

  for (const name of ['boris', 'carla']) {
    for (const body of [
      { title: 'Not mine', place: 'Room 9', startsAt: daysFromNow(20).toISOString() },
      { title: '', place: '', startsAt: 'yesterday' },
    ]) {
      const res = await schedule(groupId, body, cookies[name]);
      assert.equal(res.status, 403, `${name} schedules ${JSON.stringify(body)}`);
      assert.deepEqual(await res.json(), { error: 'Only the group owner can do this' });
    }
    const res = await remove(sessionId, cookies[name]);
    assert.equal(res.status, 403, `${name} removes`);
    assert.deepEqual(await res.json(), { error: 'Only the group owner can do this' });
  }
  assert.deepEqual(await snapshot(), before);
});

test('AC-26 a visitor who is not signed in gets 401 for the group page, scheduling and removing, and sessions is unchanged', async () => {
  const { rows } = await pool.query('SELECT id FROM sessions ORDER BY id LIMIT 1');
  const totalBefore = await totalRows();
  for (const res of [
    await groupPage(groupId),
    await schedule(groupId, { title: 'Sneaky', place: 'Room 1', startsAt: daysFromNow(21).toISOString() }),
    await remove(rows[0].id),
  ]) {
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'Please sign in first.' });
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-23 a group that is missing, closed, or an id that is malformed or too large gets 404 "Group not found" and no row', async () => {
  const totalBefore = await totalRows();
  const body = { title: 'Nowhere', place: 'Room 1', startsAt: daysFromNow(22).toISOString() };
  for (const id of [999999, closedId, '0x2', '1e1', '99999999999', '0']) {
    const page = await groupPage(id, cookies.ana);
    assert.equal(page.status, 404, `page ${id}`);
    assert.deepEqual(await page.json(), { error: 'Group not found' });

    const res = await schedule(id, body, cookies.ana);
    assert.equal(res.status, 404, `schedule ${id}`);
    assert.deepEqual(await res.json(), { error: 'Group not found' });
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-27 AC-8 the owner who removes a session gets 204, it is gone from the group page, and no row for it remains', async () => {
  const startsAt = daysFromNow(16);
  const created = await schedule(groupId, { title: 'Tries', place: 'Room 4', startsAt: startsAt.toISOString() }, cookies.ana);
  assert.equal(created.status, 201);
  const { session } = await created.json();

  const listed = await (await groupPage(groupId, cookies.ana)).json();
  assert.ok(listed.sessions.some((s) => s.id === session.id), 'listed before');
  const totalBefore = await totalRows();

  const res = await remove(session.id, cookies.ana);
  assert.equal(res.status, 204);
  assert.equal(await res.text(), '');

  const after = await (await groupPage(groupId, cookies.ana)).json();
  assert.ok(!after.sessions.some((s) => s.id === session.id), 'gone from the group page');
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE id = $1', [session.id]);
  assert.equal(rows[0].n, 0, 'no row for it remains');
  assert.equal(await totalRows(), totalBefore - 1, 'and only that row went');
});

test('AC-27 removing a session that does not exist, or with a malformed id, gets 404 "Session not found"', async () => {
  const totalBefore = await totalRows();
  for (const id of [999999, '0x2', '99999999999', 'abc']) {
    const res = await remove(id, cookies.ana);
    assert.equal(res.status, 404, String(id));
    assert.deepEqual(await res.json(), { error: 'Session not found' });
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-66 closed sessions cannot be deleted by ID, even by the organizer', async () => {
  const { rows } = await pool.query(
    "INSERT INTO sessions(group_id,title,place,starts_at) VALUES ($1,'Keep','Hall','2095-05-01') RETURNING id", [closedId]);
  for (const cookie of Object.values(cookies)) {
    const response = await app.request('/api/sessions/' + rows[0].id, { cookie, method: 'DELETE' });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Session not found' });
  }
  assert.equal((await pool.query('SELECT id FROM sessions WHERE id=$1', [rows[0].id])).rowCount, 1);
});
