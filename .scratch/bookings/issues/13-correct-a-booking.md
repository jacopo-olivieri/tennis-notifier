# 13: Correct a booking's date, hour or court

**What to build:** the owner corrects a Booking recorded with the wrong date, hour or court, up to the moment it would have started, instead of calling it off and recording it again. Its players, payer and note stay as they are. Each player's calendar invite moves with it; it isn't withdrawn and sent again. Raised by the owner after ticket 05's hand check, on 2026-12-09. The spec doesn't cover it: it lets the owner change only a booking's players and note (`set_booking_players`, User Story 15).

**Blocked by:** 05

**Status:** resolved

**Why not call off and record again:** that works for calendar invites, but it loses the players, payer and note, which the owner must choose again. Once ticket 06 ships, it would also leave a wrong line in the sheet, because a called-off booking's line is left as it is. A correction is a fix to what was recorded, not a game that didn't happen.

- [x] On the Bookings tab, each line's Change form for the owner also offers the date, hours and courts, filled in from the line with the same pickers as Record a booking. Saving replaces the line's slots with the chosen ones and keeps its players, payer and note.
- [x] A correction may change how many slots there are (two courts picked instead of one, or the reverse). Bookings left over are deleted, not called off, since they never happened. Extra slots become new bookings like the others on the line.
- [x] Refused, with nothing changed and a message naming the slot: a booking on the line that has started, a new slot that has started, or a new slot already booked by another live booking. The new slots get the same free-slot warning as recording.
- [x] A booking whose amount the system saw (`source` = `tap`) can't be corrected, since its slot is what Camden charged for. Call it off instead.
- [x] Each player's calendar invite is updated in place to the new time and courts: same event, same reply, no withdrawal and new invite. `planCalendar` already pairs by shared guests; check it with a test of an hour moved and a court changed.
- [x] Once ticket 06 has shipped: the booking's sheet line moves to the new date, time and courts rather than a second line being added. If ticket 06 isn't built yet, ticket 06 must handle it instead; add a box there.
- [x] SQL tests cover moving a line, changing its number of slots, each refusal, the tap refusal, and that players, payer and note are kept. `bookingRequest`-style site helpers for the corrected form are tested with `deno test`.

## Comments

**2026-12-09:** Triage:
- **Decided by the owner:** one Change form for everything, with date, hours, courts, players and note. No separate Correct button.
- Ticket 06 is ready-for-agent. If it's built first, it should keep sheet lines keyed so that a corrected booking can move its line, not just add a new one.

**2026-12-08:** Built, not deployed yet.
- **SQL:** migration `20261210000000_correct_bookings.sql` adds `correct_bookings(owner_id, booking_ids, slots, players, note)`. It moves a line and sets its players and note in one transaction; with `slots` null only the players and note change.
  - A booking already on a chosen slot stays put. The others move to the remaining slots in time order and keep their ids. Bookings left over are deleted; extra slots become `hand` bookings with the payer of the line's first booking, even one deleted since.
  - A line holding a `tap` booking can still change its players and note; only a change to its slots is refused.
  - `set_booking_players` stays, but the API no longer calls it.
- **Edge Function:** `PATCH /bookings` takes `slots` too, calls `correct_bookings` and returns `{warnings, state}`.
  - `planCalendar` never paired entries across dates, so a corrected date would have withdrawn each calendar invite and sent a new one. Entries on different dates now pair by shared guests, below same-date pairings that share a guest.
    - **Decided by the owner (2026-12-08):** keep this. The known cost: if a run sends several changes at once (a retry after Google failed), calling off one date and recording another with the same player becomes one moved calendar invite, and the old reply carries over. Tying each calendar invite to its bookings would remove that, but it's a bigger change and not planned.
- **Site:** the Change form has the date, hours and courts pickers of Record a booking, filled from the line. New slots the latest check shows free get a "Check this." banner above the list.
- **Ticket 06** isn't built: a box was added there for moving a corrected booking's sheet line.
- **Tests:** 16 SQL tests in `tests/db/test_correct_bookings.py`; 4 `planCalendar` tests and 4 site tests.
- **Deploy:** apply the migration, then deploy `api`, then the site (an old site still works with the new API, since `slots` is optional).
- **The hand check, for the owner:** record a test booking with a player who has an email address. Change its hour and court, and check the calendar invite updates in place with the reply kept. Change its date and check the same. Add a second court and then drop it again.

**2026-12-08:** Deployed, from the agent's session.
- **Migration:** `20261210000000_correct_bookings.sql` applied to production in one transaction with `supabase db query --remote`. Only `service_role` may run `correct_bookings`, and `booking_payer_not_deleted` has its new condition.
- **`api`:** redeployed with `verify_jwt` off. An unsigned `PATCH /bookings` gets 401 `signed_out`.
- **Site:** `main` fast-forwarded to `bookings` and pushed, so Pages publishes the new Change form.
- **Still open:** the hand check, above.

**2026-12-08:** Checked by hand by the owner, with the test player Jacopo Test, on a booking for Wed 9 Dec 12:00–14:00 on Court 1.
- The Change form showed the date, hours and courts, filled in from the line. The first load showed the old form, because Pages lets browsers keep a file for 10 minutes; a hard reload fixed it.
- Moving it to another hour and court, and then to another date, updated the calendar invite in place: nothing was withdrawn and no second calendar invite arrived.
