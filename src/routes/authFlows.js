const { promisify } = require('node:util');
const lifetime = 300000;

// MemoryStore hands each request its own session copy. Keep the one-use proof
// and the right to replace a given session in one per-app coordinator.
function createAuthFlows(now) {
  const proofs = new Map();
  const busy = new Set();

  function put(req, data) {
    const key = req.session.oauth;
    const proof = { ...data, expires: now() + lifetime };
    proofs.set(key, proof);
    setTimeout(() => {
      if (proofs.get(key) === proof) proofs.delete(key);
    }, lifetime).unref();
    return proof;
  }

  function current(req, stage) {
    const proof = proofs.get(req.session.oauth);
    if (proof && now() < proof.expires && (!stage || proof.stage === stage)) return proof;
  }

  function discard(req) {
    proofs.delete(req.session.oauth);
  }

  function consume(req, proof) {
    if (!proof || current(req) !== proof) return false;
    discard(req);
    return true;
  }

  // Also reject a request which finished parsing after a previous rotation.
  async function exclusive(req, conflict, operation) {
    const id = req.sessionID;
    if (busy.has(id)) return conflict();
    busy.add(id);
    try {
      const session = req.session;
      if (session.oauth || session.registrationCsrf) {
        const saved = await promisify(req.sessionStore.get).call(req.sessionStore, id);
        if (!saved || saved.oauth !== session.oauth || saved.registrationCsrf !== session.registrationCsrf) {
          return conflict();
        }
      }
      return await operation();
    } finally {
      busy.delete(id);
    }
  }

  return { put, current, discard, consume, exclusive };
}

module.exports = { createAuthFlows, lifetime };
