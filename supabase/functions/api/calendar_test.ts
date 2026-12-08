import { assertEquals } from "jsr:@std/assert@1";
import { calendarEvent, type Entry, planCalendar, type Planned, type Sent, syncCalendar } from "./calendar.ts";

const entry = (fields: Partial<Entry> = {}): Entry => ({
  date: "2026-10-15",
  start_hour: 15,
  end_hour: 16,
  courts: [2],
  guests: ["anna@example.com"],
  hours: [{ hour: 15, court: 2, players: ["Anna"], note: null }],
  ...fields,
});

// --- the event ---------------------------------------------------------------------

Deno.test("an event for one court has its title, venue, London times and every guest", () => {
  const event = calendarEvent(entry({ guests: ["anna@example.com", "bob@example.com"] }));

  assertEquals(event.summary, "Tennis · Court 2 · Lincoln's Inn Fields");
  assertEquals(event.location, "Lincoln's Inn Fields Tennis Courts, London WC2A 3TL");
  assertEquals(event.start, { dateTime: "2026-10-15T15:00:00", timeZone: "Europe/London" });
  assertEquals(event.end, { dateTime: "2026-10-15T16:00:00", timeZone: "Europe/London" });
  assertEquals(event.attendees, [{ email: "anna@example.com" }, { email: "bob@example.com" }]);
});

Deno.test("an event across courts names them all, and one ending at midnight ends the next day", () => {
  assertEquals(calendarEvent(entry({ courts: [2, 3] })).summary, "Tennis · Courts 2 & 3 · Lincoln's Inn Fields");
  assertEquals(calendarEvent(entry({ courts: [1, 2, 3] })).summary, "Tennis · Courts 1, 2 & 3 · Lincoln's Inn Fields");
  assertEquals(
    calendarEvent(entry({ start_hour: 22, end_hour: 24 })).end,
    { dateTime: "2026-10-16T00:00:00", timeZone: "Europe/London" },
  );
});

Deno.test("the description lists who plays each hour, merging courts with the same players, then the note", () => {
  const event = calendarEvent(entry({
    start_hour: 10,
    end_hour: 13,
    courts: [2, 3],
    hours: [
      { hour: 10, court: 2, players: ["Anna", "Jacopo"], note: "bring balls" },
      { hour: 10, court: 3, players: ["Anna", "Jacopo"], note: "bring balls" },
      { hour: 11, court: 2, players: ["Bob", "Jacopo"], note: "bring balls" },
      { hour: 11, court: 3, players: ["Cy"], note: null },
      { hour: 12, court: 2, players: [], note: "last one's on Bob" },
    ],
  }));

  assertEquals(
    event.description,
    [
      "10:00 · Courts 2 & 3: Anna, Jacopo",
      "11:00 · Court 2: Bob, Jacopo",
      "11:00 · Court 3: Cy",
      "12:00 · Court 2: no players yet",
      "",
      "bring balls",
      "last one's on Bob",
    ].join("\n"),
  );
});

Deno.test("an event with no guests has no attendees", () => {
  assertEquals(calendarEvent(entry({ guests: [] })).attendees, []);
});

// --- the plan ----------------------------------------------------------------------

const planned = (fields: Partial<Entry> = {}, hash = "new"): Planned => ({ ...entry(fields), hash });
const sent = (fields: Partial<Sent> = {}): Sent => ({
  id: 1,
  google_event_id: "evt1",
  date: "2026-10-15",
  start_hour: 15,
  end_hour: 16,
  courts: [2],
  guests: ["anna@example.com"],
  content_hash: "old",
  ...fields,
});

Deno.test("a new entry is created", () => {
  const wanted = planned();
  assertEquals(planCalendar([wanted], []), { create: [wanted], update: [], delete: [] });
});

Deno.test("nothing is planned when nothing changed", () => {
  assertEquals(planCalendar([planned({}, "same")], [sent({ content_hash: "same" })]), { create: [], update: [], delete: [] });
});

