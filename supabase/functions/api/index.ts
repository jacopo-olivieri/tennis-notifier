// The site's whole API: thin wiring from HTTP to the SQL functions, which hold the logic.
// Deployed with JWT verification off (scripts/sign_in.sh): the site sends its own
// session token as "Authorization: Bearer <token>", never a Supabase key.

import { createClient } from "npm:@supabase/supabase-js@2";
import { syncCalendar } from "./calendar.ts";
import { type CamdenCredentials, checkCamdenLogin } from "./camden.ts";
import { checkGoogle, type GoogleConfig } from "./google.ts";
import { holdCourts, holdMessage, type Slot } from "./hold.ts";
import { syncSheet } from "./sheet.ts";
import type { SyncOutcome } from "./sync.ts";
import { sessionToken } from "./session_token.ts";
import { sendMessage } from "./telegram.ts";
import { verifyTelegramLogin } from "./telegram_login.ts";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const SESSION_SECRET = Deno.env.get("SESSION_SECRET")!;
// Shared with the scan job, which asks for a retry with it when a change is pending.
const SYNC_SECRET = Deno.env.get("SYNC_SECRET") ?? "";
// Set by scripts/google.sh; until then GET /google says to run it. Read on each use, so a
// re-authorised refresh token is picked up.
function googleConfig(): GoogleConfig {
  return {
    clientId: Deno.env.get("GOOGLE_CLIENT_ID") ?? "",
    clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "",
    refreshToken: Deno.env.get("GOOGLE_REFRESH_TOKEN") ?? "",
    calendarId: Deno.env.get("GOOGLE_CALENDAR_ID") ?? "",
    sheetId: Deno.env.get("GOOGLE_SHEET_ID") ?? "",
  };
}
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// The session travels in a header, not a cookie, so any origin may call.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await db.rpc(fn, args);
  // The SQLSTATE goes with the error, so a caller can tell a refusal from a failure.
  // So does the bare message, which a refusal words for the owner.
  if (error) throw Object.assign(new Error(`${fn}: ${error.message}`), { code: error.code, sqlMessage: error.message });
  return data;
}

// POST /login {user: <widget payload>, invite?: <raw token>}
// → {session, state} | 403 {error: "not_member" | "invite_invalid"} | 401 {error: "bad_login"}
async function login(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  const user = body?.user && typeof body.user === "object"
    ? await verifyTelegramLogin(body.user, BOT_TOKEN, new Date())
    : null;
  if (!user) return json({ error: "bad_login" }, 401);

  const result = await rpc("login", { telegram_user: user, invite_token: body.invite ?? null }) as {
    status: string;
    member_id?: number;
  };
  if (result.status !== "member") return json({ error: result.status }, 403);
  return json({
    session: await sessionToken.sign(result.member_id!, SESSION_SECRET, new Date()),
    state: await rpc("member_state", { member_id: result.member_id }),
  });
}

// The signed-in member's id, or null for a missing, forged or expired session.
function signedIn(req: Request): Promise<number | null> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  return sessionToken.verify(token, SESSION_SECRET, new Date());
}

// GET /state → the member's state, or 401 once the session has expired or they've been removed.
async function state(req: Request): Promise<Response> {
  const memberId = await signedIn(req);
  const result = memberId === null ? null : await rpc("member_state", { member_id: memberId });
  return result ? json(result) : json({ error: "signed_out" }, 401);
}

// POST /watches {added: [...], removed: [...]}, each hour {weekday, hour} or {date, hour}
// → {alert: "sent" | "failed" | "none", state}. The new-watch message goes out before
// the reply, and its outcome is reported like the poller's sends.
async function saveWatches(req: Request): Promise<Response> {
  const memberId = await signedIn(req);
  if (memberId === null || !await rpc("member_state", { member_id: memberId })) {
    return json({ error: "signed_out" }, 401);
  }
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.added) || !Array.isArray(body?.removed)) return json({ error: "bad_request" }, 400);

  const saved = await db.rpc("save_watches", { member_id: memberId, added: body.added, removed: body.removed });
  // Data exceptions (22…) and constraint violations (23…): an hour that isn't one, e.g. weekday 8.
  if (/^2[23]/.test(saved.error?.code ?? "")) return json({ error: "bad_request" }, 400);
  if (saved.error) throw new Error(`save_watches: ${saved.error.message}`);
  const message = saved.data as { chat_id: number; text: string; alert_ids: number[] } | null;
  let alert = "none";
  if (message) {
    const { status, error } = await sendMessage(BOT_TOKEN, message.chat_id, message.text);
    if (status === 200) {
      await rpc("mark_sent", { alert_ids: message.alert_ids });
      alert = "sent";
    } else {
      await rpc("mark_failed", { alert_ids: message.alert_ids, http_status: status, error });
      alert = "failed";
    }
  }
  return json({ alert, state: await rpc("member_state", { member_id: memberId }) });
}

