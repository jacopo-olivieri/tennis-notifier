# Camden Active booking platform (Lincoln's Inn Fields)

Findings from unauthenticated requests on 2026-10-04, about 17:00 BST, from a residential connection (about 40 requests). Nothing was logged into or booked.

## Platform
- Camden's own **Camden Active** site, an ASP.NET WebForms app (Rocktime, Telerik) behind Cloudflare. Not ClubSpark, Better or Legend.
- Three courts, each with its own page:
  - Court 1: https://camdenactive.camden.gov.uk/courses/detail/171/lincoln-s-inn-fields-tennis-court-1/ (fdCourseEventId=192)
  - Court 2: https://camdenactive.camden.gov.uk/courses/detail/176/lincoln-s-inn-fields-tennis-court-2/ (fdCourseEventId=199)
  - Court 3: https://camdenactive.camden.gov.uk/courses/detail/177/lincoln-s-inn-fields-tennis-court-3/ (fdCourseEventId=200)
- Free-slot links look like `/courses/book.aspx?fdCourseEventId=192&fdDate=DD/MM/YYYY&fdTime=HH`, but they don't deep-link to the slot. Tested on 2026-10-12: signed out, the link returns a 302 to the court's detail page for the current week, for free, booked and out-of-window slots alike. Signed in (the owner tested on a phone), it also lands on the court page.

## Reading availability
- Availability is public. There is no JSON API: the grid is server-rendered HTML showing one Sun–Sat week of hourly rows.
- Booked slot: `<li class="facility-closed">…<span class="facility-hour">08:00 </span><span>Booked</span>…`
- Free slot: `<li><a class="facility-book" href="/courses/book.aspx?…&fdDate=12/10/2026&fdTime=10">…!Book!…`
- Hours that don't exist are left out. Hours shrink with dusk: 08:00–17:00 in October, 08:00–15:00 in November.
- To get later weeks, GET the page, then POST it back with all hidden inputs (`__VIEWSTATE`, `__VIEWSTATEGENERATOR`, `__EVENTVALIDATION`, `__AT`, `__SCROLLPOSITIONX/Y`) plus `__EVENTTARGET=ctl00$PageContent$btnNextWeek` and an empty `__EVENTARGUMENT`. Keep the cookies (`RTSI`, `__cf_bm`). Each postback moves forward one week, so the view state is chained.
- About 7s per request, so a full scan (3 courts × about 5 weeks) takes minutes.
- No Cloudflare challenge was seen with urllib and a Mozilla User-Agent. robots.txt allows everything. Cloud-hosted IPs have not been tested.
- Samples: `sample_week0_court1.html`, `sample_week1_court1.html`.

## Booking window
- The terms say courts can be booked "up to five weeks in advance".
- Tested on Sun 4 Oct: the last bookable day was Sat 7 Nov, i.e. today + 34 days.
- **The grid shows "!Book!" beyond the window**, so anything past today + 34 days must be ignored.
- **The time of day a new day is released is unknown.**

## Demand and cancellations
- The current week was 100% booked on all courts. Further weeks had 9–52 free slots per court per week. Early-morning and weekend slots are the scarce ones.
- Bookings are **non-refundable** (only a rain credit), so freed slots are probably rare. It's unknown whether cancelled or unpaid slots come back.
- Price was about £13.90 (seniors and under-16s £5.55) in October; see below for the current price.

## Terms and account (checked 2026-12-08, signed out)
- The public terms (`/terms`) say only: courts bookable up to five weeks ahead, payment at the time of booking, registration required, bookings not refundable, and a rain credit "can be added to your account" through a link in the booking receipt. The venue page gives 2 weeks to claim it.
- No clause on automated access, scripts, booking for others or account sharing was found there or in Camden's site-wide terms, and no per-account booking limit. Terms shown only to signed-in users were not checked; the basket shows none (see below).
- The standard price is now £14.30 (seniors and under-16s £5.70).
- Login is a username and password sent as JSON to `POST /api/security/login/` (`{userName, password, samePageLogin, manageTFA, seleniumInfoPageKey}`). There is no CAPTCHA and no "remember me". Two-factor login is supported by the platform but switched off on this site. Cloudflare's passive bot scoring runs on every page: even a normal page loads `/cdn-cgi/challenge-platform/`, so a challenge is told by the `cf-mitigated: challenge` header or the "Just a moment..." interstitial, not by that script.

