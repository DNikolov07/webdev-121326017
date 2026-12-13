// Entry point: npm start
const { createPool } = require('./db');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const pool = createPool();
const app = createApp({ pool, sessionSecret: process.env.SESSION_SECRET });

app.listen(port, () => console.log(`Study Groups listening on http://localhost:${port}`));
