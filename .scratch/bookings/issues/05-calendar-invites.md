# 05: Calendar invites, with retry and a stuck notice

**What to build:** Players with an email address get a Calendar invite from Google Calendar when they are put on a Booking, kept correct as bookings change. A booking is always saved first; when Google can't be reached, the change waits, is retried, and the owner is told if it stays stuck. Spec: [bookings spec](../spec.md), How bookings become calendar entries, Google access, Data model (`calendar_entry`, `sync_state`), User Stories 21–29, Further Notes item 3.

**Blocked by:** 03, 04

**Status:** ready-for-agent

- [ ] `calendar_entries()` returns one entry per player per unbroken stretch on a date, merged across back-to-back hours and side-by-side courts, and groups players whose stretch and courts are identical into one entry; the spec's three examples each produce the entries it lists
- [ ] Bookings with no players produce an entry with no guests; players with no email are named in the entry's text only; called-off and started bookings produce nothing
- [ ] Each event has the spec's title, the venue, London start and end times, the players per hour and the owner's note, and notifies all guests
- [ ] `planCalendar` updates an existing entry in place when its stretch grows, shrinks or changes courts while keeping guests, deletes an entry whose last guest left, and plans nothing when nothing changed
- [ ] Recording, changing players, calling off, and saving (renaming, changing the address) or deleting a player each reach Google in the same request when it is available; `save_player` and `delete_player` (ticket 01) must mark the sync dirty too
- [ ] When Google fails, the booking is still saved, the Bookings tab shows "not sent yet" to the owner, and the regular check triggers a retry only when something is pending
- [ ] After 5 failures in a row, or at once when Google reports access revoked, the owner gets one Telegram message and a banner; a later success clears both
- [ ] Google trouble never withholds a Healthchecks ping
- [ ] SQL tests cover the entry rules and the pending and stuck marks; `planCalendar` is tested as a pure function
- [ ] Checked by hand: a test booking inviting a second address arrives, updates when an hour is added, and is withdrawn on call-off; the ticket records how it looks for a non-Google address
