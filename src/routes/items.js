// Interface layer: /items. Translates HTTP to the item service and back.
const express = require('express');

function toJson(item) {
  const out = { ...item };
  if (out.description == null) delete out.description;
  return out;
}

function itemsRouter({ items }) {
  const router = express.Router();

  router.get('/items', async (req, res, next) => {
    try {
      const list = await items.listItems(req.user);
      res.json({ items: list.map(toJson) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/items', async (req, res, next) => {
    try {
      const item = await items.createItem(req.user, req.body);
      res.status(201).location(`/items/${item.id}`).json(toJson(item));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { itemsRouter };
