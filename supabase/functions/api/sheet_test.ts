import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { type Line, type Managed, planSheet, syncSheet, type Table } from "./sheet.ts";

// The owner's table: the system's columns, the owner's own (players, cost_player, notes)
// and one tick box per player.
const HEADER = ["date", "time", "court", "players", "paid_by", "cost", "cost_player", "Anna", "Bob", "notes"];
const [DATE, TIME, COURT, , PAID_BY, COST, , ANNA, BOB] = HEADER.keys();
const THU_15_OCT = 46310; // the sheet's serial number for 2026-10-15
const FRI_16_OCT = 46311;

const table = (rows: unknown[][] = [], fields: Partial<Table> = {}): Table => ({
  header: HEADER,
  types: ["DATE", "TIME", "DOUBLE", "TEXT", "TEXT", "CURRENCY", "CURRENCY", "BOOLEAN", "BOOLEAN", "TEXT"],
  rows,
  ...fields,
});

const line = (fields: Partial<Line> = {}): Line => ({
  booking_id: 1,
  date: "2026-10-15",
  hour: 15,
  court: 2,
  paid_by: "Anna Rossi",
  players: ["Anna Rossi"],
  amount: null,
  ...fields,
});

const managed = (fields: Partial<Managed> = {}): Managed => ({
  id: 10,
  booking_id: 1,
  date: "2026-10-15",
  hour: 15,
  court: 2,
  paid_by: "Anna",
  cost_written: null,
  content_hash: "old",
  state: "live",
  ...fields,
});

// A row as the sheet reads it back: dates and times as serial numbers.
const row = (date: number, time: number, court: number, paidBy: string, extra: unknown[] = []) =>
  [date, time, court, "Anna, Bob", paidBy, "", "", true, false, "a note", ...extra];

const PLAYERS = ["Anna Rossi", "Bob"];

// --- appending ------------------------------------------------------------------------

Deno.test("a new line is appended with real dates and times, its court, payer and every tick box", () => {
  const plan = planSheet([line({ players: ["Anna Rossi", "Bob"] })], table(), [], PLAYERS);

  assertEquals(plan.appends, [{
    [DATE]: THU_15_OCT, [TIME]: 0.625, [COURT]: 2, [PAID_BY]: "Anna", [ANNA]: true, [BOB]: true,
  }]);
  assertEquals(plan.writes, []);
  assertEquals(plan.record.map((r) => [r.id, r.booking_id, r.date, r.hour, r.court, r.paid_by]), [
    [null, 1, "2026-10-15", 15, 2, "Anna"],
  ]);
});

Deno.test("a new line fills the table's first blank row before any is added", () => {
  const blank = ["", "", "", "", "", "", "", "", false, false];
  const rows = [row(THU_15_OCT, 0.625, 1, "Anna"), blank, [], row(THU_15_OCT, 0.625, 3, "Anna")];

  const plan = planSheet([line({ booking_id: 1 }), line({ booking_id: 2, court: 3 }), line({ booking_id: 3, hour: 16 })], table(rows, { size: 6 }), [], PLAYERS);

  assertEquals(plan.writes.map((w) => [w.row, w.cells[COURT], w.cells[TIME]]), [[1, 2, 0.625], [2, 3, 0.625], [4, 2, 16 / 24]]);
  assertEquals(plan.appends, []);
});

Deno.test("a line no longer found where it was written is appended again", () => {
  const plan = planSheet([line()], table([row(THU_15_OCT, 0.625, 3, "Anna")]), [managed()], PLAYERS);

  assertEquals(plan.writes, []);
  assertEquals(plan.appends.length, 1);
  assertEquals(plan.record[0].id, 10);
});

// --- finding a line again --------------------------------------------------------------

Deno.test("a line is found by the key it was last written under, so a new payer rewrites it", () => {
  const rows = [row(THU_15_OCT, 0.625, 1, "Anna"), row(THU_15_OCT, 0.625, 2, "anna "), row(THU_15_OCT, 0.625, 3, "Anna")];

  const plan = planSheet([line({ paid_by: "Bob" })], table(rows), [managed()], PLAYERS);

  assertEquals(plan.appends, []);
  assertEquals(plan.writes, [{
    row: 1, cells: { [DATE]: THU_15_OCT, [TIME]: 0.625, [COURT]: 2, [PAID_BY]: "Bob", [ANNA]: true, [BOB]: false },
  }]);
  assertEquals(plan.record.map((r) => [r.id, r.paid_by]), [[10, "Bob"]]);
});

