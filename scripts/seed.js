// Resets users, groups, memberships and sessions and fills them with demo data. Development and tests only.
// Usage: npm run seed
// The demo password is for local throwaway accounts; set SEED_PASSWORD to use another.
const bcrypt = require('bcrypt');
const { createPool } = require('../src/db');

const SEED_PASSWORD = process.env.SEED_PASSWORD || 'studygroups-demo';

const USERS = [
  { email: 'ana@example.com', name: 'Ana Petrova' },
  { email: 'boris@example.com', name: 'Boris Ivanov' },
  { email: 'carla@example.com', name: 'Carla Dimitrova' }, // in no group: a student who has not joined anything yet
];

// owner is an index into USERS; members are indexes into USERS
const GROUPS = [
  { name: 'Algorithms exam prep', course: 'CS201', max: 5, status: 'active', owner: 0, members: [0, 1] },
  { name: 'Databases weekly',     course: 'CS305', max: 4, status: 'active', owner: 1, members: [1] },
  { name: 'Linear algebra duo',   course: 'MA102', max: 2, status: 'active', owner: 0, members: [0, 1] }, // full
  { name: 'Old networks group',   course: 'CS310', max: 6, status: 'closed', owner: 1, members: [1] },
];

// group is an index into GROUPS; inDays is counted from the moment the seed runs, so "upcoming" stays true.
// Listed out of order on purpose: whoever shows them must sort by start time.
const SESSIONS = [
  { group: 0, title: 'Graphs and shortest paths', place: 'Library room 2', inDays: 3 },
  { group: 0, title: 'Sorting and recursion',     place: 'Room 101',       inDays: 1 },
  { group: 0, title: 'Big-O warm-up',             place: 'Library room 2', inDays: -1 }, // past: never listed as upcoming
];

// A whole minute inDays from now.
const startsIn = (inDays) => new Date(Math.floor((Date.now() + inDays * 86400000) / 60000) * 60000);

async function seed(pool) {
  const hash = await bcrypt.hash(SEED_PASSWORD, 10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE sessions, memberships, groups, users RESTART IDENTITY CASCADE');
    const userIds = [];
    for (const u of USERS) {
      const { rows } = await client.query(
        'INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id',
        [u.email, hash, u.name],
      );
      userIds.push(rows[0].id);
    }
    const groupIds = [];
    for (const g of GROUPS) {
      const { rows } = await client.query(
        'INSERT INTO groups (name, course_code, max_members, status, owner_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [g.name, g.course, g.max, g.status, userIds[g.owner]],
      );
      groupIds.push(rows[0].id);
      for (const m of g.members) {
        await client.query('INSERT INTO memberships (group_id, user_id) VALUES ($1, $2)', [rows[0].id, userIds[m]]);
      }
    }
    for (const s of SESSIONS) {
      await client.query(
        'INSERT INTO sessions (group_id, title, place, starts_at) VALUES ($1, $2, $3, $4)',
        [groupIds[s.group], s.title, s.place, startsIn(s.inDays)],
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { seed, SEED_PASSWORD, USERS, GROUPS, SESSIONS };

if (require.main === module) {
  const pool = createPool();
  seed(pool)
    .then(() => console.log(`Seeded ${USERS.length} users, ${GROUPS.length} groups and ${SESSIONS.length} sessions.`))
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
