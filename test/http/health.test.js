const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../../src/app');

async function fixture(t, query) {
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  const app = createApp({ pool: { query }, sessionSecret: 'test only' });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const request = (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
  return { request, logs };
}

test('public health check uses a bounded query without creating a session', async t => {
  const query = t.mock.fn(async () => ({ rows: [{}] }));
  const { request } = await fixture(t, query);
  const response = await request('/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', db: 'ok' });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(query.mock.callCount(), 1);
  assert.equal(query.mock.calls[0].arguments[0].query_timeout, 1500);
});

test('database outage returns 503, logs only a known code and allows recovery', async t => {
  let down = true;
  const { request, logs } = await fixture(t, async () => {
    if (down) throw Object.assign(new Error('private detail'), { code: 'ECONNREFUSED' });
  });
  const response = await request('/health');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'error', db: 'down' });
  assert.deepEqual(logs, [['Database health check failed', 'ECONNREFUSED']]);
  down = false;
  assert.equal((await request('/health')).status, 200);
});

test('unknown pages and API paths return a readable 404', async t => {
  const { request } = await fixture(t, assert.fail);
  for (const path of ['/missing', '/api/missing']) {
    const response = await request(path);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Not found.' });
  }
});

test('malformed input returns 400 without logging the body', async t => {
  const { request, logs } = await fixture(t, assert.fail);
  const response = await request('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"private"',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'That request could not be read.' });
  assert.deepEqual(logs, []);
});

test('unexpected errors expose no request or driver credentials in responses or logs', async t => {
  const { request, logs } = await fixture(t, async () => {
    throw Object.assign(new Error('private driver detail'), { code: 'private code' });
  });
  const response = await request('/api/login?token=private', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer private' },
    body: JSON.stringify({ email: 'test@example.invalid', password: 'private' }),
  });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'Something went wrong on our side. Please try again.' });
  assert.deepEqual(logs, [['HTTP 500 POST /api/login', 'unclassified error']]);
});
