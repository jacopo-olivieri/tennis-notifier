# 06: Sheet lines

**What to build:** every Booking shows up in the owner's existing `bookings` table in Google Sheets, one line per date, start time and payer, so the sheet keeps splitting costs with no typing. Spec: [bookings spec](../spec.md), How bookings become sheet lines, Data model (`sheet_line`), User Stories 30–36. Confirm with the owner that splitting lines by payer is what they want before building.

**Blocked by:** 04, 05

**Status:** ready-for-agent

- [ ] `sheet_lines()` groups bookings by date, hour and payer, with courts in ascending order joined as "2 & 3"
- [ ] The system writes `date`, `time`, `court`, `paid_by` and each matching player's tick box, and never writes `players`, `cost_player`, `notes` or any column it doesn't recognise
- [ ] `cost` is written only when every booking in the line has a known amount and the total differs from what the system last wrote
- [ ] A line is found again by the key it was last written under, so changing the payer rewrites that line instead of adding another
- [ ] Lines the system didn't create are never changed, and a called-off booking's line is left as it is
- [ ] A corrected booking (ticket 13, `correct_bookings`) moves its line to the new date, time and courts rather than adding a second line. A correction updates the booking rows in place, keeping their ids, and deletes bookings left over (they never happened), so key lines in a way that can find a line again after its bookings' date, hour or court changed
- [ ] A player with no matching column is reported as a warning on the Bookings tab, and is ticked on the next run after the owner adds the column
- [ ] Dates and times land as real dates and times whatever the sheet's locale
- [ ] Sheet writes use the same pending, retry and stuck-notice mechanism as calendar invites
- [ ] SQL tests cover the grouping and amounts; `planSheet` is tested as a pure function for append, find-by-old-key, ticks, cost, unknown players and untouched columns
