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
const { createAuthFlows } = require('./routes/authFlows');
const { createGoogleRouter } = require('./routes/google');
const { createRegistrationRouter } = require('./routes/registration');
const { createAuthRouter } = require('./routes/auth');
const { createGroupsRouter } = require('./routes/groups');
const { createSessions } = require('./data/sessions');
const { createSessionsRouter } = require('./routes/sessions');

// suggestClient is the model client for suggested plans. It is passed in, never read from the environment here,
// so tests build an app without one and can never call the model.
function createApp({ pool, sessionSecret, compare = bcrypt.compare, hash = bcrypt.hash, suggestClient = null, google = null, production = false, now = Date.now }) {
  if (!sessionSecret?.trim()) throw new Error('SESSION_SECRET is not set.');

  const app = express();
  app.set('trust proxy', 1); // codespaces and Render sit behind a proxy that terminates https

  app.get('/health', healthHandler(createHealthCheck(pool)));

  if (production) {
    app.use((req, res, next) => req.secure ? next() : res.sendStatus(403));
  }

  app.use(session({
    name: 'sid',
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false, // registration and OAuth also establish anonymous sessions
    cookie: { httpOnly: true, sameSite: 'lax', secure: production ? true : 'auto', maxAge: 1000 * 60 * 60 * 8 },
  }));

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: false }));

  app.get('/', (req, res) => res.redirect(302, '/groups'));
  const users = createUsers(pool);
  const flows = createAuthFlows(now);
  app.use(createAuthRouter({ users, compare, google, flows }));
  app.use(createRegistrationRouter({ users, hash, now, production, google, flows }));
  if (google) app.use('/auth/google', createGoogleRouter({ users, compare, google, now, production, flows }));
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
