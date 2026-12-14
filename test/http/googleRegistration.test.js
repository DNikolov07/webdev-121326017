const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, claims, root, location, name } = require('../helpers/googleRegistration');
const { cookieFrom } = require('../helpers/http');
const { freshTestDatabase } = require('../helpers/db');
const { createToken } = require('../../scripts/create-token');
const { createTokens } = require('../../src/data/tokens');
const { userIdForToken } = require('../../src/services/tokens');

test('AC-86 AC-87 AC-88 ordinary login cannot request signup, disabled Google has no start', async t => {
  const off = await fixture(t, { google:null });
  assert.doesNotMatch(await (await off.get('/register')).text(), /google-start-csrf|Create account with Google/);
  assert.equal((await off.post('start', {cookie:'',token:'x'})).status,404);
  const f = await fixture(t);
  const login = await f.get('/auth/google?intent=register');
  const state = new URL(location(login)).searchParams.get('state');
  assert.equal(location(await f.get('/auth/google/callback?code=ok&intent=register&state='+state, cookieFrom(login))), '/login?google=failed');
  const source = await f.page();
  assert.equal((await f.post('start', {...source,token:source.passwordToken})).status,403);
  assert.equal((await f.post('start', source, {}, {origin:'https://example.net'})).status,403);
  assert.equal((await f.post('start', source, {intent:'register'})).status,400);
  const starts = await Promise.all([f.post('start',source),f.post('start',source)]);
  assert.equal(starts.filter(r=>r.status===200).length,1);
  assert.equal(cookieFrom(starts.find(r=>r.status!==200)),null);
  const limited = await f.post('start', source);
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('retry-after'),'900');
});

test('AC-88 AC-97 delayed exchange expires and superseded attempts cannot reappear', async t => {
  for (const replace of [false,true]) {
    const f = await fixture(t);
    const { cookie,path } = await f.start();
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    f.google.exchange = async () => { entered.resolve(); return release.promise; };
    const callback = f.get(path,cookie);
    await entered.promise;
    if (replace) assert.ok(cookieFrom(await f.get('/auth/google',cookie)));
    else f.expire();
    release.resolve(claims);
    const failed = await callback;
    assert.equal(location(failed),'/login?google=failed');
    assert.equal(cookieFrom(failed),null);
    assert.equal((await f.get(root+'confirm',cookie)).status,303);
  }
});

test('AC-90 AC-91 AC-97 wrong stage, pending isolation, expiry and cancellation', async t => {
  const f = await fixture(t);
  const p = await f.pending();
  assert.equal((await f.get('/api/groups',p.cookie)).status,401);
  assert.equal((await f.get('/auth/google/link',p.cookie)).status,303);
  assert.equal((await f.get('/auth/google/link',p.cookie,new URLSearchParams({csrf:p.token,password:'x'}))).status,303);
  assert.equal((await f.post('confirm',p,{...name,sub:'x'})).status,400);
  assert.equal((await f.post('confirm',p,{displayName:'@'})).status,400);
  assert.equal((await f.post('cancel',p,{}, {origin:'null'})).status,403);
  const cancelled = await f.post('cancel',p);
  assert.equal(cancelled.status,204);
  assert.equal((await f.post('confirm',p,name)).status,410);
  const stale = await f.pending();
  f.expire();
  assert.equal((await f.post('confirm',stale,name)).status,410);
});

test('AC-98 bounded strict JSON and dedicated confirmation quota',async t => {
  const f = await fixture(t);
  const p = await f.pending();
  assert.equal((await f.post('confirm',p,name,{'content-type':'text/plain'})).status,415);
  const stream = bytes => require('node:stream').Readable.from([bytes]);
  assert.equal((await f.post('confirm',p,stream('{}'.padEnd(8193)))).status,413);
  assert.equal((await f.post('confirm',p,stream(Buffer.from([255])))).status,400);
  assert.equal((await f.post('confirm',p,'{}'.padEnd(8192))).status,400);
  assert.equal((await f.post('confirm',{...p,token:'bad'},name)).status,403);
  assert.equal((await f.post('confirm',p,name)).status,429);
  assert.equal((await f.post('cancel',p)).status,204);
});

