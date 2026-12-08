# 09: A paid hold becomes a booking

**What to build:** after paying on Camden's page, the owner presses "I've paid" and the Hold turns into Bookings, ready for Players, Calendar invites and the sheet. A hold that lapses unpaid can be dismissed. Spec: [bookings spec](../spec.md), The Camden Active booking run (Becoming a booking), `confirm_hold`, `dismiss_hold`, User Stories 19, 44 and 45.

**Blocked by:** 08

**Status:** ready-for-agent

- [ ] "I've paid" creates one booking per slot in the hold, marked as made by tap, paid by the owner, each with its share of the amount charged
- [ ] The new bookings behave like recorded ones: players can be chosen, and calendar invites and sheet lines follow where those tickets are done, with the sheet's cost filled in
- [ ] An open hold shows its expiry; past its expiry it stays listed for the owner with "I've paid" and "Dismiss" until one is pressed or its slot starts
- [ ] Dismissing removes the hold and creates nothing
- [ ] Confirming a hold twice, or a hold whose slot already has a booking, creates no duplicates
- [ ] `housekeep()` removes finished and long-lapsed holds
- [ ] SQL tests cover confirming, the amount shares, expiry, dismissal and the duplicate case
