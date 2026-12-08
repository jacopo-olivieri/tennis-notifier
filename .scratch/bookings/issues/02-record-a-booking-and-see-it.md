# 02: Record a booking and see it

**What to build:** the owner records a Booking made by hand on Camden Active by choosing the date, one or more hours, one or more courts, the Players, who paid and an optional note. Every member sees upcoming bookings in the Bookings tab. Spec: [bookings spec](../spec.md), Data model (`booking`, `booking_player`), `record_bookings`, `bookings_for`, User Stories 8–14 and 18–20.

**Blocked by:** 01

**Status:** resolved

- [x] Recording creates one booking per court and hour chosen, all with the same players, payer and note
- [x] A booking can be saved with no players, and with a payer who is any player (the owner by default)
- [x] A slot that has already started, or that the group already has a live booking for, is refused
- [x] A slot the latest check shows as free is accepted and returned as a warning, which the site shows
- [x] Only the owner can record; anyone else gets 403
- [x] `GET /state` gives every member the upcoming bookings with date, hour, court and player names, and never an email address
- [x] The Bookings tab lists upcoming bookings for every member, with side-by-side courts and back-to-back hours that share players shown as one line (e.g. "Thu 12 Nov 15:00 · Courts 2 & 3")
- [x] SQL tests cover the refusals, the warning, the no-player case and what members receive; the display merging is tested as a pure site helper

## Comments

**2026-12-08:** Implemented. Still to do by hand:
1. Apply `supabase/migrations/20261208120000_bookings.sql` in the Supabase SQL editor.
2. Redeploy the function: `npx supabase functions deploy api --project-ref <ref> --no-verify-jwt`.
3. Push main so Pages publishes `site/`.

- **SQL** (new migration, with 19 tests in `tests/db/test_bookings.py`):
  - `booking` and `booking_player` as in the spec. A partial unique index keeps one live booking per court, date and hour. `paid_by` null means the owner paid. For now, deleting a player removes them from every booking, past ones included, and clears them as payer. Ticket 03 must narrow this to bookings that haven't started.
  - `record_bookings(owner_id, slots, players, paid_by, note)` checks for the owner first (42501). It refuses no slots or unknown ids as bad data (22…/23…). A slot that has started or already has a live booking is refused with SQLSTATE 55000 and a message such as "Court 2 at 15:00 on Thu 15 Oct is already booked.", and nothing is recorded. It returns `{warnings}`, listing the slots the snapshot shows as free.
  - `bookings_for(member)` lists upcoming live bookings with player names and the note. The owner's also carry `id`, `paid_by` (a name) and `player_ids`. There are never email addresses. `member_state` now includes it as `bookings`, so `GET /state` carries them.
- **Edge Function:** `POST /bookings {slots, players, paid_by, note}` returns `{warnings, state}`. SQLSTATE 55000 becomes 409 `{error: "refused", message}`.
- **Site:**
  - Every member's Bookings tab lists the merged lines (`bookingLines`, 11 `deno test`s). Courts at the same hour merge, then back-to-back hours with the same courts. Lines merge only when the players, note and payer match, so a line never names a court that isn't booked for all of its hours.
  - The owner also gets a "Record a booking" card with a date, hour, court and player picker, who paid ("Me" by default) and a note. `bookingRequest` turns the form into slots and catches hours that have started. `freeWarning` words the warning, which stays on the form.
- Checked in a browser against a stub API:
  - Recording two courts for two hours shows one line, "Thu 10 Dec 15:00–17:00 · Courts 2 & 3", with the warning for a slot the stub shows free.
  - Recording again is refused with the server's message, and an hour that has started is caught on the site.
  - A plain member sees the line without the form, the payer or any email address.
- **From the review:**
  - Fixed:
    - Two requests racing for the same slot got a generic 400. The losing one now gets the 409 refusal ("One of those courts was booked a moment ago.").
    - Renamed the form state `rec` to `newBooking`, to match `newPlayer`.
    - Changed "games" to "lines" in a comment, per the glossary.
    - Removed a repeated sort.
  - Left for ticket 03:
    - `paid_by` null means "the owner paid", and the foreign key sets it to null when the payer is deleted. So deleting a player who paid silently credits their bookings to the owner. Ticket 03 now has a line for this.
    - The cascade from `booking_player` also reaches past bookings.
  - Left as is:
    - `bookings_for` merges nothing and gives the owner no emails. The ticket puts merging in the site helper, and the owner gets emails from `GET /players`.
    - Lines merge only when the note and payer also match.
    - The "has started" expression repeats as it does in earlier migrations.

**2026-12-08:** Live. The owner ran the migration in the SQL editor. `api` was redeployed (version 5, `verify_jwt` off): an unsigned `POST /bookings` now gets 401 `signed_out` where it used to get 404. Main was pushed so Pages publishes the record form and the bookings list.
