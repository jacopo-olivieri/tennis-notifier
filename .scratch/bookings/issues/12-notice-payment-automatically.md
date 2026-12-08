# 12: Notice payment automatically

**What to build:** the system sees that a Hold has been paid and turns it into Bookings without the owner pressing "I've paid". Pick this up only if ticket 11 showed the payment status lookup reports a paid booking reliably; otherwise close it and keep the button as the whole mechanism. Spec: [bookings spec](../spec.md), The Camden Active booking run (Becoming a booking), User Story 44.

**Blocked by:** 11

**Status:** ready-for-agent

- [ ] While a hold is open, each regular check asks the payment provider's status lookup about it, and makes no such request when no hold is open
- [ ] A hold reported as paid is confirmed exactly as "I've paid" would, once
- [ ] A lookup that fails or returns something unexpected changes nothing and doesn't affect alerts or the Healthchecks ping
- [ ] The "I've paid" button keeps working as a fallback
- [ ] Reading the lookup's answer is tested as a pure function against the responses recorded in ticket 11
