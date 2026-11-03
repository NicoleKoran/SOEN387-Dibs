# Dibs — design summary

Founders: Nicole Koran, Justin Tran. Registration and proposal due Sept 24, 2026.

## Product (rubric 1, 15%)

A back-end service that lets a residential building lend out shared equipment. Managers register item types (basketballs, board games, drills, ladders), each with a count and the roles allowed to borrow it. Tenants and maintenance staff claim an item, receive a one-time pickup code by email, collect the item within 30 minutes, and return it by a due time.

Client programs that call the service: a resident web app, a staff/front-desk app, and (later) a property-management partner system.

MVP is loans only. Room and time-slot booking is out of scope.

## Market and differentiation (rubric 2, 10%)

- Who pays: condo boards and student-housing operators, per building per month.
- Alternatives to name (verify each before the proposal): BuildingLink and Condo Control (large all-in-one building suites), myTurn and Lend Engine (software for public tool libraries), and the paper sign-out sheet.
- Honest difference: an API-first lending service small buildings can plug into their own portal, with one registry serving both tenants and staff through role-based eligibility.

## Contract (rubric 3, 15%)

| Operation | Purpose |
|---|---|
| `GET /items` | Item types the caller is eligible to borrow, with availability |
| `POST /items` | Manager registers an item type (own building only) |
| `POST /loans` | Claim one unit; requires `Idempotency-Key` |
| `GET /loans/{id}` | Loan status (owner, or staff of that building) |
| `POST /loans/{id}/pickup` | Confirm pickup with the code |
| `POST /loans/{id}/return` | Return the item |
| `GET /loans?mine=true` | Caller's own loans |

- Errors use the problem-details format: `401`, `403` not eligible, `409` none available, `422` invalid input. Stack traces are never returned.
- State-changing operation needing idempotency: `POST /loans`.
- Planned backward-compatible change: optional `condition` field on return.

## Contended resource and concurrency (rubric 4, 20%)

Loan lifecycle: `held` (30-minute pickup window, starts at claim) → `checked_out` → `returned`. Exits: `expired`, `cancelled`; both return the unit to the pool. Overdue is a flag on `checked_out` and blocks new loans.

1. Last unit. Two people claim the last basketball at once; a read-check-write oversells. Protection: one atomic conditional update that decrements `available` only while it is above zero. Justification: a single hot row under a burst would cause a retry storm with optimistic versioning. Demo script: 50 simultaneous claims on 5 units, exactly 5 succeed, 45 receive `409`.
2. Expiry worker against a late pickup. Both update the loan only if its status is still `held`, so exactly one wins. An optimistic guard suits a conflict this rare.

## Foreign service (rubric 5, 15%)

An email API (Resend preferred; Twilio SMS with test credentials as the alternative) delivers the pickup code.

- Off the critical path: `POST /loans` writes the loan and an outbox row in one transaction and returns `held` right away. A worker sends the email afterwards; the loan does not wait on it.
- Safe to retry: the loan ID is the idempotency key, so a retry never delivers a second email.
- Retry timeouts and `5xx` with backoff; do not retry `4xx`.
- Ultimate failure (human step): the loan stays `held` and gets a `desk_notice` flag. The front-desk view lists flagged loans with their pickup code so staff can tell the resident in person. If nobody picks the item up within the 30-minute window, the normal expiry releases the unit, so a failed email can never lock an item away. A manager can re-queue the email once the provider is back.
- Failure demo: point the provider URL at a dead address through an environment variable.

## Authentication and authorization (rubric 6, 15%)

Signed JWT carrying user, role, and building. Rules enforced in the loan service, not the handlers:

- The caller's role must be eligible for the item type.
- People see, pick up, and return only their own loans.
- Managers and staff act only within their own building.

Attack to defend and demo: a tenant tampers with the role claim to borrow staff-only tools; the signature check rejects the token. Second candidate: reading another person's loan by guessing its ID.

## Feasibility, persistence, stability (rubric 7, 10%)

- PostgreSQL. Tables: `buildings`, `users`, `item_types`, `item_type_roles`, `loans`, `outbox`, `idempotency_keys`. Counts per item type, not individually tagged items.
- Migration 1: core schema. Migration 2: outbox and idempotency tables.
- Docker Compose, configuration from environment variables, `/healthz` and `/readyz`, JSON logs with a correlation ID.
- Stability measure: timeout with retry-and-backoff on the email call.
- Domain rules for the service layer: eligibility by role, maximum concurrent loans per person, due times, overdue blocks new loans.

## Optional later

Barcode scan at item registration, with a back-end lookup API and a cache. Not in the proposal's core scope.

## Open decisions

- Language and framework.
- Company name.
- Work split. Suggested: one founder owns loans, concurrency, and data; the other owns auth, the outbox worker, and the email integration. Each reviews the other's code for the oral defense.
