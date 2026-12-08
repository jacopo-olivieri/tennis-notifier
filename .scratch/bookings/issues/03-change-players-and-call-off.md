# 03: Change players and call off

**What to build:** the owner changes who plays in a Booking until it starts, adds a new Player without leaving the booking form, and calls a booking off. Old bookings are cleared automatically. Spec: [bookings spec](../spec.md), `set_booking_players`, `call_off`, `housekeep()`, User Stories 2, 6, 15–17 and 51.

**Blocked by:** 02

**Status:** resolved

- [x] The owner can set the players and note of one or several bookings at once; this is refused once a booking has started
- [x] A new player can be created from the player picker while recording or editing a booking
- [x] Calling off marks the booking called off; it disappears from every member's list and nothing else about it changes
- [x] Deleting a player removes them from bookings that haven't started and leaves started ones as they were
- [x] Deleting a player who paid for a booking doesn't turn it into one the owner paid for. Today `booking.paid_by` is set to null, which means the owner, when the payer is deleted (ticket 02 review)
- [x] `housekeep()` deletes bookings 30 days after their hour and nothing sooner
- [x] Only the owner can do any of this
- [x] SQL tests cover the started-booking refusal, calling off, the player deletion rule and the 30-day boundary

## Comments

**2026-12-08:** Implemented. Still to do by hand:
1. Apply `supabase/migrations/20261208180000_change_bookings.sql` in the Supabase SQL editor.
2. Redeploy the function: `npx supabase functions deploy api --project-ref <ref> --no-verify-jwt`.
3. Push main so Pages publishes `site/`.

- **SQL** (new migration, with 12 tests in `tests/db/test_change_bookings.py`):
  - `set_booking_players(owner_id, booking_ids, players, note)` replaces the players and note of every booking listed. The note is in the signature because the ticket asks for it.
  - `call_off(owner_id, booking_ids)` sets `called_off_at` and nothing else. The slot is free to record again.
  - Both go through `changeable_bookings`. An unknown id, or none, is bad data (22023). A booking that has started or been called off is refused with 55000 and a message such as "Court 2 at 15:00 on Thu 15 Oct has already started.", and nothing changes. Calling off a started booking is refused too: the site never shows one, and its invites are past.
  - Deleting a player takes them off bookings that haven't started.
    - A player still named on a booking (as a player on a started one, or as the payer of any) is kept, marked `deleted_at`, so the payer stays the payer. One named nowhere is deleted outright.
    - A deleted player is out of `list_players` and can't be saved.
    - A trigger refuses a deleted player as a booking's player or payer with 55000 (a 409), e.g. "Anna has been deleted from your players.". This covers a form left open while the player was deleted.
    - The foreign keys no longer cascade or set null.
  - `housekeep()` deletes bookings once 30 days have passed since their hour started, called off or not. Then it deletes marked players no booking names any more.
- **Edge Function:**
  - `PATCH /bookings {ids, players, note}` and `POST /bookings/call-off {ids}` both return `{state}`.
  - A refusal is 409 `{error: "refused", message}`, as for recording.
- **Site:**
  - Each line of the owner's Bookings list has Change and Call off.
    - Change opens the players and note in place, for every booking on the line.
    - Call off asks first.
  - Both player pickers (record and change) have New player and Email fields with an Add button. The new player is chosen at once. Enter in those fields adds the player, not the form.
  - Deleting a player reloads the bookings too.
  - The owner's bookings merge into a line only when the player ids match, not just the names.
  - New helpers `changeForm` and `changeRequest`, with 4 new `deno test`s.
- Checked in a browser against a stub API:
  - Adding "Cy" from the change form chose them.
  - Saving sent `{ids: [1, 2], players: [1, 4], note: "rackets"}` and showed "Booking changed.".
  - Call off removed the line.
  - Deleting Anna showed "No players yet" on her booking.
  - A plain member sees no Change, Call off or Add.
- **From the review:**
  - Fixed:
    - A deleted player chosen on a stale form got a generic 400. It now gets the 409 refusal naming them.
    - `ownerCall` now shows a 409's message itself, so `bookingCall` is no longer a copy of it.
    - The repeated line-id expressions became `lineIds(line)`.
    - The change form's "Cancel" is now "Don't change" (`close-change`). The glossary keeps "cancel" for a slot coming free.
    - The call-off comment no longer mentions the sheet.
    - The test fixture says outright that two players share a name.
  - Left for later tickets:
    - `housekeep()` will also clear calendar and sheet bookkeeping and finished holds once those tables exist.
    - Withdrawing calendar invites on deletion or call-off comes with ticket 05.
  - Left as is:
    - The "has started" expression and the refusal wording repeat `record_bookings`, as ticket 02 left them.
    - `set_booking_players` keeps the spec's name, though it also sets the note.
    - The housekeep tests stay beside the other booking-change tests.
    - Soft-deleting players goes beyond the spec's data model. It is the smallest way to keep a deleted payer as the payer. A deleted player's name and email stay until 30 days after their last booking.
  - For the owner: bookings are cleared 30 days after their hour *starts*. User Story 51 says "after they are played", which would be an hour later.

**2026-12-08:** Live.
- The owner ran the migration in the SQL editor. All nine of its functions in production match the reviewed file.
- `api` was redeployed with `verify_jwt` off. An unsigned `PATCH /bookings` or `POST /bookings/call-off` now gets 401 `signed_out`, and an unknown route still gets 404.
- Main was pushed so Pages publishes Change, Call off and the new-player fields.
