// Guards for signed-in routes. Pages redirect to /login; API calls get a 401 a script can handle.

function requirePageAuth(req, res, next) {
  if (req.session?.userId) return next();
  return res.redirect(302, '/login');
}

function requireApiAuth(req, res, next) {
  if (req.session?.userId) return next();
  return res.status(401).json({ error: 'Please sign in first.' });
}

module.exports = { requirePageAuth, requireApiAuth };
