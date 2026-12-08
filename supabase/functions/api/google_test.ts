import { assertEquals } from "jsr:@std/assert@1";
import { bookingsColumns, checkGoogle } from "./google.ts";

// The fields of spreadsheets.get the check asks for: each tab's title and its tables.
const table = (name: string, columns: string[]) => ({
  name,
  // Out of order on purpose: the API gives each column its index.
  columnProperties: columns.map((columnName, columnIndex) => ({ columnIndex, columnName })).reverse(),
});
const tab = (title: string, tables: ReturnType<typeof table>[] = []) => ({ properties: { title }, tables });

Deno.test("the bookings table's columns are matched to the expected ones, players by first name", () => {
  const spreadsheet = {
    sheets: [
      tab("Summary", [table("totals", ["date", "cost"])]),
      tab("2026", [table("bookings", ["date", "time", "court", "paid_by", "players", "cost", "JACOPO", "Anna", "notes"])]),
    ],
  };

  assertEquals(bookingsColumns(spreadsheet, ["Jacopo Olivieri", "anna", "Bob Smith"]), {
    where: "the bookings table on 2026",
    found: ["date", "time", "court", "paid_by", "cost", "Jacopo", "anna"],
    missing: ["Bob"],
  });
});

const CONFIG = { clientId: "id", clientSecret: "secret", refreshToken: "refresh", calendarId: "cal@group", sheetId: "sheet1" };

// Answers Google's endpoints by URL, recording each request as "METHOD url".
function fakeGoogle(answers: Record<string, () => Response>, calls: string[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    const key = Object.keys(answers).find((k) => u.startsWith(k));
    if (!key) throw new Error(`unexpected request: ${u}`);
    return answers[key]();
  }) as typeof fetch;
}

const TOKEN = "https://oauth2.googleapis.com/token";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/cal%40group";
const SHEET = "https://sheets.googleapis.com/v4/spreadsheets/sheet1";

Deno.test("with access granted, the check reports the calendar by name and the sheet's columns", async () => {
  const google = fakeGoogle({
    [TOKEN]: () => Response.json({ access_token: "ya29", expires_in: 3599 }),
    [CALENDAR]: () => Response.json({ id: "cal@group", summary: "Tennis" }),
    [SHEET]: () => Response.json({ sheets: [tab("Sheet1", [table("bookings", ["date", "time", "court", "paid_by", "Anna"])])] }),
  });

  assertEquals(await checkGoogle(CONFIG, ["Anna"], google), {
    access: "granted",
    calendar: { reachable: true, name: "Tennis" },
    sheet: { where: "the bookings table on Sheet1", found: ["date", "time", "court", "paid_by", "Anna"], missing: ["cost"] },
  });
});

Deno.test("revoked access is reported as such, and nothing else is asked", async () => {
  const calls: string[] = [];
  const google = fakeGoogle({
    [TOKEN]: () => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 }),
  }, calls);

  assertEquals(await checkGoogle(CONFIG, [], google), {
    access: "revoked",
    error: "invalid_grant: Token has been expired or revoked.",
  });
  assertEquals(calls.length, 1);
});

Deno.test("any other token failure is reported as failed, not revoked", async () => {
  const down = fakeGoogle({ [TOKEN]: () => new Response("<html>", { status: 503 }) });

  assertEquals(await checkGoogle(CONFIG, [], down), { access: "failed", error: "HTTP 503" });
});

Deno.test("a missing calendar and a sheet without a bookings table are both reported", async () => {
  const google = fakeGoogle({
    [TOKEN]: () => Response.json({ access_token: "ya29" }),
    [CALENDAR]: () => Response.json({ error: { code: 404, message: "Not Found" } }, { status: 404 }),
    [SHEET]: () => Response.json({ sheets: [tab("Sheet1", [table("costs", ["date"])]), tab("bookings")] }),
  });

  assertEquals(await checkGoogle(CONFIG, ["Anna"], google), {
    access: "granted",
    calendar: { reachable: false, error: "404 Not Found" },
    sheet: {
      error: "The sheet has no table named bookings. Select its rows and use Format → Convert to table, then name it bookings.",
    },
  });
});

Deno.test("no answer from the calendar or the sheet is reported, not thrown", async () => {
  const timeout = () => {
    throw new DOMException("Signal timed out.", "TimeoutError");
  };
  const google = fakeGoogle({ [TOKEN]: () => Response.json({ access_token: "ya29" }), [CALENDAR]: timeout, [SHEET]: timeout });

  assertEquals(await checkGoogle(CONFIG, [], google), {
    access: "granted",
    calendar: { reachable: false, error: "TimeoutError: Signal timed out." },
    sheet: { error: "TimeoutError: Signal timed out." },
  });
});
