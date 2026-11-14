// Interface layer: serves the demo front end at /demo.
// It is a plain HTML page that calls the same public API as any other client
// (POST /auth/token, /items, /loans). It has no special access: it is mounted
// outside the contract validator only because it serves files, not API calls.
const path = require('node:path');
const express = require('express');

const DEMO_DIR = path.join(__dirname, '..', 'demo');

function demoRouter() {
  const router = express.Router();
  router.use('/demo', express.static(DEMO_DIR, { index: 'index.html' }));
  return router;
}

module.exports = { demoRouter, DEMO_DIR };
