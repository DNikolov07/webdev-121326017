const express = require('express');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { identify, confirm } = require('../services/google');
const { establishSession } = require('./auth');

const random = () => randomBytes(32).toString('base64url');
const lifetime = 5 * 60 * 1000;

function createGoogleRouter({ users, compare, google, now }) {
  const router = express.Router();
  const page = readFileSync(join(__dirname, '../../views/google-link.html'), 'utf8');
  // MemoryStore returns independent session copies. Consume synchronously before
  // any await so simultaneous requests cannot both use the same proof.
  const flows = new Map();
  function put(req, data) {
    const key = req.session.oauth;
    const flow = { ...data, expires: now() + lifetime };
    flows.set(key, flow);
    setTimeout(() => {
      if (flows.get(key) === flow) flows.delete(key);
    }, lifetime).unref();
  }

  function current(req, consume) {
    const key = req.session.oauth;
    const flow = flows.get(key);
    if (consume) flows.delete(key);
    if (!flow || now() >= flow.expires) throw new Error('Expired');
    return flow;
  }

  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "frame-ancestors 'none'; form-action 'self'; base-uri 'none'" });
    if (req.session.userId) return res.redirect('/groups');
    next();
  });

  router.get('/', async (req, res) => {
    const attempt = { state: random(), nonce: random(), verifier: random() };
    const url = await google.start(attempt);
    await promisify(req.session.regenerate).call(req.session);
    req.session.oauth = random();
    req.session.cookie.maxAge = lifetime * 2;
    await promisify(req.session.save).call(req.session);
    put(req, { attempt });
    res.redirect(url);
  });

  router.get('/callback', async (req, res) => {
    const { state, code, error } = req.query;
    const { attempt } = current(req, false);
    if (!attempt || state !== attempt.state) throw new Error('Invalid state');
    current(req, true);
    if (error !== undefined || typeof code !== 'string' || !code) throw new Error('Denied');
    const claims = await google.exchange(code, attempt);
    const { user, pending } = await identify(claims, users);
    if (pending) {
      put(req, { pending, csrf: random() });
      return res.redirect('/auth/google/link');
    }
    await establishSession(req, user);
    res.redirect('/groups');
  });

  router.get('/link', (req, res) => {
    const { csrf } = current(req, false);
    if (!csrf) throw new Error('No pending link');
    // Keep Origin on the same-origin form POST. The callback itself remains no-referrer.
    res.set('Referrer-Policy', 'same-origin');
    res.send(page.replace('{{csrf}}', csrf));
  });

  router.post('/link', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
    const { pending, csrf } = current(req, true);
    if (!pending || req.get('origin') !== google.origin || req.body?.csrf !== csrf) throw new Error('Invalid request');
    const user = await confirm(pending, req.body.password, users, compare);
    await establishSession(req, user);
    res.redirect(303, '/groups');
  });

  // Never send provider diagnostics or callback parameters to logs or the browser.
  router.use((_error, _req, res, _next) => res.redirect(303, '/login?google=failed'));
  return router;
}

module.exports = { createGoogleRouter };
