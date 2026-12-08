# 09: A paid hold becomes a booking

**What to build:** after paying on Camden's page, the owner presses "I've paid" and the Hold turns into Bookings, ready for Players, Calendar invites and the sheet. A hold that lapses unpaid can be dismissed. Spec: [bookings spec](../spec.md), The Camden Active booking run (Becoming a booking), `confirm_hold`, `dismiss_hold`, User Stories 19, 44 and 45.

**Blocked by:** 08

**Status:** deployed; first used on the first real booking (ticket 11)

- [x] "I've paid" creates one booking per slot in the hold, marked as made by tap, paid by the owner, each with its share of the amount charged
- [x] The new bookings behave like recorded ones: players can be chosen, and calendar invites and sheet lines follow where those tickets are done, with the sheet's cost filled in
- [x] An open hold shows its expiry; past its expiry it stays listed for the owner with "I've paid" and "Dismiss" until one is pressed or its slot starts
- [x] Dismissing removes the hold and creates nothing
- [x] Confirming a hold twice, or a hold whose slot already has a booking, creates no duplicates
- [x] `housekeep()` removes finished and long-lapsed holds
- [x] SQL tests cover confirming, the amount shares, expiry, dismissal and the duplicate case

**2026-12-08, built:**
- **SQL** (`20261213000000_confirm_holds.sql`): `hold.confirmed_at`. `confirm_hold(owner, hold)` makes one booking per slot (source `tap`, paid by the owner, no players), skipping a slot that already has a live booking, and returns how many it made: 0 when already confirmed, null for no such hold; a dismissed hold is refused (55000). Shares are the amount split in pennies, the spare pennies going to the earliest slots, so they add up to the charge. The insert marks the calendar and sheet pending like any booking, and `sheet_lines()` carries each share as the cost. `dismiss_hold` marks it dismissed and leaves a confirmed hold's bookings alone. A hold whose hour has started can still be confirmed (the court was paid for); the site stops offering it then. `open_holds()` leaves out confirmed holds and `start_hold` no longer counts them (their bookings do). `housekeep()` needed no change: it already deletes every hold, finished or lapsed, once its hours are over, and keeping a finished one until then lets a stale second "I've paid" find it and make nothing.
- **API**: `POST /holds/:id/paid` → `{made, state}` and syncs; `DELETE /holds/:id` → `{state}`; 404 for no such hold.
- **Site**: each open hold has "I've paid"; a lapsed one also has "Dismiss" (with a confirm). A lapsed hold with no known expiry now says "The payment link has lapsed" rather than "lapsed at null".
- **Review, 2026-12-08**: `confirm_hold` marks a booking `tap` even when the amount wasn't read, and `correct_bookings` refuses to move `tap` bookings; left as is, since the booking was made by tap. A booking confirmed after its hour has ended isn't marked dirty (`mark_dirty` skips ended bookings), so its sheet line waits for the next change.
- **Left for ticket 12**: the scan job calling `confirm_hold` on its own. It takes an owner id, like the other owner functions.

**2026-12-08, deployed** from the agent's session.
- **Before:** production had no holds, no run under way and no `confirm_hold`.
- **Migration:** `20261213000000_confirm_holds.sql` was applied in one transaction with `supabase db query --remote`. Only `service_role` may run `confirm_hold`, `dismiss_hold`, `open_holds` and `start_hold`, and `hold.confirmed_at` exists.
- **`api`:** redeployed with `verify_jwt` off. Without a session, `POST /holds/:id/paid` and `DELETE /holds/:id` answer 401, and an unknown route answers 404.
- **Site:** `main` was fast-forwarded to `bookings` and pushed. Pages published, the live `app.js` has "I've paid" and "Dismiss", and the test workflow passed.
