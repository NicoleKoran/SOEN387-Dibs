// Interface layer: gives every request a correlation id.
// Reuses a caller's X-Request-Id if it looks sane, otherwise makes one, and echoes it
// back on the response. Structured logging (#25) will put it on every log line.
const { randomUUID } = require('node:crypto');

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

function requestId() {
  return (req, res, next) => {
    const incoming = req.get('X-Request-Id');
    req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
    res.set('X-Request-Id', req.id);
    next();
  };
}

module.exports = { requestId };
