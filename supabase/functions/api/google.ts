// Reaching the owner's Google account: the tennis calendar and the booking sheet.
// The credentials are Edge Function secrets set by scripts/google.sh, never stored anywhere else.

// The columns the system fills by header, besides one tick-box column per player's first name.
const FIXED_COLUMNS = ["date", "time", "court", "paid_by", "cost"];

type Spreadsheet = {
  sheets?: {
    properties?: { title?: string };
    tables?: { name?: string; columnProperties?: { columnIndex?: number; columnName?: string }[] }[];
  }[];
};

export type Columns = { where: string; found: string[]; missing: string[] };

// Which expected columns the sheet's `bookings` table has, matched without regard to case:
// the fixed ones, then each player's first name as the player list spells it. Null when
// there's no table named `bookings`.
export function bookingsColumns(spreadsheet: Spreadsheet, playerNames: string[]): Columns | null {
  for (const sheet of spreadsheet.sheets ?? []) {
    const found = sheet.tables?.find((t) => t.name?.toLowerCase() === "bookings");
    if (found) {
      const header = [...found.columnProperties ?? []].sort((a, b) => (a.columnIndex ?? 0) - (b.columnIndex ?? 0))
        .map((c) => c.columnName ?? "");
      return matchColumns(`the bookings table on ${sheet.properties?.title}`, header, playerNames);
    }
  }
  return null;
}

function matchColumns(where: string, header: string[], playerNames: string[]): Columns {
  const have = new Set(header.map((h) => h.trim().toLowerCase()));
  const firstNames = playerNames.map((n) => n.trim().split(/\s+/)[0]).filter(Boolean);
  const expected = [...FIXED_COLUMNS, ...firstNames]
    .filter((name, i, all) => all.findIndex((n) => n.toLowerCase() === name.toLowerCase()) === i);
  return {
    where,
    found: expected.filter((name) => have.has(name.toLowerCase())),
    missing: expected.filter((name) => !have.has(name.toLowerCase())),
  };
}

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId: string;
  sheetId: string;
};

// Why there's no access token: "revoked" when only re-authorising can fix it.
type NoAccess = { access: "revoked" | "failed"; error: string };

// GET /google's report. scripts/google_auth.py (describe_check) reads this shape too.
export type GoogleCheck =
  | NoAccess
  | {
    access: "granted";
    calendar: { reachable: true; name: string } | { reachable: false; error: string };
    sheet: Columns | { error: string };
  };

const TIMEOUT_MS = 20_000;
export const NO_TABLE = "The sheet has no table named bookings. Select its rows and use Format → Convert to table, then name it bookings.";

// What the owner-only check reports: whether the refresh token still works, whether the
// tennis calendar answers, and which expected columns the sheet's bookings table has.
export async function checkGoogle(
  config: GoogleConfig,
  playerNames: string[],
  fetchFn: typeof fetch = fetch,
): Promise<GoogleCheck> {
  const token = await accessToken(config, fetchFn);
  if ("access" in token) return token;
  const get = (url: string) =>
    fetchFn(url, { headers: { Authorization: `Bearer ${token.token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });

  const calendar = await get(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.calendarId)}`)
    .then(async (res) =>
      res.ok
        ? { reachable: true as const, name: (await res.json()).summary as string }
        : { reachable: false as const, error: await googleError(res) }
    )
    .catch((e) => ({ reachable: false as const, error: noAnswer(e) }));
  const fields = "sheets(properties(title),tables(name,columnProperties(columnIndex,columnName)))";
  const sheet = await get(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheetId)}?fields=${encodeURIComponent(fields)}`,
  ).then(async (res) => {
    if (!res.ok) return { error: await googleError(res) };
    return bookingsColumns(await res.json(), playerNames) ?? { error: NO_TABLE };
  }).catch((e) => ({ error: noAnswer(e) }));
  return { access: "granted", calendar, sheet };
}

// A fresh access token from the refresh token, or why there isn't one. Google answers
// invalid_grant once the owner has revoked access (or the token has lapsed), which only
// re-running scripts/google.sh can fix.
export async function accessToken(
  config: GoogleConfig,
  fetchFn: typeof fetch = fetch,
): Promise<{ token: string } | NoAccess> {
  let res: Response;
  try {
    res = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { access: "failed", error: noAnswer(e) };
  }
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.access_token === "string") return { token: body.access_token };
  const error = [body?.error, body?.error_description].filter(Boolean).join(": ") || `HTTP ${res.status}`;
  return { access: body?.error === "invalid_grant" ? "revoked" : "failed", error };
}

// A request that got no response: a timeout or a network error.
function noAnswer(e: unknown): string {
  return `${(e as Error).name}: ${(e as Error).message}`;
}

// Google's own words for a refusal, e.g. "404 Not Found", or the status alone.
async function googleError(res: Response): Promise<string> {
  const message = await res.json().then((b) => b?.error?.message).catch(() => null);
  return `${res.status} ${message || res.statusText}`.trim();
}

// --- keeping a target in step -------------------------------------------------------------

// A Google failure; `revoked` when only re-authorising can fix it.
export class GoogleTrouble extends Error {
  constructor(message: string, readonly revoked = false) {
    super(message);
  }
}

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
export type SyncOutcome = "idle" | "synced" | "pending" | "failed";

// Sends whatever is pending for `target` ("calendar" or "sheet") to Google: "idle" when
// nothing was (or another run is under way), "synced", "pending" when bookings kept
// changing for 3 runs in a row, "failed" when Google couldn't be reached. `start` begins a
// run (its SQL start function), returning null when there's none to make. A failure is
// counted, and the owner is told once it is stuck (`notify` sends mark_sync_failed's
// message and says whether it went; if not, the next failure tries again). Never throws
// for Google trouble; the booking it follows is already saved.
export async function syncTarget(
  target: "calendar" | "sheet",
  rpc: Rpc,
  notify: (chatId: number, text: string) => Promise<boolean>,
  start: () => Promise<{ as_of: number; apply: () => Promise<void> } | null>,
  config: GoogleConfig,
): Promise<SyncOutcome> {
  for (let round = 0; round < 3; round++) {
    const run = await start();
    if (!run) return round ? "synced" : "idle";
    try {
      if (Object.values(config).some((v) => !v)) throw new GoogleTrouble("Google isn't set up yet: run scripts/google.sh.");
      await run.apply();
    } catch (e) {
      const trouble = e instanceof GoogleTrouble ? e : new GoogleTrouble(String((e as Error)?.message ?? e));
      const notice = await rpc("mark_sync_failed", {
        target, error: trouble.message, revoked: trouble.revoked,
      }) as { chat_id: number; text: string } | null;
      if (notice && !await notify(notice.chat_id, notice.text)) await rpc("notice_unsent", { target });
      return "failed";
    }
    if (await rpc("mark_synced", { target, as_of: run.as_of })) return "synced";
  }
  return "pending";
}
