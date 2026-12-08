# 13: Correct a booking's date, hour or court

**What to build:** the owner corrects a Booking recorded with the wrong date, hour or court, up to the moment it would have started, instead of calling it off and recording it again. Its players, payer and note stay as they are. Each player's calendar invite moves with it; it isn't withdrawn and sent again. Raised by the owner after ticket 05's hand check, on 2026-12-09. The spec doesn't cover it: it lets the owner change only a booking's players and note (`set_booking_players`, User Story 15).

**Blocked by:** 05

**Status:** needs-triage

**Why not call off and record again:** that works for calendar invites, but it loses the players, payer and note, which the owner must choose again. Once ticket 06 ships, it would also leave a wrong line in the sheet, because a called-off booking's line is left as it is. A correction is a fix to what was recorded, not a game that didn't happen.

- [ ] On the Bookings tab, each line's Change form for the owner also offers the date, hours and courts, filled in from the line with the same pickers as Record a booking. Saving replaces the line's slots with the chosen ones and keeps its players, payer and note.
- [ ] A correction may change how many slots there are (two courts picked instead of one, or the reverse). Bookings left over are deleted, not called off, since they never happened. Extra slots become new bookings like the others on the line.
- [ ] Refused, with nothing changed and a message naming the slot: a booking on the line that has started, a new slot that has started, or a new slot already booked by another live booking. The new slots get the same free-slot warning as recording.
- [ ] A booking whose amount the system saw (`source` = `tap`) can't be corrected, since its slot is what Camden charged for. Call it off instead.
- [ ] Each player's calendar invite is updated in place to the new time and courts: same event, same reply, no withdrawal and new invite. `planCalendar` already pairs by shared guests; check it with a test of an hour moved and a court changed.
- [ ] Once ticket 06 has shipped: the booking's sheet line moves to the new date, time and courts rather than a second line being added. If ticket 06 isn't built yet, ticket 06 must handle it instead; add a box there.
- [ ] SQL tests cover moving a line, changing its number of slots, each refusal, the tap refusal, and that players, payer and note are kept. `bookingRequest`-style site helpers for the corrected form are tested with `deno test`.

## Comments

**2026-12-09:** Questions for triage:
- Should one form both change players and correct slots, or should Correct be its own button beside Change and Call off? The above assumes one form, to keep the line's actions to two.
- Ticket 06 is ready-for-agent. If it's built first, it should keep sheet lines keyed so that a corrected booking can move its line, not just add a new one.
