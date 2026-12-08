# 06: Sheet lines

**What to build:** every Booking shows up in the owner's existing `bookings` table in Google Sheets, one line per booking (one court, one hour; decided 2026-12-08, see Comments), so the sheet keeps splitting costs with no typing. Spec: [bookings spec](../spec.md), How bookings become sheet lines, Data model (`sheet_line`), User Stories 30–36. Confirm with the owner that splitting lines by payer is what they want before building.

**Blocked by:** 04, 05

**Status:** resolved

- [x] ~~`sheet_lines()` groups bookings by date, hour and payer, with courts in ascending order joined as "2 & 3"~~ `sheet_lines()` returns one line per booking (one court, one hour), decided with the owner on 2026-12-08; see Comments
- [x] The system writes `date`, `time`, `court`, `paid_by` and each matching player's tick box, and never writes `players`, `cost_player`, `notes` or any column it doesn't recognise
- [x] `cost` is written only when ~~every booking in the line has~~ the booking has a known amount and ~~the total~~ it differs from what the system last wrote
- [x] A line is found again by the key it was last written under, so changing the payer rewrites that line instead of adding another
- [x] Lines the system didn't create are never changed, and a called-off booking's line is left as it is
- [x] A corrected booking (ticket 13, `correct_bookings`) moves its line to the new date, time and courts rather than adding a second line. A correction updates the booking rows in place, keeping their ids, and deletes bookings left over (they never happened), so key lines in a way that can find a line again after its bookings' date, hour or court changed
- [x] A player with no matching column is reported as a warning on the Bookings tab, and is ticked on the next run after the owner adds the column
- [x] Dates and times land as real dates and times whatever the sheet's locale
- [x] Sheet writes use the same pending, retry and stuck-notice mechanism as calendar invites
- [x] SQL tests cover the ~~grouping~~ lines and amounts; `planSheet` is tested as a pure function for append, find-by-old-key, ticks, cost, unknown players and untouched columns
- [x] Checked by hand: a test booking appears in the sheet as a real date and time; changing its players updates the ticks; correcting it moves the line; calling it off leaves the line

## Comments

**2026-12-08:** Decided by the owner, asked to confirm splitting lines by payer: "do what's best from data science perspective and i can update the sheet accordingly". So **one line per booking** (one court, one hour), not one per date, hour and payer with courts joined as "2 & 3".
- Tidy data: `court` stays a number, `paid_by` is one name per line without a rule, and each line's cost is one court's cost.
- A line belongs to one booking, so a correction (same booking id, new slot) moves exactly its line, and a booking a correction deletes takes its line with it. Merging or splitting lines can't happen.
- **For the owner:** past lines typed as "2 & 3" stay as they are; split them by hand if the sheet's formulas should read them the same way. The spec, its user stories 30–31 and the ADR say one line per booking now.

**2026-12-08:** Built, not deployed yet.
- **SQL** (`20261211000000_sheet_lines.sql`):
  - `sheet_lines()`: one line per live booking, ended ones too until `housekeep()` clears them. `paid_by` is the payer's name, or the owner's first name (from Telegram) when the owner paid.
  - `sheet_line` keeps, for each line the system wrote, its booking and the key it was last written under (date, hour, court, payer), the cost last written and a hash of the rest. Its `booking_id` turns null when a correction deletes the booking.
  - `sync_state` gains a `sheet` row, pending from the migration so existing bookings are written at the first run, and a `warnings` column. The existing triggers mark it with every change.
  - `start_sheet_sync()` hands over the lines wanted, the managed lines (live, called off or gone) and every player's name. It also starts while warnings are open, so Retry now checks the sheet again; `sync_pending()` ignores warnings, so the scan job isn't woken for them.
  - `record_sheet_sync(lines, forget, warnings)` records a run once the sheet has it.
  - `mark_sync_failed` words the stuck notice for the sheet ("The booking sheet isn't being updated…"). `member_state` gives the owner `sheet: {pending, stuck, error, warnings}`. `housekeep()` forgets a line before deleting its booking, so it never looks deleted by a correction.