// Sends pending booking changes to the tennis calendar (calendar.ts) and the booking sheet
// (sheet.ts). Called after every change is saved; a failure leaves the change pending for
// the scan job's retry, and never fails the request that saved it.
async function sync(): Promise<{ calendar: SyncOutcome; sheet: SyncOutcome }> {
  const notify = async (chatId: number, text: string) => (await sendMessage(BOT_TOKEN, chatId, text)).status === 200;
  const run = async (syncer: typeof syncCalendar) => {
    try {
      return await syncer(googleConfig(), rpc, notify);
    } catch (e) {
      console.error(e);
      return "failed" as const;
    }
  };
  return { calendar: await run(syncCalendar), sheet: await run(syncSheet) };
}

// POST /sync: a retry of whatever is pending → {calendar, sheet: outcome}, for the scan job
// (header X-Sync-Secret) or the owner, who also gets {state}. The owner's retry also checks
// the sheet again while it has warnings, such as a player's missing column.
async function retrySync(req: Request): Promise<Response> {
  const given = req.headers.get("X-Sync-Secret") ?? "";
  // Compared in constant time, so the secret can't be guessed a character at a time.
  let differ = given.length ^ SYNC_SECRET.length;
  for (let i = 0; i < SYNC_SECRET.length; i++) differ |= given.charCodeAt(i) ^ SYNC_SECRET.charCodeAt(i);
  if (SYNC_SECRET && !differ) {
    return json(await sync());
  }
  return asOwner(req, async (ownerId) => {
    await rpc("list_players", { owner_id: ownerId }); // refuses anyone but the owner
    return { ...await sync(), state: await rpc("member_state", { member_id: ownerId }) };
  });
}

// The owner's endpoints: the SQL functions refuse anyone else with 42501, which is a 403,
// and refuse bad data (22…, 23…) as a 400. An act may return its own Response.
// GET /members → {members, invites}; POST /invites → {id, token, expires_at};
// DELETE /members/:id and DELETE /invites/:id → {}.
// GET /players → [{id, name, email}]; POST /players and PATCH /players/:id {name, email}
// → the player, or 404 for one that's gone; DELETE /players/:id → {}.
// POST /bookings and PATCH /bookings → {warnings, state}, or 409 {error: "refused",
// message} for a slot that has started or is already booked, or a booking that has
// started, been called off or can't be corrected (SQLSTATE 55000).
// POST /bookings/call-off → {state}, or 409 likewise. Each of these sends the change to the tennis calendar and the sheet after saving it.
// GET /google → the Google check (google.ts). GET /camden → the Camden Active login check (camden.ts).
// POST /holds → the booking run (startHold). POST /holds/:id/paid → "I've paid": the hold
// becomes bookings (confirm_hold), sent on to the calendar and the sheet → {made, state},
// or 409 for a dismissed hold. DELETE /holds/:id → {state}. Both 404 for no such hold.
async function asOwner(req: Request, act: (ownerId: number) => Promise<unknown>): Promise<Response> {
  const memberId = await signedIn(req);
  if (memberId === null || !await rpc("member_state", { member_id: memberId })) {
    return json({ error: "signed_out" }, 401);
  }
  try {
    const result = await act(memberId);
    return result instanceof Response ? result : json(result ?? {});
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "42501") return json({ error: "owner_only" }, 403);
    if (code === "55000") return json({ error: "refused", message: (e as { sqlMessage?: string }).sqlMessage }, 409);
    if (/^2[23]/.test(code)) return json({ error: "bad_request" }, 400);
    throw e;
  }
}

// Adds the player when `playerId` is null. The body is {name, email}; email may be
// missing, null or blank for a player without one. A body that isn't one is sent on
// without a name, so save_player still refuses a non-owner (403) before the data (400).
async function savePlayer(req: Request, ownerId: number, playerId: number | null): Promise<unknown> {
  const body = await req.json().catch(() => null);
  const ok = typeof body?.name === "string" && (body.email == null || typeof body.email === "string");
  const saved = await rpc("save_player", {
    owner_id: ownerId, player_id: playerId, name: ok ? body.name : null, email: ok ? body.email ?? null : null,
  });
  if (!saved) return json({ error: "not_found" }, 404);
  await sync();
  return saved;
}

