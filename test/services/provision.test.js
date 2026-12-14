const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { run, promptPasswords } = require('../../scripts/provision');
const data = require('../../scripts/demo-data');
const { provision } = require('../../src/services/provision');

const url = 'postgresql://fixture:synthetic@ep-test.region.neon.tech:5432/example?sslmode=verify-full';
const config = 'DATABASE_URL=' + url;
const values = ['T8v!Pj4xZt2sQ9wF', 'g3M@4vD9YbLc6Xsz', 'aJ5%rN8w2Vzk9Lqx'];
const tables = ['users', 'groups', 'memberships', 'sessions', 'mcp_tokens'];

function fixture({ occupied, fail, rollbackFails, endFails } = {}) {
  const events = [];
  const inserts = [];
  const hashes = [];
  const error = new Error(url + values.join() + 'private-digest');
  let output = '';
  const client = {
    async query(sql, params) {
      const action = sql.split(/\s+/)[0];
      events.push(action);
      if (action === fail || (rollbackFails && action === 'ROLLBACK')) throw error;
      if (action === 'LOCK' || action === 'SELECT') {
        for (const name of tables) {
          const prefix = action === 'SELECT' ? 'EXISTS (SELECT FROM ' : '';
          if (!sql.includes(prefix + 'public.' + name)) throw error;
        }
        if (action === 'SELECT' && sql.split(/\s+OR\s+/).length !== tables.length) throw error;
        if (sql.includes('schema_migrations')) throw error;
        if (action === 'LOCK' && !sql.endsWith('IN SHARE ROW EXCLUSIVE MODE NOWAIT')) throw error;
        return { rows: [{ occupied: !!occupied && sql.includes('public.' + occupied) }] };
      }
      if (action === 'INSERT') {
        const id = 100 + 7 * inserts.length;
        inserts.push({ table: sql.split(' ')[2], params, id });
        return { rows: [{ id }] };
      }
    },
    release(discard) { events.push(discard ? 'discard' : 'release'); },
  };
  const pool = {
    async connect() { events.push('connect'); if (fail === 'connect') throw error; return client; },
    async end() { events.push('end'); if (endFails) throw error; },
  };
  const options = {
    env: {}, read: () => config, prompt: async () => values,
    poolFor(target) { if (target !== url) throw error; return pool; },
    output: { write(text) { output += text; } },
    hash: async (value, cost) => {
      hashes.push([value, cost]);
      if (fail === 'hash') throw error;
      return 'private-digest' + hashes.length;
    },
  };
  return { options, events, inserts, hashes, pool, output: () => output };
}

test('locks before checking, uses returned IDs, commits and closes', async () => {
  const f = fixture();
  f.options.read = () => `# target\nDATABASE_URL="${url}"\n`;
  assert.equal(await run(f.options), 0);
  assert.deepEqual(f.events, ['connect', 'BEGIN', 'LOCK', 'SELECT', ...Array(16).fill('INSERT'), 'COMMIT', 'release', 'end']);
  assert.equal(f.hashes.length, 3);
  assert.ok(f.hashes.every(([p, cost], i) => p === values[i] && cost === 10));
  const rows = table => f.inserts.filter(row => row.table === 'public.' + table);
  const users = rows('users');
  assert.equal(users.length, 3);
  assert.ok(users.every(({ params }, i) => params[1] === 'private-digest' + (i + 1)));
  const groups = rows('groups');
  assert.equal(groups.length, 4);
  assert.equal(rows('memberships').length, 6);
  for (const [i, group] of groups.entries()) {
    const expected = data.GROUPS[i];
    const members = rows('memberships').filter(row => row.params[0] === group.id).map(row => row.params[1]);
    assert.deepEqual(members, expected.members.map(index => users[index].id));
    assert.equal(group.params[4], users[expected.owner].id);
    assert.ok(members.includes(group.params[4]) && members.length <= group.params[2]);
    assert.equal(group.params[3], expected.status);
  }
  assert.equal(rows('sessions').length, 3);
  assert.ok(rows('sessions').every(({ params }, i) => params[0] === groups[0].id &&
    (params[3] > new Date()) === (data.SESSIONS[i].inDays > 0)));
  assert.equal(f.output(), 'Production records created.\n');
});

