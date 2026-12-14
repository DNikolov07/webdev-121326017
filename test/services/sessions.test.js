// Unit tests for study sessions, with fake groups and sessions stores and a fixed clock. No database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  scheduleSession, deleteSession, listGroupSessions, listUpcomingSessionsForUser, SessionError,
} = require('../../src/services/sessions');

const NOW = new Date('2026-12-14T12:00:00Z');
const FUTURE = '2026-12-20T18:00:00+02:00'; // 16:00 UTC
const OWNER = 1;
const MEMBER = 2;

const group = (over = {}) => ({
  id: 5, name: 'Algorithms exam prep', courseCode: 'CS201', status: 'active', ownerId: OWNER, maxMembers: 5, memberCount: 2, ...over,
});

// Fake stores that record every call, so a test can say what was and was not written.
function fakeDeps({ g = group(), taken = [], insertError, session, removed = 1, upcoming = [], mine = [] } = {}) {
  const calls = { findById: [], existsAt: [], insert: [], listUpcomingForGroup: [], findWithOwner: [], remove: [], listUpcomingForUser: [] };
  const groups = {
    async inGroupTransaction(id, work) { return work({ group: await this.findById(id), sessions }); },
    async findById(id) { calls.findById.push(id); return g && g.id === id ? g : null; },
  };
  const sessions = {
    async existsAt(groupId, startsAt) {
      calls.existsAt.push([groupId, startsAt]);
      return taken.some((t) => t.getTime() === startsAt.getTime());
    },
    async insert(row) {
      calls.insert.push(row);
      if (insertError) throw insertError;
      return { id: 10, groupId: row.groupId, title: row.title, place: row.place, startsAt: row.startsAt.toISOString() };
    },
    async listUpcomingForGroup(groupId, now) { calls.listUpcomingForGroup.push([groupId, now]); return upcoming; },
    async findWithOwner(id) { calls.findWithOwner.push(id); return session && session.id === id ? session : null; },
    async remove(id) { calls.remove.push(id); return removed; },
    async listUpcomingForUser(userId, now) { calls.listUpcomingForUser.push([userId, now]); return mine; },
  };
  return { deps: { groups, sessions, now: () => NOW }, calls };
}

async function refusal(promise, code, message) {
  const err = await promise.then(() => assert.fail('expected a refusal'), (e) => e);
  assert.ok(err instanceof SessionError, `expected a SessionError, got ${err}`);
  assert.equal(err.code, code);
  if (message !== undefined) assert.equal(err.message, message);
  return err;
}

const valid = (over = {}) => ({ userId: OWNER, groupId: 5, title: 'Graphs', place: 'Library room 2', startsAt: FUTURE, ...over });

// scheduleSession

test('AC-23 the owner schedules a session with a title, a place and a future start time: one row, trimmed', async () => {
  const { deps, calls } = fakeDeps();
  const result = await scheduleSession(deps, valid({ title: '  Graphs  ', place: ' Library room 2 ' }));
  assert.deepEqual(result, {
    message: 'Session scheduled',
    session: { id: 10, groupId: 5, title: 'Graphs', place: 'Library room 2', startsAt: '2026-12-20T16:00:00.000Z' },
  });
  assert.equal(calls.insert.length, 1);
  assert.deepEqual(calls.insert[0], { groupId: 5, title: 'Graphs', place: 'Library room 2', startsAt: new Date('2026-12-20T16:00:00Z') });
});

test('AC-23 without a clock passed in, the real time decides what is in the future', async () => {
  const { deps, calls } = fakeDeps();
  delete deps.now;
  await scheduleSession(deps, valid({ startsAt: '2099-01-01T10:00:00Z' }));
  assert.equal(calls.insert.length, 1);
  await refusal(scheduleSession(deps, valid({ startsAt: '2000-01-01T10:00:00Z' })), 'invalid', 'Start time must be in the future');
  assert.equal(calls.insert.length, 1);
});

