const { reportFailure } = require('../diagnostics');

async function databaseAvailable(check) {
  try {
    await check();
    return true;
  } catch (error) {
    reportFailure('Database health check failed', error);
    return false;
  }
}

module.exports = { databaseAvailable };
