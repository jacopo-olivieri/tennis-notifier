// Sheet lines: every booking is one line in the owner's `bookings` table in Google Sheets
// (sheet_lines() in SQL), so the sheet keeps splitting costs with no typing. The system
// fills only the columns it recognises by header, and only on lines it wrote itself.

import { accessToken, type GoogleConfig, NO_TABLE, TIMEOUT_MS } from "./google.ts";
import { GoogleTrouble, type Rpc, syncTarget, type SyncOutcome } from "./sync.ts";

// One line from sheet_lines(): a booking, its payer's name and its players' names.
export type Line = {
  booking_id: number;
  date: string;
  hour: number;
  court: number;
  paid_by: string;
  players: string[];
  amount: number | null;
};

// A line the system manages (the sheet_line table), by the key it was last written under.
// "called_off" (the owner called the booking off) and "gone" (a correction deleted it):
// delete the line and stop managing it.
export type Managed = {
  id: number;
  booking_id: number | null;
  date: string;
  hour: number;
  court: number;
  paid_by: string;
  cost_written: number | null;
  content_hash: string;
  state: "live" | "called_off" | "gone";
};

// The `bookings` table as read: its header, each column's type where the sheet says
// (DATE, TIME, BOOLEAN…), the rows below the header with dates and times as serial
// numbers, and how many rows the table holds (`size`; the rows read stop at the last
// one with anything in it).
export type Table = { header: string[]; types?: (string | undefined)[]; rows: unknown[][]; size?: number };

export type Cell = number | string | boolean;
// Cells by column index, counted from the table's first column.
export type Cells = Record<number, Cell>;

// What to record once the sheet has the plan: a line written (id null for a new one).
export type Recorded = Omit<Managed, "state" | "id"> & { id: number | null; booking_id: number };

export type SheetPlan = {
  writes: { row: number; cells: Cells }[]; // row: index into table.rows
  appends: Cells[]; // rows to add below the table, once its blank rows are used up
  deletes: number[]; // rows to delete, last first
  record: Recorded[];
  forget: number[]; // sheet_line ids no longer managed
  warnings: string[];
};

// The columns a line fills by header; `cost` only when the system saw the amount. The
// owner's own columns are never written, even if a player shares their name.
const KEY_COLUMNS = ["date", "time", "court", "paid_by"] as const;
const OWNERS_COLUMNS = ["players", "cost_player", "notes"];

export const firstName = (name: string) => name.trim().split(/\s+/)[0];
const fold = (s: unknown) => String(s ?? "").trim().toLowerCase();

// The sheet's serial number for a date (days since 30 Dec 1899) and for an hour (a
// fraction of a day): locale-free, unlike typed text.
const dateSerial = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000 + 25_569;
const timeSerial = (hour: number) => hour / 24;

