# AI collaboration log

Purpose: the project handout requires three to five representative examples of using an AI assistant — the prompt, what it produced, what we changed and why — with emphasis on where the assistant was wrong, incomplete, or insecure. This file is the running record for both founders. The report picks five shared examples. Each entry names who owned it.

Nicole's entries are the proposal decisions, the demo front end, and the clean-clone fixes. Justin's entries are the loan cap Cursor wrote on his PR, the late-pickup check, and the expiry worker. Example 2 in the report is both of ours: Justin shipped the assistant's cap, Nicole proved it was wrong and committed the lock.

Format for each entry:

- **Date**
- **Who** (founder)
- **Task / prompt** — what we asked, in one or two lines
- **What the assistant produced** — one or two lines
- **What was wrong or overconfident**
- **What we changed and why**
- **Lesson**

---

## 2026-09-18 — Choosing the foreign-service integration (Nicole, proposal stage)

- **Task / prompt:** Help design the outside-service integration for an equipment-lending service.
- **What the assistant produced:** A "smart locker" provider that issues door codes, to be run as a mock container we build ourselves, with a pickup-code flow layered on top.
- **What was wrong or overconfident:** Over-engineered for the requirement. The handout only needs one real outside call handled off the critical path; the mock added a whole second service to build and maintain, and the pickup code had no real purpose once we questioned it.
- **What we changed and why:** Replaced it with a confirmation email through a real provider (Resend). Simpler to explain, free, and still exercises the queue, retry, and failure-handling requirements.
- **Lesson:** Ask what the requirement actually needs before accepting the assistant's most elaborate option.

## 2026-09-18 — Failure handling when email cannot be sent (Nicole, proposal stage)

- **Task / prompt:** What should happen when the email provider ultimately fails?
- **What the assistant produced:** Cancel the loan and release the item back to the pool ("compensation").
- **What was wrong or overconfident:** It optimised for the rubric word "compensation" rather than for the product. A resident should not lose their basketball because an email company is down.
- **What we changed and why:** Keep the loan, mark it "notify at desk," and surface it on the front-desk view — the handout's "defined human step." We put the question to the reviewers as our proposal's ask.
- **Lesson:** Check that a technically valid failure plan is also the right behaviour for the user.

## 2026-09-23 — Market and competitor claims (Nicole, proposal stage)

- **Task / prompt:** Draft the market and differentiation section.
- **What the assistant produced:** Named BuildingLink, Condo Control, myTurn, and Lend Engine as alternatives, cited a Statistics Canada census figure for apartment units, and described Resend as supporting an idempotency key.
- **What was wrong or overconfident:** All of these came from the assistant's memory and were flagged as unverified. None had been checked against the real products or the census tables.
- **What we changed and why:** Left "[Verify]" markers in the draft and are checking each claim before submission.
- **Lesson:** Facts about outside companies and statistics need a source; the assistant will state them confidently either way.

The 18 Sep email-failure entry above is report example 1 (Nicole). Report examples 4 and 5 are Nicole's and stay below. Report examples 2 and 3 are Justin's code and are in his section.

---

## Justin Tran

### 2026-11-08 — Loan-cap race on PR #43 (report example 2)

- **Who:** Justin Tran. The PR was his, written with Cursor. Nicole Koran reviewed it and committed the lock.
- **Task / prompt:** Enforce who may borrow an item, and cap a person at 3 active loans (issue #17, PR #43).
- **What the assistant produced:** A cap that counted the borrower's active loans, then inserted the new one.
- **What was wrong or overconfident:** Not race-safe. Under `READ COMMITTED` the count locks nothing, so one person claiming several items at once could pass the cap. Nicole reproduced it on the PR: 10 parallel claims with a cap of 3 ended with 7 loans, every time.
- **What we changed and why:** Nicole committed `SELECT ... FOR UPDATE` on the borrower's row before the count, and a test that fires 10 claims at once and expects exactly 3 to succeed. Justin owns the explanation: the assistant's count was not a lock, and the stock `UPDATE` being safe did not make the cap safe.
- **Lesson:** A count-then-insert check is not a lock. The author of the assistant's code has to be able to explain the fix, including when the other founder committed it.

### 2026-11-08 — Pickup after the window, on PR #42

- **Who:** Justin Tran
- **Task / prompt:** While hiding other people's loans (issue #16, PR #42), decide what pickup does when the 30-minute window has passed but the loan is still `held`.
- **What the assistant produced:** The claim stored a `pickup_deadline` and left the loan `held`. Nothing flipped it to `expired`, so a status check alone would still allow the hand-over.
- **What was wrong or overconfident:** Incomplete. Staff could hand the item over after the window, because the expiry worker did not exist yet.
- **What we changed and why:** Justin's commit "Refuse pickup once the hold window has passed" checks `pickup_deadline` itself and returns `409 invalid-state`. Waiting for a status change would have depended on a job that was not written.
- **Lesson:** A deadline column does nothing until some code reads it. Check the time at the action, not a status nobody updates.

### 2026-11-16 — Hold expiry worker, PR #55 (report example 3)

- **Who:** Justin Tran, after Nicole hit it in the app. The worker commit is co-authored with Cursor.
- **Task / prompt:** Nicole, during demo practice: "bens pickup window has passed and the items are not returned to the available number that people can pick up..."
- **What the assistant produced:** The claim flow stored a 30-minute `pickup_deadline` and the README promised expiry. A worker that expired every past-deadline loan would also have undone a pickup that landed at the same moment.
- **What was wrong or overconfident:** Incomplete. Nothing released the hold, so unclaimed units left the pool for good. Expiring by time alone, without checking status, would race with pickup.
- **What we changed and why:** Justin's PR #55 (closes issue #24) releases a hold only while it is still `held`, in the same transaction that puts the unit back. A pickup that wins the race keeps the item. The same PR blocks a new claim when a loan is overdue, under the borrower row lock from example 2.
- **Lesson:** A stored deadline is not an expiry. The release has to lose cleanly to a pickup that happens at the same moment.

---

## Nicole Koran — report examples 4 and 5

## 2026-12-01 — Clean clone still crashed (report example 4)

- **Who:** Nicole Koran (PR #62)
- **Task / prompt:** "pull the whole thing and check the app see if all the workflows work or if there needs to be any bug fixes."
- **What the assistant produced:** Code that passed the whole test suite, and README setup steps.
- **What was wrong or overconfident:** Tests never restarted the database, so a dropped connection crashed the API. The README's env command cut `EMAIL_FROM` at its space, and Docker skipped migrations.
- **What we changed and why:** Running the real app from a clean clone found all three. Fixed in PR #62: a pool error handler with a test, a safer env command, and migrations on container start.
- **Lesson:** A green test suite is not a working app. Run it from a clean clone.

## 2026-11-08 — Swagger is not the demo (report example 5)

- **Who:** Nicole
- **Task / prompt:** "do we have any frontend right now for testing? ... how will the demo work."
- **What the assistant produced:** Use Swagger UI at `/docs` as the demo, and leave a web page for later.
- **What was wrong or overconfident:** Wrong for the course. The professor said Swagger documentation alone does not count as a working application.
- **What we changed and why:** Nicole asked for a real front end (PR #51). When the assistant asked whether residents should see their pickup code, she chose that only the borrower sees it; staff never do.
- **Lesson:** Check the course rule, then make the product decision ourselves.
