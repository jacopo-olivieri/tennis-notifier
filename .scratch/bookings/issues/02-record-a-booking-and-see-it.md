# 02: Record a booking and see it

**What to build:** the owner records a Booking made by hand on Camden Active by choosing the date, one or more hours, one or more courts, the Players, who paid and an optional note. Every member sees upcoming bookings in the Bookings tab. Spec: [bookings spec](../spec.md), Data model (`booking`, `booking_player`), `record_bookings`, `bookings_for`, User Stories 8–14 and 18–20.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Recording creates one booking per court and hour chosen, all with the same players, payer and note
- [ ] A booking can be saved with no players, and with a payer who is any player (the owner by default)
- [ ] A slot that has already started, or that the group already has a live booking for, is refused
- [ ] A slot the latest check shows as free is accepted and returned as a warning, which the site shows
- [ ] Only the owner can record; anyone else gets 403
- [ ] `GET /state` gives every member the upcoming bookings with date, hour, court and player names, and never an email address
- [ ] The Bookings tab lists upcoming bookings for every member, with side-by-side courts and back-to-back hours that share players shown as one line (e.g. "Thu 12 Nov 15:00 · Courts 2 & 3")
- [ ] SQL tests cover the refusals, the warning, the no-player case and what members receive; the display merging is tested as a pure site helper
