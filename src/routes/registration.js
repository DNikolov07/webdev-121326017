const express = require('express');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { register, RegistrationError } = require('../services/registration');
const { establishSession } = require('./auth');
const { address, bucket, windowMs } = require('./registrationLimit');
const { reportFailure } = require('../diagnostics');

const page = readFileSync(join(__dirname, '../../views/register.html'), 'utf8');
const malformed = 'Send exactly the four registration fields.';
const unsupported = 'Send uncompressed UTF-8 JSON.';
const parse = express.raw({ type: () => true, limit: 8192, inflate: false });

function readJson(req, res, next) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(req.get('content-type')) ||
      (req.get('content-encoding') || 'identity').toLowerCase() !== 'identity') {
    return res.status(415).json({ error: unsupported });
  }
  parse(req, res, error => {
    if (error?.status === 413) return res.status(413).json({ error: 'Registration request is too large.' });
    if (error) return res.status(400).json({ error: malformed });
    try {
      req.body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(req.body));
    } catch {
      return res.status(400).json({ error: malformed });
    }
    next();
  });
}

function createRegistrationRouter({ users, hash, now, production }) {
  const router = express.Router();
  const gets = bucket(30);
  const posts = bucket(5);

  function guard(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const isPost = req.method === 'POST';
    if (req.session.userId || req.session.oauth) {
      if (!isPost) return res.redirect(302, req.session.userId ? '/groups' : '/login');
      return res.status(409).json({ error: 'Finish your current sign-in or sign out before registering.' });
    }
    // Direct local traffic has no trusted forwarding hop.
    const key = address(production ? req.ip : req.socket.remoteAddress);
    const wait = (isPost ? posts : gets)(key, now());
    if (wait) {
      const error = 'Too many attempts. Try again later.';
      res.status(429).set('Retry-After', String(wait));
      if (isPost) return res.json({ error });
      return res.send('<!doctype html><html lang="en"><title>Create account · CoLearn</title><main><h1>' +
        error + '</h1><p>Try again in ' + wait + ' seconds.</p><a href="/login">Sign in</a></main></html>');
    }
    next();
  }

  router.get('/register', guard, async (req, res) => {
    if (!req.session.registrationCsrf || req.session.registrationExpires <= now()) {
      req.session.registrationCsrf = randomBytes(32).toString('base64url');
      req.session.registrationExpires = now() + windowMs;
      await promisify(req.session.save).call(req.session);
    }
    res.set({ 'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer' });
    res.send(page.replace('{{registrationCsrf}}', req.session.registrationCsrf));
  });

  function csrf(req, res, next) {
    const site = req.get('sec-fetch-site');
    const supplied = Buffer.from(req.get('x-csrf-token') || '');
    const expected = Buffer.from(req.session.registrationCsrf || '');
    if ((site !== undefined && site !== 'same-origin') || !(req.session.registrationExpires > now()) ||
        !expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return res.status(403).json({ error: 'Reload the registration page and try again.' });
    }
    next();
  }

  router.post('/api/register', guard, csrf, readJson, async (req, res) => {
    let user;
    try {
      user = await register(req.body, { users, hash });
    } catch (error) {
      if (!(error instanceof RegistrationError)) throw error;
      return res.status(error.code === 'duplicate' ? 409 : 400).json({ error: error.message, field: error.field });
    }
    try {
      await establishSession(req, user);
    } catch (error) {
      reportFailure('Registration session failed', error);
      return res.status(500).json({ error: 'Account created. Please sign in.' });
    }
    res.status(201).json({ user });
  });
  return router;
}

module.exports = { createRegistrationRouter };
