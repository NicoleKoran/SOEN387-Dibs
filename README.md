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

## Project layout

| Folder          | Layer       | What lives there                                                              |
| --------------- | ----------- | ----------------------------------------------------------------------------- |
| `src/routes/`   | Interface   | Express routers. They translate HTTP to service calls and back, nothing else. |
| `src/services/` | Domain      | Business rules: eligibility, loan limits, the loan state machine.             |
| `src/data/`     | Data source | All SQL. Nothing outside this folder talks to PostgreSQL.                     |
| `src/workers/`  | Background  | Email outbox worker and hold expiry (later phases).                           |
| `migrations/`   | Data        | Ordered schema migrations.                                                    |
| `openapi/`      | Contract    | The published OpenAPI 3.1 description.                                        |

## Setup / run

Requirements: Node 22 (see `.nvmrc`) and Docker.

```bash
cp .env.example .env          # then change POSTGRES_PASSWORD
docker compose up --build     # starts PostgreSQL and the service
curl localhost:3000/healthz   # {"status":"ok"}
```

To run the service on your machine against the Compose database:

```bash
npm install
docker compose up -d db
export $(grep -v '^#' .env | xargs)
npm run migrate                # creates the tables
npm run seed                   # demo building, people and items (password = SEED_PASSWORD)
npm run dev
```

The API contract is [`openapi/dibs.yaml`](openapi/dibs.yaml). With the service running, browse it at
<http://localhost:3000/docs>.

The web app for residents, front-desk staff and managers is at <http://localhost:3000/> (it opens
`/app/`). Residents browse items, claim one and see their pickup code and due time; the front desk
hands items over with the resident's code and records returns; managers add item types and see every
loan in the building. It is plain HTML/CSS/JS in `src/web/` that calls the public API like any other
client.

A small test front end is served at <http://localhost:3000/demo/>. It signs in, claims, picks up
and returns through the same public API, and logs every request and response on the page.

Demo accounts after seeding: `ana@dibs.test`, `ben@dibs.test`, `cleo@dibs.test` (residents),
`sam@dibs.test` (staff), `maria@dibs.test` (manager).

Integration tests need a throwaway database: `TEST_DATABASE_URL=postgres://... npm test`. They wipe it.

Checks: `npm test`, `npm run lint`, `npm run format:check`.

### Race demo

`npm run race` fires 50 simultaneous claims at an item with 5 units through the real API. It must end
with 5 loans, 45 `409 none-available` and 0 units left. `npm run race -- --naive` swaps in a
read-then-write claim that oversells, to show the bug the guarded `UPDATE` prevents. Both need
`DATABASE_URL` and a migrated database; the scratch data is deleted afterwards. CI runs both.