test('AC-23 scheduling in a missing or closed group, or with a group id that is not a whole number from 1 to 2147483647, gets "Group not found"', async () => {
  for (const [g, groupId] of [[null, 5], [group({ status: 'closed' }), 5], [group(), 6]]) {
    const { deps, calls } = fakeDeps({ g });
    await refusal(scheduleSession(deps, valid({ groupId })), 'group_not_found', 'Group not found');
    assert.deepEqual(calls.insert, []);
  }
  for (const groupId of [0, -1, 1.5, '5', NaN, 2147483648, undefined]) {
    const { deps, calls } = fakeDeps();
    await refusal(scheduleSession(deps, valid({ groupId })), 'group_not_found', 'Group not found');
    assert.deepEqual(calls.findById, [], `the store is not asked for ${String(groupId)}`);
  }
});

test('AC-24 an empty, blank or missing title is refused with "Title is required" and nothing is written', async () => {
  for (const title of ['', '   ', undefined, null, 42]) {
    const { deps, calls } = fakeDeps();
    await refusal(scheduleSession(deps, valid({ title })), 'invalid', 'Title is required');
    assert.deepEqual(calls.insert, [], JSON.stringify(title));
  }
});

test('AC-24 an empty, blank or missing place is refused with "Place is required" and nothing is written', async () => {
  for (const place of ['', '   ', undefined, null, 42]) {
    const { deps, calls } = fakeDeps();
    await refusal(scheduleSession(deps, valid({ place })), 'invalid', 'Place is required');
    assert.deepEqual(calls.insert, [], JSON.stringify(place));
  }
});

test('AC-24 a title over 120 or a place over 200 characters is refused with a readable message', async () => {
  const { deps, calls } = fakeDeps();
  await scheduleSession(deps, valid({ title: 'a'.repeat(120), place: 'b'.repeat(200) }));
  assert.equal(calls.insert.length, 1, 'exactly at the limit is fine');

  await refusal(scheduleSession(deps, valid({ title: 'a'.repeat(121) })), 'invalid', 'Title must be at most 120 characters');
  await refusal(scheduleSession(deps, valid({ place: 'b'.repeat(201) })), 'invalid', 'Place must be at most 200 characters');
  assert.equal(calls.insert.length, 1);
});

test('AC-24 a start time that is not a date and time with a time zone is refused with a readable message', async () => {
  for (const startsAt of ['2026-12-20T18:00', '2026-12-20', 'tomorrow', '', '2026-13-45T99:00:00Z', 1798000000000, undefined]) {
    const { deps, calls } = fakeDeps();
    await refusal(scheduleSession(deps, valid({ startsAt })), 'invalid', 'Start time must be a date and time with a time zone');
    assert.deepEqual(calls.insert, [], JSON.stringify(startsAt));
  }
});

test('AC-24 a start time in the past, or exactly now, is refused with "Start time must be in the future"', async () => {
  for (const startsAt of ['2026-12-13T12:00:00Z', '2026-12-14T11:59:59Z', '2026-12-14T12:00:00Z', '2026-12-14T13:00:00+01:00']) {
    const { deps, calls } = fakeDeps();
    await refusal(scheduleSession(deps, valid({ startsAt })), 'invalid', 'Start time must be in the future');
    assert.deepEqual(calls.insert, [], startsAt);
  }
});

test('AC-25 a session at the same start time as another of the group is refused with "There is already a session at that time"', async () => {
  // The same instant written with another offset is the same time.
  const { deps, calls } = fakeDeps({ taken: [new Date('2026-12-20T16:00:00Z')] });
  await refusal(scheduleSession(deps, valid()), 'duplicate', 'There is already a session at that time');
  assert.deepEqual(calls.existsAt, [[5, new Date('2026-12-20T16:00:00Z')]]);
  assert.deepEqual(calls.insert, []);
});

test('AC-25 the unique constraint is the backstop: a duplicate-key error on insert is reported as the same 409 refusal', async () => {
  const dup = Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
  const { deps } = fakeDeps({ insertError: dup });
  await refusal(scheduleSession(deps, valid()), 'duplicate', 'There is already a session at that time');
});

