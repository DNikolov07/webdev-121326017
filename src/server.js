// Entry point: npm start
const { reportFailure } = require('./diagnostics');
const { createPool } = require('./db');
const { createApp } = require('./app');
const { createModelClient } = require('./services/suggest');

const { createGoogleClient } = require('./googleClient');
const production = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
const google = createGoogleClient(process.env, production);
const port = Number(process.env.PORT) || 3000;
// Bound connection attempts and queue waits in the HTTP server only.
const pool = createPool(process.env.DATABASE_URL, 3000);
pool.on('error', error => reportFailure('Idle database connection failed', error));
// null when the key or the model name is not set: the app then runs with the fallback for every suggestion.
const app = createApp({ pool, google, production, sessionSecret: process.env.SESSION_SECRET, suggestClient: createModelClient(process.env) });

app.listen(port, () => console.log(`Study Groups listening on http://localhost:${port}`));
