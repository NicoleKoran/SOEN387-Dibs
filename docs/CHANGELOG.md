# Changelog

## 1.1.0

`POST /loans/{loanId}/return` accepts an optional `condition`: `good`, `worn` or `damaged`.

A client that sends no body still returns the item. The condition is stored on the loan and
shown on later loan responses only when one was recorded. Nothing else in the contract changed.

## 1.0.0

Initial contract: sign-in, item types, claims, pickup, return and the health check.
