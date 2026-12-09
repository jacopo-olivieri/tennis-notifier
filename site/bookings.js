// The Bookings tab: pure helpers, so `deno test` covers them. The owner's player list
// lives here; the server refuses the same bad names and addresses (players migration).

import { dayLabel, hh, weekdayOf } from "./watches.js";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// The add or edit form's fields as a request body, {player: {name, email}}, or {error}.
export function playerForm(name, email) {
  const player = { name: name.trim(), email: email.trim() || null };
  if (!player.name) return { error: "Give the player a name." };
  if (player.email && !EMAIL.test(player.email)) return { error: `"${player.email}" isn't an email address.` };
  return { player };
}

// Upcoming bookings ({court, date, hour, players, note, and for the owner id, paid_by and
// player_ids} from GET /state) as the lines the tab shows, in date and time order.
// Bookings on the same date with the same players, note and payer merge: first side-by-side courts at one hour, then back-to-back
// hours with the same courts. Hours on different courts stay apart, so a line never names
// a court that isn't booked for all of its hours. Each line is {label, date, start, end,
// courts, players, note, paid_by, bookings}, e.g. "Thu 12 Nov 15:00–17:00 · Courts 2 & 3".
export function bookingLines(bookings) {
  const groupOf = x => JSON.stringify([x.date, x.players, x.player_ids, x.note, x.paid_by]);
  const hours = new Map(); // one per group and hour, with its bookings
  for (const x of bookings) {
    const key = `${groupOf(x)}|${x.hour}`;
    if (!hours.has(key)) hours.set(key, { ...x, group: groupOf(x), start: x.hour, end: x.hour + 1, bookings: [] });
    hours.get(key).bookings.push(x);
  }
  const lines = [];
  for (const h of [...hours.values()].sort((a, b) => a.start - b.start)) {
    h.courts = h.bookings.map(x => x.court).sort((a, b) => a - b);
    const last = lines.findLast(l => l.group === h.group);
    if (last && last.end === h.start && String(last.courts) === String(h.courts)) {
      last.end = h.end;
      last.bookings.push(...h.bookings);
    } else lines.push(h);
  }
  return lines
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.courts[0] - b.courts[0])
    .map(l => {
      const time = l.end - l.start > 1 ? `${hh(l.start)}–${hh(l.end)}` : hh(l.start);
      const where = l.courts.length > 1 ? `Courts ${l.courts.join(" & ")}` : `Court ${l.courts[0]}`;
      return {
        label: `${dayLabel(l.date)} ${time} · ${where}`, date: l.date, start: l.start, end: l.end, courts: l.courts,
        players: l.players, note: l.note, paid_by: l.paid_by, bookings: l.bookings,
      };
    });
}

// "A", "A and B", "A, B and C".
const joined = parts => parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];

const slotText = s => `Court ${s.court} at ${hh(s.hour)} on ${dayLabel(s.date)}`;

// A form's date, hours and courts as {slots}: one per court and hour, in time then court
// order. {error} for a missing choice, or an hour that has started by `now` ({date, hour}
// in London), which the server would refuse anyway.
function chosenSlots({ date, hours, courts }, now) {
  if (!date) return { error: "Choose a date." };
  if (!hours.length) return { error: "Choose at least one hour." };
  if (!courts.length) return { error: "Choose at least one court." };
  const byNumber = (a, b) => a - b;
  const sortedHours = [...hours].sort(byNumber);
  const started = sortedHours.find(h => date < now.date || (date === now.date && h <= now.hour));
  if (started !== undefined) return { error: `${hh(started)} on ${dayLabel(date)} has already started.` };
  return { slots: sortedHours.flatMap(hour => [...courts].sort(byNumber).map(court => ({ court, date, hour }))) };
}

// The record-a-booking form's choices ({date, hours, courts, players, paid_by, note}) as
// the body of POST /bookings, or {error} as chosenSlots.
export function bookingRequest({ players, paid_by, note, ...when }, now) {
  const { slots, error } = chosenSlots(when, now);
  return error ? { error } : { body: { slots, players, paid_by, note: note.trim() || null } };
}

