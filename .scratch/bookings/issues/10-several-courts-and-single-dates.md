# 10: Several courts at once, and Book on Single dates

**What to build:** the owner ticks two or more courts at the same hour and books them together, paying once. The same tick-and-Book control replaces the court links under watched hours on the Single dates tab, for the owner only. Spec: [bookings spec](../spec.md), The Camden Active booking run (steps 2–3), Site, User Stories 37, 39, 43 and 47.

**Blocked by:** 08

**Status:** deployed; the live run waits on the first real booking (ticket 11)

- [x] The owner can tick several free courts at one hour and press a single Book button; one court still works as before
- [x] The run adds each ticked court to the same basket, about 2 seconds apart, and proceeds to one payment for the total
- [x] If a ticked court has gone, the run holds the rest and tells the owner which court is missing before they pay
- [x] The hold records every court it contains, and confirming it creates a booking for each
- [x] On Single dates, the owner sees the tick-and-Book control where the court links were; every other member still sees the plain links to Camden Active
- [x] Turning ticked courts into a request is tested as a pure site helper; `basketItems` is tested with a two-court basket

**2026-12-08, built:**
- **The run and SQL needed no change.** Ticket 08 already built `holdCourts` and `create_hold` for several courts. New tests pin the behaviour:
  - `basketItems` reads a two-court basket.
  - A two-court run puts both courts in one basket, pages 2 seconds apart, and makes one payment for the total.
  - When one ticked court has gone, the run holds the rest and reports the missing one.
  - SQL: a three-court run that saved two courts lists both, and the court that didn't make it can be held again.
- **Site helpers** (`bookings.js`):
  - `holdRequest(hour, courts)` turns the ticked courts into one slot each, in court order, or `{error}` when nothing is ticked.
  - `goneWarning(asked, missing)` names the courts that had gone and the ones held.
  - `untakenCourts` is the free-minus-booked-or-held filter that `freeToBook` already used, now shared with Single dates.
- **Site** (`app.js`):
  - Each free hour has a tick per court and one Book button ("Book 2 courts" when several are ticked).
  - When only one court is bookable it starts ticked, so a single court is still one press.
  - The same control replaces the court links under watched hours on Single dates, for the owner only. Everyone else keeps the links.
  - If a court had gone, the page doesn't go to payment. It opens the Bookings tab with a "Before you pay" banner naming the missing court, with the payment link. Otherwise it goes to the payment page as before.
  - Checked in the browser against a stub API. Two ticked courts sent one request; a missing court showed the banner and the page didn't go to payment. Members saw the plain links.
- **Choice made while building:** the run still opens each court's own page before its booking link, as ticket 08 built it. Each court has its own page and event id.
- **After review:**
  - The tick rule moved into `bookings.js` as `tickedCourts` and `tickCourt`, with tests.
  - `bookableCourts` became `untakenCourts`, because the glossary uses "bookable" for the booking window.
  - The "Before you pay" banner now clears after "I've paid" or Dismiss succeeds, and on log-out, along with any ticks.
- **Left as they are:**
  - With several free courts, booking one now takes a tick and then Book; before, it was a single "Book Court N" press. A lone free court still starts ticked.
  - Single dates rely on the server to refuse an hour that has started, as the free card's list does not.
  - The Telegram message for a part-held basket already named the court that didn't make it (ticket 08).
- **Still to do:** deploy the site. No migration or `api` change is needed.

**2026-12-08, about 22:40 GMT:** Deployed, from the agent's session.
- No migration or `api` change was needed.
- **Site:** `main` was fast-forwarded to `bookings` (2a1f5d9) and pushed. The Pages and test workflows passed. The live `app.js` and `bookings.js` match the commit byte for byte.
- **Not yet tried:** a live run with several courts. The first real booking (ticket 11) is the planned first live run.
