// pg bounds checkout via connectionTimeoutMillis. Pool.query automatically
// releases on success and discards the client on error (including read timeout).
function createHealthCheck(pool) {
  return () => pool.query({ text: 'SELECT 1', query_timeout: 1500 });
}

module.exports = { createHealthCheck };
