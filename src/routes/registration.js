const express = require('express');
const { randomBytes } = require('node:crypto');
const { promisify } = require('node:util');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { register, RegistrationError } = require('../services/registration');
const { establishSession } = require('./auth');
const { bucket, windowMs } = require('./registrationLimit');
const { reportFailure } = require('../diagnostics');

const page = readFileSync(join(__dirname, '../../views/register.html'), 'utf8');
const malformed = 'Send exactly the four registration fields.';
const { jsonReader, validToken, clientKey } = require('./registrationRequest');
const readJson = jsonReader(malformed);

function createRegistrationRouter({ users, hash, now, production, google, flows }) {
  const router = express.Router();
  const gets = bucket(30);
  const posts = bucket(5);
  const expired = session => !(session.registrationExpires > now());
  const refuseCsrf = res => res.status(403).json({ error: 'Reload the registration page and try again.' });

  function guard(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const isPost = req.method === 'POST';
    const staleSignup = !isPost && req.session.googleSignup && !flows.current(req);
    if (req.session.userId || (req.session.oauth && !staleSignup)) {
      if (!isPost) return res.redirect(302, req.session.userId ? '/groups' : '/login');
      return res.status(409).json({ error: 'Finish your current sign-in or sign out before registering.' });
    }
    // Direct local traffic has no trusted forwarding hop.
    const key = clientKey(req, production);
    const wait = (isPost ? posts : gets)(key, now());
    if (wait) {
      const error = 'Too many attempts. Try again later.';
      res.status(429).set('Retry-After', String(wait));
      if (isPost) return res.json({ error });
      return res.send('<!doctype html><html lang="en"><title>Create account · CoLearn</title><main><h1>' +
        error + '</h1><p>Try again in ' + wait + ' seconds.</p><a href="/login">Sign in</a></main></html>');
    }
    next();
  }

  router.get('/register', guard, (req, res) => flows.exclusive(req, () => res.redirect(302, '/login'), async () => {
    if (req.session.oauth) {
      if (flows.current(req)) return res.redirect(302, '/login');
      await promisify(req.session.regenerate).call(req.session);
    }
    const renew = !req.session.registrationCsrf || expired(req.session);
    const issueGoogleToken = google && (renew || !req.session.googleStartCsrf);
    if (renew) {
      req.session.registrationCsrf = randomBytes(32).toString('base64url');
      req.session.registrationExpires = now() + windowMs;
    }
    if (issueGoogleToken) req.session.googleStartCsrf = randomBytes(32).toString('base64url');
    if (renew || issueGoogleToken) {
      await promisify(req.session.save).call(req.session);
    }
    res.set({ 'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'same-origin' });
    res.send(page.replace('{{registrationCsrf}}', req.session.registrationCsrf)
      .replace('<!-- google-token -->', google ? `<meta name="google-start-csrf" content="${req.session.googleStartCsrf}">` : '')
      .replace('<!-- google-button -->', google ? '<button id="google-start" class="button button--secondary" type="button">Create account with Google</button>' : ''));
  }));

  function csrf(req, res, next) {
    if (expired(req.session) || !validToken(req, req.session.registrationCsrf)) {
      return refuseCsrf(res);
    }
    next();
  }

  router.post('/api/register', guard, csrf, readJson, (req, res) => flows.exclusive(req,
    () => res.status(409).json({ error: 'Finish your current sign-in or sign out before registering.' }), async () => {
      // Reading the request body and checking the stored session can outlast the token.
      if (expired(req.session)) return refuseCsrf(res);
      let user;
      try {
        user = await register(req.body, { users, hash });
      } catch (error) {
        if (!(error instanceof RegistrationError)) throw error;
        return res.status(error.code === 'duplicate' ? 409 : 400).json({ error: error.message, field: error.field });
      }
      try {
        await establishSession(req, user);
      } catch (error) {
        reportFailure('Registration session failed', error);
        return res.status(500).json({ error: 'Account created. Please sign in.' });
      }
      res.status(201).json({ user });
    }));
  return router;
}

module.exports = { createRegistrationRouter };
