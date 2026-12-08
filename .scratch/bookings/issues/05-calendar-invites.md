# 05: Calendar invites, with retry and a stuck notice

**What to build:** Players with an email address get a Calendar invite from Google Calendar when they are put on a Booking, kept correct as bookings change. A booking is always saved first; when Google can't be reached, the change waits, is retried, and the owner is told if it stays stuck. Spec: [bookings spec](../spec.md), How bookings become calendar entries, Google access, Data model (`calendar_entry`, `sync_state`), User Stories 21–29, Further Notes item 3.

**Blocked by:** 03, 04

**Status:** resolved

- [x] `calendar_entries()` returns one entry per player per unbroken stretch on a date, merged across back-to-back hours and side-by-side courts, and groups players whose stretch and courts are identical into one entry; the spec's three examples each produce the entries it lists
- [x] Bookings with no players produce an entry with no guests; players with no email are named in the entry's text only; called-off and started bookings produce nothing
- [x] Each event has the spec's title, the venue, London start and end times, the players per hour and the owner's note, and notifies all guests
- [x] `planCalendar` updates an existing entry in place when its stretch grows, shrinks or changes courts while keeping guests, deletes an entry whose last guest left, and plans nothing when nothing changed
- [x] Recording, changing players, calling off, and saving (renaming, changing the address) or deleting a player each reach Google in the same request when it is available; `save_player` and `delete_player` (ticket 01) must mark the sync dirty too
- [x] When Google fails, the booking is still saved, the Bookings tab shows "not sent yet" to the owner, and the regular check triggers a retry only when something is pending
- [x] After 5 failures in a row, or at once when Google reports access revoked, the owner gets one Telegram message and a banner; a later success clears both
- [x] Google trouble never withholds a Healthchecks ping
- [x] SQL tests cover the entry rules and the pending and stuck marks; `planCalendar` is tested as a pure function
- [x] Checked by hand: a test booking inviting a second address arrives, updates when an hour is added, and is withdrawn on call-off; the ticket records how it looks for a non-Google address

## Comments

**2026-12-09:** Implemented. Still to do before it's live, and the last box: set `SYNC_SECRET`, apply the migration, deploy `api`, then the hand check (below).

- **SQL** (`20261209000000_calendar_invites.sql`):
  - `calendar_entries()` merges each player's hours into stretches (gaps-and-islands), groups players with the same date, start, end and courts, and lists every booking it covers with all its players and its note. Bookings with no players merge the same way into entries with no guests; they're never grouped with players.
  - **An entry lasts until it ends, not until it starts.** Stretches are worked out from every live booking on today or later, and an entry is dropped only once its last hour is over.
    - Dropping only the started hours, as "from bookings that haven't started" reads, would shorten a game in progress (10–12 becoming 11–12) or send a second invite for the rest of it.
    - Dropping the whole entry at its start would leave a game under way deaf to changes to its later hours (story 25).
    - A booking that has started can't change, so an entry under way changes only when its later hours do.
  - `calendar_entry` keeps what was sent (`record_calendar_entry`, `forget_calendar_entry`). `sync_state` has one `calendar` row; ticket 06 adds `sheet`, and the same triggers mark it.
  - Row triggers on `booking`, `booking_player` and `player` mark every target dirty and count the change. So `save_player` and `delete_player` mark it with no change to ticket 01's functions.
    - `housekeep()` clearing bookings that have ended, and the deleted players they named, marks nothing, so it doesn't wake the Edge Function every night.
  - `mark_synced(target, as_of)` clears the mark only when the change count is still `as_of`. A timestamp can't tell, because two changes can share one.
  - `start_calendar_sync()` returns null when nothing is pending or another run holds the calendar. The hold lapses after 5 minutes, so a run that died doesn't block the rest.
  - `mark_sync_failed` returns the owner's one Telegram message after the 5th failure in a row, or at once when access is revoked. `mark_synced` clears the failures and the notice, so a later stuck spell is told again. If Telegram refuses the message, `notice_unsent` lets the next failure send it again.
  - `member_state` gives the owner `calendar: {pending, stuck, error}`. `housekeep()` forgets entries that have ended.
- **Edge Function:**
  - `calendar.ts` has `calendarEvent`, `planCalendar` and `syncCalendar`.
  - The plan pairs sent and wanted entries on the same date by the guests they share, best fit first, with ties going to the closer hours. When a shared entry splits, the guest whose hours stay the same keeps their event and their reply. A sent entry with no guests can also pair with any entry it overlaps on a court, so choosing players for a booking saved without any updates its event rather than replacing it.
  - Every write uses `sendUpdates=all`. An update reads the event first and keeps each remaining guest's reply. An event deleted by hand is made again, and one already gone counts as withdrawn.
  - Each change is recorded as soon as Google has it, so a run that fails half-way doesn't create duplicates next time.
  - Recording, changing players, calling off, and saving or deleting a player all sync after saving. Google trouble never fails the request.
  - `POST /sync` is the retry, for the owner (with `state`) or the `scan` job (`X-Sync-Secret`).