Deno.test("an entry that grows, shrinks or changes courts is updated in place", () => {
  for (const change of [{ end_hour: 17 }, { start_hour: 16, end_hour: 17 }, { courts: [3] }, { courts: [2, 3] }]) {
    const old = sent({ start_hour: 15, end_hour: 17 });
    const wanted = planned(change);
    assertEquals(planCalendar([wanted], [old]), { create: [], update: [{ from: old, to: wanted }], delete: [] });
  }
});

Deno.test("an entry some guests leave is updated for those who stay", () => {
  const old = sent({ guests: ["anna@example.com", "bob@example.com"] });
  const wanted = planned({ guests: ["anna@example.com"] });
  assertEquals(planCalendar([wanted], [old]), { create: [], update: [{ from: old, to: wanted }], delete: [] });
});

Deno.test("an entry whose last guest left is deleted", () => {
  const old = sent();
  const left = planned({ guests: [], hours: [{ hour: 15, court: 2, players: [], note: null }] });

  assertEquals(planCalendar([], [old]), { create: [], update: [], delete: [old] });
  assertEquals(planCalendar([left], [old]), { create: [left], update: [], delete: [old] });
});

Deno.test("an entry with no guests is reused once players are chosen", () => {
  const old = sent({ guests: [] });
  const wanted = planned();
  assertEquals(planCalendar([wanted], [old]), { create: [], update: [{ from: old, to: wanted }], delete: [] });
});

Deno.test("a corrected booking's entry moves to its new hour and court in place", () => {
  const old = sent({ start_hour: 15, end_hour: 16, courts: [2] });
  const wanted = planned({ start_hour: 18, end_hour: 19, courts: [3], hours: [{ hour: 18, court: 3, players: ["Anna"], note: null }] });
  assertEquals(planCalendar([wanted], [old]), { create: [], update: [{ from: old, to: wanted }], delete: [] });
});

Deno.test("a corrected booking's entry moves to its new date in place", () => {
  const old = sent();
  const wanted = planned({ date: "2026-10-16", start_hour: 10, end_hour: 11 });
  assertEquals(planCalendar([wanted], [old]), { create: [], update: [{ from: old, to: wanted }], delete: [] });
});

Deno.test("an entry on another date is paired only after every entry on the same date", () => {
  const thu = sent({ id: 1 });
  const fri = sent({ id: 2, date: "2026-10-16" });
  const wanted = planned({ date: "2026-10-16" });
  assertEquals(planCalendar([wanted], [thu, fri]), { create: [], update: [{ from: fri, to: wanted }], delete: [thu] });
});

Deno.test("entries without shared guests on different dates are never paired", () => {
  const old = sent({ guests: [] });
  const wanted = planned({ date: "2026-10-16", guests: [] });
  assertEquals(planCalendar([wanted], [old]), { create: [wanted], update: [], delete: [old] });
});

Deno.test("adding an hour with a new partner updates one shared entry and creates the rest", () => {
  const old = sent({ start_hour: 10, end_hour: 11, guests: ["anna@example.com", "jacopo@example.com"] });
  const anna = planned({ start_hour: 10, end_hour: 11, guests: ["anna@example.com"] });
  const jacopo = planned({ start_hour: 10, end_hour: 12, guests: ["jacopo@example.com"] });
  const bob = planned({ start_hour: 11, end_hour: 12, guests: ["bob@example.com"] });

  const plan = planCalendar([anna, jacopo, bob], [old]);

  assertEquals(plan.update.length, 1);
  assertEquals(plan.update[0].from, old);
  assertEquals(plan.create.length, 2);
  assertEquals(plan.delete, []);
});

Deno.test("when a shared entry splits, the guest whose hours stay the same keeps theirs", () => {
  const old = sent({ start_hour: 10, end_hour: 11, guests: ["anna@example.com", "jacopo@example.com"] });
  const jacopo = planned({ start_hour: 10, end_hour: 12, guests: ["jacopo@example.com"] });
  const anna = planned({ start_hour: 10, end_hour: 11, guests: ["anna@example.com"] });

  assertEquals(planCalendar([jacopo, anna], [old]), { create: [jacopo], update: [{ from: old, to: anna }], delete: [] });
});