test('rejects inherited, ambiguous and non-Neon settings before prompting', async () => {
  for (const bad of [null, '', config + '\n' + config, config.replace('postgresql', 'https'),
    config.replace('.neon.tech', '.neon.tech.invalid'), config.replace('ep-test.region.', ''),
    config.replace('5432', '5433'), config.replace('verify-full', 'require'), config.split('?')[0],
    config + '&sslmode=verify-full', config + '&host=other', config + '#ignored',
    config.replace('synthetic', '%zz'), config.replace('synthetic', 'x@y')]) {
    const f = fixture();
    let touched = false;
    f.options.env = bad === null ? { DATABASE_URL: '' } : {};
    f.options.read = () => { if (bad === null) touched = true; return bad; };
    f.options.prompt = () => { touched = true; };
    assert.equal(await run(f.options), 1);
    assert.equal(touched, false);
    assert.deepEqual(f.events, []);
    assert.match(f.output(), /^Check .env.neon and unset inherited DATABASE_URL\.\n$/);
  }
});

test('rejects missing, weak, duplicate and oversized passwords before hashing or connecting', async () => {
  for (const bad of ['', 'studygroups-demo', 'abcdefghijklmnop', 'Ab1!'.repeat(5),
    'Password!9283746', values[1], values[1].toUpperCase(), values[0] + 'é'.repeat(29)]) {
    const f = fixture();
    f.options.prompt = () => [bad, ...values.slice(1)];
    assert.equal(await run(f.options), 1);
    assert.deepEqual(f.hashes, []);
    assert.deepEqual(f.events, ['end']);
  }
  const f = fixture();
  f.options.prompt = () => values.slice(1);
  assert.equal(await run(f.options), 1);
  assert.deepEqual(f.events, ['end']);
});

test('accepts 72 UTF-8 bytes and ignores unrelated configuration without importing it', async () => {
  const f = fixture();
  f.options.read = () => config + '\nUNRELATED=example';
  f.options.prompt = () => [values[0] + 'éøüñåëèíôöáçßÿ'.repeat(2), ...values.slice(1)];
  assert.equal(await run(f.options), 0);
});

test('invalid owner, membership, capacity and session records fail before connecting', async () => {
  for (const change of [{ members: [1] }, { members: [0, 0] }, { max: 1 }, { members: [0, 9] }]) {
    const f = fixture();
    const GROUPS = [{ ...data.GROUPS[0], ...change }, ...data.GROUPS.slice(1)];
    await assert.rejects(provision(f.pool, values, { ...data, GROUPS }), /Invalid group/);
    assert.deepEqual(f.events, []);
  }
  for (const extra of [data.SESSIONS[0], { group: 7, inDays: 2 }]) {
    await assert.rejects(provision({}, values, { ...data, SESSIONS: [...data.SESSIONS, extra] }), /Invalid session/);
  }
});

for (const occupied of tables) {
  test('refuses existing rows in ' + occupied, async () => {
    const f = fixture({ occupied });
    assert.equal(await run(f.options), 1);
    assert.deepEqual(f.events, ['connect', 'BEGIN', 'LOCK', 'SELECT', 'ROLLBACK', 'release', 'end']);
    assert.match(f.output(), /^Refused/);
  });
}

