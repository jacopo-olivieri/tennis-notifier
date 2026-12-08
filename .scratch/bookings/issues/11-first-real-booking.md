# 11: First real booking

**What to build:** one court the owner actually wants, booked end to end with tap-to-book and paid for, to settle what only a real payment can show. This ticket needs the owner in person and costs the price of a court, which can't be refunded. Spec: [bookings spec](../spec.md), Further Notes item 5. Platform facts: [Camden Active booking platform](../../../docs/research/camden_active_platform.md).

**Blocked by:** 09

**Status:** ready-for-agent

- [ ] The owner books a wanted court with tap-to-book, pays on Camden's page, and ends with a confirmed booking on Camden Active and a booking on the site
- [ ] The platform notes record: whether the hold starts at the basket or at "Proceed to payment"; whether a payment link made by the system can be paid from the owner's browser and completes on return; whether the basket belongs to the account or the session; and what the payment status lookup returns once paid
- [ ] Anything that didn't work as the spec assumed is written into the spec, with a follow-up ticket where it needs code
- [ ] The v1 spec and map no longer say the system never books, and the site's reminder that booking stays on Camden Active is worded so it is true for members and the owner alike
