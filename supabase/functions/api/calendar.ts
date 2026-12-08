// Calendar invites: turning the entries the bookings call for (calendar_entries() in SQL)
// into events on the tennis calendar, and keeping those events in step as bookings change.
// Google sends the calendar invites, their updates and their withdrawals, because every
// write notifies all guests.

import { accessToken, type GoogleConfig } from "./google.ts";

// One entry from calendar_entries(): a stretch of hours on a date, its courts, the guests'
// email addresses and every booking it covers.
export type Entry = {
  date: string;
  start_hour: number;
  end_hour: number;
  courts: number[];
  guests: string[];
  hours: { hour: number; court: number; players: string[]; note: string | null }[];
};

// An entry with the hash of the event it makes, to tell whether a sent one has changed.
export type Planned = Entry & { hash: string };

// What was last sent to Google for an entry (the calendar_entry table).
export type Sent = Omit<Entry, "hours"> & { id: number; google_event_id: string; content_hash: string };

export type Plan = { create: Planned[]; update: { from: Sent; to: Planned }[]; delete: Sent[] };

type Time = { dateTime: string; timeZone: "Europe/London" };
export type CalendarEvent = {
  summary: string;
  location: string;
  description: string;
  start: Time;
  end: Time;
  attendees: { email: string }[];
};

const VENUE = "Lincoln's Inn Fields";
const ADDRESS = "Lincoln's Inn Fields Tennis Courts, London WC2A 3TL";

const hh = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

// "Court 2", "Courts 2 & 3", "Courts 1, 2 & 3".
function courtsLabel(courts: number[]): string {
  if (courts.length === 1) return `Court ${courts[0]}`;
  return `Courts ${courts.slice(0, -1).join(", ")} & ${courts.at(-1)}`;
}

// A London wall-clock time `hour` hours into `date`; 24 is midnight at the end of it.
function londonTime(date: string, hour: number): Time {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCHours(hour);
  return { dateTime: `${day.toISOString().slice(0, 10)}T${hh(day.getUTCHours())}:00`, timeZone: "Europe/London" };
}

// The event for an entry: its courts and the venue in the title, London times, and a
// description with who plays each hour (courts with the same players on one line) and
// the owner's notes. Players without an email are named there and nowhere else.
export function calendarEvent(entry: Entry): CalendarEvent {
  const lines: string[] = [];
  for (const hour of [...new Set(entry.hours.map((h) => h.hour))]) {
    const atHour = entry.hours.filter((h) => h.hour === hour);
    for (const players of [...new Set(atHour.map((h) => JSON.stringify(h.players)))]) {
      const courts = atHour.filter((h) => JSON.stringify(h.players) === players).map((h) => h.court);
      const names = JSON.parse(players) as string[];
      lines.push(`${hh(hour)} · ${courtsLabel(courts)}: ${names.length ? names.join(", ") : "no players yet"}`);
    }
  }
  const notes = [...new Set(entry.hours.map((h) => h.note).filter((n): n is string => !!n))];
  return {
    summary: `Tennis · ${courtsLabel(entry.courts)} · ${VENUE}`,
    location: ADDRESS,
    description: [...lines, ...notes.length ? ["", ...notes] : []].join("\n"),
    start: londonTime(entry.date, entry.start_hour),
    end: londonTime(entry.date, entry.end_hour),
    attendees: entry.guests.map((email) => ({ email })),
  };
}

// Each entry with the SHA-256 of its event.
export async function withHashes(entries: Entry[]): Promise<Planned[]> {
  return await Promise.all(entries.map(async (e) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(calendarEvent(e))));
    return { ...e, hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("") };
  }));
}

// How well a sent entry fits a wanted one, 0 for not at all: by the guests they share, so
// a guest's event is changed rather than withdrawn and sent again. A sent entry with no
// guests fits any wanted one on its date it overlaps on a court, since nobody but the
// owner sees it change. Ties go to the closer hours, so when a shared entry splits, the
// guest whose hours stay the same keeps their event and their reply. Entries on different
// dates fit only by shared guests, and less than same-date ones sharing a guest, so a booking
// corrected to another date takes its event along.
function pairingScore(from: Sent, to: Planned): number {
  if (from.date !== to.date) return from.guests.filter((g) => to.guests.includes(g)).length;
  const overlap = Math.max(0, Math.min(from.end_hour, to.end_hour) - Math.max(from.start_hour, to.start_hour));
  const apart = Math.max(from.end_hour, to.end_hour) - Math.min(from.start_hour, to.start_hour) - overlap;
  const closeness = 2 * overlap - apart; // above -24 whatever the hours
  const shared = from.guests.filter((g) => to.guests.includes(g)).length;
  if (shared) return shared * 100 + closeness;
  return !from.guests.length && overlap && from.courts.some((c) => to.courts.includes(c)) ? Math.max(1, closeness) : 0;
}

// What to create, update and delete on Google so that what was sent becomes what is
// wanted. Sent and wanted entries are paired, best fit first; a pair is updated in place
// unless its event is unchanged. Unpaired wanted entries are created and unpaired sent
// ones deleted, so an entry whose last guest left is withdrawn.
export function planCalendar(desired: Planned[], sent: Sent[]): Plan {
  const pairs = sent.flatMap((from, i) => desired.map((to, j) => ({ i, j, score: pairingScore(from, to) })))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i || a.j - b.j);
  const paired = new Map<number, number>(); // sent index → desired index
  const taken = new Set<number>();
  for (const p of pairs) {
    if (paired.has(p.i) || taken.has(p.j)) continue;
    paired.set(p.i, p.j);
    taken.add(p.j);
  }
  return {
    create: desired.filter((_, j) => !taken.has(j)),
    update: [...paired].sort(([a], [b]) => a - b).map(([i, j]) => ({ from: sent[i], to: desired[j] }))
      .filter(({ from, to }) => from.content_hash !== to.hash),
    delete: sent.filter((_, i) => !paired.has(i)),
  };
}