test('AC-25 any other database error on insert is passed on, not reported as a refusal', async () => {
  const boom = new Error('connection lost');
  const { deps } = fakeDeps({ insertError: boom });
  await assert.rejects(scheduleSession(deps, valid()), boom);
});

test('AC-26 a member who is not the owner cannot schedule, even with an invalid body, and nothing is written', async () => {
  for (const input of [valid({ userId: MEMBER }), valid({ userId: MEMBER, title: '', startsAt: 'yesterday' })]) {
    const { deps, calls } = fakeDeps();
    await refusal(scheduleSession(deps, input), 'forbidden', 'Only the group owner can do this');
    assert.deepEqual(calls.insert, []);
    assert.deepEqual(calls.existsAt, []);
  }
});

test('AC-33 the owner schedules a session with a plan: the plan as edited is trimmed and written with the row', async () => {
  const { deps, calls } = fakeDeps();
  const result = await scheduleSession(deps, valid({ plan: '  - Review BFS\n- Practise Dijkstra  ' }));
  assert.equal(calls.insert.length, 1);
  assert.equal(calls.insert[0].plan, '- Review BFS\n- Practise Dijkstra');
  assert.deepEqual(result.session, { id: 10, groupId: 5, title: 'Graphs', place: 'Library room 2', startsAt: '2026-12-20T16:00:00.000Z' });
});

test('AC-33 an empty, blank or missing plan writes the row without a plan', async () => {
  for (const plan of ['', '   ', undefined, null]) {
    const { deps, calls } = fakeDeps();
    await scheduleSession(deps, valid({ plan }));
    assert.equal(calls.insert.length, 1, JSON.stringify(plan));
    assert.equal('plan' in calls.insert[0], false, JSON.stringify(plan));
  }
});

test('AC-33 a plan over 1000 characters, or one that is not text, is refused with a readable message and nothing is written', async () => {
  const { deps, calls } = fakeDeps();
  await scheduleSession(deps, valid({ plan: 'p'.repeat(1000) }));
  assert.equal(calls.insert.length, 1, 'exactly at the limit is fine');

  await refusal(scheduleSession(deps, valid({ plan: 'p'.repeat(1001) })), 'invalid', 'Plan must be at most 1000 characters');
  for (const plan of [42, {}, ['- a']]) {
    await refusal(scheduleSession(deps, valid({ plan })), 'invalid', 'Plan must be text');
  }
  assert.equal(calls.insert.length, 1);
});

// deleteSession

const stored = { id: 7, groupId: 5, ownerId: OWNER };

test('AC-27 AC-8 the owner removes a session of their group', async () => {
  const { deps, calls } = fakeDeps({ session: stored });
  await deleteSession(deps, { userId: OWNER, sessionId: 7 });
  assert.deepEqual(calls.remove, [7]);
});

test('AC-26 a member who is not the owner cannot remove a session, and nothing is removed', async () => {
  const { deps, calls } = fakeDeps({ session: stored });
  await refusal(deleteSession(deps, { userId: MEMBER, sessionId: 7 }), 'forbidden', 'Only the group owner can do this');
  assert.deepEqual(calls.remove, []);
});

test('AC-27 a missing session, a bad id, or one already gone when removed gets "Session not found"', async () => {
  {
    const { deps, calls } = fakeDeps({ session: stored });
    await refusal(deleteSession(deps, { userId: OWNER, sessionId: 8 }), 'session_not_found', 'Session not found');
    assert.deepEqual(calls.remove, []);
  }
  for (const sessionId of [0, -1, 1.5, '7', NaN, 2147483648, undefined]) {
    const { deps, calls } = fakeDeps({ session: stored });
    await refusal(deleteSession(deps, { userId: OWNER, sessionId }), 'session_not_found', 'Session not found');
    assert.deepEqual(calls.findWithOwner, [], `the store is not asked for ${String(sessionId)}`);
  }
  {
    // Another request removed it between the lookup and the removal.
    const { deps } = fakeDeps({ session: stored, removed: 0 });
    await refusal(deleteSession(deps, { userId: OWNER, sessionId: 7 }), 'session_not_found', 'Session not found');
  }
});

