# Glossary

**Slot**: One bookable court for one hour at a specific date and start time at Lincoln's Inn Fields.

**Watch**: A member's standing request to hear about matching slots at one chosen hour. A member usually has many. A weekly watch is a weekday and start hour that repeats every week (e.g. Tue 18:00); a single-date watch is a date and start hour (e.g. Sat 31 Oct 10:00), and it may be for a date not yet bookable. Any court matches. A single-date watch disappears once its date has passed.
_Avoid_: recurring watch, one-off watch, time window

**Member**: One of the group of friends (roughly 5–20) who manages their own watches. Membership is invite-only. A member is identified by their Telegram account.

**Owner**: The member who runs the group: the only one who can create invite links and remove members.

**Invite link**: A single-use link the owner shares to bring someone in. The first person to open it and log in with Telegram becomes a member; unused links expire after 7 days.

**Release drop**: Slots becoming bookable for the first time as the booking window advances.

**Cancellation**: A previously booked slot becoming free again, whatever the cause. Most are checkout holds expiring rather than members cancelling, and a slot can flip back and forth while it's held.

**Alert**: A message telling a member that a slot matching one of their watches is free, so they can book it themselves. An alert never books anything. A member is alerted on every release drop and cancellation that matches a watch, at any hour, but not twice for the same slot within a short window. When a member saves new watched hours, they get one alert listing the matching slots that are already free. One alert lists every matching slot found by the same check.

**Heads-up**: An evening message telling a member that slots matching their watch become bookable at the next release drop, so they can be ready at midnight. It is sent in addition to the alert at release.

**Hold**: A slot sitting unpaid in someone's Camden Active basket. It shows as booked, and lapses back to free after about 45 minutes if it isn't paid for. The owner's own hold (one basket, which may hold several slots) is not yet a booking: once paid, it is confirmed and becomes one booking per slot. While it is unpaid, whether or not it has lapsed, the owner can dismiss it: it leaves the system, which then ignores any later payment of its link, while Camden Active keeps holding the slot until it lapses.
_Avoid_: cancel a hold, which would clash with cancellation

**Booking**: One slot booked and paid for on Camden Active, together with the players chosen for it and the player who paid. Two hours on a court are two bookings, and so are two courts at the same time. Only the owner records and changes bookings, including ones another player paid for; every member can see them. Its players can change until it starts, and until then the owner can correct its date, hour or court if it was recorded wrongly, unless the system saw what Camden charged for it.
_Avoid_: game, session, reservation

**Player**: A person the owner chooses to play in a booking, kept in a list only the owner sees with a name and, usually, an email address. A player with no email address gets no calendar invite. The player list is separate from the members: a player need not be a member, and a member is not automatically a player. The owner is a player only when chosen, since some bookings are for other people.

**Calendar invite**: The calendar entry emailed to a player for their bookings. One calendar invite covers everything a player plays in an unbroken stretch on a date, so back-to-back hours and side-by-side courts are one entry. A player added later gets one, and a player taken off has theirs withdrawn.
_Avoid_: invite or invitation on its own, which mean the invite link

**Sheet line**: The line a booking gets in the owner's `bookings` table in Google Sheets, which splits the court costs. One booking is one sheet line. The system fills only the columns it recognises (`date`, `time`, `court`, `paid_by`, `cost` and a tick box per player), only on lines it wrote. Calling a booking off deletes its sheet line.
_Avoid_: row, entry

**Call off**: The owner dropping a booking, for rain or any other reason. Every player's calendar invite is withdrawn and its sheet line is deleted. Nothing changes on Camden Active, which doesn't refund; for rain it gives the owner a credit toward a later booking, which the owner claims by hand.
_Avoid_: cancel, which means a slot coming free

**Channel**: How a member receives alerts. In v1 the only channel is a Telegram DM from the bot.