// --- talking to Google ----------------------------------------------------------------

// A Google failure; `revoked` when only re-authorising can fix it.
export class GoogleTrouble extends Error {
  constructor(message: string, readonly revoked = false) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;

// The calendar API for one access token. Every write notifies all guests.
function eventsApi(config: GoogleConfig, token: string, fetchFn: typeof fetch) {
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.calendarId)}/events`;
  const call = async (method: string, path: string, body?: unknown): Promise<Response> => {
    try {
      return await fetchFn(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new GoogleTrouble(`${(e as Error).name}: ${(e as Error).message}`);
    }
  };
  const refused = async (res: Response, what: string) => {
    const message = await res.json().then((b) => b?.error?.message).catch(() => null);
    return new GoogleTrouble(`${what}: ${res.status} ${message || res.statusText}`.trim());
  };
  const gone = (res: Response) => res.status === 404 || res.status === 410;

  const create = async (event: CalendarEvent): Promise<string> => {
    const res = await call("POST", "?sendUpdates=all", event);
    if (!res.ok) throw await refused(res, "creating an event");
    return (await res.json()).id;
  };
  return {
    create,
    // Updates the event, keeping each remaining guest's reply. One deleted by hand is
    // made again. Returns the event's id.
    async update(id: string, event: CalendarEvent): Promise<string> {
      const path = `/${encodeURIComponent(id)}`;
      const current = await call("GET", path);
      if (gone(current)) return create(event);
      if (!current.ok) throw await refused(current, "reading an event");
      const was = await current.json();
      if (was.status === "cancelled") return create(event);
      const replies = new Map<string, unknown>(
        (was.attendees ?? []).map((a: { email: string }) => [a.email.toLowerCase(), a]),
      );
      const attendees = event.attendees.map((a) => replies.get(a.email.toLowerCase()) ?? a);
      const res = await call("PATCH", `${path}?sendUpdates=all`, { ...event, attendees });
      if (!res.ok) throw await refused(res, "updating an event");
      return id;
    },
    // Withdraws the event; one already gone counts as withdrawn.
    async remove(id: string): Promise<void> {
      const res = await call("DELETE", `/${encodeURIComponent(id)}?sendUpdates=all`);
      if (!res.ok && !gone(res)) throw await refused(res, "withdrawing an event");
      await res.body?.cancel();
    },
  };
}

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
type Run = { as_of: number; desired: Entry[]; sent: Sent[] };

// Applies one run's plan, recording each change as soon as Google has it, so a run that
// fails half-way leaves an accurate record for the next.
async function applyRun(run: Run, config: GoogleConfig, rpc: Rpc, fetchFn: typeof fetch): Promise<void> {
  const token = await accessToken(config, fetchFn);
  if ("access" in token) throw new GoogleTrouble(token.error, token.access === "revoked");
  const api = eventsApi(config, token.token, fetchFn);
  const plan = planCalendar(await withHashes(run.desired), run.sent);
  const record = (id: number | null, eventId: string, e: Planned) =>
    rpc("record_calendar_entry", {
      entry: {
        id, google_event_id: eventId, date: e.date, start_hour: e.start_hour, end_hour: e.end_hour,
        courts: e.courts, guests: e.guests, content_hash: e.hash,
      },
    });
  for (const { from, to } of plan.update) await record(from.id, await api.update(from.google_event_id, calendarEvent(to)), to);
  for (const e of plan.create) await record(null, await api.create(calendarEvent(e)), e);
  for (const s of plan.delete) {
    await api.remove(s.google_event_id);
    await rpc("forget_calendar_entry", { entry_id: s.id });
  }
}

export type SyncOutcome = "idle" | "synced" | "pending" | "failed";

// Sends whatever is pending to Google: "idle" when nothing was (or another run is under
// way), "synced", "pending" when bookings kept changing for 3 runs in a row, "failed"
// when Google couldn't be reached. A failure is counted, and the owner is told once it
// is stuck (`notify` sends mark_sync_failed's message and says whether it went; if not,
// the next failure tries again). Never throws for Google trouble; the booking it follows
// is already saved.
export async function syncCalendar(
  config: GoogleConfig,
  rpc: Rpc,
  notify: (chatId: number, text: string) => Promise<boolean>,
  fetchFn: typeof fetch = fetch,
): Promise<SyncOutcome> {
  for (let round = 0; round < 3; round++) {
    const run = await rpc("start_calendar_sync", {}) as Run | null;
    if (!run) return round ? "synced" : "idle";
    try {
      if (Object.values(config).some((v) => !v)) throw new GoogleTrouble("Google isn't set up yet: run scripts/google.sh.");
      await applyRun(run, config, rpc, fetchFn);
    } catch (e) {
      const trouble = e instanceof GoogleTrouble ? e : new GoogleTrouble(String((e as Error)?.message ?? e));
      const notice = await rpc("mark_sync_failed", {
        target: "calendar", error: trouble.message, revoked: trouble.revoked,
      }) as { chat_id: number; text: string } | null;
      if (notice && !await notify(notice.chat_id, notice.text)) await rpc("notice_unsent", { target: "calendar" });
      return "failed";
    }
    if (await rpc("mark_synced", { target: "calendar", as_of: run.as_of })) return "synced";
  }
  return "pending";
}
