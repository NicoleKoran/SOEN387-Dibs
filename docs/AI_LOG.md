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
