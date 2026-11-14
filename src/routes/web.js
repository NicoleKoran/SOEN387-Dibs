// Interface layer: serves the Dibs web app at /app for residents, front-desk
// staff and managers. Like /demo it is plain static files that call the same
// public API as any other client, with no special access. It sits outside the
// contract validator only because it serves files, not API calls.
const path = require('node:path');
const express = require('express');

const WEB_DIR = path.join(__dirname, '..', 'web');

function webRouter() {
  const router = express.Router();
  router.use('/app', express.static(WEB_DIR, { index: 'index.html' }));
  // The web app is the front door: send the bare site root there.
  router.get('/', (req, res) => res.redirect(302, '/app/'));
  return router;
}

module.exports = { webRouter, WEB_DIR };