Deno.test("a corrected booking moves its line to the new date, time and court", () => {
  const rows = [row(THU_15_OCT, 0.625, 2, "Anna")];

  const plan = planSheet([line({ date: "2026-10-16", hour: 10, court: 3 })], table(rows), [managed()], PLAYERS);

  assertEquals(plan.writes.map((w) => [w.row, w.cells[DATE], w.cells[TIME], w.cells[COURT]]), [
    [0, FRI_16_OCT, 10 / 24, 3],
  ]);
  assertEquals(plan.appends, []);
});

Deno.test("a line is found when its date and time were typed as text too", () => {
  const plan = planSheet([line({ paid_by: "Bob" })], table([["2026-10-15", "15:00", "2", "x", "Anna"]]), [managed()], PLAYERS);

  assertEquals(plan.writes.map((w) => w.row), [0]);
});

Deno.test("a line unchanged since it was written plans nothing", () => {
  const first = planSheet([line()], table(), [], PLAYERS);
  const was = managed({ content_hash: first.record[0].content_hash });

  const again = planSheet([line()], table([row(THU_15_OCT, 0.625, 2, "Anna")]), [was], PLAYERS);

  assertEquals(again, { writes: [], appends: [], deletes: [], record: [], forget: [], warnings: [] });
});

Deno.test("adding a player's column rewrites the lines they're on, so their tick appears", () => {
  const before = planSheet([line()], table([], { header: HEADER.filter((h) => h !== "Anna") }), [], PLAYERS);
  const was = managed({ content_hash: before.record[0].content_hash });

  const after = planSheet([line()], table([row(THU_15_OCT, 0.625, 2, "Anna")]), [was], PLAYERS);

  assertEquals(after.writes.map((w) => w.cells[ANNA]), [true]);
});

// --- ticks, cost and columns ------------------------------------------------------------

Deno.test("a player taken off a line is unticked, and two players sharing a first name share a column", () => {
  const plan = planSheet([line({ players: ["Bob Brown"] })], table(), [], ["Anna Rossi", "Bob", "Bob Brown"]);

  assertEquals([plan.appends[0][ANNA], plan.appends[0][BOB]], [false, true]);
});

Deno.test("cost is written only when the amount is known and differs from what was last written", () => {
  const rows = [row(THU_15_OCT, 0.625, 2, "Anna")];
  const known = planSheet([line({ amount: 9.9 })], table(), [], PLAYERS);
  assertEquals([known.appends[0][COST], known.record[0].cost_written], [9.9, 9.9]);

  const unknown = planSheet([line()], table(), [], PLAYERS);
  assertEquals(COST in unknown.appends[0], false);

  const hash = known.record[0].content_hash;
  const same = planSheet([line({ amount: 9.9 })], table(rows), [managed({ content_hash: hash, cost_written: 9.9 })], PLAYERS);
  assertEquals(same.writes, []);

  const changed = planSheet([line({ amount: 12 })], table(rows), [managed({ content_hash: hash, cost_written: 9.9 })], PLAYERS);
  assertEquals(changed.writes, [{ row: 0, cells: { ...known.appends[0], [COST]: 12 } }]);
  assertEquals(changed.record[0].cost_written, 12);
});

Deno.test("columns the system doesn't recognise are never written, even one named like a player", () => {
  const header = [...HEADER, "Cy", "extra"];
  const plan = planSheet([line({ players: ["Anna Rossi", "Notes Person", "Cost_player Q"] })], table([], { header }), [], [
    ...PLAYERS, "Notes Person", "Cost_player Q",
  ]);

  const written = Object.keys(plan.appends[0]).map((c) => header[Number(c)]);
  assertEquals(written.sort(), ["Anna", "Bob", "court", "date", "paid_by", "time"]);
});

Deno.test("a player with no column is a warning, said once", () => {
  const plan = planSheet(
    [line({ players: ["Cy Smith", "Anna Rossi"] }), line({ booking_id: 2, court: 3, players: ["Cy Smith"] })],
    table(),
    [],
    [...PLAYERS, "Cy Smith"],
  );

  assertEquals(plan.warnings, ["Cy has no column in the sheet. Add one and press Retry now."]);
  assertEquals(plan.appends.length, 2);
});

Deno.test("date and time columns the sheet won't show as such are warnings", () => {
  const plan = planSheet([], table([], { types: ["TEXT", undefined] }), [], PLAYERS);

  assertEquals(plan.warnings, [
    "The sheet's date column isn't a Date column, so dates show as numbers. Set its type to Date.",
  ]);
});

