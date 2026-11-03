# Contributing to Dibs

Two founders, one `main` branch, every change through a pull request.

## Workflow

1. Pick an issue from the board and assign yourself. At most two issues in progress per person.
2. Branch from an up-to-date `main`: `feat/<issue>-<short-name>` or `fix/<issue>-<short-name>`.
3. Commit small and often, under your own GitHub account. Both founders need visible history.
4. Open a pull request that says `Closes #<issue>` and fill in the template.
5. Merge once CI is green and the Definition of Done is met. A review from the other founder is welcome
   but not required.

Keep pull requests small (under about 400 changed lines). Split anything bigger.

## Definition of Done

An issue is closed only when all of these are true:

- Every acceptance criterion in the issue is ticked.
- Tests are written and pass in CI.
- The OpenAPI contract is updated if any request or response changed.
- Business rules live in `src/services/`, not in route handlers.
- No secrets in code; any new environment variable is added to `.env.example`.
- Both founders can explain it. Walk the other founder through anything they didn't write at the next
  check-in.

## Layering rules

- `src/routes/`: translate HTTP into a service call and the result back into HTTP. No business rules.
- `src/services/`: business rules and authorization checks. No SQL, no `req`/`res`.
- `src/data/`: all SQL. Nothing else imports `pg`.

## AI assistants

Assistants are allowed. You are responsible for every line you merge. When an assistant's suggestion was
wrong, incomplete or insecure (idempotency, concurrency, auth, retries are the usual suspects), add an
entry to `docs/AI_LOG.md` the same day. The final report needs three to five good ones.

## Commands

| Command                | What it does                 |
| ---------------------- | ---------------------------- |
| `npm test`             | Run all tests                |
| `npm run lint`         | ESLint                       |
| `npm run format:check` | Prettier check               |
| `docker compose up`    | Run PostgreSQL and the app   |
