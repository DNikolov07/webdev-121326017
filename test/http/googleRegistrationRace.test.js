const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { freshTestDatabase } = require('../helpers/db');
const { fixture, claims, name, location } = require('../helpers/googleRegistration');
const { createUsers } = require('../../src/data/users');
const { SEED_PASSWORD } = require('../../scripts/seed');

test('AC-95 AC-96 independent sessions serialize email, subject and binding races in PostgreSQL', async t => {
  const pool = await freshTestDatabase();
  t.after(() => pool.end());
  const holder = await pool.connect();
  const waiter = await pool.connect();
  try {
    for (const mode of ['password','google','sameEmail','sameSubject','bind','rollback']) {
      const first = Promise.withResolvers();
      const release = Promise.withResolvers();
      const wrap = client => ({ query: async (sql,args) => {
        const result = await client.query(sql,args);
        if (client === holder && /INSERT INTO users|UPDATE users/.test(sql)) {
          first.resolve();
          await release.promise;
        }
        return result;
      }});
      const a = await fixture(t,{pool:wrap(holder)});
      const b = await fixture(t,{pool:wrap(waiter)});
      const email = mode.toLowerCase()+'@example.org';
      const identity = {...claims,email,sub:mode};
      a.google.exchange = async () => ({...identity,email:mode==='bind'?'ana@example.com':email});
      b.google.exchange = async () => ({...identity,sub:mode==='sameEmail'?'other':mode,
        email:mode==='sameSubject'?'different@example.org':email});
      const password = async f => {
        const {cookie,passwordToken} = await f.page();
        const value = 'A'.repeat(16);
        return () => f.get('/api/register',cookie,JSON.stringify({displayName:'Password',email:email.toUpperCase(),
          password:value,passwordConfirmation:value}),{'content-type':'application/json','x-csrf-token':passwordToken});
      };
      const google = async f => {
        const pending = await f.pending();
        return () => f.post('confirm',pending,name);
      };
      const binding = async () => {
        const {cookie,path} = await a.start();
        assert.equal(location(await a.get(path,cookie)),'/auth/google/link');
        const html = await (await a.get('/auth/google/link',cookie)).text();
        const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
        return () => a.get('/auth/google/link',cookie,new URLSearchParams({csrf,password:SEED_PASSWORD}));
      };
      const lead = mode==='bind' ? await binding() : mode==='password' ? await password(a) : await google(a);
      const follow = mode==='google' ? await password(b) : await google(b);
      await holder.query('BEGIN');
      const leading = mode==='rollback'
        ? createUsers(holder).insertGoogleUser({...identity,displayName:'Rollback'}).then(first.resolve)
        : lead();
      try {
        await Promise.race([first.promise, leading.then(r => { if (r) assert.fail('Unexpected early response '+r.status); })]);
        const waiting = follow();
        let blocked = false;
        for (let i=0;i<200 && !blocked;i++) {
          blocked = (await pool.query('SELECT $1::int = ANY(pg_blocking_pids($2)) AS blocked',
            [holder.processID,waiter.processID])).rows[0].blocked;
          if (!blocked) await delay(10);
        }
        assert.ok(blocked,mode);
        await holder.query(mode==='rollback'?'ROLLBACK':'COMMIT');
        release.resolve();
        const [won,second] = await Promise.all([leading,waiting]);
        if (mode!=='rollback') {
          assert.equal(won.status,mode==='bind'?303:201);
          if (mode==='bind') assert.equal(location(won),'/groups');
          assert.ok(won.headers.get('set-cookie'));
          assert.equal(second.status,409);
          assert.equal(second.headers.get('set-cookie'),null);
        } else assert.equal(second.status,201);
        const {rows} = await pool.query('SELECT email,google_sub,password_hash FROM users WHERE lower(email)=$1 OR google_sub=$2',[email,mode]);
        assert.equal(rows.length,1);
        assert.equal(rows[0].email,mode==='bind'?'ana@example.com':email);
        assert.equal(rows[0].google_sub,mode==='password'?null:mode);
        assert.equal(rows[0].password_hash===null,!['password','bind'].includes(mode));
      } finally {
        release.resolve();
        await holder.query('ROLLBACK');
      }
    }
  } finally { holder.release(); waiter.release(); }
});
