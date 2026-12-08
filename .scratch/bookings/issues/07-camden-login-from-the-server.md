# 07: Camden Active login from the server

**What to build:** proof that the place the booking run will live can log in to Camden Active as the owner. This decides whether tap-to-book runs in the Edge Function or falls back to a GitHub Actions workflow. It needs the owner in person to supply their Camden Active username and password as secrets. Spec: [bookings spec](../spec.md), The Camden Active booking run (Where it runs), Secrets, User Stories 46 and 50, Further Notes item 4. Platform facts: [Camden Active booking platform](../../../docs/research/camden_active_platform.md).

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The owner's Camden Active username and password are stored as Edge Function secrets, and nowhere else
- [x] An owner-only check fetches a court page and logs in from the Edge Function, and reports whether Camden answered normally, challenged or refused
- [x] The check makes no more than a handful of requests, spaced about 2 seconds apart, and never touches the basket
- [x] The ticket records the outcome and the decision: the Edge Function, or the GitHub Actions fallback with the link delivered by Telegram
- [x] The platform notes record what was learned about logging in from a cloud host

## Comments

**2026-12-08:** Built; waiting on the owner's run.
- **`GET /camden`** is a new owner-only route on the `api` Edge Function. `list_players` refuses anyone else. It calls `checkCamdenLogin` in `supabase/functions/api/camden.ts`, which makes two requests, 2 seconds apart, and never touches the basket:
  1. `GET` Court 1's detail page;
  2. `POST /api/security/login/` with the username and password, carrying the page's cookies.
- **What each request reports:** each one is reported as normal, challenged, refused or no answer, with its HTTP status and a short detail. The login isn't tried if the page wasn't normal.
  - **Challenged:** Cloudflare's `cf-mitigated: challenge` header, or its "Just a moment..." page.
  - **Refused:** any other non-2xx, a page without the court's hours, or a login reply without `isLoggedIn: true`. Camden's JSON reply is shown, cut to 300 characters, because its wording for a wrong password or a two-factor request hasn't been seen yet.
  - The login sends only `userName` and `password`. The recording's other fields (`samePageLogin`, `manageTFA`, `seleniumInfoPageKey`) were left out because their values weren't recorded. If Camden answers 400, they're the first thing to add.
- **`scripts/camden.sh`** is the owner's wizard:
  - It takes the username and password, the password hidden, and sets them as the `CAMDEN_USERNAME` and `CAMDEN_PASSWORD` Edge Function secrets and nowhere else.
  - Then it redeploys `api` and runs the check. `scripts/camden.sh check` runs the check alone.
  - The values go to the CLI through a temporary env file, single-quoted so `#`, spaces and `$` are taken literally. A password with a `'` is double-quoted with escapes. If the login comes back refused with a password you know is right, suspect this quoting first.
- **Tests:** `camden_test.ts` runs the check against a fake Camden: a normal run, a challenged or blocked page, refused and challenged logins, and timeouts.
- **Found while testing:** Camden's normal court page loads `/cdn-cgi/challenge-platform/`, so that script alone isn't a sign of a challenge.
- **Still to do, by the owner:** run `scripts/camden.sh` in a terminal.
  - It checks from the Mac first, then from the Edge Function, and prints two lines for each. Paste all four here. They hold no password.
  - The decision follows from the Edge Function's lines:
    - **Both normal:** the booking run goes in the Edge Function.
    - **The page or the login challenged, refused or unanswered from the Edge Function but normal from the Mac, twice at different times:** the GitHub Actions `hold` fallback, with the link delivered by Telegram. Run `scripts/camden.sh check` for the second try.
    - **Login refused from the Mac too:** this says nothing about the cloud host. Check the username and password. If they're right, the request needs the recording's other fields; fix that before deciding.
  - Then record in `docs/research/camden_active_platform.md` what Camden did from the cloud host: its answers, any challenge, and how a refused login is worded. Tick the boxes and set `Status: resolved`.

**2026-12-08, after review:**
- The wizard now makes the same two requests from the Mac before the Edge Function's. This separates a cloud-host refusal from a wrong password or a malformed request.
- It reads the username and password with `IFS=`, so leading and trailing spaces survive.
- The challenge check is now made once for both requests.
- `GET /camden` without secrets answers `{error: "not_set_up", message}`, like the other routes' error codes.

**2026-12-08, about 21:20 GMT:** Live. **Decision: the booking run goes in the Edge Function**, so the hold's payment link comes back in the same request as the tap. The GitHub Actions fallback isn't needed.
- The owner ran `scripts/camden.sh`. Its check from the Edge Function:
  - "✓ Court page: answered normally (HTTP 200)"
  - "✓ Login: answered normally (HTTP 200)"
- The check from the Mac ran first and didn't stop the wizard. Its lines weren't kept, because the wizard clears the screen between stages.
- `supabase secrets list` shows `CAMDEN_USERNAME` and `CAMDEN_PASSWORD`, set at 21:19:59. Neither is in `.env`, GitHub secrets or the repo.
- The login body with only `userName` and `password` was enough. The recording's other fields aren't needed.
