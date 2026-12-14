const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createPool } = require('../../src/db');
const { testDatabaseUrl } = require('../helpers/db');
const { migrate } = require('../../scripts/migrate');

test('AC-94 migration 006 fresh install, upgrade, ledger rollback and credential constraints', async t => {
  const pool = createPool(testDatabaseUrl());
  const db = await pool.connect();
  t.after(async () => { await db.query('ROLLBACK'); db.release(); await pool.end(); });
  const file = '006_google_only_users.sql';
  const sql = name => fs.readFileSync('migrations/' + name, 'utf8');
  const hash = await require('bcrypt').hash('fixture', 4);
  // Nest the real migration runner inside a disposable schema transaction.
  const adapter = {
    query: db.query.bind(db),
    connect: async () => ({
      query: (text, args) => db.query(({ BEGIN:'SAVEPOINT migration', COMMIT:'RELEASE SAVEPOINT migration',
        ROLLBACK:'ROLLBACK TO migration' })[text] || text, args),
      release() {},
    }),
  };
  for (const mode of ['fresh', 'populated', 'bad hash', 'bad subject', 'missing index']) {
    await db.query('BEGIN');
    await db.query('CREATE SCHEMA google_fixture');
    await db.query('SET LOCAL search_path TO google_fixture');
    await db.query('CREATE TABLE schema_migrations(name text PRIMARY KEY)');
    for (const name of fs.readdirSync('migrations').filter(x => /^00[1-5]_/.test(x)).sort()) {
      await db.query(sql(name));
      await db.query('INSERT INTO schema_migrations VALUES ($1)', [name]);
    }
    const add = (email, password, subject) => db.query(
      "INSERT INTO users(email,display_name,password_hash,google_sub) VALUES ($1,'Test',$2,$3)", [email,password,subject]);
    if (mode !== 'fresh') {
      await add('first@example.org', mode === 'bad hash' ? 'bad' : hash, mode === 'bad subject' ? ' ' : null);
      await db.query("INSERT INTO groups(name,course_code,max_members,owner_id) VALUES ('Test','CS',2,1)");
    }
    if (mode === 'missing index') await db.query('DROP INDEX users_email_lower_uidx');
    const snapshot = async () => (await db.query('SELECT * FROM users ORDER BY id')).rows;
    const before = await snapshot();
    if (mode.startsWith('bad') || mode === 'missing index') {
      await assert.rejects(migrate(adapter), /Incompatible credential schema or data/);
      assert.equal((await db.query('SELECT * FROM schema_migrations WHERE name=$1',[file])).rowCount,0);
      assert.equal((await db.query("SELECT attnotnull FROM pg_attribute WHERE attrelid='users'::regclass AND attname='password_hash'")).rows[0].attnotnull,true);
    } else {
      assert.deepEqual(await migrate(adapter), [file]);
      assert.deepEqual(await migrate(adapter), []);
    }
    assert.deepEqual(await snapshot(), before);
    if (mode === 'populated') {
      assert.equal((await db.query('SELECT owner_id FROM groups')).rows[0].owner_id, 1);
      await add('second@example.org', hash, null);
      await add('dual@example.org', hash, 'dual');
      await add('google@example.org', null, 'ABC');
      await add('case@example.org', null, 'abc');
      const refused = async (write, code) => {
        await db.query('SAVEPOINT invalid');
        await assert.rejects(write(), { code });
        await db.query('ROLLBACK TO invalid');
      };
      for (const [password, subject] of [[null,null],['','A'],['bad',null],[hash,' '],[null,'a'.repeat(256)],[hash,'']])
        await refused(() => add('bad@example.org', password, subject), '23514');
      await refused(() => db.query("UPDATE users SET google_sub=NULL WHERE google_sub='ABC'"), '23514');
      await refused(() => db.query("UPDATE users SET password_hash=NULL WHERE id=1"), '23514');
      await refused(() => add('other@example.org', null, 'ABC'), '23505');
      await refused(() => add('GOOGLE@example.org', hash, null), '23505');
    }
    await db.query('ROLLBACK');
  }
});
