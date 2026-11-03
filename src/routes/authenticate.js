// Interface layer: requires a valid bearer token on every route mounted after it,
// and puts the caller on req.user as { id, role, buildingId }.
const { unauthorized } = require('../services/errors');

function requireAuth({ auth }) {
  return (req, res, next) => {
    const header = req.get('Authorization') || '';
    const match = /^Bearer (.+)$/i.exec(header);
    if (!match) return next(unauthorized('A bearer token is required.'));
    try {
      req.user = auth.verifyToken(match[1].trim());
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { requireAuth };
