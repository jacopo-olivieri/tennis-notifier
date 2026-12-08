# 10: Several courts at once, and Book on Single dates

**What to build:** the owner ticks two or more courts at the same hour and books them together, paying once. The same tick-and-Book control replaces the court links under watched hours on the Single dates tab, for the owner only. Spec: [bookings spec](../spec.md), The Camden Active booking run (steps 2–3), Site, User Stories 37, 39, 43 and 47.

**Blocked by:** 08

**Status:** ready-for-agent

- [ ] The owner can tick several free courts at one hour and press a single Book button; one court still works as before
- [ ] The run adds each ticked court to the same basket, about 2 seconds apart, and proceeds to one payment for the total
- [ ] If a ticked court has gone, the run holds the rest and tells the owner which court is missing before they pay
- [ ] The hold records every court it contains, and confirming it creates a booking for each
- [ ] On Single dates, the owner sees the tick-and-Book control where the court links were; every other member still sees the plain links to Camden Active
- [ ] Turning ticked courts into a request is tested as a pure site helper; `basketItems` is tested with a two-court basket
