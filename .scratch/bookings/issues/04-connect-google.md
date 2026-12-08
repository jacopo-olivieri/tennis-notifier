# 04: Connect Google

**What to build:** the owner authorises Google once from their Mac, and from then on the system can reach a dedicated tennis calendar and the owner's booking sheet. This ticket needs the owner in person for Google's console and consent screen; walk them through it with a setup script. Spec: [bookings spec](../spec.md), Google access, Secrets, User Stories 49–50, Further Notes items 1–2. Decision record: [Google Calendar and the owner's sheet](../../../docs/adr/0001-google-calendar-and-sheet-for-bookings.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A setup script takes the owner through creating the Google project and client, runs the consent flow, creates the tennis calendar and stores every Google secret for the Edge Function
- [ ] The project is not left in "Testing" status; the ticket records which project type was used and that its access does not lapse after 7 days
- [ ] The scopes granted are the narrowest that let the system manage events on the tennis calendar and edit the booking sheet
- [ ] An owner-only check reports that the calendar is reachable and which of the expected columns (`date`, `time`, `court`, `paid_by`, `cost`, and the player columns) it found in the sheet's `bookings` table
- [ ] The ticket records whether an event on the tennis calendar that invites the owner's own address appears on their main calendar
- [ ] The v1 runbook gains the Google steps, including how to re-authorise after access is revoked
- [ ] No Google credential is written to the database or the repo