// What the owner is told when POST /bookings saved slots the latest check shows free.
export function freeWarning(warnings) {
  if (!warnings.length) return "";
  return `Saved, but the latest check shows ${joined(warnings.map(slotText))} as free. Check you have the right court and date.`;
}

// A line's booking ids, which also name the line on the page.
export const lineIds = line => line.bookings.map(x => x.id);

// The owner's change form for a line, to start from: {ids, date, hours, courts, players,
// note}, where ids are the line's bookings and players their player ids. Every booking on
// a line has the same date, players and note, and a line covers each of its courts at
// each of its hours.
export function changeForm(line) {
  const hours = Array.from({ length: line.end - line.start }, (_, i) => line.start + i);
  return {
    ids: lineIds(line), date: line.date, hours, courts: [...line.courts],
    players: [...line.bookings[0].player_ids], note: line.note ?? "",
  };
}

// The change form as the body of PATCH /bookings, which moves the line's bookings to the
// chosen slots and sets their players and note, or {error} as chosenSlots. The payer
// stays as it is.
export function changeRequest({ ids, players, note, ...when }, now) {
  const { slots, error } = chosenSlots(when, now);
  return error ? { error } : { body: { ids, slots, players, note: note.trim() || null } };
}

// What the owner's Bookings tab says about calendar invites, from the state's `calendar`
// ({pending, stuck, error}): null once everything has gone out, otherwise {stuck, text}.
// A change Google hasn't had yet is retried at every check; once it's stuck (5 failures,
// or access revoked) the owner gets a banner saying how to fix it.
export function calendarNotice(calendar) {
  if (!calendar?.pending && !calendar?.stuck) return null;
  if (!calendar.stuck) return { stuck: false, text: "Calendar invites: not sent yet. They're retried automatically." };
  return {
    stuck: true,
    text: `Calendar invites aren't going out (${calendar.error}). If Google access was revoked, run scripts/google.sh reauth on your Mac.`,
  };
}

// What the owner's Bookings tab says about the booking sheet, from the state's `sheet`
// ({pending, stuck, error, warnings}): a list of {banner, text}, empty when there's
// nothing to say. Not written yet and stuck read as for calendar invites; each warning
// (a player with no column, say) is a banner, since only the owner can fix it in the sheet.
export function sheetNotices(sheet) {
  const notices = [];
  if (sheet?.stuck) {
    notices.push({
      banner: true,
      text: `The booking sheet isn't being updated (${sheet.error}). If Google access was revoked, run scripts/google.sh reauth on your Mac.`,
    });
  } else if (sheet?.pending) {
    notices.push({ banner: false, text: "Sheet lines: not written yet. They're retried automatically." });
  }
  return [...notices, ...(sheet?.warnings ?? []).map(text => ({ banner: true, text }))];
}

// --- tap-to-book: the owner's free courts, the Book press and holds ---------------------

const sameSlot = (a, b) => a.court === b.court && a.date === b.date && a.hour === b.hour;

// Of the free `courts` at one {date, hour}, those the owner can Book: not booked by the
// group, nor in a hold whose payment link hasn't lapsed.
export function untakenCourts({ date, hour }, courts, bookings, holds) {
  const taken = [...bookings, ...holds.filter(h => !h.expired).flatMap(h => h.slots)];
  return courts.filter(court => !taken.some(t => sameSlot(t, { court, date, hour })));
}

// The courts free in the owner's watched hours (weekly {weekday, hour} or single-date
// {date, hour}), soonest first, from the state's availability, which covers the booking
// window. Courts the group has booked, or holds on a link that hasn't lapsed, are left out,
// and so are hours that have started by `now` ({date, hour} in London). Each is
// {date, hour, label, courts}.
export function freeToBook(availability, watches, bookings, holds, now) {
  const watched = a => watches.some(w => w.hour === a.hour && (w.date ? w.date === a.date : w.weekday === weekdayOf(a.date)));
  return availability
    .filter(a => (a.date > now.date || (a.date === now.date && a.hour > now.hour)) && watched(a))
    .map(a => ({
      date: a.date, hour: a.hour, label: `${dayLabel(a.date)} ${hh(a.hour)}`,
      courts: untakenCourts(a, a.free_courts, bookings, holds),
    }))
    .filter(f => f.courts.length)
    .sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour);
}

