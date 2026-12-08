# Google Calendar sends calendar invites, and the owner's Google Sheet is the long-term record of bookings

The notifier itself avoids email and Google entirely: members are Telegram accounts, alerts are Telegram DMs, and nothing needs a domain. Bookings break that pattern on purpose. Players are often not members and not on Telegram, so they are reached by email, and the owner already splits court costs in a Google Sheet. We decided that the system creates each booking as an event on a dedicated calendar in the owner's Google account, with the players as guests, so Google sends the invitations, updates and withdrawals. It also writes one line per booking (one court, one hour) into the owner's existing `bookings` table in that sheet. The database keeps bookings only until 30 days after they are played; the sheet is the history.

## Considered Options

- **Emailing invitations ourselves from the owner's Gmail.** Free and domain-less, but Supabase blocks the usual mail ports, so sending would have to run from GitHub Actions, and every player change or call-off would need a correctly versioned follow-up email. Google Calendar does all of that from one API call.
- **A free transactional email service** (Resend, Mailgun, Postmark and similar). None sends to arbitrary recipients without a domain we own, which the project has avoided since v1.
- **Calendar files or links sent over Telegram, or a subscription feed.** No email addresses needed, but several players don't use Telegram, there is no accept or decline, and changes either don't propagate or arrive up to a day late.
- **A sheet tab owned by the system, or keeping history in the database.** Rejected because the owner's existing table already drives the cost split with its own formulas, and a second record would have to be kept in step with it.

## Consequences

- The system depends on one person's Google account. Access is granted once by a setup script and held as a deployment secret; if Google revokes it, calendar invites and sheet lines stop until the owner re-runs the script, while bookings themselves keep saving.
- The Google project must not be left in "Testing" status, where access lapses every 7 days.
- Players see the owner's Gmail address as the organiser, and each other's addresses as fellow guests.
- The system only ever fills cells in columns it recognises by header (`date`, `time`, `court`, `paid_by`, `cost`, and one tick-box column per player's first name). It never adds columns or touches formulas, so reshaping the sheet is the owner's job. It changes only lines it wrote itself, and deletes one only when a correction deleted the booking it was for, since that booking never happened.