- **Edge Function:**
  - `sheet.ts` has `planSheet` and `syncSheet`. The retry loop moved from `calendar.ts` to `syncTarget` in `google.ts`, shared by both.
  - `planSheet`: columns by header without regard to case; player columns by first name, never `players`, `cost_player` or `notes`. Dates and times are written as the sheet's serial numbers, which don't depend on its locale. A managed line is found by its last key among rows read back (date and time as serial numbers, or typed as text), unchanged lines aren't written, a called-off booking's line is left and forgotten, and a deleted booking's line is deleted.
  - Warnings: a player with no column; a `date` or `time` column that isn't a Date or Time column (dates would show as numbers); no `cost` column when an amount is known. A table without `date`, `time`, `court` or `paid_by` fails the run instead, since lines couldn't be found again.
  - `syncSheet` reads the table (Sheets tables API, as ticket 04's check), writes the whole plan in one `batchUpdate`, which Sheets applies whole or not at all, then records it. Each cell is written on its own, so nothing else on a row changes. New lines use `appendCells` with the table's id.
  - Every change, and `POST /sync`, now runs the calendar and then the sheet; `POST /sync` answers `{calendar, sheet}`.
- **Site:** the owner's Bookings tab says "Sheet lines: not written yet", or a banner once stuck, and a banner per warning, with one Retry now after the last notice. Checked in the browser against a stubbed API: the warning shows, and Retry now clears it with "Sheet updated."
- **Tests:** 11 SQL tests in `tests/db/test_sheet_lines.py`; 20 `deno test`s in `sheet_test.ts` (16 for `planSheet`, 4 runs against a fake Google); 3 site tests.
- **Not verified, for the hand check:** the Sheets API calls aren't automated (spec). Two things only the real sheet can show: that `appendCells` with a `tableId` adds the row inside the table, and that the owner's `date` and `time` columns are Date and Time columns (the banner says if not).
- **From the review:**
  - Fixed:
    - A change that reached the sheet only after its booking ended was lost, and so was a tick for a column added after the game. Lines now stay managed until `housekeep()` clears the booking, 30 days on; unchanged ones cost a comparison, not a write.
    - Deleting a line removed the whole sheet row. It now removes only the table's cells on that row (`deleteRange`, shifting rows up).
    - With no owner on record, `paid_by` was null and the run crashed; it's now blank.
    - The retry loop is in its own `sync.ts`; the Google timeout is defined once; "Sheet line" is in the glossary.
  - Left as is, known risks:
    - If the batch reaches the sheet but recording it fails, the next run can't find the new or moved lines and appends them again, leaving duplicates to delete by hand. Recording first would trade this for stale rows when the batch fails, which is likelier.
    - A line is found by its last key, as the spec chose. If the owner deletes or retypes a system line and another row has the same date, time, court and payer, that row is taken for it.
    - Renaming a player leaves their old column's ticks as they were; the new name gets a "no column" warning until the column is renamed too.
    - Appended lines leave every column the system doesn't fill empty, including `players` and `cost_player`. Sheets tables don't fill formulas down, so if those are per-row formulas the owner fills them in, or makes them whole-column formulas.
- **Deploy:** apply the migration, deploy `api`, then the site. The first run writes every live booking in the database (up to 30 days back). Before deploying, check production for bookings the owner has already typed into the sheet by hand: those would appear twice, so delete one copy afterwards.
- **The hand check, for the owner:** record a test booking for a player with a column; check the line shows a real date and time, the court, `paid_by` and the tick. Change its players, then correct its hour, and check the same line changes. Call it off and check the line stays. Then delete the test line by hand.

**2026-12-08:** Deployed, from the agent's session.
- **Before:** production held two live bookings, the test bookings for Wed 9 Dec on Court 2 at 14:00 and 15:00 (player Jacopo Test, paid by the owner), and two called-off ones. None was typed into the sheet by hand, so the first run makes no duplicates.
- **Migration:** `20261211000000_sheet_lines.sql` applied to production in one transaction with `supabase db query --remote`. The `sheet` row started pending; only `service_role` may run the new functions (`anon` and `authenticated` can't).
- **`api`:** redeployed with `verify_jwt` off.
- **First run:** `POST /sync` as the owner, with a session signed from `SESSION_SECRET`, answered `sheet: synced` with no warnings. So the table was found, its `date` and `time` columns are Date and Time columns, and "Jacopo" has a column. `sheet_line` now holds the two test bookings' lines (Court 2, 14:00 and 15:00, `paid_by` Jacopo).
- **Site:** `main` fast-forwarded to `bookings` and pushed; Pages published and serves the sheet notices, and CI passed.
- **Still open:** the hand check, above. Start from the two test lines: check they're inside the `bookings` table with real dates and times and Jacopo ticked, then change, correct and call off as described, and delete them by hand at the end.

**2026-12-08:** The first lines went to the wrong tab, and are fixed.
- **What happened:** the owner couldn't find the two test lines. A temporary owner-only readout of the sheet, deployed and removed again, showed them on the **summary** tab, rows 198–199. `appendCells` with the table's `tableId` wrote to the first tab instead, although Google's reference says `tableId` takes precedence over `sheetId`. The tests' fake Google couldn't catch this.
- **Fix** (`e0d9be9`): a new line goes in the table's first blank row; otherwise rows are inserted right below the table, formatted like the row above (`insertDimension`, `inheritFromBefore`), and the table is stretched over them (`updateTable`). Then its cells are written one by one, as for existing lines.
- **Production:** the two lines' `sheet_line` rows were forgotten and the sheet marked pending, then `POST /sync` as the owner wrote them again. The readout confirmed rows 10 and 11 of `bookings`, inside the table (now rows 1–11), reading `09/12/2026`, `14:00`, `2`, `Jacopo`, with Jacopo ticked.
- **Learned about the sheet:**
  - `cost`, `players` and `cost_player` are calculated: the new lines got 14.30, 1 and 14.30 without the system writing them. When tap-to-book starts writing `cost`, check that this doesn't overwrite the formula.
  - `date` and `time` have no column type, so the type warning can't fire; new rows take the date and time format of the row above. `court` is a Text column.
- **For the owner:** delete the two stray lines at the bottom of the summary tab (rows 198–199) by hand. They aren't managed and nothing will touch them.

**2026-12-08:** Checked by hand by the owner, with the two test bookings (Wed 9 Dec, Court 2, 14:00 and 15:00).
- Both lines were in the `bookings` table, and the stray lines on the summary tab were where the readout said.
- Changing the players updated the ticks on the same two lines. Changing the hour moved the same two lines to the new times; no line was added.
- Calling off left both lines as they were. The owner asked why: by user story 17, the court was paid for and Camden doesn't refund, so the line keeps its cost in the split. The owner deletes test lines by hand.

**2026-12-08:** Decided by the owner after the hand check: calling a booking off **deletes its sheet line**, replacing "a called-off booking's line is left as it is" (spec, user story 17). "The money is spent but I essentially have a voucher and I would delete anyway."
- `planSheet` now deletes a called-off booking's line as it does a deleted one's (`deleteRange` on the table's cells, rows below shift up), and stops managing it. A line the owner already removed is just forgotten.
- The Call off confirmation now says the booking leaves the sheet too. Spec (story 17, How bookings become sheet lines), v1 runbook step 12, ADR and glossary updated.
