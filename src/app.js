// Builds the Express app. Everything it needs is passed in, so tests can build one against a test database.
const { reportFailure } = require('./diagnostics');
const { createHealthCheck } = require('./data/health');
const { healthHandler } = require('./routes/health');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const { createUsers } = require('./data/users');
const { createGroups } = require('./data/groups');
const { createAuthRouter } = require('./routes/auth');
const { createGroupsRouter } = require('./routes/groups');
const { createSessions } = require('./data/sessions');
const { createSessionsRouter } = require('./routes/sessions');

// suggestClient is the model client for suggested plans. It is passed in, never read from the environment here,
// so tests build an app without one and can never call the model.
function createApp({ pool, sessionSecret, compare = bcrypt.compare, suggestClient = null }) {
  if (!sessionSecret?.trim()) throw new Error('SESSION_SECRET is not set.');

  const app = express();
  app.set('trust proxy', 1); // codespaces and Render sit behind a proxy that terminates https

  app.get('/health', healthHandler(createHealthCheck(pool)));

  app.use(session({
    name: 'sid',
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false, // no cookie until someone has actually signed in (AC-13)
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 1000 * 60 * 60 * 8 },
  }));

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: false }));

  app.get('/', (req, res) => res.redirect(302, '/groups'));
  app.use(createAuthRouter({ users: createUsers(pool), compare }));
  const groups = createGroups(pool);
  app.use(createGroupsRouter({ groups }));
  app.use(createSessionsRouter({ groups, sessions: createSessions(pool), suggestClient }));

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) {
      // Express route templates are fixed by the app. Never log the incoming URL.
      reportFailure(`HTTP 500 ${req.method} ${req.route?.path || 'middleware'}`, err);
    }
    if (res.headersSent) return res.destroy();
    const message = status === 500 ? 'Something went wrong on our side. Please try again.' : 'That request could not be read.';
    res.status(status).json({ error: message });
  });

  return app;
}

module.exports = { createApp };
