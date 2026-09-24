# Dibs

Shared-equipment lending for residential buildings. SOEN 387 course project, Fall 2026, section F.

Dibs lets apartment and condo buildings lend their shared equipment (sports gear, board games, tools) to residents and staff without a paper sign-out sheet. A resident claims an item from their phone, gets a confirmation email, picks it up at the front desk, and returns it by a due time. Dibs is a back-end service called by a resident web app, a front-desk staff app, and a building's existing tenant portal.

## Company

- **Company:** Dibs
- **Founders:** Nicole Koran, Justin Tran
- **Course:** SOEN 387 — Web-Based Enterprise Application Design, Concordia University

## Planned stack

Node.js + Express · PostgreSQL · Docker Compose · OpenAPI 3.1 (Swagger UI, express-openapi-validator) · Resend (email)

## Feature list (MVP)

- Managers register item types with a count, the roles allowed to borrow, and a loan length.
- Residents and staff claim one copy of an item; the free count can never go below zero, even under simultaneous claims.
- A claim not picked up within 30 minutes expires and the copy returns to the pool.
- Confirmation email on claim, sent by a background worker with safe retries; if email ultimately fails the loan is flagged for the front desk.
- Signed tokens carry user, role, and building; people see only their own loans, staff and managers act only in their own building.
- Two migrations, health checks, JSON logs with a request ID, one-command run.

## Documents

- [Proposal](docs/Dibs_Proposal.docx)
- [Pitch deck](docs/Dibs_Pitch.pptx)
- [Design summary](docs/design-summary.md)
- [AI collaboration log](docs/AI_LOG.md)

## Setup / run

To be written once the service exists. The target is a single `docker compose up`.