test('AC-89 AC-92 AC-93 AC-97 AC-99 Google-only signup, session, password refusal, operator token and return',async t => {
  const pool = await freshTestDatabase();
  t.after(() => pool.end());
  const f = await fixture(t, {pool, hash: async () => assert.fail()});
  const p = await f.pending();
  const accounts = async () => (await pool.query('SELECT * FROM users WHERE google_sub=$1',[claims.sub])).rows;
  assert.equal((await accounts()).length,0);
  const results = await Promise.all([f.post('confirm',p,name),f.post('confirm',p,name)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,410]);
  const created = results.find(r=>r.status===201);
  assert.equal(cookieFrom(results.find(r=>r.status===410)),null);
  const [user] = await accounts();
  assert.equal(user.password_hash,null);
  assert.equal(user.email,'student@example.org');
  assert.deepEqual(await created.json(),{user:{id:user.id,displayName:'<Sam>'}});
  const sid = cookieFrom(created);
  assert.ok(sid && sid!==p.cookie);
  assert.equal((await f.get('/api/groups',p.cookie)).status,401);
  const html = await (await f.get('/groups',sid)).text();
  assert.match(html,/&lt;Sam&gt;/);
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal(new Set([...html.matchAll(/(?:name="csrf"|id="\w+-csrf") value="([^"]+)"/g)].map(m=>m[1])).size,4);
  assert.equal((await f.get('/logout',sid,new URLSearchParams({csrf}))).status,303);
  assert.equal((await f.get('/api/groups',sid)).status,401);
  const bad = await f.get('/api/login','',JSON.stringify({email:claims.email,password:'x'}),{'content-type':'application/json'});
  assert.equal(bad.status,401);
  assert.deepEqual(await bad.json(), {error:'Wrong e-mail or password'});
  assert.equal(cookieFrom(bad),null);
  assert.equal((await pool.query('SELECT 1 FROM memberships WHERE user_id=$1 UNION ALL SELECT 1 FROM mcp_tokens WHERE user_id=$1',[user.id])).rowCount,0);
  const issued = await createToken(pool, claims.email);
  assert.deepEqual(issued.user,{id:user.id,email:user.email});
  assert.equal(await userIdForToken({tokens:createTokens(pool)},issued.token),user.id);
  await assert.rejects(createToken(pool,'missing@example.org'),/No user/);
  f.google.exchange = async () => ({...claims,email:'ana@example.com'});
  const login = await f.get('/auth/google');
  const state = new URL(location(login)).searchParams.get('state');
  const returned = await f.get('/auth/google/callback?code=ok&state='+state,cookieFrom(login));
  assert.equal(location(returned),'/groups');
  assert.match(await (await f.get('/groups',cookieFrom(returned))).text(),/&lt;Sam&gt;/);
  assert.deepEqual(await accounts(),[user]);
});

test('AC-97 cancel versus confirmation consumes once and the loser sends no cookie',async t => {
  let writes = 0;
  const f = await fixture(t,{pool:{query: async sql => {
    if (!sql.includes('INSERT')) return {rows:[]};
    writes++;
    return {rows:[{id:12,display_name:'Sam'}]};
  }}});
  const p = await f.pending();
  const both = await Promise.all([f.post('confirm',p,name),f.post('cancel',p)]);
  assert.equal(both.filter(r=>r.ok).length,1);
  assert.equal(writes,Number(both[0].ok));
  assert.equal(cookieFrom(both.find(r=>!r.ok)),null);
});

test('AC-88 AC-97 ordinary password sign-in retires pending signup, including a delayed body', async t => {
  let writes = 0;
  const f = await fixture(t, { compare:async () => true, pool:{ query:async sql => {
    if (sql.includes('INSERT')) writes++;
    return { rows:sql.includes('SELECT id, email') ? [{ id:5, display_name:'Existing', password_hash:'hash' }] : [] };
  }}});
  const p = await f.pending();
  const stream = new (require('node:stream').PassThrough)();
  const request = f.post('confirm', p, stream);
  stream.write('{"displayName":');
  const login = await f.get('/api/login',p.cookie,JSON.stringify({email:'existing@example.org',password:'ok'}),
    {'content-type':'application/json'});
  assert.equal(login.status,200);
  stream.end('"New"}');
  const refused = await request;
  assert.equal(refused.status,410);
  assert.equal(cookieFrom(refused),null);
  assert.equal(writes,0);
  assert.equal((await f.get('/groups',cookieFrom(login))).status,200);
});

test('AC-90 AC-97 signup cannot consume a password link as a name proof', async t => {
  const f = await fixture(t, {pool:{query: async sql => ({ rows: sql.includes('WHERE google_sub') ? [] :
    [{id:1,google_sub:null,password_hash:'hash',display_name:'Existing'}] })},compare:async () => true});
  const {cookie,path} = await f.start();
  assert.equal(location(await f.get(path,cookie)),'/auth/google/link');
  const html = await (await f.get('/auth/google/link',cookie)).text();
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await f.post('confirm',{cookie,token:csrf},name)).status,410);
  assert.equal(location(await f.get('/auth/google/link',cookie,new URLSearchParams({csrf,password:'ok'}))),'/groups');
});