Deno.test("a table missing a column lines are found by can't be planned for", () => {
  assertThrows(
    () => planSheet([line()], table([], { header: HEADER.filter((h) => h !== "paid_by") }), [], PLAYERS),
    Error,
    "The bookings table has no paid_by column.",
  );
});

// --- lines no longer wanted ----------------------------------------------------------

Deno.test("a called-off booking's line is deleted, as the owner chose", () => {
  const rows = [row(THU_15_OCT, 0.625, 1, "Anna"), row(THU_15_OCT, 0.625, 2, "Anna")];

  const plan = planSheet([], table(rows), [managed({ state: "called_off" })], PLAYERS);

  assertEquals(plan, { writes: [], appends: [], deletes: [1], record: [], forget: [10], warnings: [] });
});

Deno.test("a booking a correction deleted takes its line with it, and only that line", () => {
  const rows = [row(THU_15_OCT, 0.625, 2, "Anna"), row(THU_15_OCT, 0.625, 3, "Anna"), row(THU_15_OCT, 0.625, 1, "Anna")];
  const gone = [managed({ state: "gone", booking_id: null }), managed({ id: 11, court: 1, state: "gone", booking_id: null })];

  const plan = planSheet([], table(rows), gone, PLAYERS);

  assertEquals([plan.deletes, plan.forget], [[2, 0], [10, 11]]);
});

Deno.test("a line the system didn't write is never touched, even one with the same key", () => {
  // The owner's own row for the slot comes first; the system's line was appended after it.
  const rows = [row(THU_15_OCT, 0.625, 2, "Anna"), row(THU_15_OCT, 0.625, 2, "Anna")];

  const plan = planSheet([line({ players: [] })], table(rows), [managed()], PLAYERS);

  assertEquals(plan.writes.map((w) => w.row), [1]);
});

// --- a run ---------------------------------------------------------------------------

const config = { clientId: "id", clientSecret: "secret", refreshToken: "refresh", calendarId: "cal", sheetId: "sheet1" };

// The SQL functions a run calls, with one pending change.
function fakeDb(run: Record<string, unknown>) {
  const calls: [string, Record<string, unknown>][] = [];
  let started = false;
  const rpc = (fn: string, args: Record<string, unknown>) => {
    calls.push([fn, args]);
    if (fn === "start_sheet_sync") {
      const given = started ? null : { as_of: 7, managed: [], players: PLAYERS, ...run };
      started = true;
      return Promise.resolve(given);
    }
    if (fn === "mark_synced") return Promise.resolve(true);
    return Promise.resolve(null);
  };
  return { rpc, calls };
}

// Google, with the bookings table on a tab called "2026" at B3 (header) to K5, and the
// two rows below its header.
function fakeGoogle(rows: unknown[][], tables = [{
  tableId: "tbl1", name: "Bookings",
  range: { sheetId: 42, startRowIndex: 2, endRowIndex: 5, startColumnIndex: 1, endColumnIndex: 11 },
  columnProperties: HEADER.map((columnName, columnIndex) => ({ columnIndex, columnName, columnType: table().types![columnIndex] })),
}]) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const fetchFn = (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ method: init?.method ?? "GET", url: String(url), body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
    if (String(url).includes("oauth2")) return Promise.resolve(Response.json({ access_token: "t" }));
    if (String(url).includes("/values/")) return Promise.resolve(Response.json({ values: rows }));
    if (String(url).includes("?fields=")) {
      return Promise.resolve(Response.json({ sheets: [{ properties: { sheetId: 42, title: "2026" }, tables }] }));
    }
    return Promise.resolve(Response.json({}));
  };
  return { fetchFn: fetchFn as typeof fetch, requests };
}

