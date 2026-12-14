// Entry point: npm start
const { createPool } = require('./db');
const { createApp } = require('./app');
const { createModelClient } = require('./services/suggest');

const port = Number(process.env.PORT) || 3000;
const pool = createPool();
// null when the key or the model name is not set: the app then runs with the fallback for every suggestion.
const app = createApp({ pool, sessionSecret: process.env.SESSION_SECRET, suggestClient: createModelClient(process.env) });

app.listen(port, () => console.log(`Study Groups listening on http://localhost:${port}`));
