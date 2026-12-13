// Resets the slice-1 tables and fills them with demo data. Development and tests only.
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

async function seed(pool) {
  const hash = await bcrypt.hash(SEED_PASSWORD, 10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE memberships, groups, users RESTART IDENTITY CASCADE');
    const userIds = [];
    for (const u of USERS) {
      const { rows } = await client.query(
        'INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id',
        [u.email, hash, u.name],
      );
      userIds.push(rows[0].id);
    }
    for (const g of GROUPS) {
      const { rows } = await client.query(
        'INSERT INTO groups (name, course_code, max_members, status, owner_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [g.name, g.course, g.max, g.status, userIds[g.owner]],
      );
      for (const m of g.members) {
        await client.query('INSERT INTO memberships (group_id, user_id) VALUES ($1, $2)', [rows[0].id, userIds[m]]);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { seed, SEED_PASSWORD, USERS, GROUPS };

if (require.main === module) {
  const pool = createPool();
  seed(pool)
    .then(() => console.log(`Seeded ${USERS.length} users and ${GROUPS.length} groups.`))
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
