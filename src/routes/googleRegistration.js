const express = require('express');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { createGoogleUser, registrationName } = require('../services/google');
const { RegistrationError } = require('../services/registration');
const { establishSession } = require('./auth');
const { bucket } = require('./registrationLimit');
const { clientKey, validToken, jsonReader } = require('./registrationRequest');

const page = readFileSync(join(__dirname, '../../views/google-register.html'), 'utf8');
const malformed = 'Invalid Google registration request.';
const readJson = jsonReader(malformed);
const conflict = res => res.status(409).json({ error: 'Finish your current sign-in or sign out before registering.' });
const expired = res => res.status(410).json({ error: 'This Google registration has expired. Start again.' });
const forbidden = res => res.status(403).json({ error: 'Reload the page and try again.' });

function googleRegistration({ users, google, now, production, flows, begin }) {
  const router = express.Router();
  const starts = bucket(5);
  const submissions = bucket(5);

  router.get('/confirm', (req, res) => {
    if (req.session.userId) return res.redirect('/groups');
    const proof = flows.current(req, 'register-name');
    if (!proof) return res.redirect(303, '/login?google=failed');
    res.set('Referrer-Policy', 'same-origin');
    res.send(page.replace('{{csrf}}', proof.csrf));
  });

  function guard(action) {
    return (req, res, next) => {
      const start = action === 'start';
      if (req.session.userId || (start && req.session.oauth)) return conflict(res);
      if (action !== 'cancel') {
        const wait = (start ? starts : submissions)(clientKey(req, production), now());
        if (wait) return res.set('Retry-After', String(wait)).status(429).json({ error: 'Too many attempts. Try again later.' });
      }
      const proof = flows.current(req, 'register-name');
      if (!start && !proof) return expired(res);
      const token = start ? req.session.googleStartCsrf : proof.csrf;
      if (req.get('origin') !== google.origin || !validToken(req, token) ||
          (start && !(req.session.registrationExpires > now()))) return forbidden(res);
      res.locals.proof = proof;
      next();
    };
  }

  function body(req, res, next) {
    if (Object.keys(req.query).length || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: malformed });
    }
    next();
  }

  router.post('/start', guard('start'), readJson, body, (req, res) =>
    flows.exclusive(req, () => conflict(res), async () => {
      if (Object.keys(req.body).length) return res.status(400).json({ error: malformed });
      if (!(req.session.registrationExpires > now())) return forbidden(res);
      const authorizationUrl = await begin(req, 'register');
      res.json({ authorizationUrl });
    }));

  function finish(action) {
    return (req, res) => flows.exclusive(req, () => expired(res), async () => {
      const cancel = action === 'cancel';
      if (Object.keys(req.body).length !== (cancel ? 0 : 1) || (!cancel && !Object.hasOwn(req.body, 'displayName'))) {
        return res.status(400).json({ error: malformed });
      }
      const proof = res.locals.proof;
      if (flows.current(req) !== proof) return expired(res);
      const displayName = cancel ? null : registrationName(req.body.displayName);
      if (!flows.consume(req, proof)) return expired(res);
      if (cancel) {
        const { path, domain, secure, httpOnly, sameSite } = req.session.cookie;
        await promisify(req.session.destroy).call(req.session);
        res.clearCookie('sid', { path, domain, secure, httpOnly, sameSite });
        return res.status(204).end();
      }
      const user = await createGoogleUser(proof.signup, displayName, users);
      try {
        await establishSession(req, user);
      } catch {
        return res.status(500).json({ error: 'Account created. Please sign in with Google.' });
      }
      res.status(201).json({ user });
    });
  }

  for (const action of ['confirm', 'cancel']) {
    router.post('/' + action, guard(action), readJson, body, finish(action));
  }
  router.use((error, _req, res, _next) => {
    if (error instanceof RegistrationError) {
      return res.status(error.code === 'duplicate' ? 409 : 400).json({ error: error.message, field: error.field });
    }
    res.status(500).json({ error: 'Could not complete Google registration. Try signing in before starting again.' });
  });
  return router;
}

module.exports = { googleRegistration };
