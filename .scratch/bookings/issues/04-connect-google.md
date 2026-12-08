# 04: Connect Google

**What to build:** the owner authorises Google once from their Mac, and from then on the system can reach a dedicated tennis calendar and the owner's booking sheet. This ticket needs the owner in person for Google's console and consent screen; walk them through it with a setup script. Spec: [bookings spec](../spec.md), Google access, Secrets, User Stories 49–50, Further Notes items 1–2. Decision record: [Google Calendar and the owner's sheet](../../../docs/adr/0001-google-calendar-and-sheet-for-bookings.md).

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A setup script takes the owner through creating the Google project and client, runs the consent flow, creates the tennis calendar and stores every Google secret for the Edge Function
- [x] The project is not left in "Testing" status; the ticket records which project type was used and that its access does not lapse after 7 days
- [x] The scopes granted are the narrowest that let the system manage events on the tennis calendar and edit the booking sheet
- [x] An owner-only check reports that the calendar is reachable and which of the expected columns (`date`, `time`, `court`, `paid_by`, `cost`, and the player columns) it found in the sheet's `bookings` table
- [x] The ticket records whether an event on the tennis calendar that invites the owner's own address appears on their main calendar
- [x] The v1 runbook gains the Google steps, including how to re-authorise after access is revoked
- [x] No Google credential is written to the database or the repo

## Comments

**2026-12-08:** Implemented. Still to do by the owner, in a terminal window:
1. Run `scripts/google.sh`. It walks through Google's console, the consent page and the self-invite test, sets the secrets and redeploys `api`.
2. Paste back the two lines it prints at the end ("For the ticket"). They close the two open boxes above: the project type, and whether a calendar invite to the owner reached their main calendar. Then this ticket is resolved.

- **`scripts/google.sh`** (a `/wizard`, 9 stages):
  - Covers the Google Cloud project, the Calendar and Sheets APIs, the consent screen published "In production", a desktop client and the sheet's address.
  - Then grant access, set the Edge Function secrets and redeploy, the owner-only check, and the test of a calendar invite to the owner.
  - `scripts/google.sh reauth` runs only consent, the new refresh token secret, a redeploy and the check. `scripts/google.sh check` runs only the check.
- **`scripts/google_auth.py`** (standard library only, so nothing to install):
  - The loopback consent flow with PKCE, asking for offline access.
  - It refuses a grant with a box left unticked (Google's consent page allows that). It reports `refresh_token_expires_in`, which the wizard turns into a warning if the project is still in Testing.
  - It creates the "Tennis" calendar in Europe/London, or reuses the saved one if it still answers. Only app-created calendars are reachable, so the saved id is the only way back to it.
  - It also makes and deletes the test event with the owner as guest (sent with `sendUpdates=all`, as bookings' calendar invites will be).
  - Credentials reach it through the environment, never the command line.
- **Scopes:**
  - `calendar.app.created` lets the app create the tennis calendar and manage events on it. It can't see the owner's main calendar.
  - `spreadsheets` covers the sheet. `drive.file` would be narrower, but it only reaches files opened through Google's file picker, which a script can't show.
- **Project type:** the wizard asks for "Personal" if the console offers it, otherwise External, then Publish app → "In production", left unverified.
  - The published status is what ends the 7-day lapse; verification only removes the "Google hasn't verified this app" warning.
  - The token response proves it: no `refresh_token_expires_in`, where Testing gives 604800.
- **The check:** `GET /google`, owner-only (`list_players` refuses anyone else with 42501 → 403).
  - It returns `{access: "granted", calendar: {reachable, name | error}, sheet: {where, found, missing} | {error}}`, or `{access: "revoked" | "failed", error}`. `invalid_grant` from Google's token endpoint counts as revoked.
  - The sheet's `bookings` table is found with the Sheets API's tables (`sheets.tables[].columnProperties`), on any tab. Headers are matched without regard to case.
  - Expected columns are `date`, `time`, `court`, `paid_by`, `cost` and each current player's first name as the player list spells it. `players`, `notes` and other columns are ignored.
  - A plain range that isn't a Sheets table is reported with how to convert it. Ticket 06 writes into the table, so it needs one.
  - The wizard calls the check with an owner session signed by `session_token.ts` itself, from `SESSION_SECRET` in `.env`.
- **Secrets:**
  - The refresh token goes only to the Edge Function's secrets.
  - `.env` (git-ignored) keeps the project id, client id and secret, calendar id and sheet id, for re-running.
  - Nothing goes to the database or the repo.
- **Runbook:** the v1 spec gains step 9 (Google) and step 10 (re-authorising), and its secrets table gains the Google rows.
- **Tests:** 5 `deno test`s in `google_test.ts` (columns, granted, revoked, other failures, missing calendar and table) and 7 pytest tests in `tests/test_google_auth.py` (consent URL, unticked scopes, sheet id, the check's description). The live Google calls aren't automated, as the spec decided.
- **From the review:**
  - Fixed:
    - "Invite" on its own means an invite link (GLOSSARY). The test is now `calendar-invite-self`, and the wizard's wording follows.
    - The temp file holding secrets for `supabase secrets set` is removed even when that command fails.
    - A calendar or sheet request that times out is now reported in the check, not a 500.
    - The Edge Function reads the Google secrets on each request. `reauth` also redeploys, so a running instance can't keep the revoked token.
    - The wizard says what to note when a Personal project has no Publish button. Consent still verifies both scopes and that access doesn't lapse.
    - Smaller: one `NoAccess` type, `GoogleCheck` names its Python reader, and the check's test no longer asserts the order of requests.
  - Left as is:
    - `.env` keeps the client id and secret, calendar id and sheet id beside the Edge Function's copies, so re-running doesn't mean re-pasting. A desktop client's secret isn't confidential by Google's own account, and `.env` is git-ignored. The refresh token stays out of it.
    - The check needs the `bookings` rows to be a Sheets table, as the ADR's "the owner's existing `bookings` table" reads. For the owner: if it's a plain range today, Convert to table keeps the cells and formulas, but check the cost-split formulas still point at it afterwards.
    - The wizard's helpers (`json_get`, the Supabase login, the secrets upload) repeat `sign_in.sh` and `provision.sh`. Each wizard stands alone by design.

**2026-12-08:** The owner's browser defaults to another Google account, so the console refused the project ("You need additional access"). The wizard now asks once for the Google account (saved in `.env` as `GOOGLE_ACCOUNT`). It opens every console and Calendar page with `authuser=` set to that account, and passes it to the consent page as `login_hint`. The test calendar invite goes to that address too, so the wizard no longer asks for it separately.

**2026-12-08:** The first run stopped at stage 7. Supabase CLI 3.5 won't change a hosted project without asking, and the wizard hides its output, so it couldn't ask: "Nothing was changed". The wizard now passes `--yes` (and `--remote`, which replaces the deprecated `--project-ref`) to `secrets set` and `functions deploy`. Every mode now sets all five Google secrets, so a run that stopped half-way can't leave one missing. The refresh token from that run was never stored, so consent runs again.

**2026-12-08:** Live.
- **Project type: External, published "In production", unverified.** The console offered only Internal and External; there was no "Personal". Internal needs a Workspace organisation.
  - Publish app stayed greyed out until the Branding page had a home page, a privacy policy link (both the Pages site) and `jacopo-olivieri.github.io` as an authorised domain.
  - The first consent attempt, made before publishing took effect, was refused with "Access blocked … being tested" (403 access_denied).
  - After publishing, Google's token response had no `refresh_token_expires_in`, so **the access does not lapse after 7 days**.
- **Calendar invite to the owner:** an event on the tennis calendar with the owner's own address as guest **does appear on their main calendar**, with the Tennis calendar hidden. No invitation email reached the owner, as expected: their own account owns the sending calendar, and Google doesn't email a calendar's owner about its own events. Other players' addresses do get the email; ticket 05 checks this with a test booking invited to a second address.
  - The owner asked whether these could go to a calendar called "Personal". Google puts an invitation on the guest's primary calendar, and neither side can choose another. The app's `calendar.app.created` scope couldn't write elsewhere anyway. If "Personal" is the primary calendar, renamed, that's where they already land.
- **The owner-only check passed:**
  - "✓ The tennis calendar answers: Tennis".
  - "✓ Found the bookings table on bookings, with columns: date, time, court, paid_by, cost, Andrea". Nothing was missing; Andrea is the only player so far.
- **How it finished:** the wizard's second run was finished from the agent's session instead, following its steps:
  1. consent through `google_auth.py`, with the token kept in a private temporary file and never printed;
  2. the five secrets set with `--yes`, and `api` redeployed;
  3. the check run as the owner;
  4. the test calendar invite, then deleting the event and the token file.
  
  `supabase secrets list` shows all five `GOOGLE_*` secrets.
- **Wizard fix from the run:** it saved the audience answer unquoted (`External, In production`), which breaks sourcing `.env`. It now saves it quoted, and the owner's `.env` line was quoted by hand.
