// Interface layer: POST /auth/token. Translates HTTP to the auth service and back.
const express = require('express');

function authRouter({ auth }) {
  const router = express.Router();
  router.post('/auth/token', async (req, res, next) => {
    try {
      const token = await auth.signIn(req.body.email, req.body.password);
      res.json(token);
    } catch (err) {
      next(err);
    }
  });
  return router;
}

module.exports = { authRouter };
