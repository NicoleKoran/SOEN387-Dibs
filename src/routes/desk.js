// Interface layer: /desk/notices. Translates HTTP to the desk service and back.
const express = require('express');

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

function toJson(notice) {
  return {
    loanId: notice.loanId,
    itemName: notice.itemName,
    borrowerName: notice.borrowerName,
    pickupCode: notice.pickupCode,
    pickupDeadline: iso(notice.pickupDeadline),
    createdAt: iso(notice.createdAt),
  };
}

function deskRouter({ desk }) {
  const router = express.Router();

  router.get('/desk/notices', async (req, res, next) => {
    try {
      const notices = await desk.listNotices(req.user);
      res.json({ notices: notices.map(toJson) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/desk/notices/:loanId/resend', async (req, res, next) => {
    try {
      res.json(await desk.resend(req.user, req.params.loanId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { deskRouter };
