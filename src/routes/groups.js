// HTTP for study groups: the protected page, listings and membership changes.
const { renderPage } = require('./renderPage');
const express = require('express');
const { requirePageAuth, requireApiAuth } = require('./requireAuth');
const {
  listGroupMembers, MembersError, closeGroup, CloseGroupError, createGroup, CreateGroupError, editGroup, EditGroupError, listGroupsForViewer,
  joinGroup, JoinError, leaveGroup, LeaveError,
} = require('../services/groups');

// How each refusal from the service is told over HTTP.
const EDIT_STATUS = { not_found: 404, forbidden: 403, capacity: 409 };
const JOIN_STATUS = { not_found: 404, already_member: 409, full: 409 };
const LEAVE_STATUS = { not_found: 404, owner: 403, not_member: 409 };

function createGroupsRouter({ groups }) {
  const router = express.Router();

  router.get('/groups', requirePageAuth, renderPage('groups.html'));

  function requireGroupForm(req, res, next) {
    const editing = req.method === 'PUT';
    const token = editing ? req.session.editGroupCsrf : req.session.createGroupCsrf;
    if (!token || req.get('X-CSRF-Token') !== token) {
      return res.status(403).json({ error: editing
        ? 'Reload the page before editing a group.' : 'Reload the page before creating a group.' });
    }
    if (!req.is('application/json')) return res.status(415).json({ error: 'Send the group as JSON.' });
    next();
  }

  router.post('/api/groups', requireApiAuth, requireGroupForm, express.json({ limit: '8kb' }), async (req, res, next) => {
    try {
      const result = await createGroup({ groups }, req.session.userId, req.body);
      res.location('/api/groups/' + result.group.id).status(201).json(result);
    } catch (err) {
      if (err instanceof CreateGroupError) return res.status(400).json({ error: err.message, field: err.field });
      next(err);
    }
  });

  router.put('/api/groups/:id', requireApiAuth, requireGroupForm, express.json({ limit: '8kb' }), async (req, res, next) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: 'Group not found' });
    try {
      res.json(await editGroup({ groups }, {
        groupId: Number(req.params.id), userId: req.session.userId,
      }, req.body));
    } catch (err) {
      if (err instanceof CreateGroupError) return res.status(400).json({ error: err.message, field: err.field });
      if (err instanceof EditGroupError) {
        return res.status(EDIT_STATUS[err.code]).json({ error: err.message, field: err.field, minimum: err.minimum });
      }
      next(err);
    }
  });

  router.get('/api/groups', requireApiAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store').vary('X-Include-Editable-Groups');
      res.json(await listGroupsForViewer({ groups }, {
        includeEditable: req.get('X-Include-Editable-Groups') === '1',
        courseCode: req.query.courseCode,
        userId: req.session.userId,
      }));
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/groups/:id/members', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }, requireApiAuth, async (req, res, next) => {
    try {
      res.json(await listGroupMembers({ groups }, {
        groupId: /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN,
        userId: req.session.userId,
      }));
    } catch (err) {
      if (err instanceof MembersError) {
        return res.status(err.code === 'not_found' ? 404 : 403).json({ error: err.message });
      }
      next(err);
    }
  });

  // The student is always the signed-in user from the session, never someone named in the request.
  router.post('/api/groups/:id/close', requireApiAuth, async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const token = req.session.closeGroupCsrf;
    if (!token || req.get('X-CSRF-Token') !== token) {
      return res.status(403).json({ error: 'Reload the page before closing this group.' });
    }
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: 'Group not found' });
    try {
      res.json(await closeGroup({ groups }, { userId: req.session.userId, groupId: Number(req.params.id) }));
    } catch (err) {
      if (err instanceof CloseGroupError) {
        return res.status(err.code === 'not_found' ? 404 : 403).json({ error: err.message });
      }
      next(err);
    }
  });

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

  router.delete('/api/groups/:id/membership', requireApiAuth, async (req, res, next) => {
    if (!/^\d+$/.test(req.params.id)) {
      return res.status(LEAVE_STATUS.not_found).json({ error: new LeaveError('not_found').message });
    }
    try {
      const result = await leaveGroup({ groups }, { userId: req.session.userId, groupId: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      if (err instanceof LeaveError) return res.status(LEAVE_STATUS[err.code]).json({ error: err.message });
      return next(err);
    }
  });

  return router;
}

module.exports = { createGroupsRouter };