- **Scan:** `notifier/sync.py` asks `sync_pending()`, then `POST /sync` only when something is waiting. It runs after the Healthchecks ping, and on release nights too, and only prints its trouble.
- **Site:** for the owner, the Bookings tab says "Calendar invites: not sent yet" with Retry now, or a banner once stuck. Saving a player now reloads the bookings too.
- **Tests:**
  - 23 SQL tests in `tests/db/test_calendar_invites.py`: the three examples, stretches, guests, exclusions, the marks, the stuck notice and housekeep.
  - 17 `deno test`s in `calendar_test.ts`: the event, the plan, and three runs against a fake Google.
  - 5 pytest tests in `tests/test_sync.py`, and 3 site tests.
- **Runbook:** step 11 in the v1 spec, plus the `SYNC_SECRET` rows in its secrets table.
- **From the review:**
  - Fixed:
    - A game under way now follows changes to its later hours.
    - `housekeep()` no longer marks the calendar pending every night.
    - A stuck notice Telegram refused is sent again.
    - When an entry splits, the pairing keeps the event of the guest whose hours stay the same.
    - The scan retries on release nights too.
    - The SQL functions that record what was sent are named as verbs.
    - Comments follow the glossary ("withdrawals", not "cancellations").
  - Left as is:
    - The owner's sync status is in `member_state`, not `bookings_for`, which returns a list of bookings.
    - `POST /sync` borrows `list_players` as its owner check, as `GET /google` does.
    - The reauth instructions appear in both the SQL notice and the site banner.
    - `sync_state.target` has a single value until ticket 06 adds `sheet`.
- **The hand check, for the owner:** record a test booking with a player whose address is a second account, ideally a non-Google one (iCloud or Outlook). Check the invitation arrives. Add an hour and check it updates in place. Call it off and check it's withdrawn. Then note here how the invitation looks for the non-Google address.

**2026-12-09:** Deployed, from the agent's session.
- **Migration:** applied to production in one transaction with `supabase db query --remote`. Production now has its 9 functions and 3 triggers, and only `service_role` may run them. It started with nothing pending and no entries, as there are no bookings yet.
- **`SYNC_SECRET`:** a random 32-byte hex string, set as an Edge Function secret and a GitHub secret. It was never printed, and the temporary file holding it was deleted.
- **`api`:** redeployed with `verify_jwt` off.
- **Checked live:**
  - `POST /sync` with a wrong secret gets 401 `signed_out`.
  - With the right secret and nothing pending, it answers `idle`.
  - With the mark set by hand, it answers `synced`: the Google token refreshed, the empty plan ran, and the mark cleared with no failures.
- **`main` pushed** (fast-forward from ticket 03), so the scan's retry and the Bookings tab's notice are live too.
  - The first scan on the new code pinged Healthchecks. Nothing was pending, so it didn't wake the Edge Function.
  - Pages failed three times with "No artifacts named github-pages were found" right after a successful upload (actions/deploy-pages#451). Its workflow now uploads and deploys in separate jobs, and the site deployed; `bookings.js` serves `calendarNotice`.
- **Still open:** the hand check.

**2026-12-09:** Every change failed in production after the deploy, and is fixed.
- **What happened:** adding a player on the site gave "Couldn't save that player". Recording, changing or calling off a booking failed the same way.
- **Why:** Supabase loads `pg_safeupdate` for requests through its API, and it refuses an UPDATE without a WHERE clause. `mark_dirty()` updated `sync_state` without one, so each change was rolled back with "UPDATE requires a WHERE clause". Nothing was lost; only player ids 2–7 were used up. The local test database doesn't load the extension, so every test passed.
- **Fix:**
  - `20261209120000_mark_dirty_where.sql` replaces `mark_dirty()`, adding a WHERE that matches every row. It was applied to production in one transaction.
  - `tests/test_migrations_update_with_where.py` checks that every function's latest UPDATE and DELETE has a WHERE. It failed on `mark_dirty` before the fix.
- **Checked live:** `PATCH /players/1` as the owner, with Andrea's name and email unchanged, returned 200. The change was counted and sent in the same request, leaving nothing pending and no failures.

**2026-12-09:** Checked by hand by the owner, with a test player at their LSE address (Microsoft 365, not Google).
- The calendar invite arrived.
- Recording the next hour on the same court with the same player updated that calendar invite to cover both hours, rather than sending a second one.
- Calling it off withdrew it.
- The owner reported no problems with how it shows in Outlook.

The owner noted that a booking's date, hour or court can't be corrected after a typo. Calling it off and recording it again is the only way. No ticket covers this yet.

**2026-12-08:** How it looks for a Gmail address, checked by the owner with a second Gmail account as a player.
- Google's record of the event (read with a temporary owner-only readout, since removed) had the Gmail address as a guest, added in place when the owner changed the players.
- The event appeared on that account's Google Calendar, but no invitation email arrived, not even in spam.
- **Why:** a guest who uses Google Calendar gets the event put on their calendar, and their own settings decide whether they're also emailed (Calendar settings → their calendar → Other notifications → New events: Email or None; support.google.com/calendar/answer/37242). Guests on other providers (the LSE Microsoft 365 address) are always emailed. Nothing in Google's docs suppresses invitations from an unverified app or an app-created calendar.
- **Nothing to change in the code.** Gmail players who want the email set New events (and Changed and Cancelled events) to Email.
