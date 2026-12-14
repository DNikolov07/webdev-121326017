const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { cookieFrom } = require('../helpers/http');
const data = { displayName:'Test', email:'a@example.org', password:'x'.repeat(15), passwordConfirmation:'x'.repeat(15) };
async function fixture(t, options = {}) {
  let time = 0;
  const app = createApp({ sessionSecret:'test only', pool:{ query:async () => ({rows:[{id:1,display_name:'Test'}]}) },
    now:() => time, hash: async () => 'digest', ...options });
  const server = app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(() => server.close());
  const get = (path, headers={}, extra={}) => fetch('http://127.0.0.1:'+server.address().port+path,{redirect:'manual', headers:{ 'x-forwarded-proto':'https', ...headers },...extra});
  const page = await get('/register');
  assert.equal(page.status,200);
  assert.equal(page.headers.get('cache-control'),'no-store');
  const html = await page.text();
  const token = html.match(/name="registration-csrf" content="([^"]+)"/)[1];
  const cookie = cookieFrom(page);
  const post = (body=JSON.stringify(data), headers={}) => get('/api/register',{cookie,'x-csrf-token':token,'content-type':'application/json',...headers},{method:'POST',body,duplex:'half'});
  return { get, post, html, token, cookie, advance:() => { time+=900000; } };
}

test('AC-76 AC-79 AC-80 session token, expiry and quotas',async t => {
  const { get, post, token, cookie, html, advance } = await fixture(t);
  for (const field of Object.keys(data)) assert.ok(html.includes('for="'+field+'"'));
  assert.ok((await (await get('/register',{cookie})).text()).includes(token));
  const other = cookieFrom(await get('/register'));
  for (const headers of [{cookie:other},{'x-csrf-token':''},{'x-csrf-token':'bad'},{'sec-fetch-site':'cross-site'}, {cookie:''}])
    assert.equal((await post(undefined, headers)).status,403);
  const limited = await post();
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('retry-after'),'900');
  for (let i=3;i<30;i++) assert.equal((await get('/register',{cookie})).status,200);
  assert.equal((await get('/register')).status,429);
  advance();
  assert.equal((await post()).status,403);
  assert.ok(!(await (await get('/register',{cookie})).text()).includes(token));
});

test('AC-77 AC-79 bounded parser and field errors',async t => {
  const {post} = await fixture(t);
  for (const raw of ['', '{', Buffer.from([255]), '[]', '{}']) assert.equal((await post(raw)).status,400);
  const next = await fixture(t);
  for (const headers of [{'content-type':'text/plain'},{'content-type':'application/json;charset=utf-16'},{'content-encoding':'gzip'}])
    assert.equal((await next.post('{}',headers)).status,415);
  const stream = size => require('node:stream').Readable.from(['{}'.padEnd(size)]);
  assert.equal((await next.post(stream(8193))).status,413);
  assert.equal((await next.post(stream(8192))).status,400);
  const invalid = await (await fixture(t)).post(JSON.stringify({...data,email:'bad'}));
  assert.deepEqual(await invalid.json(), {error:'Enter a valid email address.',field:'email'});
});

test('AC-80 limiter groups addresses, caps keys and expires', () => {
  const { bucket, address } = require('../../src/routes/registrationLimit');
  assert.equal(address('::ffff:127.0.0.1'),address('127.0.0.1'));
  assert.equal(address('2001:db8::1'),address('2001:0db8:0:0:2::1'));
  const check = bucket(1,2);
  assert.equal(check('a',0),0);
  assert.equal(check('a',1),900);
  assert.equal(check('b',2),0);
  assert.equal(check('c',899999),1);
  assert.equal(check('c',900000),0);
});