// A short, stable hash of what a line writes (cost aside), to tell whether it changed.
function hashOf(cells: Cells, header: string[]): string {
  const text = JSON.stringify(Object.entries(cells).map(([col, v]) => [header[Number(col)], v]));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// Whether a row read from the sheet holds a line written under `key`. Dates and times come
// back as serial numbers; text typed the same way is matched too.
function holds(row: unknown[], cols: Record<(typeof KEY_COLUMNS)[number], number>, key: Managed): boolean {
  const date = row[cols.date], time = row[cols.time];
  const dateOk = typeof date === "number" ? Math.floor(date) === dateSerial(key.date) : fold(date) === key.date;
  const typed = /^(\d{1,2}):(\d{2})/.exec(fold(time));
  const minutes = typeof time === "number"
    ? Math.round((time % 1) * 1440)
    : typed ? Number(typed[1]) * 60 + Number(typed[2]) : NaN;
  return dateOk && minutes === key.hour * 60 && Number(row[cols.court]) === key.court &&
    fold(row[cols.paid_by]) === fold(key.paid_by);
}

// The cell writes that bring the sheet in step with the lines the bookings call for.
// - Columns are found by header without regard to case: date, time, court, paid_by, cost,
//   and one tick box per player, matched to the player's first name. Others are never written.
// - A managed line is found by the key it was last written under, so a changed date,
//   hour, court or payer rewrites it. A new line, or one no longer found, goes in the
//   table's first blank row, or in a row added below it.
// - Every player column is ticked or unticked on a managed line. `cost` is written only
//   when the system saw the amount and it differs from what was last written.
// - The line of a booking called off, or deleted by a correction, is deleted. The owner
//   chose this for calling off (2026-12-08): the money is spent, but the rain credit
//   Camden gives is the owner's to track, not the sheet's.
// - Players with no column, and a date or time column the sheet won't show as one, are
//   returned as warnings. Missing date, time, court or paid_by columns throw: lines
//   couldn't be found again.
export function planSheet(desired: Line[], table: Table, managed: Managed[], players: string[]): SheetPlan {
  const column = (name: string) => table.header.findIndex((h) => fold(h) === name);
  const cols = Object.fromEntries(KEY_COLUMNS.map((name) => [name, column(name)])) as Record<
    (typeof KEY_COLUMNS)[number],
    number
  >;
  const missing = KEY_COLUMNS.filter((name) => cols[name] < 0);
  if (missing.length) throw new Error(`The bookings table has no ${missing.join(", ")} column.`);
  const cost = column("cost");
  const firstNames = new Set(players.map((p) => fold(firstName(p))));
  const playerCols = table.header.map((h, i) => [fold(h), i] as const)
    .filter(([h]) => firstNames.has(h) && ![...KEY_COLUMNS, "cost", ...OWNERS_COLUMNS].includes(h));

  const warnings = new Set<string>();
  const [dateType, timeType] = [table.types?.[cols.date], table.types?.[cols.time]];
  if (dateType && !["DATE", "DATE_TIME"].includes(dateType)) {
    warnings.add("The sheet's date column isn't a Date column, so dates show as numbers. Set its type to Date.");
  }
  if (timeType && !["TIME", "DATE_TIME"].includes(timeType)) {
    warnings.add("The sheet's time column isn't a Time column, so times show as numbers. Set its type to Time.");
  }

  const cellsOf = (l: Line): Cells => {
    const playing = new Set(l.players.map((p) => fold(firstName(p))));
    for (const p of l.players) {
      if (!playerCols.some(([h]) => h === fold(firstName(p)))) {
        warnings.add(`${firstName(p)} has no column in the sheet. Add one and press Retry now.`);
      }
    }
    return {
      [cols.date]: dateSerial(l.date),
      [cols.time]: timeSerial(l.hour),
      [cols.court]: l.court,
      [cols.paid_by]: firstName(l.paid_by),
      ...Object.fromEntries(playerCols.map(([h, i]) => [i, playing.has(h)])),
    };
  };

  const claimed = new Set<number>();
  const find = (key: Managed) => {
    const at = table.rows.findLastIndex((r, i) => !claimed.has(i) && holds(r, cols, key));
    if (at >= 0) claimed.add(at);
    return at;
  };
  // A row with nothing in it but unticked boxes is free for a new line.
  const blank = (i: number) => (table.rows[i] ?? []).every((v) => v === "" || v === false || v == null);
  const free = () => {
    for (let i = 0; i < (table.size ?? table.rows.length); i++) {
      if (!claimed.has(i) && blank(i)) {
        claimed.add(i);
        return i;
      }
    }
    return -1;
  };

  const plan: SheetPlan = { writes: [], appends: [], deletes: [], record: [], forget: [], warnings: [] };
  const byBooking = new Map(managed.filter((m) => m.state === "live").map((m) => [m.booking_id, m]));
  for (const l of desired) {
    const was = byBooking.get(l.booking_id);
    const cells = cellsOf(l);
    const hash = hashOf(cells, table.header);
    const costDue = cost >= 0 && l.amount !== null && l.amount !== was?.cost_written;
    if (l.amount !== null && cost < 0) warnings.add("The sheet has no cost column, so amounts aren't written.");
    if (was && was.content_hash === hash && !costDue) continue;
    const write = { ...cells, ...costDue ? { [cost]: l.amount! } : {} };
    const found = was ? find(was) : -1;
    const at = found >= 0 ? found : free();
    if (at >= 0) plan.writes.push({ row: at, cells: write });
    else plan.appends.push(write);
    plan.record.push({
      id: was?.id ?? null, booking_id: l.booking_id, date: l.date, hour: l.hour, court: l.court,
      paid_by: firstName(l.paid_by), cost_written: costDue ? l.amount : was?.cost_written ?? null, content_hash: hash,
    });
  }
  for (const m of managed.filter((m) => m.state !== "live")) {
    const at = find(m);
    if (at >= 0) plan.deletes.push(at);
    plan.forget.push(m.id);
  }
  plan.deletes.sort((a, b) => b - a);
  plan.warnings = [...warnings];
  return plan;
}

// --- talking to Google ----------------------------------------------------------------

type GridRange = { sheetId: number; startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number };
type Found = { tableId: string; title: string; range: GridRange; table: Omit<Table, "rows"> };

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

// "A", "Z", "AA"… for a column index counted from 0.
function columnLetters(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + (n - 1) % 26) + letters;
  return letters;
}

const cellData = (v: Cell) => ({
  userEnteredValue: typeof v === "number" ? { numberValue: v } : typeof v === "boolean" ? { boolValue: v } : { stringValue: v },
});