Deno.test("a run reads the table, writes the plan in one batch, records it and clears the mark", async () => {
  const db = fakeDb({ desired: [line({ paid_by: "Bob" }), line({ booking_id: 2, court: 3 })], managed: [managed()] });
  const google = fakeGoogle([row(THU_15_OCT, 0.625, 1, "Anna"), row(THU_15_OCT, 0.625, 2, "Anna")]);

  assertEquals(await syncSheet(config, db.rpc, () => Promise.resolve(true), google.fetchFn), "synced");

  const read = google.requests.find((r) => r.url.includes("/values/"))!;
  assertEquals(decodeURIComponent(read.url.split("/values/")[1].split("?")[0]), "'2026'!B4:K5");
  const batch = google.requests.filter((r) => r.method === "POST" && r.url.includes(":batchUpdate"));
  assertEquals(batch.length, 1);
  const requests = (batch[0].body as { requests: Record<string, any>[] }).requests;
  // The second row read is row 5 (index 4); paid_by is the table's fifth column, F (index 5).
  assertEquals(requests.find((r) => r.updateCells?.rows[0].values[0].userEnteredValue.stringValue === "Bob")?.updateCells.range, {
    sheetId: 42, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 5, endColumnIndex: 6,
  });
  // The new line: a row inserted right below the table (row 6, index 5), formatted like the
  // one above, the table stretched over it, then its cells written one by one.
  assertEquals(requests.filter((r) => r.insertDimension || r.updateTable), [
    {
      insertDimension: { range: { sheetId: 42, dimension: "ROWS", startIndex: 5, endIndex: 6 }, inheritFromBefore: true },
    },
    {
      updateTable: {
        table: { tableId: "tbl1", range: { sheetId: 42, startRowIndex: 2, endRowIndex: 6, startColumnIndex: 1, endColumnIndex: 11 } },
        fields: "range",
      },
    },
  ]);
  const added = requests.filter((r) => r.updateCells?.range.startRowIndex === 5).map((r) => r.updateCells);
  assertEquals(added.find((u) => u.range.startColumnIndex === 1 + COURT).rows[0].values[0], { userEnteredValue: { numberValue: 3 } });
  assertEquals(added.some((u) => u.range.startColumnIndex === 1 + 3), false); // players: the owner's
  assertEquals(requests.some((r) => r.appendCells), false);
  const recorded = db.calls.find(([fn]) => fn === "record_sheet_sync")![1];
  assertEquals((recorded.lines as { id: number | null }[]).map((l) => l.id), [10, null]);
  assertEquals(db.calls.at(-1), ["mark_synced", { target: "sheet", as_of: 7 }]);
});

Deno.test("a run with nothing to change sends no batch", async () => {
  const db = fakeDb({ desired: [], managed: [] });
  const google = fakeGoogle([]);

  assertEquals(await syncSheet(config, db.rpc, () => Promise.resolve(true), google.fetchFn), "synced");

  assertEquals(google.requests.some((r) => r.url.includes(":batchUpdate")), false);
  assertEquals(db.calls.find(([fn]) => fn === "record_sheet_sync")![1], { lines: [], forget: [], warnings: [] });
});

Deno.test("a sheet without a bookings table is a failure the owner can read", async () => {
  const db = fakeDb({ desired: [line()] });
  const google = fakeGoogle([], []);

  assertEquals(await syncSheet(config, db.rpc, () => Promise.resolve(true), google.fetchFn), "failed");

  const [fn, args] = db.calls.at(-1)!;
  assertEquals([fn, args.target, args.revoked], ["mark_sync_failed", "sheet", false]);
  assertEquals(String(args.error).startsWith("The sheet has no table named bookings"), true);
  assertEquals(db.calls.some(([fn]) => fn === "record_sheet_sync"), false);
});

Deno.test("a table missing a key column is a failure, and nothing is written", async () => {
  const db = fakeDb({ desired: [line()] });
  const google = fakeGoogle([], [{
    tableId: "tbl1", name: "bookings",
    range: { sheetId: 42, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 2 },
    columnProperties: [{ columnIndex: 0, columnName: "date", columnType: "DATE" }, { columnIndex: 1, columnName: "time", columnType: "TIME" }],
  }]);

  assertEquals(await syncSheet(config, db.rpc, () => Promise.resolve(true), google.fetchFn), "failed");

  assertEquals(db.calls.at(-1)![1].error, "The bookings table has no court, paid_by column.");
  assertEquals(google.requests.some((r) => r.url.includes(":batchUpdate")), false);
});

Deno.test("deleting a line removes only the table's cells on its row, shifting the rows below up", async () => {
  const db = fakeDb({ desired: [], managed: [managed({ state: "gone", booking_id: null })] });
  const google = fakeGoogle([row(THU_15_OCT, 0.625, 1, "Anna"), row(THU_15_OCT, 0.625, 2, "Anna")]);

  assertEquals(await syncSheet(config, db.rpc, () => Promise.resolve(true), google.fetchFn), "synced");

  const batch = google.requests.find((r) => r.url.includes(":batchUpdate"))!;
  assertEquals((batch.body as { requests: unknown[] }).requests, [{
    deleteRange: {
      range: { sheetId: 42, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 1, endColumnIndex: 11 },
      shiftDimension: "ROWS",
    },
  }]);
});