test('AC-83 duplicate constraints and unexpected failures', async t => {
  for (const [constraint,status] of [['users_email_key',409],['users_email_lower_uidx',409],['other',500]]) {
    const {post} = await fixture(t,{pool:{query: async () => { throw Object.assign(Error('private'),{code:'23505',constraint}); }}});
    const result = await post();
    assert.equal(result.status,status);
    assert.doesNotMatch(await result.text(),/private/);
  }
});
test('AC-83 session save failure after insert',async t => {
  const {post} = await fixture(t);
  t.mock.method(require('express-session').MemoryStore.prototype,'set',(_id,_session,cb)=>cb(Error('private')));
  const res = await post();
  assert.equal(res.status,500);
  assert.deepEqual(await res.json(),{error:'Account created. Please sign in.'});
  assert.equal(cookieFrom(res),null);
});

test('AC-83 regeneration failure after insert grants no access', async t => {
  const { get, post, cookie } = await fixture(t);
  t.mock.method(require('express-session').MemoryStore.prototype, 'regenerate',
    (_req, callback) => callback(Error('private')));
  const res = await post();
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Account created. Please sign in.' });
  assert.equal((await get('/api/groups', { cookie })).status, 401);
});

test('AC-79 AC-80 parallel submissions share a quota and ignore local forwarding headers', async t => {
  const { post, token } = await fixture(t);
  const results = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    post('{}', { 'x-forwarded-for': '192.0.2.' + index, 'x-csrf-token': token.replace(/./, c => c === 'a' ? 'b' : 'a') })));
  assert.deepEqual(results.map(r => r.status).sort(), [403,403,403,403,403,429]);
});

test('AC-80 one-hop production fixture keeps client quotas separate', async t => {
  const { post } = await fixture(t, { production: true });
  const from = ip => post('{}', { 'x-forwarded-for': ip });
  for (let i = 0; i < 5; i++) assert.equal((await from('192.0.2.1')).status, 400);
  assert.equal((await from('192.0.2.1')).status, 429);
  assert.equal((await from('192.0.2.2')).status, 400);
});

test('AC-79 password CSRF expires while the registration body is streaming', { timeout: 5000 }, async t => {
  const checked = Promise.withResolvers();
  let time = 0;
  let postChecks = null;
  let hashes = 0;
  let writes = 0;
  const { post } = await fixture(t, {
    now() {
      // The POST guard checks its quota, then CSRF checks the deadline.
      if (postChecks !== null && ++postChecks === 2) checked.resolve();
      return time;
    },
    hash: async () => { hashes++; return 'digest'; },
    pool: { query: async () => { writes++; return { rows: [{ id: 1, display_name: 'Test' }] }; } },
  });
  postChecks = 0;
  const stream = new (require('node:stream').PassThrough)();
  const response = post(stream);
  stream.write('{');
  await checked.promise;
  time = 900000;
  stream.end(JSON.stringify(data).slice(1));
  const result = await response;
  assert.equal(result.status, 403);
  assert.deepEqual(await result.json(), { error: 'Reload the registration page and try again.' });
  assert.equal(cookieFrom(result), null);
  assert.equal(hashes, 0);
  assert.equal(writes, 0);
});

test('AC-86 AC-87 register restores a missing Google start token without extending password CSRF', async t => {
  const store = require('express-session').MemoryStore.prototype;
  const save = store.set;
  // Simulate an existing anonymous session issued before Google was enabled.
  const legacy = t.mock.method(store, 'set', function (id, session, callback) {
    return save.call(this, id, { ...session, googleStartCsrf: undefined }, callback);
  });
  let time = 0;
  const google = { origin: 'https://example.org', start: async () => 'https://example.org/fake' };
  const { get, cookie, token } = await fixture(t, { google, now: () => time });
  legacy.mock.restore();
  const page = async () => (await get('/register', { cookie })).text();
  const googleToken = html => html.match(/name="google-start-csrf" content="([^"]+)"/)[1];
  time = 1000;
  const restored = await page();
  const start = googleToken(restored);
  assert.match(start, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(start, token);
  assert.ok(restored.includes(token));
  assert.equal(googleToken(await page()), start);
  time = 900000;
  const renewed = await page();
  assert.ok(!renewed.includes(token));
  assert.notEqual(googleToken(renewed), start);
});
