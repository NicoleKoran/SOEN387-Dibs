# Dibs pitch script (3 minutes)

About 400 words. Speaker A takes slides 1 to 5, Speaker B takes 6 to 10. Practise once with a timer; if you are over, cut the sentences in brackets first.

## Slide 1, title (A, 15 s)
Hi, we're Dibs. Dibs lets apartment and condo buildings lend out their shared equipment, things like basketballs, board games and tools, without a paper sign-out sheet. It's a service that a building's app plugs into.

## Slide 2, the problem (A, 25 s)
Most buildings own stuff residents can borrow. Almost none of them track it properly. It's a sheet at the front desk, or whoever is on shift just remembers. So items go missing, two people get promised the same thing, a resident walks off with a staff-only drill, and nothing comes back on time. [Student residences feel this the most: hundreds of residents, new ones every September, and a tiny staff.]

## Slide 3, the solution (A, 25 s)
With Dibs, a resident opens the app, sees what's free, and taps "Dibs" on a basketball. They get an email, pick it up at the front desk, and return it by the due time. The service enforces the rules: never more loans than there are items, only the right people for the right items, and a limit on how much you can have out at once. It's a back end, so a building's existing portal, or even an AI assistant, can call it.

## Slide 4, market (A, 25 s)
Who pays? Condo boards and property managers, a flat fee per building per month. The big players sell huge all-in-one building suites, and the small buildings and property managers don't want to pay for everything to get one thing. We do that one thing: reserving shared equipment, with different rules for residents and staff. And nobody serves small buildings with something they can just plug in as a back-end service. That's us.

## Slide 5, the contract (A, 15 s)
Technically, Dibs is a small, clearly documented service: list items, claim one, confirm pickup, return it. Any program can use it without reading our code. [If a claim gets sent twice by accident, we only ever create one loan.]

## Slide 6, the contended resource (B, 30 s)
Here's the hardest problem. One basketball left, two people tap at the same instant. A naive system sees "one left" twice and hands out two loans for one ball. We fix it with a single database instruction: subtract one, but only if there's still one there. The database runs those one at a time, so exactly one person wins. We'll prove it with a script that fires twenty claims at once: one succeeds, nineteen get "none left."

## Slide 7, the outside service (B, 25 s)
The one thing we don't own is email. We use Resend to send the confirmation. The resident never waits on it: we save the loan, reply right away, and a background worker sends the email and retries if it fails. If email is down for good, the resident keeps the item and the front desk gets a flag to tell them in person.

## Slide 8, security (B, 20 s)
Every call carries a signed token that says who you are, your role, and your building. You only see your own loans, you only borrow what your role allows, and staff only act in their own building. The attack we'll demo: someone edits their token to say "staff." The signature breaks and they're rejected.

## Slide 9, feasibility (B, 15 s)
Two founders, a standard stack, a free email service, no hardware, no payments. We split the work down the middle and review each other's code, so either of us can explain any part of it.

## Slide 10, the ask (B, 15 s)
Our question for you: when the email can't be sent, should the resident keep the item and the desk be told, or should we cancel the claim and free the item for someone else? We'd love your take. Thanks.