// Records bookings made by hand. The body is {slots: [{court, date, hour}], players: [ids],
// paid_by: id | null, note}. A body that isn't one is sent on with no slots, so
// record_bookings still refuses a non-owner (403) before the data (400).
async function recordBookings(req: Request, ownerId: number): Promise<unknown> {
  const body = await req.json().catch(() => null);
  const ok = Array.isArray(body?.slots) && Array.isArray(body?.players ?? []) &&
    (body.paid_by == null || Number.isInteger(body.paid_by)) && (body.note == null || typeof body.note === "string");
  const result = await rpc("record_bookings", {
    owner_id: ownerId, slots: ok ? body.slots : null, players: ok ? body.players ?? [] : null,
    paid_by: ok ? body.paid_by ?? null : null, note: ok ? body.note ?? null : null,
  }) as { warnings: unknown[] };
  await sync();
  return { warnings: result.warnings, state: await rpc("member_state", { member_id: ownerId }) };
}

// Changes a line of bookings: its slots, players and note. The body is {ids: [booking ids],
// slots: [{court, date, hour}], players: [ids], note}; without slots they stay as they
// are. A body that isn't one is sent on with no bookings, so correct_bookings still
// refuses a non-owner (403) before the data (400).
async function changeBookings(req: Request, ownerId: number): Promise<unknown> {
  const body = await req.json().catch(() => null);
  const ok = Array.isArray(body?.ids) && Array.isArray(body?.players) && (body.slots == null || Array.isArray(body.slots)) &&
    (body.note == null || typeof body.note === "string");
  const result = await rpc("correct_bookings", {
    owner_id: ownerId, booking_ids: ok ? body.ids : null, slots: ok ? body.slots ?? null : null,
    players: ok ? body.players : null, note: ok ? body.note ?? null : null,
  }) as { warnings: unknown[] };
  await sync();
  return { warnings: result.warnings, state: await rpc("member_state", { member_id: ownerId }) };
}

// Calls bookings off. The body is {ids: [booking ids]}, checked as above.
async function callOff(req: Request, ownerId: number): Promise<unknown> {
  const body = await req.json().catch(() => null);
  await rpc("call_off", { owner_id: ownerId, booking_ids: Array.isArray(body?.ids) ? body.ids : null });
  await sync();
  return { state: await rpc("member_state", { member_id: ownerId }) };
}

// The owner's check that Google is reachable: list_players refuses anyone else, and its
// names are the player columns the sheet should have.
async function googleCheck(ownerId: number): Promise<unknown> {
  const players = await rpc("list_players", { owner_id: ownerId }) as { name: string }[];
  const config = googleConfig();
  if (Object.values(config).some((v) => !v)) {
    return { access: "failed", error: "Google isn't set up yet: run scripts/google.sh." };
  }
  return checkGoogle(config, players.map((p) => p.name));
}

// The owner's Camden Active login, set by scripts/camden.sh; null until then.
function camdenCredentials(): CamdenCredentials | null {
  const username = Deno.env.get("CAMDEN_USERNAME") ?? "";
  const password = Deno.env.get("CAMDEN_PASSWORD") ?? "";
  return username && password ? { username, password } : null;
}
const CAMDEN_NOT_SET_UP = "Camden Active isn't set up yet: run scripts/camden.sh.";

// The owner's check that Camden Active answers this host and lets the owner log in.
// list_players refuses anyone else.
async function camdenCheck(ownerId: number): Promise<unknown> {
  await rpc("list_players", { owner_id: ownerId });
  const credentials = camdenCredentials();
  return credentials ? checkCamdenLogin(credentials) : { error: "not_set_up", message: CAMDEN_NOT_SET_UP };
}

const isSlot = (s: unknown): s is Slot => {
  const { court, date, hour } = (s ?? {}) as Record<string, unknown>;
  return [1, 2, 3].includes(court as number) && typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isInteger(hour);
};

// The booking run (hold.ts): logs in to Camden Active as the owner, puts the courts in the
// basket and proceeds to payment. The body is {slots: [{court, date, hour}]}. start_hold
// refuses anyone but the owner, a run while another is under way, and a court that has
// started, is booked or is already held (409). A run that stopped answers 409 with why.
// Otherwise the hold is saved, the owner gets its payment link by Telegram, and the
// reply is {pay_url, hold, missing, telegram: "sent" | "failed", state}, for the site to
// go to pay_url; hold is null, and no message goes, if saving it failed. Nothing here enters payment details: the owner pays on that page.
async function startHold(req: Request, ownerId: number): Promise<unknown> {
  const body = await req.json().catch(() => null);
  const slots = Array.isArray(body?.slots) && body.slots.every(isSlot) ? body.slots as Slot[] : null;
  await rpc("start_hold", { owner_id: ownerId, slots });
  let result;
  try {
    const credentials = camdenCredentials();
    result = credentials ? await holdCourts(credentials, slots!) : { ok: false as const, message: CAMDEN_NOT_SET_UP };
  } catch (e) {
    await rpc("end_hold_run", { owner_id: ownerId });
    throw e;
  }
  if (!result.ok) {
    await rpc("end_hold_run", { owner_id: ownerId });
    return json({ error: "run_stopped", message: result.message }, 409);
  }
  // Camden has made the payment link, so the browser gets it even if saving the hold fails.
  let saved: { hold: unknown; chat_id: number } | null = null;
  try {
    saved = await rpc("create_hold", {
      owner_id: ownerId, slots: result.slots, pay_url: result.payUrl, camden_ref: result.camdenRef,
      amount: result.amount, expires_at: result.expiresAt,
    }) as { hold: unknown; chat_id: number };
  } catch (e) {
    console.error(e);
    await rpc("end_hold_run", { owner_id: ownerId }).catch(console.error);
  }
  const sent = saved ? await sendMessage(BOT_TOKEN, saved.chat_id, holdMessage(result)) : null;
  if (sent?.status !== 200) console.error(`hold message: ${sent?.status} ${sent?.error}`);
  return {
    pay_url: result.payUrl, hold: saved?.hold ?? null, missing: result.missing, telegram: sent?.status === 200 ? "sent" : "failed",
    state: await rpc("member_state", { member_id: ownerId }),
  };
}

