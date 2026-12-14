const assert = require('node:assert/strict');
const { createApp } = require('../../src/app');
const { cookieFrom } = require('./http');
const claims = { sub:'Subject-A', email:'Student@Example.org', email_verified:true };
const root = '/auth/google/register/';
const location = response => response.headers.get('location');
const name = { displayName:' <Sam> ' };

async function fixture(t, options = {}) {
  let time = 0;
  let origin;
  const google = {
    get origin() { return origin; },
    start: async ({ state }) => origin + '/fake?state=' + state,
    exchange: async () => claims,
  };
  const server = createApp({ sessionSecret:'test only', google, now:() => time,
    pool:{ query: async () => ({rows:[]}) }, ...options }).listen(0,'127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const get = (path, cookie='', body, headers={}) => fetch(origin + path, {
    redirect:'manual', headers:{ cookie, origin, ...headers }, method:body === undefined ? 'GET' : 'POST',
    body, duplex:'half',
  });
  const post = (action, {cookie,token}, data={}, headers={}) =>
    get(root + action, cookie, typeof data === 'string' || data?.pipe ? data : JSON.stringify(data),
      { 'content-type':'application/json', 'x-csrf-token':token, ...headers });
  async function page() {
    const response = await get('/register');
    const html = await response.text();
    assert.match(html, /Create account with Google/);
    const token = html.match(/name="google-start-csrf" content="([^"]+)"/)[1];
    const passwordToken = html.match(/name="registration-csrf" content="([^"]+)"/)[1];
    assert.notEqual(token, passwordToken);
    return { cookie: cookieFrom(response), token, passwordToken };
  }
  async function start() {
    const source = await page();
    const response = await post('start', source);
    assert.equal(response.status, 200);
    const cookie = cookieFrom(response);
    assert.notEqual(cookie, source.cookie);
    const state = new URL((await response.json()).authorizationUrl).searchParams.get('state');
    return { cookie, path:'/auth/google/callback?code=ok&state=' + state };
  }
  async function pending() {
    const { cookie, path } = await start();
    assert.equal(location(await get(path, cookie)), root + 'confirm');
    const response = await get(root + 'confirm', cookie);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    assert.doesNotMatch(html, /Student@|Subject-A/);
    return { cookie, token:html.match(/name="google-confirm-csrf" content="([^"]+)"/)[1] };
  }
  return { google, get, post, page, start, pending, expire: () => { time += 300001; } };
}
module.exports = { fixture, claims, root, location, name };