// The courts ticked at one free hour, among the `courts` the owner can Book there now.
// `ticks` is what the owner ticked, undefined until they tick anything: then nothing is
// ticked, except a lone court, which starts ticked so that booking it is one press.
export function tickedCourts(ticks, courts) {
  return (ticks ?? (courts.length === 1 ? courts : [])).filter(c => courts.includes(c));
}

// The ticks after the owner ticks or unticks `court`, as tickedCourts takes them.
export function tickCourt(ticks, courts, court) {
  const now = tickedCourts(ticks, courts);
  return now.includes(court) ? now.filter(c => c !== court) : [...now, court];
}

const courtsText = courts => courts.length > 1 ? `Courts ${courts.join(" & ")}` : `Court ${courts[0]}`;

// A Book press on the courts ticked at one free hour: the body of POST /holds, one slot
// per court in court order, and what the page says while the run works (Camden takes
// about 7 seconds a page). {error} when nothing is ticked.
export function holdRequest({ date, hour }, courts) {
  if (!courts.length) return { error: "Tick at least one court." };
  const sorted = [...courts].sort((a, b) => a - b);
  return {
    body: { slots: sorted.map(court => ({ court, date, hour })) },
    waiting: `Holding ${courtsText(sorted)} at ${hh(hour)} on ${dayLabel(date)}… Camden Active is slow, so this takes up to a minute. Keep this page open.`,
  };
}

// After a Book press on several courts: if some had gone by the time the run reached
// Camden's basket (`missing`, among the `asked` slots), what the owner is told before
// paying, naming them and the courts held; "" when every court was held.
export function goneWarning(asked, missing) {
  if (!missing.length) return "";
  const held = asked.filter(a => !missing.some(m => sameSlot(a, m))).map(s => s.court);
  const one = held.length === 1;
  return `${joined(missing.map(slotText))} had already gone. ${courtsText(held)} ${one ? "is" : "are"} held: pay for ${one ? "it" : "them"} if ${one ? "it's" : "they're"} still worth having.`;
}

// What the page says after "I've paid": `made` is how many bookings confirm_hold made,
// 0 when the hold was already confirmed (a second press, or the automatic check first).
export function paidNote(made) {
  if (made === 0) return "Already booked: nothing new to add.";
  return made === 1 ? "Booked. Choose its players below." : `Booked ${made} courts. Choose their players below.`;
}

// The owner's open holds (open_holds) as lines: {id, label, pay_url, status, expired, dismiss}.
// A hold past its expiry stays until its hour starts, since the owner may have paid in time.
// `dismiss` is what Dismiss asks first. Before the link lapses, Camden keeps the court
// whatever the site does, and the system won't notice a payment after dismissing.
export function holdLines(holds) {
  return holds.map(h => {
    const first = h.slots[0];
    const where = courtsText(h.slots.map(s => s.court));
    const when = h.expires_at && `${h.expires_at.slice(11, 16)} on ${dayLabel(h.expires_at.slice(0, 10))}`;
    const amount = h.amount == null ? "" : `£${Number(h.amount).toFixed(2)}`;
    const status = h.expired ? (when ? `The payment link lapsed at ${when}` : "The payment link has lapsed")
      : [amount, when && `pay by ${when}`].filter(Boolean).join(" · ");
    const label = `${dayLabel(first.date)} ${hh(first.hour)} · ${where}`;
    const dismiss = h.expired ? `Dismiss the hold on ${label}? Only do this if you didn't pay.`
      : `Dismiss the hold on ${label}? It leaves this list. Camden Active keeps the court until ${
        h.expires_at ? h.expires_at.slice(11, 16) : "its link lapses"}, and paying its link after this won't be recorded.`;
    return { id: h.id, label, pay_url: h.pay_url, status, expired: h.expired, dismiss };
  });
}
