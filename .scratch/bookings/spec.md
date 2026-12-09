# Spec: bookings, calendar invites and tap-to-book

Status: ready-for-agent
Builds on: [Spec: Lincoln's Inn Fields court notifier (v1)](../tennis-notifier/spec.md)
Decision record: [Google Calendar sends calendar invites, and the owner's Google Sheet is the long-term record](../../docs/adr/0001-google-calendar-and-sheet-for-bookings.md)
Platform facts: [Camden Active booking platform](../../docs/research/camden_active_platform.md)

Terms follow `GLOSSARY.md`: Slot, Hold, Booking, Player, Calendar invite, Call off, plus the v1 terms. Decided with the owner in a grilling session on 2026-12-08.

## Problem Statement

The notifier tells the owner when a court is free, and then everything is done by hand. Booking means logging in to a slow council site, finding the court again, checking the basket and reaching the payment page: several pages at about 7 seconds each. Once a court is booked, the owner tells the players by message, each of them adds it to a calendar or forgets, and the owner types a line into a Google Sheet that splits the cost. Three of the last eight games were two courts at once, which doubles the booking work.

v1 ruled booking out. This effort reverses that for the owner only, and only up to the payment page.

## Solution

Two parts, built in this order.

**Part 1: bookings, players and calendar invites.** The site gets a Bookings tab that every member can see. The owner records a Booking there (one court, one hour), chooses its Players from an address book only the owner sees, and says who paid. Each player with an email address gets a Calendar invite from Google Calendar; changing the players or calling the booking off updates or withdraws it. The same booking appears as a line in the owner's existing Google Sheet, which keeps splitting the cost.

**Part 2: tap-to-book.** Wherever the site shows the owner a free court in a watched hour, there is a Book control. The owner ticks one or more courts and presses Book. The system logs in to Camden Active with the owner's account, puts the courts in the basket, presses "Proceed to payment" and sends the owner's browser to Camden's payment page, with the same link sent by Telegram. The owner pays there. Once paid, the Hold becomes Bookings, and Part 1 takes over.

Part 1 is useful without Part 2, because a booking made by hand on Camden Active can be recorded too.

## User Stories

### Players

1. As the owner, I want an address book of players with a name and an optional email address, so that I can choose who plays without retyping addresses.
2. As the owner, I want to add a new player while filling in a booking, so that a new face doesn't need a separate setup step.
3. As the owner, I want players to be separate from members, so that friends who don't use Telegram can still play and get calendar invites.
4. As the owner, I want to be on a booking only when I pick myself, so that courts I book for other people don't land in my calendar.
5. As the owner, I want a player with no email address to be allowed on a booking, so that a missing address never stops me recording who played.
6. As the owner, I want deleting a player to take them off upcoming bookings and withdraw their calendar invites, so that nobody keeps stale entries.
7. As a player, I want my email address shown to nobody on the site except the owner, so that being in the address book doesn't expose it to the group.

### Recording bookings

8. As the owner, I want to record a booking I made by hand on Camden Active by choosing the date, hour or hours, court or courts, players and who paid, so that calendar invites and the sheet work without tap-to-book.
9. As the owner, I want to pick the players once for several courts at the same hour, so that a four-person game on two courts is one action.
10. As the owner, I want to record a booking another player paid for, so that their courts get calendar invites and a sheet line too.
11. As the owner, I want a warning, not a refusal, when the latest check shows that court still free at that hour, so that a wrong court or date is caught without a stale check blocking me.
12. As the owner, I want to save a booking before choosing any players, so that I can grab the court first and find players after.
13. As the owner, I want to record only bookings that haven't started, so that the site isn't a back-office for history I can type into the sheet.
14. As the owner, I want to add an optional note to a booking, so that players see things like "bring balls" in their calendar.
15. As the owner, I want to add and remove players on a booking until it starts, so that the booking follows changes of plan.
16. As the owner, I want to call off a booking, so that every player's calendar invite is withdrawn when rain or illness stops play.
17. As the owner, I want calling off to change nothing on Camden Active and to delete the booking's sheet line, so that the sheet lists only courts played and I claim any rain credit myself. (Revised 2026-12-08: the session had the sheet left as it is.)

### Seeing bookings

18. As a member, I want a Bookings tab listing upcoming bookings with date, hour, court and player names, so that I know what the group already has.
19. As a member, I want not to see players' email addresses or the owner's unpaid holds, so that I only see what is settled and meant for me.
20. As a member, I want bookings on side-by-side courts and back-to-back hours with the same players shown as one line, so that the list reads like games, not slots.

### Calendar invites

21. As a player, I want one calendar entry for everything I play in an unbroken stretch on a date, across back-to-back hours and side-by-side courts, so that a two-court or two-hour game is one entry.
22. As a player, I want the entry to say the courts, the venue and the time, and to carry the owner's note, so that I know where to go.
23. As a player, I want to see who else is playing, so that I know the group.
24. As a player, I want to accept or decline the way I do for any calendar invitation, so that the owner sees who is coming.
25. As a player, I want my entry updated when hours or courts are added, and withdrawn when I'm taken off or the booking is called off, so that my calendar is never wrong.
26. As a player with an iCloud or Outlook address, I want a usable invitation by email, so that I'm not left out for not using Google.
27. As the owner, I want every booking on a dedicated tennis calendar in my Google account, so that I can see all of them without them crowding my main calendar.
28. As the owner, I want a booking still saved when Google can't be reached, marked "not sent yet" and retried automatically, so that I never lose a booking to a Google hiccup.
29. As the owner, I want a Telegram message and a banner on the Bookings tab when sending stays stuck, so that I know to re-authorise Google.

### The sheet

30. As the owner, I want each booking (one court, one hour) to become one line in my existing `bookings` table, so that the sheet stays tidy data I can split costs and filter by. (Revised while building ticket 06: the session had one line per date and start time with courts joined as "2 & 3".)
31. As the owner, I want `paid_by` to be one name per line, which one line per booking gives without a rule.
32. As the owner, I want the system to tick each player's box and fill `date`, `time`, `court` and `paid_by`, and never touch `players`, `cost_player` or `notes`, so that my formulas keep working.
33. As the owner, I want `cost` filled in when the system saw the amount charged and left alone otherwise, so that it never guesses a price.
34. As the owner, I want a warning on the Bookings tab when a player has no column in the sheet, so that I know to add the column, after which the tick appears.
35. As the owner, I want changes to flow from the site to the sheet only, so that there is one place to change who played.
36. As the owner, I want lines the system didn't create never touched, so that my hand-typed history is safe.

### Tap-to-book

37. As the owner, I want a Book control in place of the court links under my watched hours on Single dates, so that booking starts where I already look.
38. As the owner, I want the Bookings tab to open with every free court in my watched hours for the next five weeks, soonest first, so that one screen shows what I can book and what I have booked.
39. As the owner, I want to tick two courts at the same hour and book them together, so that I pay once and the second court isn't at risk while I pay for the first.
40. As the owner, I want to see "Holding Court 1…" while the system works, so that I know the roughly 30-second wait is normal.
41. As the owner, I want my browser taken straight to Camden's payment page with the amount filled in, so that I only have to pay.
42. As the owner, I want the payment link sent to me on Telegram as well, so that closing the tab doesn't lose the hold.
43. As the owner, I want to be told before paying if one of the courts I ticked had already gone, so that I can decide whether the other is still worth having.
44. As the owner, I want a paid hold to become bookings without my doing anything, with an "I've paid" button in case that fails, so that I can add players straight away.
45. As the owner, I want an unpaid hold shown with its expiry time and dropped once it lapses, so that the site doesn't claim a court I don't have.
46. As the owner, I want to be the only one who can book, so that nobody else can spend through my Camden Active account.
47. As another member, I want to keep the plain links to Camden Active, so that I can still book by hand with my own account.
48. As the owner, I want a clear message when Camden Active refuses or changes its pages, with nothing left half-done silently, so that I can finish by hand.

### Setup and operation

49. As the owner, I want to authorise Google once with a script on my Mac, so that there is no sign-in flow on the site for one person.
50. As the owner, I want my Camden Active password and Google access held as deployment secrets, never in the database or the repo, so that a database leak or the public repo exposes neither.
51. As the owner, I want old bookings cleared from the database 30 days after they are played, so that the free tier is never exceeded and the sheet remains the history.

## Implementation Decisions

### Where things run

- **SQL functions** hold the rules, as in v1: who may do what, how bookings merge into calendar entries and sheet lines, and what is pending. They use `london_now()` as the only clock.
- **The Edge Function** gains the bookings API, the Google calls and the Camden Active booking run. It is the only code that holds the Google and Camden secrets.
- **The `scan` job** gains two small duties: asking the Edge Function to retry pending Google work, and checking whether open holds have been paid. It calls a cheap SQL function first and does nothing more when there is no work, so the Edge Function isn't woken 230 times a day.
- **The site** gains a Bookings tab and the Book control, with their logic in a pure module beside `watches.js`.

### Data model

All dates and hours are London-local, as in v1.

- `player(id, name, email null, created_at)`: owner-only. Deleting a player removes them from bookings that haven't started.
- `booking(id, court, date, hour, paid_by → player null, amount null, note, source, created_at, called_off_at null)`: one live booking per court, date and hour. `source` is `tap` or `hand`. `amount` is set only when the system saw the charge.
- `booking_player(booking_id, player_id)`.
- `hold(id, pay_url, camden_ref, amount, expires_at, created_at, confirmed_at null, dismissed_at null)` and `hold_slot(hold_id, court, date, hour)`: one hold is one basket, which may contain several courts.
- `calendar_entry(id, google_event_id, date, start_hour, end_hour, courts, guests, content_hash)`: what was last sent to Google, so the next run can work out the difference.
- `sheet_line(id, booking_id, date, hour, court, paid_by, cost_written, content_hash)`: the lines the system manages, the booking each is for, and the key it last wrote them under.
- `sync_state(target, dirty_since, failures, last_error, notified_at)`: one row each for `calendar` and `sheet`. Any change to bookings, their players or the player list marks both dirty.

### How bookings become calendar entries

`calendar_entries()` computes the desired entries from live bookings that haven't started:

1. For each player on a date, merge their bookings into stretches: hours that touch or overlap belong together, whatever the court.
2. Stretches with the same date, start, end and set of courts become one entry whose guests are those players.
3. Bookings with no players form an entry with no guests, so they still show on the tennis calendar.

Examples:
- Courts 2 and 3 at 15:00, the same four players on both: one entry, "Courts 2 & 3", 15:00–16:00, four guests.
- Court 2 at 10:00 with Jacopo and Anna, Court 2 at 11:00 with Jacopo and Bob: three entries (Jacopo 10:00–12:00, Anna 10:00–11:00, Bob 11:00–12:00). Guests can't see each other here, so each entry's text lists who plays each hour.
- Court 2 for two players and Court 3 for two others at the same hour: two entries, one per court.

Each entry has the title `Tennis · Court 2 · Lincoln's Inn Fields` (or `Courts 2 & 3`), the venue as its location, London start and end times, and a description listing the players per hour and the owner's note. Players without an email address are named in the description only.

`planCalendar(desired, existing)` is a pure function returning what to create, update and delete. It pairs old and new entries on the same date by the guests they share and updates those in place, so that adding an hour changes a player's entry rather than withdrawing it and sending a new one.

### How bookings become sheet lines

**One line per booking** (one court, one hour), decided with the owner while building ticket 06 (2026-12-08), in place of one line per date, hour and payer with courts joined as "2 & 3". It keeps `court` a plain number, makes `paid_by` one name per line without a rule, and lets a corrected booking move its own line and a deleted one remove it. The owner reshapes past lines in the sheet to match.

`sheet_lines()` returns one line per live booking: its date, hour and court, the payer's name (the owner's first name when the owner paid), the players, and the amount when the system saw it.

`planSheet(desired, table, managed, players)` is a pure function returning cell writes:

- Columns are found by header: `date`, `time`, `court`, `paid_by`, `cost`, and one per player, matched to the player's first name without regard to case. Other columns are never written.
- A line is found by the key it was last written under (date, time, court and payer), so a corrected booking (same id, new slot) rewrites its line. A line that isn't found is appended.
- Tick boxes are written for every player column on a managed line. `cost` is written only when the system saw the amount and it differs from what was last written.
- Dates and times are written as the sheet's serial numbers, which mean the same whatever the sheet's locale; the `date` and `time` columns must be Date and Time columns, or a warning says so.
- Players with no matching column are returned as warnings, shown on the Bookings tab. Retry now checks the sheet again.
- A called-off booking has its line deleted, and so does a booking a correction deleted. (Revised by the owner after the hand check, 2026-12-08: the spec had a called-off booking's line left as it is.)

### Google access

- One Google Cloud project owned by the owner, with a desktop OAuth client. `scripts/google_auth.py` runs the consent flow on the owner's Mac and prints the refresh token; the script also creates the dedicated tennis calendar and records its id.
- The project must not stay in "Testing" status, where refresh tokens lapse after 7 days. Use the "Personal" user type if it allows calendar and sheet access, otherwise "In production" without verification.
- Scopes: the narrowest that work, which is expected to be app-created calendars plus spreadsheets.
- Events are written with all guests notified, so Google sends invitations, updates and cancellations.
- A sync run reads the desired state, applies the plan, and clears the dirty mark only if nothing changed meanwhile. On failure it counts up; after 5 failures in a row, or at once when Google says access was revoked, the owner gets one Telegram DM and the Bookings tab shows a banner. A later success clears both.
- Google trouble never affects the Healthchecks pings.

### The Camden Active booking run

Steps, from the recording of 2026-12-08:

1. `POST /api/security/login/` with the username and password as JSON.
2. `GET` the court's detail page, then `GET /courses/book.aspx?…` for each ticked court, about 2 seconds apart. Each should redirect to `/basket/`.
3. `GET /basket/` and parse it. The basket must hold exactly the courts asked for. If a court is missing, carry on with the rest and report it. If the basket holds anything else, stop and say so: the system never pays for, or removes, something it didn't put there.
4. Post the basket form with the "Proceed to payment" target.
5. Read the redirect to the payment page. Decode its `data` for the amount and expiry, and keep the Camden booking number.
6. Save the hold, send the owner the link by Telegram, and return the link to the site, which navigates to it.

Pure functions, tested against saved pages: `basketItems(html)`, `continueForm(html)` and `decodePayLink(url)`.

**Where it runs:** in the Edge Function, so the owner gets the link in the same request. Before building, make one harmless request to a court page from the Edge Function to confirm Camden answers Supabase's servers. If it doesn't, the fallback is a `hold` workflow on GitHub Actions dispatched by the Edge Function, with the link arriving by Telegram a minute or two later.

**Payment is never automated.** The payment page is Stripe's, with its invisible CAPTCHA and device fingerprinting. The owner pays by hand with card, Link or Google Pay.

**Becoming a booking:** while a hold is open, each `scan` run asks the payment provider's status lookup for that booking number. When it reports paid, `confirm_hold` turns the hold's slots into bookings with their share of the amount. The owner's "I've paid" button calls the same function. An unpaid hold past its expiry stays listed for the owner with "I've paid" and "Dismiss" until one is pressed or its slot starts. The owner can also dismiss a hold before it lapses, on deciding not to pay: it leaves the site only, Camden Active keeps the slot until the link lapses, and a payment after dismissing isn't noticed.

**One run at a time:** a second Book while a hold is being made is refused.

### SQL functions

| Function | Caller | Behaviour |
|---|---|---|
| `save_player`, `delete_player`, `list_players` | Edge Function | Owner-only. |
| `record_bookings(owner, slots, players, paid_by, note)` | Edge Function | Creates one booking per slot. Refuses slots that have started or are already booked by the group. Returns a warning for each slot the snapshot shows as free. |
| `set_booking_players(owner, booking_ids, players)` | Edge Function | Refused once a booking has started. |
| `call_off(owner, booking_ids)` | Edge Function | Marks them called off. |
| `bookings_for(member)` | Edge Function | Upcoming live bookings with player names, merged for display. The owner also gets emails, payer, holds, sync state and sheet warnings. |
| `calendar_entries()`, `sheet_lines()` | Edge Function | The desired state described above. |
| `sync_pending()`, `mark_synced(target, as_of)`, `mark_sync_failed(target, error, revoked)` | `scan` job, Edge Function | The dirty marks and the stuck notice. |
| `create_hold`, `open_holds`, `confirm_hold`, `dismiss_hold` | Edge Function, `scan` job | The hold's life. |
| `holds_awaiting_payment()` | `scan` job | The unconfirmed, undismissed holds with a booking number and an hour not yet over, with the owner's id, for the payment status lookup. |
| `housekeep()` | as v1 | Also deletes bookings 30 days after their hour, their calendar and sheet bookkeeping, and finished holds. |

Anyone but the owner calling an owner-only function gets SQLSTATE 42501, as in v1.

### Edge Function API

- `GET /state` also returns `bookings_for` the signed-in member.
- Owner only:
  - `GET /players`, `POST /players`, `PATCH /players/:id`, `DELETE /players/:id`
  - `POST /bookings` (record by hand), `PATCH /bookings` (set players and note), `POST /bookings/call-off`
  - `POST /holds` (the booking run), `POST /holds/:id/paid`, `DELETE /holds/:id`
  - `POST /sync` (retry now)
- `POST /sync` is also called by the `scan` job, authenticated with a shared secret.

Every booking change saves first and syncs to Google after, in the same request when it can.

### Site

- **Bookings tab**, visible to every member: "Upcoming bookings". For the owner it also has, above that, "Free in your watched hours" with tick-style court choices and one Book button per hour, the record-a-booking form, the player picker, holds, and the banners for unsent changes and missing sheet columns.
- **Single dates tab**, owner only: the "Court N ↗" links under watched hours become the same tick-and-Book control. Other members keep the links.
- The chosen layout is options A and C of the mockup reviewed in the session.

### Secrets

| Where | What is added |
|---|---|
| Edge Function | Camden Active username and password; Google client id, client secret and refresh token; the tennis calendar id; the sheet id; the sync secret |
| GitHub secrets | The sync secret |

### Build order

1. **Part 1:** players, recording bookings, the Bookings tab, Google setup, calendar invites, the sheet.
2. **Part 2:** the reachability check, the booking run, holds, payment detection. Its first end-to-end test is a court the owner actually wants.

## Testing Decisions

Tests check behaviour at the same three seams as v1.

1. **SQL functions against a real Postgres** (the main seam):
   - **Calendar entries:** the three examples above; a player on two courts at once; three back-to-back hours; an hour removed from the middle of a stretch; a booking with no players; a player without an email; called-off and started bookings excluded.
   - **Sheet lines:** one line per booking with its payer and players; amounts only when known; called-off, ended and deleted bookings.
   - **Rules:** owner-only refusals; no recording or player changes once a slot has started; the free-slot warning; deleting a player; members never receive emails or holds.
   - **Holds:** confirming creates bookings with shared amounts; expiry; dismissal; one run at a time.
   - **Sync marks:** dirty on every kind of change; cleared only when nothing changed meanwhile; the stuck notice once after 5 failures and at once on revoked access.
   - **`housekeep()`:** deletes exactly what is 30 days past.
2. **Pure TypeScript with `deno test`:**
   - `planCalendar`: create, update in place when an hour is added, delete when the last guest leaves, no changes when nothing changed.
   - `planSheet`: append, find by the old key after the payer changes, ticks, cost only when known, unknown player columns reported, unrecognised columns untouched.
   - `basketItems` and `continueForm` against `docs/research/sample_basket.html`; `decodePayLink` against a made-up link of the recorded shape.
3. **Site helpers with `deno test`:** the free-in-watched-hours list, merging bookings for display, and turning ticked courts into a request.

**Not automated, by choice:** the Google API calls, the live Camden Active run and the payment hand-off. These are checked by hand: Part 1 with a test booking invited to a second address, Part 2 with the first real booking.

## Out of Scope

- Automated card payment, including storing card details.
- Unattended booking, such as booking a watched slot the moment it frees or at the midnight release.
- Booking by anyone but the owner, or with any account but the owner's.
- Rain credits: claiming them, tracking them, and paying with them. What Camden does at checkout when a credit exists is unverified.
- Any change to alerts, heads-ups or watches.
- Splitting or tracking money beyond filling the sheet's existing columns.
- Reading changes back from the sheet, adding columns to it, or writing its `players`, `cost_player` or `notes` columns.
- Recording bookings that have already started.
- A Book control on hours the owner doesn't watch (option B of the mockup).
- Telling members by Telegram when a booking is made.

## Further Notes

- **To verify while building, in this order:**
  1. Google's "Personal" project type allows the calendar and sheet scopes; otherwise use "In production".
  2. Inviting the owner's own address from the dedicated calendar puts the event on their main calendar. If not, the owner sees bookings by showing the dedicated calendar.
  3. How Google's invitation renders for iCloud and Outlook addresses.
  4. Camden Active answers a login from Supabase's servers.
  5. On the first real booking: whether the hold starts at the basket or at "Proceed to payment"; whether a payment link made by the system can be paid from the owner's browser and still completes on return; what the payment status lookup reports once paid; whether the basket belongs to the account or the session. **Checked 2026-12-08 (ticket 11):** the link paid from the owner's browser and returned to "Payment Successful"; the booking landed on the account; the status lookup answered `{"status":"COMPLETED"}` with no session; an unpaid hold isn't visible from the account's own login, so the link is the only way to pay it. When the hold starts stays open, since one tap does both steps. Details in the platform notes. Nothing the spec assumed was wrong.
- **If the status lookup is unusable**, the "I've paid" button is the whole mechanism and the `scan` job's hold check is dropped.
- **A tap is slow** because Camden is: five or six requests at about 7 seconds each. The site should say so while it waits.
- **Polite use:** a booking run is a handful of requests made only when the owner taps, on top of v1's polling.
- **v1 documents updated (ticket 11):** the v1 spec and map now say that alerts never book and that the owner alone can book from the site. The footer's "Booking stays on Camden Active" was already dropped when Single dates gained booking links; the waiting card says the system never pays, which is true for everyone.
- **The recording** behind the platform facts held the owner's login and was kept out of the repo. Only the sanitised basket page was saved.
