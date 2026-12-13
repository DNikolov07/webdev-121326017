// HTTP for study groups: the protected page, the list API and the join API.
const path = require('node:path');
const express = require('express');
const { requirePageAuth, requireApiAuth } = require('./requireAuth');
const { listActiveGroups, joinGroup, JoinError } = require('../services/groups');

const VIEWS = path.join(__dirname, '..', '..', 'views');

// How each refusal from the service is told over HTTP.
const JOIN_STATUS = { not_found: 404, already_member: 409, full: 409 };

function createGroupsRouter({ groups }) {
  const router = express.Router();

  router.get('/groups', requirePageAuth, (req, res) => {
    res.sendFile(path.join(VIEWS, 'groups.html'));
  });

  router.get('/api/groups', requireApiAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json({ groups: await listActiveGroups({ groups }) });
    } catch (err) {
      next(err);
    }
  });

  // The student is always the signed-in user from the session, never someone named in the request.
  router.post('/api/groups/:id/join', requireApiAuth, async (req, res, next) => {
    // Digits only: Number() would also read "0x2" or "1e1" as a group id.
    if (!/^\d+$/.test(req.params.id)) {
      return res.status(JOIN_STATUS.not_found).json({ error: new JoinError('not_found').message });
    }
    try {
      const result = await joinGroup({ groups }, { userId: req.session.userId, groupId: Number(req.params.id) });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof JoinError) return res.status(JOIN_STATUS[err.code]).json({ error: err.message });
      return next(err);
    }
  });

  return router;
}

module.exports = { createGroupsRouter };
