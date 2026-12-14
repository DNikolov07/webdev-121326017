const express = require('express');
const { timingSafeEqual } = require('node:crypto');
const { address } = require('./registrationLimit');

function clientKey(req, production) {
  return address(production ? req.ip : req.socket.remoteAddress);
}

function validToken(req, token) {
  const site = req.get('sec-fetch-site');
  const supplied = Buffer.from(req.get('x-csrf-token') || '');
  const expected = Buffer.from(token || '');
  return (site === undefined || site === 'same-origin') && expected.length > 0 &&
    supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

const unsupported = 'Send uncompressed UTF-8 JSON.';
const parse = express.raw({ type: () => true, limit: 8192, inflate: false });

function jsonReader(malformed) {
  return function readJson(req, res, next) {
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
  };
}

module.exports = { jsonReader, validToken, clientKey };
