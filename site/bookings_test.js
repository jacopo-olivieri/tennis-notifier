import { assertEquals } from "jsr:@std/assert@1";
import {
  bookingLines, bookingRequest, calendarNotice, changeForm, changeRequest, freeToBook, freeWarning, goneWarning, holdLines, holdRequest, lineIds, paidNote,
  playerForm, sheetNotices, tickCourt, tickedCourts, untakenCourts,
} from "./bookings.js";

Deno.test("a player form becomes a trimmed name and address", () => {
  assertEquals(playerForm(" Anna ", " anna@example.com "), { player: { name: "Anna", email: "anna@example.com" } });
});

Deno.test("a blank address means a player without one", () => {
  assertEquals(playerForm("Anna", "  "), { player: { name: "Anna", email: null } });
});

Deno.test("a player needs a name", () => {
  assertEquals(playerForm("  ", "anna@example.com"), { error: "Give the player a name." });
});

Deno.test("an address that isn't one is caught before it's sent", () => {
  for (const email of ["anna", "anna@example", "anna smith@example.com"]) {
    assertEquals(playerForm("Anna", email), { error: `"${email}" isn't an email address.` });
  }
});

// --- merging bookings into lines -------------------------------------------------

const b = (court, date, hour, players = ["Anna", "Bob"], extra = {}) => ({ court, date, hour, players, note: null, ...extra });
const labels = bookings => bookingLines(bookings).map(l => l.label);

Deno.test("one booking is one line", () => {
  assertEquals(bookingLines([b(2, "2026-11-12", 15)]), [{
    label: "Thu 12 Nov 15:00 · Court 2", date: "2026-11-12", start: 15, end: 16, courts: [2],
    players: ["Anna", "Bob"], note: null, paid_by: undefined, bookings: [b(2, "2026-11-12", 15)],
  }]);
});

Deno.test("side-by-side courts with the same players are one line", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(3, "2026-11-12", 15)]), ["Thu 12 Nov 15:00 · Courts 2 & 3"]);
});

Deno.test("back-to-back hours with the same players are one line", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(2, "2026-11-12", 16), b(2, "2026-11-12", 17)]),
    ["Thu 12 Nov 15:00–18:00 · Court 2"]);
});

Deno.test("two courts for two hours are one line", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(3, "2026-11-12", 15), b(2, "2026-11-12", 16), b(3, "2026-11-12", 16)]),
    ["Thu 12 Nov 15:00–17:00 · Courts 2 & 3"]);
});

Deno.test("different players at the same hour stay apart", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(3, "2026-11-12", 15, ["Cy", "Di"])]),
    ["Thu 12 Nov 15:00 · Court 2", "Thu 12 Nov 15:00 · Court 3"]);
});

Deno.test("hours with a gap between them stay apart", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(2, "2026-11-12", 17)]),
    ["Thu 12 Nov 15:00 · Court 2", "Thu 12 Nov 17:00 · Court 2"]);
});

Deno.test("back-to-back hours on different courts stay apart, so a line never claims a court it lacks", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(3, "2026-11-12", 15), b(2, "2026-11-12", 16)]),
    ["Thu 12 Nov 15:00 · Courts 2 & 3", "Thu 12 Nov 16:00 · Court 2"]);
});

Deno.test("the same hour on different dates stays apart", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(2, "2026-11-13", 15)]),
    ["Thu 12 Nov 15:00 · Court 2", "Fri 13 Nov 15:00 · Court 2"]);
});

Deno.test("a different note or payer keeps bookings apart", () => {
  assertEquals(labels([b(2, "2026-11-12", 15), b(3, "2026-11-12", 15, ["Anna", "Bob"], { note: "balls" })]).length, 2);
  assertEquals(labels([b(2, "2026-11-12", 15, [], { paid_by: "Anna" }), b(3, "2026-11-12", 15, [], { paid_by: null })]).length, 2);
});

