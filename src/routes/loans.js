// Interface layer: /loans. Translates HTTP to the loan service and back.
// The pickup code is sent only to the borrower, on their own held loan (see
// pickupCodeFor in the loan service). Staff never receive it.
const express = require('express');
const { pickupCodeFor } = require('../services/loans');

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

function toJson(loan, user) {
  const json = {
    id: loan.id,
    itemTypeId: loan.itemTypeId,
    itemName: loan.itemName,
    borrowerId: loan.borrowerId,
    borrowerName: loan.borrowerName,
    status: loan.status,
    createdAt: iso(loan.createdAt),
    pickupDeadline: iso(loan.pickupDeadline),
    pickedUpAt: iso(loan.pickedUpAt),
    dueAt: iso(loan.dueAt),
    returnedAt: iso(loan.returnedAt),
    overdue: Boolean(loan.overdue),
    emailStatus: loan.emailStatus || null,
  };
  if (loan.condition) json.condition = loan.condition;
  const code = pickupCodeFor(user, loan);
  if (code) json.pickupCode = code;
  return json;
}

function loansRouter({ loans }) {
  const router = express.Router();

  // The contract makes Idempotency-Key required, so it is always present here.
  // A replay answers exactly like the first call, plus Idempotent-Replayed: true.
  router.post('/loans', async (req, res, next) => {
    try {
      const { loan, replayed } = await loans.claim(
        req.user,
        req.body,
        req.get('Idempotency-Key'),
        req.id,
      );
      if (replayed) res.set('Idempotent-Replayed', 'true');
      res.status(201).location(`/loans/${loan.id}`).json(toJson(loan, req.user));
    } catch (err) {
      next(err);
    }
  });

  router.get('/loans', async (req, res, next) => {
    try {
      const list = await loans.listLoans(req.user, req.query);
      res.json({ loans: list.map((loan) => toJson(loan, req.user)) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/loans/:loanId', async (req, res, next) => {
    try {
      res.json(toJson(await loans.getLoan(req.user, req.params.loanId), req.user));
    } catch (err) {
      next(err);
    }
  });

  router.post('/loans/:loanId/pickup', async (req, res, next) => {
    try {
      const loan = await loans.pickup(req.user, req.params.loanId, req.body.code);
      res.json(toJson(loan, req.user));
    } catch (err) {
      next(err);
    }
  });

  router.post('/loans/:loanId/cancel', async (req, res, next) => {
    try {
      res.json(toJson(await loans.cancel(req.user, req.params.loanId), req.user));
    } catch (err) {
      next(err);
    }
  });

  router.post('/loans/:loanId/return', async (req, res, next) => {
    try {
      const condition = req.body && req.body.condition;
      res.json(toJson(await loans.returnLoan(req.user, req.params.loanId, condition), req.user));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { loansRouter };
