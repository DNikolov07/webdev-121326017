const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const local = 'postgres://postgres:postgres@localhost:5432/studygroups';
const ci = local + '_test';
const loopback = 'postgresql://fixture@127.0.0.1/studygroups_test';
const remote = 'postgres://fixture@host.invalid:5432/studygroups';

// Each child gets only the fixture environment. Install doubles before the
// helper destructures its imports. No injectable environment API is needed.
async function probeDatabase() {
  const calls = [];
  require('./src/db').createPool = (url) => {
    calls.push(['pool', url]);
    return {};
  };
  require('./scripts/migrate').migrate = async () => { calls.push(['migrate']); };
  require('./scripts/seed').seed = async () => { calls.push(['seed']); };
  const { testDatabaseUrl, freshTestDatabase } = require('./test/helpers/db');

  let selected, rejected = false, resetRejected = false;
  try {
    selected = testDatabaseUrl();
  } catch {
    rejected = true;
  }
  try {
    await freshTestDatabase();
  } catch {
    resetRejected = true;
  }
  console.log(JSON.stringify({ selected, rejected, resetRejected, calls }));
}

function probe(env) {
  const result = spawnSync(process.execPath, ['-e', '(' + probeDatabase.toString() + ')()'], {
    cwd: path.resolve(__dirname, '../..'), env, encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

for (const [label, env, expected] of [
  ['CI URL', { TEST_DATABASE_URL: ci }, ci],
  ['local derivation', { DATABASE_URL: local }, ci],
  ['explicit loopback override with default port', { DATABASE_URL: local, TEST_DATABASE_URL: loopback }, loopback],
  ['local override alongside remote app', { DATABASE_URL: remote, TEST_DATABASE_URL: ci }, ci],
]) {
  test('test database accepts ' + label, () => {
    assert.deepEqual(probe(env), {
      selected: expected, rejected: false, resetRejected: false,
      calls: [['pool', expected], ['migrate'], ['seed']],
    });
  });
}

function reject(label, env) {
  test('test database rejects ' + label + ' before any database work', () => {
    assert.deepEqual(probe(env), { rejected: true, resetRejected: true, calls: [] });
  });
}

reject('both URLs absent', {});
reject('remote derivation', { DATABASE_URL: remote });
reject('malformed derivation', { DATABASE_URL: 'broken' });
reject('remote override without app URL', { TEST_DATABASE_URL: remote + '_test' });
reject('identical URLs', { DATABASE_URL: ci, TEST_DATABASE_URL: ci });
reject('same database with different credentials', {
  DATABASE_URL: 'postgres://other@localhost:5432/studygroups_test', TEST_DATABASE_URL: ci,
});
reject('same database through loopback alias and implicit port', {
  DATABASE_URL: loopback, TEST_DATABASE_URL: ci,
});

for (const [label, override] of [
  ['empty override', ''],
  ['whitespace override', ' \t '],
  ['remote override with app URL', remote + '_test'],
  ['malformed override', 'broken'],
  ['wrong database', local + '_other'],
  ['wrong port', ci.replace('5432', '5433')],
  ['unsupported scheme', ci.replace('postgres:', 'https:')],
  ['query parameters', ci + '?sslmode=require'],
  ['fragment', ci + '#fixture'],
  ['trailing slash', ci + '/'],
  ['nested path', ci.replace('/studygroups_test', '/extra/studygroups_test')],
  ['dot segments', ci.replace('/studygroups_test', '/extra/../studygroups_test')],
  ['encoded separator', ci + '%2Fextra'],
]) {
  reject(label, { DATABASE_URL: local, TEST_DATABASE_URL: override });
}

for (const [label, source] of [
  ['wrong port', local.replace('5432', '5433')],
  ['unsupported scheme', local.replace('postgres:', 'https:')],
  ['unexpected database', local + '_other'],
  ['query parameters', local + '?sslmode=require'],
  ['fragment', local + '#fixture'],
  ['dot segments', local.replace('/studygroups', '/extra/../studygroups')],
]) {
  reject('derivation from ' + label, { DATABASE_URL: source });
}