Deno.test("bookings with no players merge like any others", () => {
  assertEquals(labels([b(1, "2026-11-12", 9, []), b(1, "2026-11-12", 10, [])]), ["Thu 12 Nov 09:00–11:00 · Court 1"]);
});

Deno.test("lines come in date and time order", () => {
  assertEquals(labels([b(1, "2026-11-13", 9), b(1, "2026-11-12", 18, ["Cy"]), b(3, "2026-11-12", 10)]),
    ["Thu 12 Nov 10:00 · Court 3", "Thu 12 Nov 18:00 · Court 1", "Fri 13 Nov 09:00 · Court 1"]);
});

// --- the record-a-booking form ------------------------------------------------------

const NOW = { date: "2026-11-12", hour: 14 };
const form = (over = {}) => ({ date: "2026-11-12", hours: [16, 15], courts: [3, 2], players: [7], paid_by: null, note: "", ...over });

Deno.test("each chosen court at each chosen hour becomes a slot, with the players, payer and note", () => {
  assertEquals(bookingRequest(form({ paid_by: 7, note: " bring balls " }), NOW), {
    body: {
      slots: [
        { court: 2, date: "2026-11-12", hour: 15 }, { court: 3, date: "2026-11-12", hour: 15 },
        { court: 2, date: "2026-11-12", hour: 16 }, { court: 3, date: "2026-11-12", hour: 16 },
      ],
      players: [7], paid_by: 7, note: "bring balls",
    },
  });
});

Deno.test("no players, the owner paying and no note are all fine", () => {
  assertEquals(bookingRequest(form({ hours: [15], courts: [1], players: [] }), NOW), {
    body: { slots: [{ court: 1, date: "2026-11-12", hour: 15 }], players: [], paid_by: null, note: null },
  });
});

Deno.test("the form needs a date, an hour and a court", () => {
  assertEquals(bookingRequest(form({ date: "" }), NOW), { error: "Choose a date." });
  assertEquals(bookingRequest(form({ hours: [] }), NOW), { error: "Choose at least one hour." });
  assertEquals(bookingRequest(form({ courts: [] }), NOW), { error: "Choose at least one court." });
});

Deno.test("an hour that has started is caught before it's sent", () => {
  assertEquals(bookingRequest(form({ hours: [14, 15] }), NOW), { error: "14:00 on Thu 12 Nov has already started." });
  assertEquals(bookingRequest(form({ date: "2026-11-11", hours: [20] }), NOW), { error: "20:00 on Wed 11 Nov has already started." });
});

Deno.test("the warning names each slot the latest check shows free", () => {
  assertEquals(freeWarning([]), "");
  assertEquals(freeWarning([{ court: 2, date: "2026-11-12", hour: 15 }, { court: 3, date: "2026-11-12", hour: 15 }]),
    "Saved, but the latest check shows Court 2 at 15:00 on Thu 12 Nov and Court 3 at 15:00 on Thu 12 Nov as free. Check you have the right court and date.");
});

// --- changing a line's players and note --------------------------------------------

// The owner's view of a booking. Players 1 and 3 are two different people both called Anna.
const NAMES = { 1: "Anna", 2: "Bob", 3: "Anna" };
const owned = (id, court, hour, player_ids, extra = {}) =>
  b(court, "2026-11-12", hour, player_ids.map(i => NAMES[i]), { id, player_ids, paid_by: null, ...extra });

Deno.test("the owner's bookings merge only when the same players are on them, not just the same names", () => {
  assertEquals(labels([owned(1, 2, 15, [1, 2]), owned(2, 3, 15, [2, 3])]),
    ["Thu 12 Nov 15:00 · Court 2", "Thu 12 Nov 15:00 · Court 3"]);
});