// listGroupSessions

const upcoming = [
  { id: 3, title: 'Sorting', place: 'Room 101', startsAt: '2026-12-15T09:00:00.000Z' },
  { id: 4, title: 'Graphs', place: 'Library room 2', startsAt: '2026-12-17T09:00:00.000Z' },
];

test('AC-27 the group page shows the owner the group, its free places and its upcoming sessions, with isOwner true', async () => {
  const { deps, calls } = fakeDeps({ upcoming });
  const result = await listGroupSessions(deps, { userId: OWNER, groupId: 5 });
  assert.deepEqual(result, {
    group: { id: 5, name: 'Algorithms exam prep', courseCode: 'CS201', freePlaces: 3 },
    isOwner: true,
    sessions: upcoming,
  });
  assert.deepEqual(calls.listUpcomingForGroup, [[5, NOW]], 'only sessions after now are asked for');
});

test('AC-26 a member who opens the group page gets the same sessions with isOwner false', async () => {
  const { deps } = fakeDeps({ upcoming, g: group({ memberCount: 7 }) });
  const result = await listGroupSessions(deps, { userId: MEMBER, groupId: 5 });
  assert.equal(result.isOwner, false);
  assert.equal(result.group.freePlaces, 0, 'never negative');
  assert.deepEqual(result.sessions, upcoming);
});

test('AC-27 the group page for a missing or closed group, or a bad id, gets "Group not found"', async () => {
  for (const [g, groupId] of [[null, 5], [group({ status: 'closed' }), 5], [group(), 0], [group(), '5']]) {
    const { deps, calls } = fakeDeps({ g });
    await refusal(listGroupSessions(deps, { userId: OWNER, groupId }), 'group_not_found', 'Group not found');
    assert.deepEqual(calls.listUpcomingForGroup, []);
  }
});

// listUpcomingSessionsForUser

test('AC-28 AC-8 the upcoming sessions of a user are asked for with their id and the current time, and returned as the store sorted them', async () => {
  const mine = [
    { id: 3, groupId: 5, groupName: 'Algorithms exam prep', title: 'Sorting', place: 'Room 101', startsAt: '2026-12-15T09:00:00.000Z' },
    { id: 9, groupId: 6, groupName: 'Databases weekly', title: 'Indexes', place: 'Lab 3', startsAt: '2026-12-16T09:00:00.000Z' },
  ];
  const { deps, calls } = fakeDeps({ mine });
  assert.deepEqual(await listUpcomingSessionsForUser(deps, { userId: MEMBER }), mine);
  assert.deepEqual(calls.listUpcomingForUser, [[MEMBER, NOW]]);
});

test('AC-28 without a clock passed in, the real time is used', async () => {
  const { deps, calls } = fakeDeps();
  delete deps.now;
  const before = Date.now();
  assert.deepEqual(await listUpcomingSessionsForUser(deps, { userId: MEMBER }), []);
  const [, now] = calls.listUpcomingForUser[0];
  assert.ok(now instanceof Date && now.getTime() >= before && now.getTime() <= Date.now());
});

test('AC-66 deletion checks parent and re-reads the session under lock', async () => {
  for (const g of [null, group({ status: 'closed' }), group()]) {
    for (const current of [null, { ...stored, groupId: 6 }]) {
      const { deps, calls } = fakeDeps({ session: stored, g });
      let reads = 0;
      deps.sessions.findWithOwner = async () => ++reads === 1 ? stored : current;
      await refusal(deleteSession(deps, { userId: OWNER, sessionId: 7 }), 'session_not_found');
      if (g?.status === 'active') assert.equal(reads, 2);
      assert.deepEqual(calls.remove, []);
    }
  }
});
