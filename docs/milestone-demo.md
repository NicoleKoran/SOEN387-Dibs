# Milestone demo (Nov 12)

A 5-minute run that shows everything the Milestone grades: a running service with domain and data
layers, the race we prevent (shown by a script), and working authentication. The same run is reused
for the Nov 16 meeting.

**Tools:** a browser or VS Code with the REST Client extension for the API calls, and a terminal for
the race script. All requests are saved in [`demo/milestone.http`](../demo/milestone.http). Every one
of them can also be sent from Swagger UI at <http://localhost:3000/docs>.

## Before the demo (10 minutes, do it before you present)

```bash
git pull
npm install
cp .env.example .env              # only on a fresh clone; then set the passwords and JWT_SECRET
docker compose up -d db           # PostgreSQL only; the app runs on your machine
set -a; source .env; set +a      # load .env (keeps values with spaces intact)
npm run migrate
npm run seed                      # Maple Residence: ana, ben, cleo (residents), sam (staff), maria (manager)
npm run race                      # warm-up: should print PASS
npm run dev                       # leave this running
```

Then:

1. Open `demo/milestone.http` in VS Code. Set `@password` to your `SEED_PASSWORD` and give
   `@claimKey` a new value (for example `milestone-demo-02`).
2. Open a second terminal with the `.env` exported, for the race script and the pickup code.
3. Open <http://localhost:3000/docs> in a browser tab as a backup.

## The run

| Time | Step                                                                     | What to say                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 | Swagger UI at `/docs`                                                    | "This is our contract. It is written first, and every request and response is checked against it, so the docs cannot drift from the code."                         |
| 0:30 | `.http` steps 1–2: Ana signs in, lists items                             | "Ana is a resident. Her token carries her role and building, so she only sees items in her building that her role may borrow."                                      |
| 1:00 | Step 3: claim a basketball                                               | "201, status `held`, 30 minutes to pick it up. One unit is now reserved: `available` went from 5 to 4 in the same transaction that created the loan."               |
| 1:30 | Step 4: send the same claim again                                        | "Phones retry on bad Wi-Fi. Same `Idempotency-Key`, so she gets the same loan back with `Idempotent-Replayed: true`, not a second basketball."                       |
| 2:00 | Get the pickup code (command below), paste it into `@code`               | "Next phase this code goes out by email from a background worker. For now we read it from the database."                                                           |
| 2:15 | Steps 5–6: Sam signs in, wrong code (422), right code (200)              | "The front desk confirms with the code. A wrong code is 422 and nothing changes. The right code checks it out, due 4 hours later, the basketball's loan length."    |
| 2:45 | Step 7: return, return again, list items                                 | "Return puts the unit back. Returning twice is 409: the update only runs `WHERE status = 'checked_out'`, so the stock can't go up twice."                           |
| 3:15 | Step 8: Ana tries a pickup (403), forged token (401), `alg: none` (401) | "Roles are enforced in the service layer. A token that claims to be a manager but isn't signed with our secret is rejected, and so is one with no signature."       |
| 3:45 | Terminal: `npm run race`                                                 | "50 people tap Claim on the last 5 basketballs at the same moment. Exactly 5 get it, 45 get 409, and 0 are left."                                                   |
| 4:15 | Terminal: `npm run race -- --naive`                                      | "This is the bug we prevent: read the count, then write it back. Everyone reads 5, everyone wins, and we promised far more basketballs than exist."                  |
| 4:45 | Wrap up                                                                  | "The fix is one guarded statement, `UPDATE ... SET available = available - 1 WHERE available > 0`, and CI runs this race on every pull request."                   |

**Get the pickup code** (second terminal, after step 3):

```bash
psql "$DATABASE_URL" -Atc "SELECT pickup_code FROM loans ORDER BY created_at DESC LIMIT 1"
```

No `psql` on your machine? Use `docker compose exec db psql -U dibs -d dibs -Atc "..."` with the same
query.

## Expected output of the race

```
SAFE: 50 people claim 5 units at once
  201 created:       5
  409 none left:     45
  loans in database: 5
  available at end:  0
PASS: never lent more units than exist.

NAIVE: 50 people claim 5 units at once
  201 created:       40          (varies, always more than 5)
  ...
OVERSOLD: 40 loans for 5 units.
```

The race uses its own scratch building and deletes it afterwards, so it never touches the demo data.

## If something goes wrong

- **401 on everything:** the token expired (default 1 hour). Re-run steps 1 and 5.
- **Step 3 returns the old loan with `Idempotent-Replayed: true`:** `@claimKey` was used in an earlier
  run. Change it and send step 3 again.
- **409 `loan-limit` on step 3:** Ana already has 3 active loans from earlier runs. Sign in as
  `ben@dibs.test` instead, or reset with `docker compose down -v` and redo the setup.
- **REST Client not working:** do the same steps in Swagger UI. Click **Authorize**, paste the
  `accessToken` from `POST /auth/token`, then use **Try it out** on each endpoint.

## Dry run checklist (Nov 11)

- [ ] Fresh clone, setup from this page, no help needed
- [ ] Nicole runs it alone, start to finish, under 5 minutes
- [ ] Justin runs it alone, start to finish, under 5 minutes
- [ ] Both can answer: why one statement and not a check then an update? Why does the key belong to
      the user? What happens if the email fails? (We keep the loan and flag it for the desk.)