Deno.test("changing a line starts from its date, hours, courts, players and note", () => {
  const [line] = bookingLines([
    owned(7, 2, 15, [1, 2], { note: "balls" }), owned(8, 3, 15, [1, 2], { note: "balls" }),
    owned(9, 2, 16, [1, 2], { note: "balls" }), owned(10, 3, 16, [1, 2], { note: "balls" }),
  ]);
  assertEquals(lineIds(line), [7, 8, 9, 10]);
  assertEquals(changeForm(line), { ids: [7, 8, 9, 10], date: "2026-11-12", hours: [15, 16], courts: [2, 3], players: [1, 2], note: "balls" });
});

Deno.test("a line without players or a note starts blank", () => {
  assertEquals(changeForm(bookingLines([owned(7, 2, 15, [])])[0]),
    { ids: [7], date: "2026-11-12", hours: [15], courts: [2], players: [], note: "" });
});

const change = (over = {}) => ({ ids: [7, 8], date: "2026-11-12", hours: [15], courts: [3, 2], players: [2], note: "", ...over });

Deno.test("a change sets every booking on the line to the chosen slots, players and trimmed note", () => {
  assertEquals(changeRequest(change({ note: "  bring balls " }), NOW), {
    body: { ids: [7, 8], slots: [{ court: 2, date: "2026-11-12", hour: 15 }, { court: 3, date: "2026-11-12", hour: 15 }], players: [2], note: "bring balls" },
  });
  assertEquals(changeRequest(change({ ids: [7], date: "2026-11-13", hours: [10, 9], courts: [1], players: [], note: " " }), NOW), {
    body: {
      ids: [7], slots: [{ court: 1, date: "2026-11-13", hour: 9 }, { court: 1, date: "2026-11-13", hour: 10 }], players: [], note: null,
    },
  });
});

Deno.test("a change needs a date, an hour and a court, and no hour that has started", () => {
  assertEquals(changeRequest(change({ date: "" }), NOW), { error: "Choose a date." });
  assertEquals(changeRequest(change({ hours: [] }), NOW), { error: "Choose at least one hour." });
  assertEquals(changeRequest(change({ courts: [] }), NOW), { error: "Choose at least one court." });
  assertEquals(changeRequest(change({ hours: [14] }), NOW), { error: "14:00 on Thu 12 Nov has already started." });
});

Deno.test("nothing is said about calendar invites once they've gone out", () => {
  assertEquals(calendarNotice({ pending: false, stuck: false, error: null }), null);
  assertEquals(calendarNotice(undefined), null);
});

Deno.test("a change Google hasn't had yet is marked not sent yet", () => {
  assertEquals(calendarNotice({ pending: true, stuck: false, error: "503 Backend Error" }), {
    stuck: false,
    text: "Calendar invites: not sent yet. They're retried automatically.",
  });
});

Deno.test("stuck sending says what went wrong and how to fix it", () => {
  assertEquals(calendarNotice({ pending: true, stuck: true, error: "invalid_grant" }), {
    stuck: true,
    text: "Calendar invites aren't going out (invalid_grant). If Google access was revoked, run scripts/google.sh reauth on your Mac.",
  });
});

Deno.test("the sheet says nothing once every line is written and nothing needs the owner", () => {
  assertEquals(sheetNotices({ pending: false, stuck: false, error: null, warnings: [] }), []);
  assertEquals(sheetNotices(undefined), []);
});

Deno.test("a sheet line not written yet, then stuck, is said like calendar invites", () => {
  assertEquals(sheetNotices({ pending: true, stuck: false, error: "503", warnings: [] }), [
    { banner: false, text: "Sheet lines: not written yet. They're retried automatically." },
  ]);
  assertEquals(sheetNotices({ pending: true, stuck: true, error: "The sheet has no table named bookings.", warnings: [] }), [
    { banner: true, text: "The booking sheet isn't being updated (The sheet has no table named bookings.). If Google access was revoked, run scripts/google.sh reauth on your Mac." },
  ]);
});

Deno.test("each sheet warning is a banner of its own", () => {
  assertEquals(sheetNotices({ pending: false, stuck: false, error: null, warnings: ["Cy has no column in the sheet.", "Set the date column's type."] }), [
    { banner: true, text: "Cy has no column in the sheet." },
    { banner: true, text: "Set the date column's type." },
  ]);
});

