# Dibs

Shared-equipment lending for residential buildings. SOEN 387 course project, Fall 2026, section F.

Dibs lets apartment and condo buildings lend their shared equipment (sports gear, board games, tools) to residents and staff without a paper sign-out sheet. A resident claims an item from their phone, gets a confirmation email, picks it up at the front desk, and returns it by a due time. Dibs is a back-end service called by a resident web app, a front-desk staff app, and a building's existing tenant portal.

## Try it online

Live demo: **<https://dibs-ohoe.onrender.com>** (free hosting: the first visit after 15 idle minutes
takes about a minute to wake up).

Test accounts, all with the password **`demo-pass-123`**:

| Role       | Email             | What to try                                                  |
| ---------- | ----------------- | ------------------------------------------------------------ |
| Resident   | `ana@dibs.test`   | Browse items, claim one, see the pickup code, cancel a claim |
| Resident   | `ben@dibs.test`   | Same as Ana (a second borrower)                              |
| Resident   | `cleo@dibs.test`  | Same as Ana (a third borrower)                               |
| Front desk | `sam@dibs.test`   | Hand items over with the resident's code, record returns     |
| Manager    | `maria@dibs.test` | Add item types, see every loan in the building               |

These are demo accounts for one demo building. Pickup-code emails are redirected to the project
owner's inbox, so a tester reads the code in the app instead.

## Company

- **Company:** Dibs
- **Founders:** Nicole Koran, Justin Tran
- **Course:** SOEN 387 — Web-Based Enterprise Application Design, Concordia University

## Tech stack

Node.js 22 + Express · PostgreSQL 16 · Docker Compose · OpenAPI 3.1 (Swagger UI, express-openapi-validator) · JWT auth · pino JSON logs · Resend (email)

## Feature list

- **Items:** managers register item types with a count, the roles allowed to borrow, and a loan length (`GET /items`, `POST /items`).
- **Claims:** residents and staff claim one copy of an item (`POST /loans`, with an `Idempotency-Key`). The free count can never go below zero, even under simultaneous claims (row lock + guarded `UPDATE`; `npm run race` proves it).
- **Pickup and return:** the front desk hands the item over with the borrower's pickup code and records the return, with an optional condition (`POST /loans/{id}/pickup`, `POST /loans/{id}/return`).
- **Cancel:** a borrower can cancel a hold before pickup (`POST /loans/{id}/cancel`).
- **Hold expiry and overdue rule:** a claim not picked up within 30 minutes expires and the copy returns to the pool; a person with an overdue loan cannot claim again.
- **Pickup-code email:** sent by a background outbox worker with a timeout, retries with backoff and an idempotency key. If it finally fails, the loan is kept and the front desk is flagged (`GET /desk/notices`, `POST /desk/notices/{id}/resend`).
- **Auth:** signed tokens (`POST /auth/token`) carry user, role and building; people see only their own loans, staff and managers act only in their own building. Checks live in the service layer.
- **Operations:** seven ordered migrations, `/healthz` and `/readyz`, JSON logs with a request id, config from environment variables, one-command run with Docker Compose.
- **Front ends for testing:** a web app for residents, desk and managers at `/app/`, and a request-log test page at `/demo/`.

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
| `src/workers/`  | Background  | Email outbox worker (sends pickup codes) and hold expiry.                     |
| `migrations/`   | Data        | Ordered schema migrations.                                                    |
| `openapi/`      | Contract    | The published OpenAPI 3.1 description.                                        |

## Setup / run

Requirements: Node 22 (see `.nvmrc`) and Docker.

```bash
cp .env.example .env          # then change POSTGRES_PASSWORD, SEED_PASSWORD and JWT_SECRET
docker compose up --build -d  # starts PostgreSQL and the service; the service applies migrations first
docker compose exec app node scripts/seed.js   # demo building, people and items (password = SEED_PASSWORD)
curl localhost:3000/healthz   # {"status":"ok"}          process is up
curl localhost:3000/readyz    # {"status":"ok"}          database answered
```

To run the service on your machine against the Compose database:

```bash
npm install
docker compose up -d db
set -a; source .env; set +a     # load .env into this shell (bash or zsh)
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

## Hosted demo (Render)

`render.yaml` deploys Dibs to [Render](https://render.com) for free: one web service built from the
`Dockerfile` and one Postgres database. In Render, choose **New > Blueprint**, pick this repository,
fill in `RESEND_API_KEY` and `EMAIL_REDIRECT_TO`, and apply. On every start the service applies
migrations, adds the demo accounts if they are missing (password `demo-pass-123`), then starts the
API with both background workers. The free web service sleeps after 15 minutes without traffic,
so open it about a minute before a demo.

## Pickup-code email

A claim saves the loan and an `email_outbox` row in one transaction and answers right away. A
background worker (inside the API process by default, or `npm run worker` on its own) sends the
email through [Resend](https://resend.com):

- `Idempotency-Key` is the loan id, so a retry after a lost answer never sends a second email.
- Each call gives up after 5 s. Timeouts, network errors, `5xx` and `429` are retried up to 5 tries,
  waiting about 2, 4, 8, 16 s (doubling, with random jitter). Other `4xx` answers are not retried.
- After the last try the row is `failed`, the loan stays `held`, and `desk_notice` is set. Staff list those loans, with the pickup code, at `GET /desk/notices`, and `POST /desk/notices/{loanId}/resend` queues the email again.
- `POST /loans/{id}/cancel` releases a hold that has not been picked up. If the email has not gone out, the outbox row is `skipped` and the worker does not send it.
- Every loan response has `emailStatus`: `pending`, `sending`, `sent` or `failed`.

Without `RESEND_API_KEY` the worker prints each email to the console instead of sending it.

**Demo it working and failing.** Run the fake email API, point the service at it, then switch its
mode while you claim items:

```bash
npm run email:fake                                          # terminal 1
EMAIL_API_URL=http://localhost:4010 RESEND_API_KEY=fake npm run dev   # terminal 2
curl -X POST localhost:4010/mode/down     # 503s: watch 5 tries with backoff, then failed
curl -X POST localhost:4010/mode/hang     # no answer: each try stops at 5 s
curl -X POST localhost:4010/mode/lost     # answer lost: the retry is recognised, one email only
curl -X POST localhost:4010/mode/reject   # 422: failed at once, no retry
curl -X POST localhost:4010/mode/ok       # back to normal
```

For a real email, set `RESEND_API_KEY` and `EMAIL_REDIRECT_TO` to your Resend account's address.
To fail against real config, set `EMAIL_API_URL=http://127.0.0.1:9` (nothing listens there).

Integration tests need a throwaway database: `TEST_DATABASE_URL=postgres://... npm test`. They wipe it.

Logs are JSON, one object per line (pino). Each request line includes `requestId`, the same value as the `X-Request-Id` response header. That id is stored on the email outbox row, and the worker logs it again when it sends or gives up, so one claim can be followed from the HTTP line into the background job. Set `LOG_LEVEL` (`info` by default) to change how much is written.

Checks: `npm test`, `npm run lint`, `npm run format:check`.

### Race demo

`npm run race` fires 50 simultaneous claims at an item with 5 units through the real API. It must end
with 5 loans, 45 `409 none-available` and 0 units left. `npm run race -- --naive` swaps in a
read-then-write claim that oversells, to show the bug the guarded `UPDATE` prevents. Both need
`DATABASE_URL` and a migrated database; the scratch data is deleted afterwards. CI runs both.
