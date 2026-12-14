const { domainToASCII } = require('node:url');
const { createPool } = require('../../src/db');
const { migrate } = require('../../scripts/migrate');
const { seed } = require('../../scripts/seed');

// Check the original path before URL parsing can collapse dot segments.
// Only the documented local development and disposable test targets qualify.
const localUrl = /^postgres(?:ql)?:\/\/(?:[^@/?#\\\s]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::5432)?\/(studygroups(?:_test)?)$/;

function parseDatabaseUrl(value, name) {
  try {
    if (!/^postgres(?:ql)?:\/\//.test(value) || /[\s\\]/.test(value)) throw new Error();
    const url = new URL(value);
    if (!url.hostname || url.pathname.length < 2) throw new Error();
    decodeURIComponent(value);
    return url;
  } catch {
    // Parser errors can include the entire connection string.
    throw new Error(`Invalid ${name} PostgreSQL URL.`);
  }
}

function requireLocal(value, name, database) {
  if (localUrl.exec(value)?.[1] !== database) {
    throw new Error(`${name} must point directly to local ${database} on port 5432 without options.`);
  }
  parseDatabaseUrl(value, name);
}

function testDatabaseUrl() {
  const { DATABASE_URL: app, TEST_DATABASE_URL: override } = process.env;
  if (override === undefined) {
    requireLocal(app, 'DATABASE_URL', 'studygroups');
    return app + '_test';
  }

  requireLocal(override, 'TEST_DATABASE_URL', 'studygroups_test');
  if (app !== undefined) {
    const url = parseDatabaseUrl(app, 'DATABASE_URL');
    // Reject options that could change the application target independently
    // of its authority and path. Hosted SSL options are still allowed.
    if (['host', 'hostaddr', 'port', 'database', 'dbname'].some(key => url.searchParams.has(key))) {
      throw new Error('DATABASE_URL must specify the database target directly.');
    }
    const host = domainToASCII(url.hostname).replace(/\.$/, '');
    if (!host) throw new Error('Invalid DATABASE_URL host.');
    const local = host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
    if (local && (!url.port || url.port === '5432') && decodeURIComponent(url.pathname) === '/studygroups_test') {
      throw new Error('The test database must not be the application database.');
    }
  }
  return override;
}

async function freshTestDatabase() {
  const pool = createPool(testDatabaseUrl());
  await migrate(pool);
  await seed(pool);
  return pool;
}

module.exports = { freshTestDatabase, testDatabaseUrl };
