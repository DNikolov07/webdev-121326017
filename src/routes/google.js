const express = require('express');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { identify, confirm } = require('../services/google');
const { establishSession } = require('./auth');
const { lifetime } = require('./authFlows');
const { googleRegistration } = require('./googleRegistration');

const random = () => randomBytes(32).toString('base64url');
const failed = res => res.redirect(303, '/login?google=failed');

function createGoogleRouter({ users, compare, google, now, production, flows }) {
  const router = express.Router();
  const page = readFileSync(join(__dirname, '../../views/google-link.html'), 'utf8');

  async function begin(req, intent) {
    const attempt = { state: random(), nonce: random(), verifier: random() };
    const url = await google.start(attempt);
    flows.discard(req);
    await promisify(req.session.regenerate).call(req.session);
    req.session.oauth = random();
    req.session.googleSignup = intent === 'register';
    req.session.cookie.maxAge = lifetime * 2;
    await promisify(req.session.save).call(req.session);
    flows.put(req, { stage: 'attempt', intent, attempt });
    return url;
  }

  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "frame-ancestors 'none'; form-action 'self'; base-uri 'none'" });
    next();
  });
  router.use('/register', googleRegistration({ users, google, now, production, flows, begin }));

  router.use((req, res, next) => {
    if (req.session.userId) return res.redirect('/groups');
    next();
  });

  router.get('/', (req, res) => flows.exclusive(req, () => failed(res), async () => {
    res.redirect(await begin(req, 'login'));
  }));

  router.get('/callback', async (req, res) => {
    const { state, code, error } = req.query;
    const proof = flows.current(req, 'attempt');
    if (!proof || state !== proof.attempt.state) return failed(res);
    // Mark consumed before exchange. A newer login can supersede this request
    // while the provider or database is slow, without reviving an old proof.
    proof.stage = 'exchanging';
    try {
      if (error !== undefined || typeof code !== 'string' || !code) return failed(res);
      const claims = await google.exchange(code, proof.attempt);
      if (flows.current(req) !== proof) return failed(res);
      const { user, pending, signup } = await identify(claims, users, proof.intent);
      return await flows.exclusive(req, () => failed(res), async () => {
        if (!flows.consume(req, proof)) return failed(res);
        if (signup) {
          flows.put(req, { stage: 'register-name', signup, csrf: random() });
          return res.redirect('/auth/google/register/confirm');
        }
        if (pending) {
          flows.put(req, { stage: 'link', pending, csrf: random() });
          return res.redirect('/auth/google/link');
        }
        await establishSession(req, user);
        res.redirect('/groups');
      });
    } finally {
      if (flows.current(req) === proof) flows.discard(req);
    }
  });

  router.get('/link', (req, res) => {
    const proof = flows.current(req, 'link');
    if (!proof) return failed(res);
    res.set('Referrer-Policy', 'same-origin');
    res.send(page.replace('{{csrf}}', proof.csrf));
  });

  router.post('/link', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) =>
    flows.exclusive(req, () => failed(res), async () => {
      const proof = flows.current(req, 'link');
      if (!flows.consume(req, proof) || req.get('origin') !== google.origin ||
          req.body?.csrf !== proof.csrf) return failed(res);
      const user = await confirm(proof.pending, req.body.password, users, compare);
      await establishSession(req, user);
      res.redirect(303, '/groups');
    }));

  router.use((_error, _req, res, _next) => failed(res));
  return router;
}

module.exports = { createGoogleRouter };
