# AI collaboration log

Purpose: the project handout requires three to five representative examples of using an AI assistant — the prompt, what it produced, what we changed and why — with emphasis on where the assistant was wrong, incomplete, or insecure. This file is the running record. Add an entry whenever an assistant suggestion needed correcting; we pick the best entries for the final report.

Format for each entry:

- **Date**
- **Who** (founder)
- **Task / prompt** — what we asked, in one or two lines
- **What the assistant produced** — one or two lines
- **What was wrong or overconfident**
- **What we changed and why**
- **Lesson**

---

## 2026-09-18 — Choosing the foreign-service integration (Nicole, proposal stage) (report example 1)

- **Task / prompt:** Nicole asked the assistant to design the outside-service integration for an equipment-lending service.
- **What the assistant produced:** A "smart locker" provider that issues door codes, to be run as a mock container we would build ourselves, with a pickup-code flow layered on top.
- **What was wrong or overconfident:** Over-engineered for the requirement. The handout needs one real outside call handled off the critical path; the mock added a whole second service to build and maintain.
- **What Nicole decided and why:** She rejected the locker and chose a confirmation email through a real provider (Resend). It is simpler to explain, free, and still exercises the queue, retry and failure-handling requirements.
- **Lesson:** Ask what the requirement actually needs before accepting the assistant's most elaborate option.

## 2026-09-18 — Failure handling when email cannot be sent (Nicole, proposal stage) (report example 1)

- **Task / prompt:** Nicole asked what the service should do when the email provider fails for good.
- **What the assistant produced:** Cancel the loan and release the item back to the pool, labelled "compensation".
- **What was wrong or overconfident:** It optimised for the rubric word "compensation" rather than for the product. A resident should not lose their item because an email company is down.
- **What Nicole decided and why:** She overruled it: keep the loan, flag it for the front desk (`desk_notice`), and let staff see the code and resend it. That is the handout's "defined human step", and it protects the resident.
- **Lesson:** Check that a technically valid failure plan is also the right behaviour for the user.

## 2026-09-23 — Market and competitor claims (Nicole, proposal stage)

- **Task / prompt:** Draft the market and differentiation section.
- **What the assistant produced:** Named BuildingLink, Condo Control, myTurn, and Lend Engine as alternatives, cited a Statistics Canada census figure for apartment units, and described Resend as supporting an idempotency key.
- **What was wrong or overconfident:** All of these came from the assistant's memory and were flagged as unverified. None had been checked against the real products or the census tables.
- **What we changed and why:** Left "[Verify]" markers in the draft and are checking each claim before submission.
- **Lesson:** Facts about outside companies and statistics need a source; the assistant will state them confidently either way.

The two 18 Sep entries above are example 1 in the final report. The four entries below are examples 2 to 5.

---

## 2026-11-08 — Loan-cap race on PR #43 (report example 2)

- **Who:** Nicole and Justin, reviewing Justin's PR (written with Cursor)
- **Task / prompt:** Review Justin's pull requests before merging and comment on anything that needs fixing.
- **What the assistant produced:** A 3-loan cap that counted the borrower's active loans, then inserted the new one.
- **What was wrong or overconfident:** Not race-safe. Under `READ COMMITTED` the count locks nothing, so one person claiming several items at once could pass the cap.
- **What we decided and why:** We did not trust it. We reproduced the race (10 parallel claims with a cap of 3 ended with 7 loans, every time), requested changes, and locked the borrower's row (`SELECT ... FOR UPDATE`) before counting. A new test fires 10 claims at once and expects exactly 3 to succeed.
- **Lesson:** A count-then-insert check is not a lock. Reproduce the race before trusting the cap.

## 2026-11-16 — Hold expiry never ran (report example 3)

- **Who:** Nicole, while rehearsing the demo
- **Task / prompt:** Nicole saw that a resident's pickup window had passed but the item never went back to the available count, and asked the assistant to explain why.
- **What the assistant produced:** The claim code stored a 30-minute `pickup_deadline` and the README promised expiry.
- **What was wrong or overconfident:** Incomplete. Nothing ever released the hold, so unclaimed units left the pool for good. (Our 8 Nov review of PR #42 had already caught a smaller gap: staff could hand over a hold past its deadline, so we added a check at pickup.)
- **What Nicole decided and why:** She put a proper fix on the plan for the next phase (#24) rather than patching the demo data. The fix is an expiry worker that releases a hold only while it is still `held`, so it cannot undo a pickup that lands at the same moment.
- **Lesson:** A stored deadline is not an expiry. Use the app; the tests did not cover time passing.

## 2026-12-01 — Clean clone still crashed (report example 4)

- **Who:** Nicole
- **Task / prompt:** A passing test suite was not enough for Nicole, so she asked for a fresh clone of the repository and an end-to-end run of every workflow.
- **What the assistant produced:** Code that passed all of its own tests, and README setup steps.
- **What was wrong or overconfident:** The tests never restarted the database, so a dropped connection crashed the API. The README's env command cut `EMAIL_FROM` at its space, and Docker skipped migrations.
- **What Nicole decided and why:** Fix all three before the freeze (PR #62): a pool error handler with a test, a safer env command, and migrations on container start.
- **Lesson:** A green test suite is not a working app. Run it from a clean clone.

## 2026-11-08 to 11-14 — Swagger is not the demo (report example 5)

- **Who:** Nicole
- **Task / prompt:** Nicole asked how the demo would work, and whether there was a front end to test with.
- **What the assistant produced:** Use Swagger UI at `/docs` as the demo, and leave a web page for later.
- **What was wrong or overconfident:** Wrong for the course.
- **What Nicole decided and why:** She checked with the professor, who confirmed Swagger documentation alone does not count as a working application, so she required a real web app for all three roles (PR #51). She also decided that only the borrower ever sees a pickup code, never staff, so a code cannot be used by someone else.
- **Lesson:** Check the course rule, then make the product decision ourselves.
