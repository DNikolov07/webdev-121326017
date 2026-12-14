const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createPool } = require('../../src/db');
const { testDatabaseUrl } = require('../helpers/db');

test('AC-81 migration 005 fresh install, upgrade, incompatible data rollback and case uniqueness', async t => {
  const pool = createPool(testDatabaseUrl());
  const client = await pool.connect();
  t.after(async () => { await client.query('ROLLBACK'); client.release(); await pool.end(); });
  const sql = file => fs.readFileSync('migrations/' + file, 'utf8');
  const upgrade = sql('005_users_email_lower_unique.sql');
  for (const fixture of [[], ['A@b.c'], ['A@b.c','a@b.c'], [' a@b.c'], [''], ['é@b.c']]) {
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA registration_fixture');
    await client.query('SET LOCAL search_path TO registration_fixture');
    for (const file of fs.readdirSync('migrations').filter(f => /^00[1-4]_/.test(f)).sort())
      await client.query(sql(file));
    const insert = email => client.query("INSERT INTO users(email,display_name,password_hash) VALUES ($1,'Test','hash')", [email]);
    for (const email of fixture) await insert(email);
    const snapshot = async () => (await client.query('SELECT * FROM users ORDER BY id')).rows;
    const before = await snapshot();
    await client.query('SAVEPOINT upgrade');
    if (!fixture.length || fixture.length === 1 && fixture[0] === 'A@b.c') {
      await client.query(upgrade);
      assert.deepEqual(await snapshot(), before);
      if (!fixture.length) await insert('A@b.c');
      await assert.rejects(insert('a@b.c'), { code:'23505', constraint:'users_email_lower_uidx' });
    } else await assert.rejects(client.query(upgrade), /Incompatible user email data/);
    await client.query('ROLLBACK TO upgrade');
    assert.deepEqual(await snapshot(), before);
    assert.equal((await client.query("SELECT to_regclass('users_email_lower_uidx') AS idx")).rows[0].idx, null);
    await client.query('ROLLBACK');
  }
});