test('failures are sanitized and resources cleaned up, including rollback failure', async () => {
  for (const fail of ['hash', 'connect', 'BEGIN', 'LOCK', 'SELECT', 'INSERT', 'COMMIT', 'end']) {
    const f = fixture({ fail, rollbackFails: fail === 'SELECT', endFails: fail === 'end' });
    assert.equal(await run(f.options), 1);
    assert.equal(f.output(), 'Provisioning failed. Verify the database state before retrying.\n');
    assert.equal(f.events.at(-1), 'end');
    if (!['hash', 'connect', 'end'].includes(fail)) {
      assert.deepEqual(f.events.slice(-4), [fail, 'ROLLBACK', fail === 'SELECT' ? 'discard' : 'release', 'end']);
    }
    if (fail === 'LOCK') assert.equal(f.inserts.length, 0);
  }
});

test('private terminal restores echo on completion, mismatch, interruption and input errors', async () => {
  for (const mode of ['complete', 'mismatch', 'interrupt', 'error', 'outputError']) {
    const input = new PassThrough();
    input.isTTY = true;
    input.setRawMode = raw => { input.isRaw = raw; };
    let visible = '';
    const output = new PassThrough();
    output.isTTY = true;
    output.on('data', chunk => { visible += chunk; });
    const pending = promptPasswords(input, output);
    assert.equal(input.isRaw, true);
    if (mode === 'error') input.emit('error', new Error('synthetic'));
    else if (mode === 'outputError') output.emit('error', new Error('synthetic'));
    else if (mode === 'interrupt') input.write('\x03');
    else if (mode === 'mismatch') input.write(values.join('\n') + '\n');
    else input.write(values.flatMap(value => [value, value]).join('\n') + '\n');
    if (mode === 'complete') assert.ok((await pending).every((p, i) => p === values[i]));
    else await assert.rejects(pending);
    assert.equal(input.isRaw, false);
    assert.ok(values.every(value => !visible.includes(value)));
    input.destroy();
  }
  await assert.rejects(promptPasswords({}, {}));
});

test('accepts optional channel binding in either order and preserves the exact URL', async () => {
  const base = url.split('?')[0].replace(':5432', '');
  for (const query of ['sslmode=verify-full', 'channel_binding=require&sslmode=verify-full',
    'sslmode=verify-full&channel_binding=require']) {
    const f = fixture();
    const expected = base + '?' + query;
    f.options.read = () => 'DATABASE_URL=' + expected;
    let preserved = false;
    f.options.poolFor = target => { preserved = target === expected; return f.pool; };
    assert.equal(await run(f.options), 0);
    assert.ok(preserved);
  }
});

test('rejects ambiguous, unknown or weak channel binding configurations before prompting', async () => {
  const ssl = 'sslmode=verify-full';
  const binding = 'channel_binding=require';
  const both = ssl + '&' + binding;
  for (const query of [binding, both + '&' + binding, both + '&' + ssl,
    both + '&host=other', both + '&', both + '#fragment', ssl + '?' + binding,
    ssl + '&&' + binding, ssl + '&channel_binding=prefer', ssl + '&channel_binding=disable',
    ssl + '&channel_binding=', ssl + '&channel%5fbinding=require',
    'sslmode=require&' + binding, binding + '&sslmode=verify-ca', binding + '&sslmode=disable']) {
    const f = fixture();
    f.options.read = () => config.replace(ssl, query);
    f.options.prompt = () => f.events.push('prompt');
    f.options.poolFor = () => f.events.push('pool');
    assert.equal(await run(f.options), 1);
    assert.deepEqual(f.events, []);
  }
});

function passwordText(passwords = values) {
  return ['ANA', 'BORIS', 'CARLA'].map((name, i) => name + '_PASSWORD=' + passwords[i]).reverse().join('\r\n');
}