// --- free in the owner's watched hours ---------------------------------------------

// Thu 15 Oct and Thu 22 Oct 2026; Fri 16 Oct.
const free = (date, hour, free_courts) => ({ date, hour, free_courts, status: free_courts.length ? "free" : "booked" });
const WED_9AM = { date: "2026-10-14", hour: 9 };

Deno.test("free courts in watched hours, weekly and single-date, soonest first", () => {
  const availability = [
    free("2026-10-22", 15, [2]),
    free("2026-10-15", 15, [1, 3]),
    free("2026-10-15", 16, [2]), // not watched
    free("2026-10-16", 9, [3]),
    free("2026-10-16", 10, []), // watched, nothing free
  ];
  const watches = [{ weekday: 4, hour: 15 }, { date: "2026-10-16", hour: 9 }, { date: "2026-10-16", hour: 10 }];

  assertEquals(freeToBook(availability, watches, [], [], WED_9AM), [
    { date: "2026-10-15", hour: 15, label: "Thu 15 Oct 15:00", courts: [1, 3] },
    { date: "2026-10-16", hour: 9, label: "Fri 16 Oct 09:00", courts: [3] },
    { date: "2026-10-22", hour: 15, label: "Thu 22 Oct 15:00", courts: [2] },
  ]);
});

Deno.test("courts the group has booked or holds aren't offered, nor hours that have started", () => {
  const availability = [free("2026-10-14", 9, [1]), free("2026-10-15", 15, [1, 2, 3])];
  const watches = [{ weekday: 3, hour: 9 }, { weekday: 4, hour: 15 }];
  const bookings = [{ court: 1, date: "2026-10-15", hour: 15 }];
  const holds = [{ slots: [{ court: 3, date: "2026-10-15", hour: 15 }] }];

  assertEquals(freeToBook(availability, watches, bookings, holds, WED_9AM).map(f => [f.label, f.courts]), [
    ["Thu 15 Oct 15:00", [2]],
  ]);
});

Deno.test("under an hour on Single dates, the owner can tick the free courts the group hasn't booked or held", () => {
  const thu15 = { date: "2026-10-15", hour: 15 };
  const bookings = [{ court: 1, ...thu15 }, { court: 3, date: "2026-10-22", hour: 15 }];
  const holds = [{ expired: false, slots: [{ court: 2, ...thu15 }] }, { expired: true, slots: [{ court: 3, ...thu15 }] }];

  assertEquals(untakenCourts(thu15, [1, 2, 3], bookings, holds), [3]);
  assertEquals(untakenCourts(thu15, [2, 3], [], []), [2, 3]);
});

Deno.test("nothing starts ticked, unless one court is free, which starts ticked so booking it is one press", () => {
  assertEquals(tickedCourts(undefined, [1, 2]), []);
  assertEquals(tickedCourts(undefined, [2]), [2]);
  assertEquals(tickedCourts([], [2]), []);
});

Deno.test("a tick on a court that has since been booked or held no longer counts", () => {
  assertEquals(tickedCourts([1, 3], [2, 3]), [3]);
});

Deno.test("ticking a court adds it and ticking it again takes it off", () => {
  assertEquals(tickCourt(undefined, [1, 2, 3], 2), [2]);
  assertEquals(tickCourt([2], [1, 2, 3], 3), [2, 3]);
  assertEquals(tickCourt([2, 3], [1, 2, 3], 2), [3]);
  assertEquals(tickCourt(undefined, [2], 2), []); // the lone court started ticked
});

Deno.test("a Book press with one court ticked asks for it and says the wait is normal", () => {
  assertEquals(holdRequest({ date: "2026-10-15", hour: 15 }, [2]), {
    body: { slots: [{ court: 2, date: "2026-10-15", hour: 15 }] },
    waiting: "Holding Court 2 at 15:00 on Thu 15 Oct… Camden Active is slow, so this takes up to a minute. Keep this page open.",
  });
});