async function holdPaid(ownerId: number, holdId: number): Promise<unknown> {
  const made = await rpc("confirm_hold", { owner_id: ownerId, hold_id: holdId });
  if (made === null) return json({ error: "not_found" }, 404);
  if (made) await sync();
  return { made, state: await rpc("member_state", { member_id: ownerId }) };
}

async function dismissHold(ownerId: number, holdId: number): Promise<unknown> {
  if (await rpc("dismiss_hold", { owner_id: ownerId, hold_id: holdId }) === null) return json({ error: "not_found" }, 404);
  return { state: await rpc("member_state", { member_id: ownerId }) };
}

function ownerRoute(req: Request, route: string): Promise<Response> | null {
  if (route === "GET /members") {
    return asOwner(req, async (ownerId) => ({
      members: await rpc("list_members", { owner_id: ownerId }),
      invites: await rpc("list_invites", { owner_id: ownerId }),
    }));
  }
  if (route === "POST /invites") return asOwner(req, (ownerId) => rpc("create_invite", { owner_id: ownerId }));
  if (route === "GET /google") return asOwner(req, googleCheck);
  if (route === "GET /camden") return asOwner(req, camdenCheck);
  if (route === "POST /holds") return asOwner(req, (ownerId) => startHold(req, ownerId));
  if (route === "GET /players") return asOwner(req, (ownerId) => rpc("list_players", { owner_id: ownerId }));
  if (route === "POST /players") return asOwner(req, (ownerId) => savePlayer(req, ownerId, null));
  if (route === "POST /bookings") return asOwner(req, (ownerId) => recordBookings(req, ownerId));
  if (route === "PATCH /bookings") return asOwner(req, (ownerId) => changeBookings(req, ownerId));
  if (route === "POST /bookings/call-off") return asOwner(req, (ownerId) => callOff(req, ownerId));
  const [, paidHold] = route.match(/^POST \/holds\/(\d+)\/paid$/) ?? [];
  if (paidHold) return asOwner(req, (ownerId) => holdPaid(ownerId, Number(paidHold)));
  const [, dismissedHold] = route.match(/^DELETE \/holds\/(\d+)$/) ?? [];
  if (dismissedHold) return asOwner(req, (ownerId) => dismissHold(ownerId, Number(dismissedHold)));
  const [, playerId] = route.match(/^PATCH \/players\/(\d+)$/) ?? [];
  if (playerId) return asOwner(req, (ownerId) => savePlayer(req, ownerId, Number(playerId)));
  const [, resource, id] = route.match(/^DELETE \/(members|invites|players)\/(\d+)$/) ?? [];
  if (resource === "members") return asOwner(req, (ownerId) => rpc("remove_member", { owner_id: ownerId, member_id: Number(id) }));
  if (resource === "invites") return asOwner(req, (ownerId) => rpc("revoke_invite", { owner_id: ownerId, invite_id: Number(id) }));
  if (resource === "players") {
    return asOwner(req, async (ownerId) => {
      await rpc("delete_player", { owner_id: ownerId, player_id: Number(id) });
      await sync();
      return {};
    });
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  // Supabase serves this at /functions/v1/api/<route>, and passes /api/<route> through.
  const route = `${req.method} ${new URL(req.url).pathname.replace(/^.*?\/api(?=\/|$)/, "")}`;
  try {
    if (route === "POST /login") return await login(req);
    if (route === "GET /state") return await state(req);
    if (route === "POST /watches") return await saveWatches(req);
    if (route === "POST /sync") return await retrySync(req);
    const owned = ownerRoute(req, route);
    if (owned) return await owned;
    return json({ error: "not_found" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
});
