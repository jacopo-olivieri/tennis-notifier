# Map: Lincoln's Inn Fields court notifier

Label: wayfinder:map

## Destination

A build-ready spec for a free, always-on notifier. It tells a small invite-only group of members, by Telegram, when a Lincoln's Inn Fields slot matching one of their watches becomes bookable. Members manage their watches on a minimal website. Alerts never book anything. (Later, the [bookings spec](../bookings/spec.md) let the owner alone book from the site, up to Camden's payment page.) The spec should be complete enough to implement v1 in one session.

## Notes

- Domain language: see `GLOSSARY.md` (Slot, Watch, Member, Release drop, Cancellation, Alert, Channel). Keep it current via the domain-modeling skill.
- Platform facts: [Camden Active booking platform](../../docs/research/camden_active_platform.md). Public HTML, no API, 3 courts, ~7s per request, bookable up to today + 34 days, non-refundable bookings.
- Settled in the charting session (2026-10-04):
  - **Members:** 5–20 friends, invite-only. Sign-in is decided under [Choose the alert channels](decisions/07-choose-alert-channels.md).
  - **Watches:** recurring weekday + time window, or one-off date + window. Any court, 1-hour slots. (Refined to chosen hours in [Prototype the watch-management website](decisions/08-watch-management-website.md).)
  - **Events:** both release drops and cancellations matter.
  - **Alerts:** notify only, never book (the owner's tap-to-book came later, in the [bookings spec](../bookings/spec.md)). Re-alert every time a slot goes booked → free, at any hour, with no quiet hours.
  - **Website:** a simple, minimal one for managing watches.
  - **Hosting:** must be free and must not run on the owner's Mac.
- Poll politely: it's a council site.
- Ticket types: grilling tickets call the grilling and domain-modeling skills; research tickets call the research skill.

## Decisions so far

- [Observe a week of releases and cancellations](decisions/01-observe-releases-and-cancellations.md): Days open at midnight London. Weekend mornings are raced within minutes; weekdays aren't. About 1–11 booked → free per day, mostly checkout holds expiring ~45 min after booking. GitHub's own scheduler is unusable, but an external cron dispatch works.
- [Alert channel options: WhatsApp, Telegram, email](decisions/03-alert-channel-options.md): WhatsApp costs per message, email needs a domain, Telegram is free and handles bursts.
- [Choose the alert channels](decisions/07-choose-alert-channels.md): Telegram bot DMs only, with Telegram login for the website; no email or WhatsApp.
- [Free hosting options for poller, website and storage](decisions/02-free-hosting-options.md): Fly, Vercel and Netlify are out. The front-runner is GitHub Actions (triggered by an external cron, since GitHub's own scheduler is throttled) plus Supabase and a static site; the alternative is Supabase alone; the fallbacks are Cloudflare Workers, then an Oracle VM.
- [When to alert and how often to check](decisions/05-alert-triggers-and-poll-cadence.md): Alert on release drops, cancellations and new watches, grouped per member per check, with no repeat for the same slot within 30 min. A 20:00 heads-up goes out before each matching release. Full scans run every 5 min by day and every 15 min overnight, with a 10-second burst at midnight.
- [Test whether cloud hosts can reach Camden Active](decisions/04-cloud-reachability-test.md): GitHub runners reach Camden with no Cloudflare challenge (~1,400 scans, only transient 520s). Supabase Edge Functions were left untested and get tested only if the hosting choice leans that way.
- [Choose the hosting architecture](decisions/06-hosting-architecture.md): The Python poller runs on GitHub Actions, dispatched by cron-job.org, with a double-dispatched midnight `release` job. Supabase Postgres holds all state and the shared SQL matching and formatting functions. The website is static on GitHub Pages with one Edge Function API. Telegram is outbound only, and signing in also links the account.
- [Prototype the watch-management website](decisions/08-watch-management-website.md): A week grid. Watches are chosen hours: weekly (weekday + hour) or single dates (including dates not open yet), each hour showing the next 5 weeks' availability. Changes go out on an explicit save, with one new-watch alert per save. Past dates are deleted quietly, and there's no pause. The owner invites with single-use links that expire after 7 days.
- [Design the Supabase data model and shared matching functions](decisions/09-data-model-and-shared-functions.md): Each slot is a row, compared with every scan in one SQL call; a court counts only if it scanned completely. Each chosen hour is one Watch. The booking window (today + 34) is computed in one place, and the midnight job confirms releases. Four functions return ready-to-send messages. Only sent alerts count toward the 30-minute rule, and unsent ones are retried. The midnight claim expires at 00:15, and a daily 03:00 job clears old data.
- [Draft the alert and heads-up messages](decisions/10-alert-and-heads-up-wording.md): Short list: a bold emoji headline, then one line per hour, like `Sun 22 Nov 09:00  C1 C2 C3`. Each court links to its court page, because Camden's slot links only ever open the court page, even when signed in. The heads-up uses the same layout with no links, and there are no buttons or footer.
- [Decide how the owner learns the notifier is broken](decisions/11-scraper-health-signal.md): A Healthchecks.io dead-man's switch alerts only the owner, by Telegram and email. A `scan` check is pinged only when all 3 courts parse and no send returns 401 (30-min grace), and a `release` check when the midnight release completes. Members the bot can't reach see a banner on the site instead.

## Not yet specified

None left. The map reached its destination on 2026-10-13: [Spec: Lincoln's Inn Fields court notifier (v1)](spec.md). The last fog patch, deploying and operating v1, became the spec's runbook.

<!-- graduated: - **Deploying and operating v1.** Setup order for Supabase (SQL migration, seeding the owner row, the `pg_cron` housekeeping job), the bot, cron-job.org and Pages. Every decision ticket is now closed, so this goes straight into the spec rather than becoming a ticket. Include the Healthchecks.io setup (two checks, Telegram and email integrations) and PAT rotation. -->

## Out of scope

- Auto-booking: the tool notifies only. Booking would mean storing members' credentials and could break the site's terms.
- Public service open to anyone: membership stays invite-only.
- Venues other than Lincoln's Inn Fields (e.g. Kilburn Grange, Waterlow Park on the same system): may come later as a config change, but not in this effort.
- Email and WhatsApp alerts: v1 is Telegram only (see [Choose the alert channels](decisions/07-choose-alert-channels.md)).
- Quiet hours or muting: alerts go out immediately, and phones handle Do Not Disturb.
