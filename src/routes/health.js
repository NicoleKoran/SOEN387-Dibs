// Interface layer: liveness check. Readiness (/readyz, database ping) comes in #25.
const express = require('express');

function healthRouter() {
  const router = express.Router();
  router.get('/healthz', (req, res) => {
    res.json({ status: 'ok' });
  });
  return router;
}

module.exports = { healthRouter };
