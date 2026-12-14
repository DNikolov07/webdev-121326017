// HTTP for signing in and out: reads the request, calls the service, turns the result into a status code.
const { randomBytes } = require('node:crypto');
const { requirePageAuth } = require('./requireAuth');
const { readFileSync } = require('node:fs');
const { promisify } = require('node:util');
const path = require('node:path');
const express = require('express');
const { signIn, AuthError } = require('../services/auth');

const VIEWS = path.join(__dirname, '..', '..', 'views');

async function establishSession(req, user) {
  await promisify(req.session.regenerate).call(req.session);
  req.session.userId = user.id;
  req.session.displayName = user.displayName;
  // Generate once per authenticated session so all open tabs can submit their forms.
  req.session.closeGroupCsrf = randomBytes(32).toString('base64url');
  req.session.editGroupCsrf = randomBytes(32).toString('base64url');
  req.session.createGroupCsrf = randomBytes(32).toString('base64url');
  req.session.logoutCsrf = randomBytes(32).toString('base64url');
  try {
    await promisify(req.session.save).call(req.session);
  } catch (error) {
    req.session.destroy(() => {});
    throw error;
  }
}

function createAuthRouter({ users, compare, google, flows }) {
  const page = readFileSync(path.join(VIEWS, 'login.html'), 'utf8')
    .replace('<!-- google -->', google ? '<p><a class="button" href="/auth/google">Sign in with Google</a></p>' : '');
  const router = express.Router();

  router.get('/login', (req, res) => {
    if (req.session?.userId) return res.redirect(302, '/groups');
    return res.set('Cache-Control', 'no-store').send(page.replace('<!-- pending -->', req.session.oauth
      ? '<p>Finish signing in with Google or wait up to ten minutes before creating an account.</p>' : ''));
  });

  router.post('/api/login', express.json(), async (req, res, next) => {
    try {
      const user = await signIn({ email: req.body?.email, password: req.body?.password }, { users, compare });
      return await flows.exclusive(req, () => res.status(409).json({ error: 'Sign-in already changed. Reload the page.' }), async () => {
        flows.discard(req);
        await establishSession(req, user);
        return res.json({ user: { id: user.id, displayName: user.displayName } });
      });
    } catch (err) {
      if (err instanceof AuthError) return res.status(401).json({ error: err.message });
      return next(err);
    }
  });

  router.post('/logout', requirePageAuth, express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
    if (!req.session.logoutCsrf || req.body?.csrf !== req.session.logoutCsrf) {
      return res.status(403).send('Invalid sign-out request. Reload the page and try again.');
    }
    const { path, domain, secure, httpOnly, sameSite } = req.session.cookie;
    await promisify(req.session.destroy).call(req.session);
    res.clearCookie('sid', { path, domain, secure, httpOnly, sameSite });
    return res.redirect(303, '/login');
  });

  return router;
}

module.exports = { createAuthRouter, establishSession };
