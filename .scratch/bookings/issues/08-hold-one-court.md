# 08: Hold one court and reach the payment page

**What to build:** the Bookings tab opens, for the owner, with every free court in their watched hours. Pressing Book on one makes the system log in to Camden Active, put the court in the basket and proceed to payment, then sends the owner's browser to Camden's payment page. The owner pays there by hand. Spec: [bookings spec](../spec.md), The Camden Active booking run, Data model (`hold`, `hold_slot`), `create_hold`, `open_holds`, User Stories 38, 40–42, 45, 46 and 48. If ticket 07 chose the fallback, the run lives in a workflow and the link arrives by Telegram only.

**Blocked by:** 02, 07

**Status:** deployed; the live run waits on the first real booking (ticket 11)

- [x] The owner's Bookings tab lists free courts in their watched hours for the next five weeks, soonest first; other members don't see this list
- [x] Pressing Book shows "Holding Court N…" until the run finishes, and says the wait is normal
- [x] The run follows the recorded steps: log in, open the court page, open the slot's booking link, read the basket, proceed to payment, read the payment link
- [x] The run stops with a clear message, and takes no further step, if the basket holds anything it didn't put there, if the court isn't in the basket, or if a page isn't what it expects
- [x] On success the hold is saved with its payment link, amount, Camden booking number and expiry; the browser goes to the payment page; and the owner gets the same link by Telegram
- [x] The owner sees the open hold with its expiry time and its payment link; members never receive holds
- [x] A second Book while a run is in progress is refused
- [x] Only the owner can start a run; the system never enters payment details
- [x] `basketItems` and `continueForm` are tested against the saved basket page, and `decodePayLink` against a link of the recorded shape; SQL tests cover saving a hold, owner-only, and one run at a time

**2026-12-08, built:**
- **SQL** (`20261212000000_holds.sql`): `hold`, `hold_slot`, and a one-row `hold_run` lock. `start_hold` is owner-only and refuses a second run while one is under way. It also refuses a court that has started, is booked or is already held. A run that never reports back stops blocking after 5 minutes. `create_hold` saves the hold and ends the run; `end_hold_run` ends a stopped one. `open_holds()` is in the owner's `member_state` only. A hold past its expiry stays, marked expired, until its hour starts. `housekeep()` deletes it once its hour is over.
- **The run** (`hold.ts`, `POST /holds`): log in, then the court page, then the booking link, followed to the basket. Pages are 2 seconds apart and every request carries the cookies set so far.
  - The run then reads the basket and posts "Proceed to payment". It reads the redirect without following it.
  - It stops with words for the owner on any of these: a refused login, a Cloudflare challenge, an unexpected page, anything in the basket it didn't put there, the court not in the basket, a redirect that isn't to `pay.camden.heycentric.io`, or no answer. It never removes or pays for anything.
  - Once a booking link has been opened, a stop message says the court may be in the basket.
  - On success the owner's browser goes to the payment link, and the same link goes by Telegram. If saving the hold fails, the link is still sent and returned.
- **Choices made while building:**
  - The hold's amount is the basket's total. The `amount` in the link's `data` has no known unit yet (pence or pounds), so `decodePayLink` doesn't read it.
  - The booking number is read from `fdHeyCentricTransactionCourseBookingId`, in the link or else in an address in its `data`. Which one holds it is unconfirmed, so it may be null. Ticket 09 needs it for the status lookup.
  - The run already accepts several courts and reports any that didn't reach the basket, for ticket 10. The site sends one.
- **Site:** for the owner, the Bookings tab shows these cards: "Waiting for payment" (open holds with their Pay link and pay-by time), then "Free in your watched hours" (one Book button per court, soonest first, leaving out courts booked or held), then the record form. While a run works, the card says "Holding Court N…", says the wait is normal, and disables every button. Checked in the browser against a stub API.
- **CI fix:** `deno test supabase/functions/` now runs with `--allow-read=docs/research`. `camden_test.ts` had failed in CI since ticket 07 for want of it.
- **Still to do:** apply the migration, deploy `api` and the site. The live run is checked with the first real booking (ticket 11).

**2026-12-08, after review:**
- A hold whose payment link has lapsed no longer blocks the same court. `start_hold` accepts it again and the free list shows it again. A hold with no known expiry counts as lapsed 45 minutes after it was made (`hold_lapsed`).
- `POST /holds` refuses a court number other than 1–3 as bad data.
- If saving the hold fails, the browser still gets the payment link, but no Telegram message is sent. This removes the Edge Function's one direct table read.
- Court pages are defined once, in `camden.ts`.
- **Left as they are:**
  - The amount comes from the basket, and the booking number may be null. Both wait on ticket 11's real booking.
  - The fallback doesn't read `fdCourseBookingId`, a different Camden id from the one the status lookup takes.
- **Open question for the owner:** `GLOSSARY.md` defines a Hold as one slot. The spec's data model makes one hold one basket, which may hold several courts. The code follows the spec, so one of the two should be reworded.

**2026-12-08, about 21:45 GMT:** Deployed, from the agent's session.
- **Before:** production had no hold tables or functions, and no live bookings.
- **Migration:** `20261212000000_holds.sql` was applied to production in one transaction with `supabase db query --remote`.
  - Only `service_role` may run `start_hold`, `create_hold`, `end_hold_run`, `open_holds` and `hold_lapsed`.
  - Row-level security is on for `hold`, `hold_slot` and `hold_run`, and no run is under way.
- **`api`:** redeployed with `verify_jwt` off.
  - `POST /holds` answers 401 without a session.
  - The owner's `GET /state`, with a session signed from `SESSION_SECRET`, carries `holds: []`.
- **Site:** `main` was fast-forwarded to `bookings` and pushed. Pages published, and the live `bookings.js` and `app.js` carry the free list, the Book buttons and the holds card.
- **CI:** passes again, including the Edge Function tests that had failed since ticket 07.
- **Not yet tried:** a live run against Camden Active.
  - The owner had no watched hours saved at deploy time, so the free list is empty until some are added.
  - Pressing Book really puts the court in the owner's Camden basket. The first real booking (ticket 11) is the planned first live run.