Deno.test("each sent entry pairs with the entry sharing most guests", () => {
  const two = sent({ id: 1, guests: ["anna@example.com", "bob@example.com"] });
  const three = sent({ id: 2, courts: [3], guests: ["cy@example.com", "di@example.com"] });
  const forTwo = planned({ guests: ["anna@example.com", "bob@example.com", "eve@example.com"] });
  const forThree = planned({ courts: [3], guests: ["bob@example.com", "cy@example.com", "di@example.com"] });

  assertEquals(planCalendar([forTwo, forThree], [two, three]), {
    create: [],
    update: [{ from: two, to: forTwo }, { from: three, to: forThree }],
    delete: [],
  });
});

// --- a run ---------------------------------------------------------------------------

const config = { clientId: "id", clientSecret: "secret", refreshToken: "refresh", calendarId: "cal", sheetId: "sheet" };

// The SQL functions a run calls, with one pending change wanting `desired`.
function fakeDb(desired: Entry[], notice: unknown = null) {
  const calls: [string, Record<string, unknown>][] = [];
  let started = false;
  const rpc = (fn: string, args: Record<string, unknown>) => {
    calls.push([fn, args]);
    if (fn === "start_calendar_sync") {
      const run = started ? null : { as_of: 7, desired, sent: [] };
      started = true;
      return Promise.resolve(run);
    }
    if (fn === "mark_sync_failed") return Promise.resolve(notice);
    if (fn === "mark_synced") return Promise.resolve(true);
    return Promise.resolve(null);
  };
  return { rpc, calls };
}

Deno.test("a run creates the event with every guest notified and records it", async () => {
  const db = fakeDb([entry()]);
  const requests: string[] = [];
  const google = (url: string | URL | Request, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${url}`);
    return Promise.resolve(
      String(url).includes("oauth2") ? Response.json({ access_token: "t" }) : Response.json({ id: "evt9" }),
    );
  };

  assertEquals(await syncCalendar(config, db.rpc, () => Promise.resolve(true), google as typeof fetch), "synced");

  assertEquals(requests[1], "POST https://www.googleapis.com/calendar/v3/calendars/cal/events?sendUpdates=all");
  const recorded = db.calls.find(([fn]) => fn === "record_calendar_entry")![1].entry as Record<string, unknown>;
  assertEquals([recorded.id, recorded.google_event_id, recorded.guests], [null, "evt9", ["anna@example.com"]]);
  assertEquals(db.calls.at(-1), ["mark_synced", { target: "calendar", as_of: 7 }]);
});

Deno.test("revoked access counts as a failure that tells the owner at once", async () => {
  const db = fakeDb([entry()], { chat_id: 111, text: "stuck" });
  const told: [number, string][] = [];
  const google = () => Promise.resolve(Response.json({ error: "invalid_grant" }, { status: 400 }));

  const outcome = await syncCalendar(config, db.rpc, (chatId, text) => {
    told.push([chatId, text]);
    return Promise.resolve(true);
  }, google as typeof fetch);

  assertEquals(outcome, "failed");
  assertEquals(db.calls.at(-1), ["mark_sync_failed", { target: "calendar", error: "invalid_grant", revoked: true }]);
  assertEquals(told, [[111, "stuck"]]);
});

Deno.test("a stuck notice Telegram refused is tried again at the next failure", async () => {
  const db = fakeDb([entry()], { chat_id: 111, text: "stuck" });
  const google = () => Promise.resolve(Response.json({ error: "invalid_grant" }, { status: 400 }));

  await syncCalendar(config, db.rpc, () => Promise.resolve(false), google as typeof fetch);

  assertEquals(db.calls.at(-1), ["notice_unsent", { target: "calendar" }]);
});
