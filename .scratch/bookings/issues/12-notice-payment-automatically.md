# 12: Notice payment automatically

**What to build:** the system sees that a Hold has been paid and turns it into Bookings without the owner pressing "I've paid". Pick this up only if ticket 11 showed the payment status lookup reports a paid booking reliably; otherwise close it and keep the button as the whole mechanism. Spec: [bookings spec](../spec.md), The Camden Active booking run (Becoming a booking), User Story 44.

**Blocked by:** 11

**Status:** ready-for-agent

- [ ] While a hold is open, each regular check asks the payment provider's status lookup about it, and makes no such request when no hold is open
- [ ] A hold reported as paid is confirmed exactly as "I've paid" would, once
- [ ] A lookup that fails or returns something unexpected changes nothing and doesn't affect alerts or the Healthchecks ping
- [ ] The "I've paid" button keeps working as a fallback
- [ ] Reading the lookup's answer is tested as a pure function against the responses recorded in ticket 11

## From ticket 11

The lookup is usable: `GET https://pay.camden.heycentric.io/api/v1/portal/payments/external/<camden_ref>/status` needs no cookies. Recorded answers: 200 `{"status":"COMPLETED"}` once paid (`docs/research/sample_payment_status_completed.json`); 404 "payment-not-found" before payment (from the 2026-12-08 recording, body not saved). Its answer for an expired, unpaid link is unknown, so anything but `COMPLETED` should change nothing.