## Logging in from a cloud host (checked 2026-12-08, ticket 07)
- From the Supabase Edge Function, Camden answered like a home connection. Court 1's page came back 200 with the week's hours, with no Cloudflare challenge. The login, sent 2 seconds later with that page's cookies, returned 200 with `isLoggedIn: true`.
- The login body needs only `{userName, password}`. The other recorded fields (`samePageLogin`, `manageTFA`, `seleniumInfoPageKey`) can be left out.
- The requests used a desktop Chrome User-Agent, as the scanner does.
- A normal page also loads `/cdn-cgi/challenge-platform/`, Cloudflare's passive scoring. A real challenge shows as the `cf-mitigated: challenge` header or the "Just a moment..." page.
- One run is one sample. Cloudflare's scoring can change, so a booking run should still report a challenge plainly rather than fail silently. `scripts/camden.sh check` repeats the check.

## Booking flow (recorded 2026-12-08, signed in, desktop browser, stopped before paying)
1. Log in (the JSON request above). The response has `isLoggedIn: true` and all two-factor flags false.
2. `GET /courses/book.aspx?fdCourseEventId=<event>&fdDate=DD/MM/YYYY&fdTime=HH` returns a 302 to `/basket/` with the slot in the basket. The court's detail page had been opened first in the same session. This differs from the 2026-10-12 phone test above, where a signed-in tap landed on the court page; the cause is unknown.
3. `/basket/` redirects to `/basket/?r=1&b=1`, which lists the court and price with "Remove", "Book another course or court" and "Proceed to payment". There is no terms tick-box and no visible hold timer.
4. "Proceed to payment" is a WebForms postback on the basket page (`__EVENTTARGET=ctl00$PageContent$btnContinue` plus the hidden inputs). It returns a 302 to a hosted payment page at `pay.camden.heycentric.io/<portal id>?data=…&signature=…`.
   - `data` is base64 JSON holding a return URL (`/payment/callback.aspx?fdPaymentId=…&fdCourseBookingId=…`), a cancel URL (`/payment/error.aspx?…`), the amount, `singleUse: true` and `expiresAt`, which was 30 minutes after creation.
   - The redirect also carries the Camden booking number (`fdHeyCentricTransactionCourseBookingId`).
5. The payment page is built on Stripe's Payment Element: card, Google Pay and Stripe Link. It loads Stripe's invisible hCaptcha and device fingerprinting, so card entry is not something to script.
   - The page polls `GET /api/v1/portal/payments/external/<booking number>/status`, which returned 404 "payment-not-found" before payment. What it returns after payment is untested.

A copy of the basket page from that recording, with its hidden form values blanked, is `sample_basket.html`.

## First real booking (2026-12-08, ticket 11)
One court (Court 1, Thu 10 Dec 14:00, £14.30, booking 540675) booked with tap-to-book from the site and paid by the owner.
- **Paying from another browser works.** The Edge Function made the basket and the payment link at 23:30:57 UTC. The owner opened the link in their own browser, paid by card, and landed on `/payment/callback.aspx`, which redirected to `/payment/success.aspx?fdCourseBookingId=…&fdHeyCentricTransactionId=…`: "Payment Successful", with reference `SAPAS-<booking number>`. That browser was signed in to Camden Active as the same account; a browser not signed in wasn't tried.
- **The booking is the account's.** It then appeared in the account's My Bookings, with a "Successful booking SAPAS-540675" notification and a receipt email. Its "Booking Date" was 23:37 London, the time of payment rather than of the hold.
- **An unpaid hold is invisible to the account.** While the hold was waiting for payment, the owner signed in to Camden Active in another browser: the basket was empty, My Bookings didn't list it and Outstanding Charges were empty. Either the basket belongs to the session that made it, or "Proceed to payment" had already moved it out of the basket; this run can't tell which. Either way, the payment link (on the site and by Telegram) is the only way to pay a hold the system made.
- **The hold was in place once the link existed.** Two minutes after Book, all three courts' pages showed 14:00 as booked, where the 23:17 scan had one free. Since a tap fills the basket and presses "Proceed to payment" seconds apart, this run doesn't show whether the hold starts at the basket or at "Proceed to payment". It only matters for a run that fails between the two.
- **The payment status lookup works without a session.** `GET https://pay.camden.heycentric.io/api/v1/portal/payments/external/<booking number>/status`, sent with no cookies a minute after payment, returned 200 `{"status":"COMPLETED"}` (saved as `sample_payment_status_completed.json`). Before payment the recording got 404 "payment-not-found". What it returns once a link has expired unpaid is untested.

Still unknown:
- Whether the hold starts when the slot enters the basket or at "Proceed to payment". The logger saw frees cluster about 45 minutes after a slot was taken, with a smaller cluster at 5–10 minutes.
- Whether the return to `callback.aspx` works in a browser not signed in to Camden Active.
- What the status lookup returns for an expired, unpaid link.

## Prior art
No existing tool targets Camden Active. ClubSpark watchers such as https://github.com/pdd27673/10s-court-monitor are useful only as models for alerting.