Deno.test("a Book press with several courts ticked asks for them together, in court order", () => {
  assertEquals(holdRequest({ date: "2026-10-15", hour: 15 }, [3, 1]), {
    body: { slots: [{ court: 1, date: "2026-10-15", hour: 15 }, { court: 3, date: "2026-10-15", hour: 15 }] },
    waiting: "Holding Courts 1 & 3 at 15:00 on Thu 15 Oct… Camden Active is slow, so this takes up to a minute. Keep this page open.",
  });
});

Deno.test("a Book press with no court ticked asks for one", () => {
  assertEquals(holdRequest({ date: "2026-10-15", hour: 15 }, []), { error: "Tick at least one court." });
});

Deno.test("a ticked court that had gone is named before paying, with the courts that are held", () => {
  const at15 = court => ({ court, date: "2026-10-15", hour: 15 });

  assertEquals(goneWarning([at15(1), at15(2), at15(3)], [at15(2)]),
    "Court 2 at 15:00 on Thu 15 Oct had already gone. Courts 1 & 3 are held: pay for them if they're still worth having.");
  assertEquals(goneWarning([at15(1), at15(3)], [at15(1)]),
    "Court 1 at 15:00 on Thu 15 Oct had already gone. Court 3 is held: pay for it if it's still worth having.");
  assertEquals(goneWarning([at15(1)], []), "");
});

Deno.test("an open hold shows its courts, when to pay by and its link; a lapsed one says so", () => {
  const hold = {
    id: 7, pay_url: "https://pay.camden.heycentric.io/p?data=e30", amount: 14.3, expires_at: "2026-10-14T09:30:00", expired: false,
    slots: [{ court: 1, date: "2026-10-15", hour: 15 }],
  };

  assertEquals(holdLines([hold]), [{
    id: 7, label: "Thu 15 Oct 15:00 · Court 1", pay_url: hold.pay_url,
    status: "£14.30 · pay by 09:30 on Wed 14 Oct", expired: false,
    dismiss: "Dismiss the hold on Thu 15 Oct 15:00 · Court 1? It leaves this list. Camden Active keeps the court until 09:30, and paying its link after this won't be recorded.",
  }]);
  assertEquals(holdLines([{ ...hold, expired: true, amount: null }])[0].status, "The payment link lapsed at 09:30 on Wed 14 Oct");
  assertEquals(holdLines([{ ...hold, expires_at: null }])[0].status, "£14.30");
  assertEquals(holdLines([{ ...hold, expires_at: null, expired: true }])[0].status, "The payment link has lapsed");
});

Deno.test("Dismiss warns about an unlapsed hold's link, and asks only about paying for a lapsed one", () => {
  const hold = { id: 7, pay_url: "", amount: null, expires_at: null, expired: false, slots: [{ court: 2, date: "2026-10-15", hour: 15 }] };
  assertEquals(holdLines([hold])[0].dismiss,
    "Dismiss the hold on Thu 15 Oct 15:00 · Court 2? It leaves this list. Camden Active keeps the court until its link lapses, and paying its link after this won't be recorded.");
  assertEquals(holdLines([{ ...hold, expired: true }])[0].dismiss, "Dismiss the hold on Thu 15 Oct 15:00 · Court 2? Only do this if you didn't pay.");
});

Deno.test("I've paid says what it booked, and that a second press booked nothing more", () => {
  assertEquals(paidNote(1), "Booked. Choose its players below.");
  assertEquals(paidNote(2), "Booked 2 courts. Choose their players below.");
  assertEquals(paidNote(0), "Already booked: nothing new to add.");
});

Deno.test("a lapsed hold's court is offered again", () => {
  const holds = [{ expired: true, slots: [{ court: 3, date: "2026-10-15", hour: 15 }] }];

  assertEquals(freeToBook([free("2026-10-15", 15, [3])], [{ weekday: 4, hour: 15 }], [], holds, WED_9AM)[0].courts, [3]);
});
