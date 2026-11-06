// Interface layer: POST /loans. The idempotency key is required by the contract;
// replaying it is issue #13 and is not handled here.
const express = require('express');

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

function toJson(loan) {
  return {
    id: loan.id,
    itemTypeId: loan.itemTypeId,
    itemName: loan.itemName,
    borrowerId: loan.borrowerId,
    status: loan.status,
    createdAt: iso(loan.createdAt),
    pickupDeadline: iso(loan.pickupDeadline),
    pickedUpAt: iso(loan.pickedUpAt),
    dueAt: iso(loan.dueAt),
    returnedAt: iso(loan.returnedAt),
    overdue: Boolean(loan.overdue),
  };
}

function loansRouter({ loans }) {
  const router = express.Router();

  router.post('/loans', async (req, res, next) => {
    try {
      const loan = await loans.claim(req.user, req.body);
      res.status(201).location(`/loans/${loan.id}`).json(toJson(loan));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { loansRouter };
