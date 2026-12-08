# 07: Camden Active login from the server

**What to build:** proof that the place the booking run will live can log in to Camden Active as the owner. This decides whether tap-to-book runs in the Edge Function or falls back to a GitHub Actions workflow. It needs the owner in person to supply their Camden Active username and password as secrets. Spec: [bookings spec](../spec.md), The Camden Active booking run (Where it runs), Secrets, User Stories 46 and 50, Further Notes item 4. Platform facts: [Camden Active booking platform](../../../docs/research/camden_active_platform.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The owner's Camden Active username and password are stored as Edge Function secrets, and nowhere else
- [ ] An owner-only check fetches a court page and logs in from the Edge Function, and reports whether Camden answered normally, challenged or refused
- [ ] The check makes no more than a handful of requests, spaced about 2 seconds apart, and never touches the basket
- [ ] The ticket records the outcome and the decision: the Edge Function, or the GitHub Actions fallback with the link delivered by Telegram
- [ ] The platform notes record what was learned about logging in from a cloud host
