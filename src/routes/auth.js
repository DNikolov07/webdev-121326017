// HTTP for signing in: reads the request, calls the service, turns the result into a status code.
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
  try {
    await promisify(req.session.save).call(req.session);
  } catch (error) {
    req.session.destroy(() => {});
    throw error;
  }
}

function createAuthRouter({ users, compare, google }) {
  const page = readFileSync(path.join(VIEWS, 'login.html'), 'utf8')
    .replace('<!-- google -->', google ? '<p><a class="button" href="/auth/google">Sign in with Google</a></p>' : '');
  const router = express.Router();

  router.get('/login', (req, res) => {
    if (req.session?.userId) return res.redirect(302, '/groups');
    return res.set('Cache-Control', 'no-store').send(page);
  });

  router.post('/api/login', express.json(), async (req, res, next) => {
    try {
      const user = await signIn({ email: req.body?.email, password: req.body?.password }, { users, compare });
      await establishSession(req, user);
      return res.json({ user: { id: user.id, displayName: user.displayName } });
    } catch (err) {
      if (err instanceof AuthError) return res.status(401).json({ error: err.message });
      return next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter, establishSession };
