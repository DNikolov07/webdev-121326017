const { databaseAvailable } = require('../services/health');

function healthHandler(check) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (await databaseAvailable(check)) {
      return res.json({ status: 'ok', db: 'ok' });
    }
    return res.status(503).json({ status: 'error', db: 'down' });
  };
}

module.exports = { healthHandler };
