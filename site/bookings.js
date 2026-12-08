// The Bookings tab: pure helpers, so `deno test` covers them. The owner's player list
// lives here; the server refuses the same bad names and addresses (players migration).

import { dayLabel, hh } from "./watches.js";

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
  const listed = warnings.map(slotText);
  const all = listed.length > 1 ? `${listed.slice(0, -1).join(", ")} and ${listed.at(-1)}` : listed[0];
  return `Saved, but the latest check shows ${all} as free. Check you have the right court and date.`;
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
