// Test database: TEST_DATABASE_URL, or DATABASE_URL with "_test" added to the database name.
// Refuses to run against the development database, because seeding empties the tables.
const { createPool } = require('../../src/db');
const { migrate } = require('../../scripts/migrate');
const { seed } = require('../../scripts/seed');

function testDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  if (!process.env.DATABASE_URL) {
    throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL, whose name gets "_test" appended) to run the tests.');
  }
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `${url.pathname}_test`;
  return url.toString();
}

async function freshTestDatabase() {
  const url = testDatabaseUrl();
  if (process.env.DATABASE_URL && url === process.env.DATABASE_URL) {
    throw new Error('The test database must not be the development database.');
  }
  const pool = createPool(url);
  await migrate(pool);
  await seed(pool);
  return pool;
}

module.exports = { freshTestDatabase, testDatabaseUrl };
