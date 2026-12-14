// HTTP for one group and its study sessions: the group page, its API, scheduling and removing.
// Holds no rule: reads the request, calls the service, turns the result into a status code.
const path = require('node:path');
const express = require('express');
const { requirePageAuth, requireApiAuth } = require('./requireAuth');
const {
  scheduleSession, deleteSession, listGroupSessions, SessionError,
} = require('../services/sessions');
const { suggestPlan } = require('../services/suggest');

const VIEWS = path.join(__dirname, '..', '..', 'views');

// How each refusal from the service is told over HTTP.
const SESSION_STATUS = { group_not_found: 404, session_not_found: 404, forbidden: 403, invalid: 400, duplicate: 409 };

// Digits only: Number() would also read "0x2" or "1e1" as an id.
const DIGITS = /^\d+$/;

function refuse(res, err) {
  return res.status(SESSION_STATUS[err.code]).json({ error: err.message });
}

// Runs a handler; a refusal from the rules becomes its status code, anything else goes to the 500 handler.
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof SessionError) return refuse(res, err);
    return next(err);
  }
};

// suggestClient is the model client from createModelClient, or null: then every suggestion is the fallback.
function createSessionsRouter({ groups, sessions, suggestClient = null }) {
  const router = express.Router();
  const deps = { groups, sessions };

  router.get('/groups/:id', requirePageAuth, (req, res, next) => {
    if (!DIGITS.test(req.params.id)) return next();
    return res.sendFile(path.join(VIEWS, 'group.html'));
  });

  // The user is always the signed-in user from the session, never someone named in the request.
  router.get('/api/groups/:id', requireApiAuth, handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!DIGITS.test(req.params.id)) return refuse(res, new SessionError('group_not_found'));
    return res.json(await listGroupSessions(deps, { userId: req.session.userId, groupId: Number(req.params.id) }));
  }));

  // requireApiAuth first, so a visitor gets 401 before the body is even read.
  router.post('/api/groups/:id/sessions', requireApiAuth, express.json(), handle(async (req, res) => {
    if (!DIGITS.test(req.params.id)) return refuse(res, new SessionError('group_not_found'));
    const body = req.body ?? {};
    const result = await scheduleSession(deps, {
      userId: req.session.userId,
      groupId: Number(req.params.id),
      title: body.title,
      place: body.place,
      startsAt: body.startsAt,
      plan: body.plan,
    });
    return res.status(201).json(result);
  }));

  // A suggested plan for the owner's form. Always 200 when the rules allow it, with the fallback when the model
  // gives nothing usable. Gets no sessions store, so a suggestion cannot save anything.
  router.post('/api/groups/:id/sessions/suggest', requireApiAuth, express.json(), handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!DIGITS.test(req.params.id)) return refuse(res, new SessionError('group_not_found'));
    const body = req.body ?? {};
    const result = await suggestPlan({ groups, client: suggestClient }, {
      userId: req.session.userId,
      groupId: Number(req.params.id),
      title: body.title,
      notes: body.notes,
    });
    return res.json(result);
  }));

  router.delete('/api/sessions/:id', requireApiAuth, handle(async (req, res) => {
    if (!DIGITS.test(req.params.id)) return refuse(res, new SessionError('session_not_found'));
    await deleteSession(deps, { userId: req.session.userId, sessionId: Number(req.params.id) });
    return res.status(204).end();
  }));

  return router;
}

module.exports = { createSessionsRouter };