// The Sheets API for one access token and spreadsheet.
function sheetsApi(config: GoogleConfig, token: string, fetchFn: typeof fetch) {
  const call = async (method: string, path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetchFn(`${SHEETS}/${encodeURIComponent(config.sheetId)}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new GoogleTrouble(`${(e as Error).name}: ${(e as Error).message}`);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new GoogleTrouble(`the sheet: ${res.status} ${json?.error?.message || res.statusText}`.trim());
    return json;
  };
  return {
    // The `bookings` table: where it is, its header and its columns' types.
    async table(): Promise<Found> {
      const fields = "sheets(properties(sheetId,title),tables(tableId,name,range,columnProperties(columnIndex,columnName,columnType)))";
      const spreadsheet = await call("GET", `?fields=${encodeURIComponent(fields)}`);
      for (const sheet of spreadsheet?.sheets ?? []) {
        const t = sheet.tables?.find((t: { name?: string }) => t.name?.toLowerCase() === "bookings");
        if (!t) continue;
        const columns = [...t.columnProperties ?? []].sort((a, b) => (a.columnIndex ?? 0) - (b.columnIndex ?? 0));
        return {
          tableId: t.tableId,
          title: sheet.properties.title,
          range: { sheetId: sheet.properties.sheetId ?? 0, startRowIndex: 0, startColumnIndex: 0, ...t.range },
          table: { header: columns.map((c) => c.columnName ?? ""), types: columns.map((c) => c.columnType) },
        };
      }
      throw new GoogleTrouble(NO_TABLE);
    },
    // The rows below the header, with dates and times as serial numbers.
    async rows({ title, range }: Found): Promise<unknown[][]> {
      const first = range.startRowIndex + 2, last = range.endRowIndex; // 1-based, below the header
      if (last < first) return [];
      const a1 = `'${title.replace(/'/g, "''")}'!${columnLetters(range.startColumnIndex)}${first}:` +
        `${columnLetters(range.endColumnIndex - 1)}${last}`;
      const got = await call("GET", `/values/${encodeURIComponent(a1)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
      return got?.values ?? [];
    },
    // Applies a plan in one batch, which Sheets applies whole or not at all. New lines go
    // in rows inserted right below the table, formatted like the row above, and the table
    // is stretched over them (appendCells with a tableId wrote to the first tab instead).
    // Every cell is written on its own, so nothing else on a row changes. Deletes go last,
    // since they shift the rows below.
    async apply({ tableId, range }: Found, plan: SheetPlan): Promise<void> {
      const at = (row: number) => range.startRowIndex + 1 + row;
      const cellWrites = (sheetRow: number, cells: Cells) =>
        Object.entries(cells).map(([col, v]) => ({
          updateCells: {
            range: {
              sheetId: range.sheetId, startRowIndex: sheetRow, endRowIndex: sheetRow + 1,
              startColumnIndex: range.startColumnIndex + Number(col), endColumnIndex: range.startColumnIndex + Number(col) + 1,
            },
            rows: [{ values: [cellData(v)] }],
            fields: "userEnteredValue",
          },
        }));
      const added = plan.appends.length, end = range.endRowIndex;
      const requests = [
        ...plan.writes.flatMap(({ row, cells }) => cellWrites(at(row), cells)),
        ...added
          ? [
            {
              insertDimension: {
                range: { sheetId: range.sheetId, dimension: "ROWS", startIndex: end, endIndex: end + added },
                inheritFromBefore: true,
              },
            },
            { updateTable: { table: { tableId, range: { ...range, endRowIndex: end + added } }, fields: "range" } },
            ...plan.appends.flatMap((cells, k) => cellWrites(end + k, cells)),
          ]
          : [],
        // Only the table's cells: anything beside the table on that row stays.
        ...plan.deletes.map((row) => ({
          deleteRange: { range: { ...range, startRowIndex: at(row), endRowIndex: at(row) + 1 }, shiftDimension: "ROWS" },
        })),
      ];
      if (requests.length) await call("POST", ":batchUpdate", { requests });
    },
  };
}

type SheetRun = { as_of: number; desired: Line[]; managed: Managed[]; players: string[] };

// Reads the table, plans, writes the plan in one batch, then records it, so a run that
// fails before the batch leaves everything for the next.
async function applySheetRun(run: SheetRun, config: GoogleConfig, rpc: Rpc, fetchFn: typeof fetch): Promise<void> {
  const token = await accessToken(config, fetchFn);
  if ("access" in token) throw new GoogleTrouble(token.error, token.access === "revoked");
  const api = sheetsApi(config, token.token, fetchFn);
  const found = await api.table();
  let plan: SheetPlan;
  try {
    const size = found.range.endRowIndex - found.range.startRowIndex - 1;
    plan = planSheet(run.desired, { ...found.table, rows: await api.rows(found), size }, run.managed, run.players);
  } catch (e) {
    if (e instanceof GoogleTrouble) throw e;
    throw new GoogleTrouble((e as Error).message);
  }
  await api.apply(found, plan);
  await rpc("record_sheet_sync", { lines: plan.record, forget: plan.forget, warnings: plan.warnings });
}

// Sends whatever is pending to the booking sheet (syncTarget says how).
export function syncSheet(
  config: GoogleConfig,
  rpc: Rpc,
  notify: (chatId: number, text: string) => Promise<boolean>,
  fetchFn: typeof fetch = fetch,
): Promise<SyncOutcome> {
  return syncTarget("sheet", rpc, notify, async () => {
    const run = await rpc("start_sheet_sync", {}) as SheetRun | null;
    return run && { as_of: run.as_of, apply: () => applySheetRun(run, config, rpc, fetchFn) };
  }, config);
}
