// Starts an app on a free port and gives a small fetch wrapper that never follows redirects.
const { createApp } = require('../../src/app');

async function startApp(pool) {
  const app = createApp({ pool, sessionSecret: 'test-only-secret' });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const request = (path, { method = 'GET', body, cookie } = {}) => fetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const close = () => new Promise((resolve) => server.close(resolve));
  return { base, request, close };
}

// "sid=abc; Path=/; HttpOnly" -> "sid=abc"
function cookieFrom(res) {
  const header = res.headers.get('set-cookie');
  return header ? header.split(';')[0] : null;
}

module.exports = { startApp, cookieFrom };
