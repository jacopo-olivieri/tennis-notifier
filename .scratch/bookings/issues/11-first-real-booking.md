# 11: First real booking

**What to build:** one court the owner actually wants, booked end to end with tap-to-book and paid for, to settle what only a real payment can show. This ticket needs the owner in person and costs the price of a court, which can't be refunded. Spec: [bookings spec](../spec.md), Further Notes item 5. Platform facts: [Camden Active booking platform](../../../docs/research/camden_active_platform.md).

**Blocked by:** 09

**Status:** done

- [x] The owner books a wanted court with tap-to-book, pays on Camden's page, and ends with a confirmed booking on Camden Active and a booking on the site
- [x] The platform notes record: whether the hold starts at the basket or at "Proceed to payment"; whether a payment link made by the system can be paid from the owner's browser and completes on return; whether the basket belongs to the account or the session; and what the payment status lookup returns once paid
- [x] Anything that didn't work as the spec assumed is written into the spec, with a follow-up ticket where it needs code
- [x] The v1 spec and map no longer say the system never books, and the site's reminder that booking stays on Camden Active is worded so it is true for members and the owner alike

## Notes

- The v1 spec, map and the bookings spec's Further Notes are updated. The site needed no change: the footer's "Booking stays on Camden Active" was dropped in 79ec18f, and nothing else on the site says the system never books (the waiting card says it never pays, which stays true).
- The rest needs the owner in person and a real payment. What to note during the run:
  1. Right after Book (basket filled, payment link made), check the court's page: is the hour already shown as taken? Then again after opening the payment link. This tells whether the hold starts at the basket or at "Proceed to payment".
  2. Open the payment link from the site in the owner's own browser (not the server's session) and pay. Does the return to `callback.aspx` show a confirmed booking?
  3. Before paying, sign in to Camden Active in the browser and open the basket: is the held court there? If yes, the basket belongs to the account.
  4. After paying, open `pay.camden.heycentric.io/api/v1/portal/payments/external/<booking number>/status` and save what it returns.

## Outcome (2026-12-08)

- Booked Court 1, Thu 10 Dec 14:00 (booking 540675, £14.30) with tap-to-book; paid by the owner from their own browser; "Payment Successful" on return; listed in My Bookings.
- Findings are in the platform notes under "First real booking". The spec's assumptions held, so nothing needed rewriting and no code follow-up was needed. Ticket 12 is unblocked: the status lookup reports `{"status":"COMPLETED"}` without a session.
- Left open (none needs code now): when the hold starts, since one tap does both steps; whether the return page works in a browser not signed in; what the lookup says for an expired, unpaid link.