function fileFixture({ text = passwordText(), stat = {}, fail } = {}) {
  const f = fixture();
  const calls = [];
  const files = {
    openSync(path, flags) {
      const { O_NOFOLLOW, O_NONBLOCK } = require('node:fs').constants;
      if (path !== '.env.provision' || !(flags & O_NOFOLLOW) || !(flags & O_NONBLOCK)) throw new Error();
      calls.push('open');
      if (fail === 'open') throw new Error(text);
      return 17;
    },
    fstatSync(fd) {
      if (fd !== 17) throw new Error();
      calls.push('stat');
      return { isFile: () => true, nlink: 1, uid: process.getuid(), mode: 0o100600, size: text.length, ...stat };
    },
    readFileSync(fd) {
      if (fd !== 17) throw new Error();
      calls.push('read');
      if (fail === 'read') throw new Error(text);
      return Buffer.from(text);
    },
    closeSync(fd) {
      if (fd !== 17) throw new Error();
      calls.push('close');
    },
  };
  Object.assign(f.options, { args: ['--password-file'], files, prompt: () => calls.push('prompt') });
  return { ...f, calls };
}

test('file input maps literal values by account and uses the same locked transaction', async () => {
  const passwords = values.map(value => value + '#=$');
  const f = fileFixture({ text: passwordText(passwords) + '\r\n' });
  assert.equal(await run(f.options), 0);
  assert.deepEqual(f.calls, ['open', 'stat', 'read', 'close']);
  assert.ok(f.hashes.length === 3 && f.hashes.every(([p, cost], i) => p === passwords[i] && cost === 10));
  assert.deepEqual(f.events.slice(0, 4), ['connect', 'BEGIN', 'LOCK', 'SELECT']);
  assert.equal(f.output(), 'Production records created.\n');
});

test('unsafe file metadata is rejected before reading, with no prompt fallback', async () => {
  for (const stat of [{ mode: 0o644 }, { mode: 0o400 }, { mode: 0o1600 }, { mode: 0o660 },
    { uid: process.getuid() + 1 }, { nlink: 2 }, { isFile: () => false }, { size: 1025 }]) {
    const f = fileFixture({ stat });
    assert.equal(await run(f.options), 1);
    assert.deepEqual(f.calls, ['open', 'stat', 'close']);
    assert.deepEqual(f.events, []);
  }
});

test('file errors, missing, repeated and unexpected keys fail closed without leaking input', async () => {
  const valid = passwordText();
  for (const options of [{ fail: 'open' }, { fail: 'read' }, { text: '' },
    { text: valid.split('\r\n').slice(1).join('\n') }, { text: valid + '\n' + valid },
    { text: valid + '\nEXTRA=unexpected' }, { text: valid + '\nANA_PASSWORD=' },
    { text: valid.replace('BORIS_PASSWORD=', 'BORIS_PASSWORD= ') }]) {
    const f = fileFixture(options);
    assert.equal(await run(f.options), 1);
    assert.deepEqual(f.calls, options.fail === 'open' ? ['open'] : ['open', 'stat', 'read', 'close']);
    assert.deepEqual(f.events, []);
    assert.equal(f.output(), 'Check .env.provision ownership, mode 600 and account entries.\n');
  }
});

test('file input retains common password validation before hashing or connecting', async () => {
  for (const bad of [values[1], 'weak', values[0] + 'é'.repeat(29)]) {
    const f = fileFixture({ text: passwordText([bad, ...values.slice(1)]) });
    assert.equal(await run(f.options), 1);
    assert.equal(f.hashes.length, 0);
    assert.deepEqual(f.events, ['end']);
    assert.equal(f.output(), 'Use distinct, strong, independently generated passwords.\n');
  }
});

test('only explicit file mode with a validated target opens the file', async () => {
  const interactive = fileFixture();
  interactive.options.args = [];
  interactive.options.prompt = () => values;
  assert.equal(await run(interactive.options), 0);
  assert.deepEqual(interactive.calls, []);
  for (const override of [{ args: ['--password-file', 'another'] }, { args: ['--other'] },
    { env: { DATABASE_URL: '' } }, { read: () => config.replace('verify-full', 'disable') }]) {
    const f = fileFixture();
    assert.equal(await run({ ...f.options, ...override }), 1);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.events, []);
  }
});