test('AC-98 database error remains private, stale signup restarts and committed account survives save failure',async t => {
  const pool = await freshTestDatabase();
  t.after(() => pool.end());
  const f = await fixture(t,{pool});
  const p = await f.pending();
  const store = require('express-session').MemoryStore.prototype;
  const saved = store.set;
  const mock = t.mock.method(store, 'set', function (id, session, cb) {
    if (session.userId) return cb(Error('private'));
    return saved.call(this, id, session, cb);
  });
  const result = await f.post('confirm',p,name);
  mock.mock.restore();
  assert.equal(result.status,500);
  assert.deepEqual(await result.json(),{error:'Account created. Please sign in with Google.'});
  assert.equal(cookieFrom(result),null);
  const retry = await f.start();
  assert.equal(location(await f.get(retry.path,retry.cookie)),'/groups');
  const broken = await fixture(t, {pool:{query:async sql => {
    if (sql.includes('INSERT')) throw Object.assign(Error('private'),{code:'23505',constraint:'unrelated'});
    return {rows:[]};
  }}});
  const pending = await broken.pending();
  const failure = await broken.post('confirm',pending,name);
  assert.equal(failure.status,500);
  assert.doesNotMatch(await failure.text(),/private/);
  assert.equal((await broken.post('confirm',pending,name)).status,410);
  assert.equal((await broken.get('/register',pending.cookie)).status,200);
});

test('AC-87 AC-88 denial, malformed requests, provider failure and quota expiry', async t => {
  const f = await fixture(t);
  const source = await f.page();
  for (const body of ['[1]', '{', 'null']) assert.equal((await f.post('start',source,body)).status,400);
  assert.equal((await f.post('start?extra=1',source)).status,400);
  f.google.start = async () => { throw Error('private'); };
  const failed = await f.post('start',source);
  assert.equal(failed.status,500);
  assert.doesNotMatch(await failed.text(),/private/);
  assert.equal((await f.post('start',source)).status,429);
  f.expire(); f.expire(); f.expire();
  assert.equal((await f.post('start',source)).status,403);
  const g = await fixture(t);
  const start = await g.start();
  g.google.exchange = async () => ({ ...claims, email_verified:false });
  assert.equal(location(await g.get(start.path,start.cookie)),'/login?google=failed');
  assert.equal((await g.get('/register',start.cookie)).status,200);
});
