# 08: Hold one court and reach the payment page

**What to build:** the Bookings tab opens, for the owner, with every free court in their watched hours. Pressing Book on one makes the system log in to Camden Active, put the court in the basket and proceed to payment, then sends the owner's browser to Camden's payment page. The owner pays there by hand. Spec: [bookings spec](../spec.md), The Camden Active booking run, Data model (`hold`, `hold_slot`), `create_hold`, `open_holds`, User Stories 38, 40–42, 45, 46 and 48. If ticket 07 chose the fallback, the run lives in a workflow and the link arrives by Telegram only.

**Blocked by:** 02, 07

**Status:** ready-for-agent

- [ ] The owner's Bookings tab lists free courts in their watched hours for the next five weeks, soonest first; other members don't see this list
- [ ] Pressing Book shows "Holding Court N…" until the run finishes, and says the wait is normal
- [ ] The run follows the recorded steps: log in, open the court page, open the slot's booking link, read the basket, proceed to payment, read the payment link
- [ ] The run stops with a clear message, and takes no further step, if the basket holds anything it didn't put there, if the court isn't in the basket, or if a page isn't what it expects
- [ ] On success the hold is saved with its payment link, amount, Camden booking number and expiry; the browser goes to the payment page; and the owner gets the same link by Telegram
- [ ] The owner sees the open hold with its expiry time and its payment link; members never receive holds
- [ ] A second Book while a run is in progress is refused
- [ ] Only the owner can start a run; the system never enters payment details
- [ ] `basketItems` and `continueForm` are tested against the saved basket page, and `decodePayLink` against a link of the recorded shape; SQL tests cover saving a hold, owner-only, and one run at a time
