// HTTP for study groups: the protected page and the list API.
const path = require('node:path');
const express = require('express');
const { requirePageAuth, requireApiAuth } = require('./requireAuth');
const { listActiveGroups } = require('../services/groups');

const VIEWS = path.join(__dirname, '..', '..', 'views');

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

  return router;
}

module.exports = { createGroupsRouter };
