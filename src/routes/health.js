// Interface layer: liveness (/healthz) and readiness (/readyz).
// Liveness is "the process is up". Readiness is "it can reach the database".
const express = require('express');

function healthRouter({ ping } = {}) {
  const router = express.Router();
  router.get('/healthz', (req, res) => {
    res.json({ status: 'ok' });
  });
  router.get('/readyz', async (req, res) => {
    if (!ping) return res.status(503).json({ status: 'not-ready' });
    try {
      await ping();
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'not-ready' });
    }
  });
  return router;
}

module.exports = { healthRouter };
