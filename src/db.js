// The one place that opens a connection pool. The connection string comes from DATABASE_URL only.
const { Pool } = require('pg');

function createPool(connectionString = process.env.DATABASE_URL, connectionTimeoutMillis = 0) {
  if (!connectionString?.trim()) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  }
  return new Pool({ connectionString, connectionTimeoutMillis });
}

module.exports = { createPool };
