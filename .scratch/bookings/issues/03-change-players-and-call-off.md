# 03: Change players and call off

**What to build:** the owner changes who plays in a Booking until it starts, adds a new Player without leaving the booking form, and calls a booking off. Old bookings are cleared automatically. Spec: [bookings spec](../spec.md), `set_booking_players`, `call_off`, `housekeep()`, User Stories 2, 6, 15–17 and 51.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] The owner can set the players and note of one or several bookings at once; this is refused once a booking has started
- [ ] A new player can be created from the player picker while recording or editing a booking
- [ ] Calling off marks the booking called off; it disappears from every member's list and nothing else about it changes
- [ ] Deleting a player removes them from bookings that haven't started and leaves started ones as they were
- [ ] Deleting a player who paid for a booking doesn't turn it into one the owner paid for. Today `booking.paid_by` is set to null, which means the owner, when the payer is deleted (ticket 02 review)
- [ ] `housekeep()` deletes bookings 30 days after their hour and nothing sooner
- [ ] Only the owner can do any of this
- [ ] SQL tests cover the started-booking refusal, calling off, the player deletion rule and the 30-day boundary
