# 12: Notice payment automatically

**What to build:** the system sees that a Hold has been paid and turns it into Bookings without the owner pressing "I've paid". Pick this up only if ticket 11 showed the payment status lookup reports a paid booking reliably; otherwise close it and keep the button as the whole mechanism. Spec: [bookings spec](../spec.md), The Camden Active booking run (Becoming a booking), User Story 44.

**Blocked by:** 11

**Status:** deployed 2026-12-09 (migration applied; the scan job runs from main)

- [x] While a hold is open, each regular check asks the payment provider's status lookup about it, and makes no such request when no hold is open
- [x] A hold reported as paid is confirmed exactly as "I've paid" would, once
- [x] A lookup that fails or returns something unexpected changes nothing and doesn't affect alerts or the Healthchecks ping
- [x] The "I've paid" button keeps working as a fallback
- [x] Reading the lookup's answer is tested as a pure function against the responses recorded in ticket 11

## From ticket 11

The lookup is usable: `GET https://pay.camden.heycentric.io/api/v1/portal/payments/external/<camden_ref>/status` needs no cookies. Recorded answers: 200 `{"status":"COMPLETED"}` once paid (`docs/research/sample_payment_status_completed.json`); 404 "payment-not-found" before payment (from the 2026-12-08 recording, body not saved). Its answer for an expired, unpaid link is unknown, so anything but `COMPLETED` should change nothing.

## Built (2026-12-08)

- **SQL** (`20261214000000_notice_payment.sql`): `holds_awaiting_payment()` lists the holds to ask about as `[{id, camden_ref, owner_id}]`: not confirmed or dismissed, with a booking number, and an hour not yet over. A lapsed hold is still listed, since the owner may have paid in time, and so is one whose hour has started, because `confirm_hold` books a paid court even then. Only `service_role` may call it.
- **Scan job** (`notifier/payments.py`): `confirm_paid_holds()` asks the lookup about each listed hold, with no session and a 2-second gap between requests, and calls `confirm_hold` as the owner for one answering 200 `{"status":"COMPLETED"}` (`is_paid`). Anything else, a lookup that fails, or a refused confirm (say the hold was dismissed meanwhile) is only printed. It runs after the Healthchecks ping and before the Google retry, so the new bookings' calendar invites and sheet lines go out in the same run. It also runs on release nights, when the scan itself is skipped.
- **"I've paid"** is unchanged. `confirm_hold` locks the hold, so a press racing the scan makes nothing a second time.
- The owner gets no Telegram message when a hold is confirmed this way. The hold just leaves the list and its bookings appear.
- **To deploy:** apply the migration. The scan job needs no new secret.
