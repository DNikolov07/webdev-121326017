// HTTP for signing in: reads the request, calls the service, turns the result into a status code.
const path = require('node:path');
const express = require('express');
const { signIn, AuthError } = require('../services/auth');

const VIEWS = path.join(__dirname, '..', '..', 'views');

function createAuthRouter({ users, compare }) {
  const router = express.Router();

  router.get('/login', (req, res) => {
    if (req.session?.userId) return res.redirect(302, '/groups');
    return res.sendFile(path.join(VIEWS, 'login.html'));
  });

  router.post('/api/login', express.json(), async (req, res, next) => {
    try {
      const user = await signIn({ email: req.body?.email, password: req.body?.password }, { users, compare });
      // A fresh session id on sign-in, so an id planted before sign-in is worthless after it.
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.userId = user.id;
        req.session.displayName = user.displayName;
        return res.json({ user: { id: user.id, displayName: user.displayName } });
      });
    } catch (err) {
      if (err instanceof AuthError) return res.status(401).json({ error: err.message });
      return next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter };
