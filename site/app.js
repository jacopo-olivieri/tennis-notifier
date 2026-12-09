// Court Watch: signing in with Telegram, then the member's watched hours: a week grid for
// weekly ones and a calendar for single dates. Every member gets a Bookings tab listing
// upcoming bookings; the owner's also holds the free courts in their watched hours with a
// Book button each, their open holds, the record-a-booking form, the player list and, on
// each line, Change and Call off. The owner also gets a Members tab for invite links
// and the member list. The session token lives in localStorage for its 30 days; everything else
// comes from the Edge Function. What the grid, calendar and panel show is worked out in
// watches.js; invite links in invites.js; bookings and the player form in bookings.js.

import {
  WEEKDAYS, byDateHour, calendar, changes, courtPage, dayHours, dayLabel, gridHours, hh, keyOf, londonNow, opensOn, upcoming,
  watchLines, weekCell,
} from "./watches.js";
import { inviteLink, inviteToken, memberLine, withoutInvite } from "./invites.js";
import {
  bookingLines, bookingRequest, calendarNotice, changeForm, changeRequest, freeToBook, freeWarning, goneWarning, holdLines, holdRequest, paidNote,
  lineIds, playerForm, sheetNotices, tickCourt, tickedCourts, untakenCourts,
} from "./bookings.js";

const SESSION_KEY = "court-watch-session";
const blankPlayer = () => ({ name: "", email: "" });
// paid_by is the select's value: "" for the owner, else a player id. newName and newEmail
// are the picker's new-player fields, as in every form with a player picker.
const blankBooking = () => ({ date: "", hours: [], courts: [], players: [], paid_by: "", note: "", newName: "", newEmail: "" });
const UNREACHABLE = "Couldn't reach the server. Try again in a minute.";
const WEEKDAY_PLURALS = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const S = {
  screen: "loading", state: null, stranger: null, menu: false, busy: false, error: "", note: "",
  // The member's hours as saved and as they'd be after saving, as watch keys (watches.js).
  saved: new Set(), draft: new Set(),
  focus: null, // the grid cell whose detail shows: {weekday, hour}
  tab: "weekly", date: null, // the Single dates tab's chosen day
  hourFocus: null, // the chosen day's last tapped hour, whose courts show under the tiles
  invite: inviteToken(location.href), // the raw token from an invite link, kept until login
  team: null, // the owner's Members tab: {members, invites} from GET /members
  newInvite: null, // the invite just made, {id, link}; its token can't be fetched again
  players: null, // the owner's player list from GET /players: [{id, name, email}]
  newPlayer: blankPlayer(), // the add form as typed, kept across re-renders
  editing: null, // the player being edited: {id, name, email} as typed
  newBooking: blankBooking(), // the owner's record-a-booking form as chosen
  bookingWarning: "", // after recording slots the latest check shows free: what to double-check
  change: null, // the line being changed: changeForm (bookings.js) plus newName, newEmail
  changeWarning: "", // after a change moved a line to slots the latest check shows free
  holding: "", // while a Book press's run works: what the page says (holdRequest)
  ticked: {}, // the owner's ticked courts per free hour, keyed "date hour"; one bookable court starts ticked
  gone: null, // after a run that held some ticked courts but not all: {text (goneWarning), pay_url}
};

const BALL = `<svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="14" fill="var(--acc)"/><path d="M5 6.5c5 3 6.5 12 0 17M25 6.5c-5 3-6.5 12 0 17" fill="none" stroke="var(--acc-fg)" stroke-width="1.6" stroke-linecap="round"/></svg>`;
const PLANE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M21.9 4.3 18.6 19.9c-.2 1.1-.9 1.4-1.8.9l-5-3.7-2.4 2.3c-.3.3-.5.5-1 .5l.4-5.1 9.3-8.4c.4-.4-.1-.6-.6-.2L5.9 13.4l-4.9-1.5c-1.1-.3-1.1-1.1.2-1.6L20.5 2.9c.9-.3 1.7.2 1.4 1.4z"/></svg>`;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const handle = u => u.username ? `@${u.username}` : u.first_name;

// localStorage can be missing or throw (private windows); then the session lasts until the tab closes.
let memorySession = null;
const session = {
  get() { try { return localStorage.getItem(SESSION_KEY); } catch { return memorySession; } },
  set(v) { memorySession = v; try { v ? localStorage.setItem(SESSION_KEY, v) : localStorage.removeItem(SESSION_KEY); } catch {} },
};

async function api(method, path, body) {
  const headers = { "Content-Type": "application/json" };
  const token = session.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(CONFIG.api + path, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

// ---------- flows ----------

async function load() {
  if (!session.get()) return show("signedout");
  try {
    const res = await api("GET", "/state");
    if (res.status === 200) {
      dropInvite(); // already a member: an invite link has nothing to do
      return showMember(res.body);
    }
    if (res.status === 401) session.set(null);
    show("signedout", res.status === 401 ? {} : { error: UNREACHABLE });
  } catch {
    show("signedout", { error: UNREACHABLE });
  }
}

function logIn() {
  if (!window.Telegram?.Login) return show("signedout", { error: "Telegram's login didn't load. Reload the page." });
  // The widget's popup. request_access=write is what lets the bot message the member.
  Telegram.Login.auth({ bot_id: CONFIG.botId, request_access: "write", lang: "en" }, async user => {
    if (!user) return;
    show("signedout", { busy: true });
    try {
      const res = await api("POST", "/login", { user, invite: S.invite });
      if (res.status === 200) {
        session.set(res.body.session);
        dropInvite();
        return showMember(res.body.state);
      }
      if (res.body.error === "not_member") return show("notinvited", { stranger: user });
      if (res.body.error === "invite_invalid") {
        dropInvite();
        return show("badinvite", { stranger: user });
      }
      show("signedout", { error: "That login didn't go through. Try again." });
    } catch {
      show("signedout", { error: UNREACHABLE });
    }
  });
}

// A fresh state from the server replaces the member's saved and draft hours. Single-date
// hours that have started are left out until housekeeping deletes them.
function showMember(state, extra = {}) {
  const saved = new Set(upcoming(state.watches.map(keyOf), londonNow()));
  show("member", { state, saved, draft: new Set(saved), ...extra });
}

function toggleDated(date, hour) {
  const k = keyOf({ date, hour });
  S.draft.has(k) ? S.draft.delete(k) : S.draft.add(k);
  Object.assign(S, { hourFocus: hour, note: "", error: "" });
}

function toggle(weekday, hour, on) {
  const k = keyOf({ weekday, hour });
  (on ?? !S.draft.has(k)) ? S.draft.add(k) : S.draft.delete(k);
  Object.assign(S, { focus: { weekday, hour }, note: "", error: "" });
}

let noteShown = 0; // which save's note is up, so an older timer doesn't clear a newer one
async function saveWatches() {
  S.busy = true;
  render();
  try {
    const batch = changes(S.saved, S.draft);
    const res = await api("POST", "/watches", batch);
    if (res.status === 401) return logOut();
    if (res.status !== 200) return show("member", { error: "That didn't save. Try again." });
    showMember(res.body.state, {
      focus: S.focus, date: S.date, hourFocus: S.hourFocus,
      note: !batch.added.length ? "Saved." : {
        sent: "Saved. What's free now on those hours is in your Telegram.",
        failed: "Saved, but the bot couldn't message you what's free now.",
        none: "Saved. Nothing's free on those hours right now.",
      }[res.body.alert],
    });
    const shown = ++noteShown;
    setTimeout(() => { if (shown === noteShown && S.note) { S.note = ""; render(); } }, 4000);
  } catch {
    show("member", { error: UNREACHABLE });
  }
}

// The token is single use either way, so it comes off the address once login has used it.
function dropInvite() {
  S.invite = null;
  history.replaceState(null, "", withoutInvite(location.href));
}

function logOut() {
  session.set(null);
  show("signedout", {
    state: null, saved: new Set(), draft: new Set(), focus: null, tab: "weekly", date: null, hourFocus: null, note: "", team: null, newInvite: null,
    players: null, newPlayer: blankPlayer(), editing: null, newBooking: blankBooking(), bookingWarning: "", change: null, changeWarning: "",
    ticked: {}, gone: null,
  });
}

// The owner's calls: the reply, or null after showing what went wrong. A 401 means the
// session ended; a refusal (409) shows the server's words.
async function ownerCall(method, path, failed, body) {
  try {
    const res = await api(method, path, body);
    if (res.status === 401) { logOut(); return null; }
    if (res.status === 409) { show("member", { error: res.body.message }); return null; }
    if (res.status !== 200) { show("member", { error: failed }); return null; }
    return res;
  } catch {
    show("member", { error: UNREACHABLE });
    return null;
  }
}

// Leaves S.busy alone, so opening the tab mid-save doesn't re-enable Save.
async function loadTeam() {
  const res = await ownerCall("GET", "/members", "Couldn't load the members. Try again.");
  if (res) { S.team = res.body; render(); }
}

async function loadPlayers() {
  const res = await ownerCall("GET", "/players", "Couldn't load the players. Try again.");
  if (res) { S.players = res.body; render(); }
}

// One change, then the lists it touches again (the members and invites unless `reload` says
// otherwise); the reply, or null if it failed.
async function ownerAction(method, path, failed, { body, reload = loadTeam } = {}) {
  if (S.busy) return null;
  Object.assign(S, { busy: true, error: "" });
  render();
  const res = await ownerCall(method, path, failed, body);
  if (res) {
    await reload();
    S.busy = false;
    render();
  }
  return res;
}

async function createInvite() {
  const res = await ownerAction("POST", "/invites", "Couldn't make an invite link. Try again.");
  if (res) { S.newInvite = { id: res.body.id, link: inviteLink(location.href, res.body.token) }; render(); }
}

async function revokeInvite(id) {
  if (await ownerAction("DELETE", `/invites/${id}`, "Couldn't revoke that link. Try again.") && S.newInvite?.id === id) {
    S.newInvite = null;
    render();
  }
}

function removeMember(id) {
  const m = S.team.members.find(m => m.id === id);
  if (S.busy || !confirm(`Remove ${m.first_name}? Their watches and alert history go too, and they'll need a new invite to come back.`)) return;
  return ownerAction("DELETE", `/members/${id}`, "Couldn't remove them. Try again.");
}

// Saves the add form (no id) or the player being edited, after checking the fields here.
async function savePlayer(form) {
  const { id, name, email } = form;
  const checked = playerForm(name, email);
  if (checked.error) return show("member", { error: checked.error });
  const res = await ownerAction(id ? "PATCH" : "POST", id ? `/players/${id}` : "/players",
    "Couldn't save that player. Try again.", { body: checked.player, reload: loadPlayersAndState });
  if (res) {
    if (id) S.editing = null;
    else S.newPlayer = blankPlayer();
    render();
  }
}

// Deleting a player takes them off bookings that haven't started, so the list is reloaded too.
function deletePlayer(id) {
  const p = S.players.find(p => p.id === id);
  if (S.busy || !confirm(`Delete ${p.name} from your players? They come off bookings that haven't started.`)) return;
  return ownerAction("DELETE", `/players/${id}`, "Couldn't delete them. Try again.", { reload: loadPlayersAndState });
}

// A player's name and address are on their bookings and calendar invites, so saving or
// deleting one reloads the bookings and whether the invites went out.
async function loadPlayersAndState() {
  await loadPlayers();
  const res = await ownerCall("GET", "/state", "Couldn't load the bookings. Try again.");
  if (res) S.state = res.body;
}

// Asks for calendar invites and sheet lines that haven't gone out to be sent now, and for
// the sheet to be checked again while it has warnings.
async function retrySync() {
  const res = await bookingCall("POST", "/sync", {}, "Couldn't reach the server. Try again.");
  const sent = [res?.body.calendar === "synced" && "Calendar invites sent.", res?.body.sheet === "synced" && "Sheet updated."];
  if (res) show("member", { state: res.body.state, note: sent.filter(Boolean).join(" ") });
}

// Adds the player typed into a picker's new-player fields (`key` names the form: newBooking
// or change) and chooses them on that form.
async function quickPlayer(key) {
  const form = S[key];
  const checked = playerForm(form.newName, form.newEmail);
  if (checked.error) return show("member", { error: checked.error });
  const res = await ownerAction("POST", "/players", "Couldn't add that player. Try again.", { body: checked.player, reload: loadPlayers });
  if (res && S[key] === form) {
    Object.assign(form, { players: [...form.players, res.body.id], newName: "", newEmail: "" });
    render();
  }
}

// Records the form's courts and hours. A slot that has started or is already booked is
// refused (409) with the server's words; slots the latest check shows free are saved, with
// a warning kept on the form until the next recording.
async function recordBooking() {
  if (S.busy) return;
  const { newBooking } = S;
  const checked = bookingRequest({ ...newBooking, paid_by: newBooking.paid_by ? Number(newBooking.paid_by) : null }, londonNow());
  if (checked.error) return show("member", { error: checked.error });
  S.bookingWarning = "";
  const res = await bookingCall("POST", "/bookings", checked.body, "Couldn't record that booking. Try again.");
  if (!res) return;
  const warning = freeWarning(res.body.warnings);
  show("member", { state: res.body.state, newBooking: blankBooking(), bookingWarning: warning, changeWarning: "", note: warning ? "" : "Booking recorded." });
}

// A change to bookings, whose reply carries the new state: as ownerCall, once at a time.
// A refusal is for a booking that has started, been called off or been booked already,
// or a player deleted since the form was drawn.
async function bookingCall(method, path, body, failed) {
  if (S.busy) return null;
  Object.assign(S, { busy: true, error: "" });
  render();
  return ownerCall(method, path, failed, body);
}

// Sets the date, hours, courts, players and note of the line being changed; its payer
// stays. Refused (409) with the server's words as recording is, and for a booking whose
// amount the system saw; new slots the latest check shows free get the same warning.
async function saveChange() {
  if (S.busy) return;
  const checked = changeRequest(S.change, londonNow());
  if (checked.error) return show("member", { error: checked.error });
  S.changeWarning = "";
  const res = await bookingCall("PATCH", "/bookings", checked.body, "Couldn't change that booking. Try again.");
  if (!res) return;
  const warning = freeWarning(res.body.warnings);
  show("member", { state: res.body.state, change: null, changeWarning: warning, note: warning ? "" : "Booking changed." });
}

// Calls off every booking on a line: it only marks them called off (call_off), so
// nothing changes on Camden Active.
async function callOff(ids, label) {
  if (S.busy || !confirm(`Call off ${label}? It leaves everyone's list and the sheet. Nothing changes on Camden Active.`)) return;
  const res = await bookingCall("POST", "/bookings/call-off", { ids }, "Couldn't call that off. Try again.");
  if (res) show("member", { state: res.body.state, change: S.change?.ids.some(id => ids.includes(id)) ? null : S.change, changeWarning: "", note: "Called off." });
}

// Book on the courts ticked at a free hour: the server logs in to Camden Active, puts
// them in one basket and proceeds to payment, which takes up to a minute. Then the owner
// lands on the Bookings tab, where the hold waits with its link to Camden's payment page,
// opened in a new tab so this one stays put; they pay once for all of them, and the same
// link comes by Telegram. The site doesn't open that page itself: a browser blocks a new
// tab that isn't the direct result of a click. If a ticked court had gone, the owner is
// told so above the hold, with the link. A run that stopped,
// or a court that can't be held, is a 409 with the server's words.
async function bookCourts(date, hour) {
  if (S.busy) return;
  const key = tickKey(date, hour);
  const { body, waiting, error } = holdRequest({ date, hour }, tickedCourts(S.ticked[key], courtsToBook(date, hour)));
  if (error) return show("member", { error });
  Object.assign(S, { holding: waiting, gone: null });
  const res = await bookingCall("POST", "/holds", body,
    "Holding the courts failed. If a payment link arrives on Telegram, they're held; otherwise try again.");
  S.holding = "";
  if (!res) return render();
  delete S.ticked[key];
  const warning = goneWarning(body.slots, res.body.missing);
  if (warning) return show("member", { state: res.body.state, tab: "bookings", gone: { text: warning, pay_url: res.body.pay_url } });
  show("member", { state: res.body.state, tab: "bookings", note: "Held. Pay on Camden Active, then press I've paid." });
}

// The owner's courts to tick at an hour: free in the latest check, not booked or held.
function courtsToBook(date, hour) {
  const a = S.state.availability.find(a => a.date === date && a.hour === hour);
  return untakenCourts({ date, hour }, a?.free_courts ?? [], S.state.bookings, S.state.holds ?? []);
}

const tickKey = (date, hour) => `${date} ${hour}`;

// "I've paid": the hold's courts become bookings made by tap, paid by the owner
// (confirm_hold). Safe to press twice. Then the owner chooses players as for any booking.
async function holdPaid(id) {
  if (S.busy) return;
  const res = await bookingCall("POST", `/holds/${id}/paid`, undefined, "Couldn't save that. Try again.");
  if (res) show("member", { state: res.body.state, gone: null, note: paidNote(res.body.made) });
}

// Drops a hold whose link lapsed unpaid; nothing is booked.
async function dismissHold(id, label) {
  if (S.busy || !confirm(`Dismiss the hold on ${label}? Only do this if you didn't pay.`)) return;
  const res = await bookingCall("DELETE", `/holds/${id}`, undefined, "Couldn't dismiss that hold. Try again.");
  if (res) show("member", { state: res.body.state, gone: null, note: "Hold dismissed." });
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(S.newInvite.link);
    show("member", { note: "Link copied." });
  } catch {
    // No clipboard access (e.g. an insecure origin): select it for a manual copy.
    document.getElementById("new-link")?.select();
  }
}

function show(screen, extra = {}) {
  Object.assign(S, { screen, menu: false, busy: false, error: "" }, extra);
  render();
}

// ---------- views ----------

function gate() {
  const [title, text, button, fine] = {
    signedout: S.invite
      ? [`Jacopo invited you`, `Join Court Watch: a Telegram message whenever a Lincoln's Inn Fields court you want frees up.`, true, `Logging in lets the bot message you.`]
      : [`Court Watch`, `A Telegram message whenever a Lincoln's Inn Fields court you want frees up.`, true, `Invite-only. Logging in lets the bot message you.`],
    badinvite: [`That invite link doesn't work`, `It has been used, has expired or was revoked. Ask Jacopo for a new one.`, false, ``],
    notinvited: [`This one's invite-only`, `You're logged in as ${esc(S.stranger && handle(S.stranger))}, but you're not in the group. Ask Jacopo for an invite link.`, false, ``],
  }[S.screen];
  return `<div class="wrap gate"><div class="card">${BALL}<h1>${title}</h1><p>${text}</p>
    ${button
      ? `<button class="tgbtn" data-act="login" ${S.busy ? "disabled" : ""}>${PLANE} ${S.busy ? "Logging in…" : "Log in with Telegram"}</button>`
      : `<button class="btn" data-act="logout">Use a different account</button>`}
    ${fine ? `<p class="fine">${fine}</p>` : ""}
    ${S.error ? `<p class="error">${esc(S.error)}</p>` : ""}</div></div>`;
}

// Worked out once per render; hovering reuses it to redraw only the detail.
let view = null;
function grid() {
  const { availability: avail, window_end: windowEnd } = S.state;
  const now = londonNow();
  const index = byDateHour(avail);
  const hours = gridHours(avail, S.draft), cells = new Map();
  for (const hour of hours)
    for (let weekday = 1; weekday <= 7; weekday++) cells.set(`${weekday}|${hour}`, weekCell(avail, weekday, hour, now, windowEnd, index));
  return { hours, cells };
}

function weeklyCard() {
  const dot = w => `<i class="dot ${w.status === "free" ? "f" : w.status === "booked" ? "" : "n"}"></i>`;
  const cells = view.hours.map(hour => `<div class="th">${hh(hour)}</div>` + WEEKDAYS.map((_, i) => {
    const weekday = i + 1, cell = view.cells.get(`${weekday}|${hour}`), on = S.draft.has(keyOf({ weekday, hour }));
    const focus = S.focus?.weekday === weekday && S.focus?.hour === hour;
    return `<button class="cell ${on ? "on" : ""} ${cell.dashed ? "dim" : ""} ${focus ? "focus" : ""}" data-weekday="${weekday}" data-hour="${hour}"
      aria-pressed="${on}" aria-label="${WEEKDAY_PLURALS[i]} ${hh(hour)}">${cell.dashed ? "" : cell.weeks.map(dot).join("")}</button>`;
  }).join("")).join("");
  return `<div class="card"><h2>Weekly</h2><p class="sub">Click the hours you want to play (weekly).</p>
    <div class="legend"><span><i class="sq" style="background:var(--acc)"></i>Watching</span><span><i style="background:var(--acc)"></i>Free that week</span><span><i style="background:var(--booked)"></i>Booked</span><span><i class="hollow"></i>No session or not open yet</span><span><i class="sq" style="border:1px dashed var(--line)"></i>No court that hour</span></div>
    <div class="grid"><div></div>${WEEKDAYS.map(d => `<div class="dh">${d}</div>`).join("")}${cells}</div>
    <p class="small muted" style="margin:12px 0 0">Each dot is one of the next 5 weeks, left to right.</p>
    <div class="narrow" id="detail-narrow">${detailCard(true)}</div></div>`;
}

// The next five dates behind a cell. On a phone it sits under the grid; wider, beside it.
function detailCard(inline) {
  const cls = inline ? "" : "card wide";
  if (!S.focus) return inline ? "" : `<div class="${cls}"><h2>Next five weeks</h2><p class="sub" style="margin:0">Tap or hover an hour to see each week's courts.</p></div>`;
  const { weekday, hour } = S.focus, on = S.draft.has(keyOf(S.focus));
  const cell = view.cells.get(`${weekday}|${hour}`);
  const chip = w => w.status === "free" ? `<span class="chip f">${w.free.map(c => `Court ${c}`).join(", ")} free</span>`
    : `<span class="chip">${{ booked: "All booked", "no session": "No session", "not open": "Not open yet" }[w.status]}</span>`;
  return `<div class="${cls}"><h2>${WEEKDAY_PLURALS[weekday - 1]} at ${hh(hour)}</h2>
    <p class="sub">${on ? "You are watching this hour." : "Not watched. Tap the hour to watch it."}</p>
    <div class="rows">${cell ? cell.weeks.map(w => `<div><span>${dayLabel(w.date)}</span>${chip(w)}</div>`).join("") : ""}</div></div>`;
}

function tabs() {
  const { weekly, single } = watchLines(S.draft, S.state.availability);
  const tab = (key, label, n) => `<button role="tab" class="${S.tab === key ? "on" : ""}" data-tab="${key}" aria-selected="${S.tab === key}">${label}${n ? `<span class="count">${n}</span>` : ""}</button>`;
  return `<div class="tabs" role="tablist">${tab("weekly", "Weekly", weekly.length)}${tab("dates", "Single dates", single.length)}${
    tab("bookings", "Bookings")}${S.state.member.is_owner ? tab("members", "Members", S.team?.members.length) : ""}</div>`;
}

function membersCard() {
  if (!S.team) return `<div class="card"><h2>Members</h2><p class="sub" style="margin:0">Loading…</p></div>`;
  const row = m => {
    const { name, detail } = memberLine(m);
    return `<div><span>${esc(name)} <span class="muted">${esc(detail)}</span></span>${m.is_owner ? `<span class="chip">Owner</span>`
      : `<button class="btn ghost" data-act="remove-member" data-id="${m.id}" ${S.busy ? "disabled" : ""}>Remove</button>`}</div>`;
  };
  return `<div class="card"><h2>Members</h2><p class="sub">Removing someone deletes their watches and alert history.</p>
    <div class="rows">${S.team.members.map(row).join("")}</div></div>`;
}

function invitesCard() {
  const made = S.newInvite ? `<div class="newlink"><input id="new-link" readonly value="${esc(S.newInvite.link)}" aria-label="New invite link">
    <button class="btn primary" data-act="copy-invite">Copy</button></div>
    <p class="small muted" style="margin:8px 0 0">Copy it now: the link can't be shown again. It works once, for 7 days.</p>` : "";
  const invites = S.team?.invites ?? [];
  const row = i => `<div><span>Made ${dayLabel(i.created_at.slice(0, 10))} <span class="muted">· expires ${dayLabel(i.expires_at.slice(0, 10))}</span></span>
    <button class="btn ghost" data-act="revoke" data-id="${i.id}" ${S.busy ? "disabled" : ""}>Revoke</button></div>`;
  return `<div class="card"><h2>Invite links</h2><p class="sub">Each link lets one friend in.</p>
    <button class="btn" data-act="create-invite" ${S.busy || !S.team ? "disabled" : ""}>Create invite link</button>${made}
    ${invites.length ? `<div class="sec">Not used yet</div><div class="rows">${invites.map(row).join("")}</div>` : ""}</div>`;
}

// The owner's player choices for a form (`key`: newBooking or change), with fields to add
// a new player there and then, who is chosen at once.
function playerPicker(key) {
  const form = S[key];
  const disabled = S.busy ? "disabled" : "";
  const picks = !S.players ? `<p class="empty">Loading…</p>`
    : S.players.length ? S.players.map(p => `<button type="button" class="pick ${form.players.includes(p.id) ? "on" : ""}" data-act="booking-pick"
        data-for="${key}" data-list="players" data-value="${p.id}" aria-pressed="${form.players.includes(p.id)}" ${disabled}>${esc(p.name)}</button>`).join("")
    : `<p class="empty">No players yet. You can save now and choose players later.</p>`;
  return `<div class="picks">${picks}</div>
    <div class="quickplayer"><input data-field="${key}.newName" value="${esc(form.newName)}" placeholder="New player" aria-label="New player's name" autocomplete="off" ${disabled}>
      <input data-field="${key}.newEmail" value="${esc(form.newEmail)}" placeholder="Email (optional)" aria-label="New player's email address" inputmode="email" autocomplete="off" ${disabled}>
      <button type="button" class="btn ghost" data-act="quick-player" data-for="${key}" ${disabled}>Add</button></div>`;
}

// A form's date, hours and courts (`key`: newBooking or change), the same for recording a
// booking and correcting one.
function slotPicker(key) {
  const form = S[key];
  const disabled = S.busy ? "disabled" : "";
  const pick = (list, value, text) => `<button type="button" class="pick ${form[list].includes(value) ? "on" : ""}" data-act="booking-pick"
    data-for="${key}" data-list="${list}" data-value="${value}" aria-pressed="${form[list].includes(value)}" ${disabled}>${text}</button>`;
  return `<label>Date <input type="date" data-field="${key}.date" value="${esc(form.date)}" min="${londonNow().date}" max="${esc(S.state.window_end)}" ${disabled}></label>
    <div class="sec">Hours</div><div class="picks">${[...new Set([...gridHours(S.state.availability, []), ...form.hours])].sort((a, b) => a - b).map(h => pick("hours", h, hh(h))).join("")}</div>
    <div class="sec">Courts</div><div class="picks">${[1, 2, 3].map(c => pick("courts", c, `Court ${c}`)).join("")}</div>`;
}

// Every member's list, merged into lines (bookings.js). The owner also sees who paid, and
// can change a line's date, hours, courts, players and note, or call it off.
function bookingsCard() {
  const owner = S.state.member.is_owner;
  const disabled = S.busy ? "disabled" : "";
  const players = l => l.players.length ? esc(l.players.join(", ")) : "No players yet";
  const changing = l => S.change && String(S.change.ids) === String(lineIds(l));
  const actions = l => !owner ? "" : changing(l)
    ? `<form class="recform changeform" data-form="change">${slotPicker("change")}<div class="sec">Players</div>${playerPicker("change")}
        <label>Note <input data-field="change.note" value="${esc(S.change.note)}" placeholder="Optional, e.g. bring balls" autocomplete="off" ${disabled}></label>
        <span class="row-r"><button class="btn primary" ${disabled}>${S.busy ? "Saving…" : "Save"}</button>
        <button type="button" class="btn ghost" data-act="close-change" ${disabled}>Don't change</button></span></form>`
    : `<span class="row-r"><button class="btn ghost" data-act="change-line" data-ids="${lineIds(l)}" ${disabled}>Change</button>
        <button class="btn ghost" data-act="call-off" data-ids="${lineIds(l)}" data-label="${esc(l.label)}" ${disabled}>Call off</button></span>`;
  const row = l => `<div class="booking"><b>${esc(l.label)}</b><span class="muted">${players(l)}${
    owner ? ` · paid by ${l.paid_by ? esc(l.paid_by) : "you"}` : ""}</span>${l.note ? `<span class="note">${esc(l.note)}</span>` : ""}${actions(l)}</div>`;
  const lines = bookingLines(S.state.bookings);
  // Calendar invites and sheet lines not sent yet, stuck sending, and the sheet's warnings,
  // with one Retry now after the last of them.
  const calendar = owner && calendarNotice(S.state.calendar);
  const notices = [
    ...calendar ? [{ banner: calendar.stuck, label: "Stuck.", text: calendar.text }] : [],
    ...(owner ? sheetNotices(S.state.sheet) : []).map(n => ({ ...n, label: "Sheet." })),
  ];
  const retry = `<button class="btn ghost" data-act="retry-sync" ${disabled}>Retry now</button>`;
  const sync = notices.map((n, i) => {
    const text = `${esc(n.text)}${i === notices.length - 1 ? ` ${retry}` : ""}`;
    return n.banner ? `<div class="banner" role="alert"><b>${n.label}</b> ${text}</div>` : `<p class="sub">${text}</p>`;
  }).join("");
  const warning = S.changeWarning ? `<div class="banner" role="alert"><b>Check this.</b> ${esc(S.changeWarning)}</div>` : "";
  return `<div class="card"><h2>Upcoming bookings</h2>${sync}${warning}${
    lines.length ? `<div class="rows">${lines.map(row).join("")}</div>` : `<p class="empty">No bookings yet.</p>`}</div>`;
}

// The owner's open holds: courts in their Camden basket waiting for payment, each with
// its payment link, which also came by Telegram, and "I've paid" to turn it into
// bookings. One whose link lapsed can also be dismissed.
function holdsCard() {
  const lines = holdLines(S.state.holds ?? []);
  const gone = S.gone ? `<div class="banner" role="alert"><b>Before you pay.</b> ${esc(S.gone.text)}
    <a href="${esc(S.gone.pay_url)}" target="_blank" rel="noopener">Pay on Camden Active ↗</a></div>` : "";
  if (!lines.length) return gone;
  const disabled = S.busy ? "disabled" : "";
  const row = h => `<div class="booking"><b>${esc(h.label)}</b><span class="muted">${esc(h.status)}</span>
    <span class="row-r"><a class="btn ${h.expired ? "ghost" : "primary"}" href="${esc(h.pay_url)}" target="_blank" rel="noopener">Pay on Camden Active ↗</a>
      <button class="btn" data-act="hold-paid" data-id="${h.id}" ${disabled}>I've paid</button>${h.expired
        ? `<button class="btn ghost" data-act="dismiss-hold" data-id="${h.id}" data-label="${esc(h.label)}" ${disabled}>Dismiss</button>` : ""}</span></div>`;
  return `${gone}<div class="card"><h2>Waiting for payment</h2><p class="sub">Held in your Camden Active basket. Pay on Camden's page, then press "I've paid"; the system never pays.</p>
    <div class="rows">${lines.map(row).join("")}</div></div>`;
}

// The owner's free courts in their watched hours over the booking window, soonest first,
// each hour with its tick-and-Book control. Only the owner sees this card.
function freeCard() {
  const free = freeToBook(S.state.availability, S.state.watches, S.state.bookings, S.state.holds ?? [], londonNow());
  const row = f => `<div class="booking"><b>${esc(f.label)}</b>${bookControl(f.date, f.hour, f.courts)}</div>`;
  return `<div class="card"><h2>Free in your watched hours</h2>${holdingNote()}${
    free.length ? `<div class="rows">${free.map(row).join("")}</div>` : `<p class="empty">Nothing free in your watched hours right now.</p>`}</div>`;
}

const holdingNote = () => S.holding ? `<p class="sub" role="status"><b>${esc(S.holding)}</b></p>` : "";

// The owner's control for the bookable courts at one free hour: a tick per court, then
// one Book for every ticked court, so they share a basket and one payment.
function bookControl(date, hour, courts) {
  const chosen = tickedCourts(S.ticked[tickKey(date, hour)], courts);
  const disabled = S.busy ? "disabled" : "";
  const tick = c => `<button type="button" class="pick ${chosen.includes(c) ? "on" : ""}" data-act="tick" data-date="${date}" data-hour="${hour}"
    data-court="${c}" aria-pressed="${chosen.includes(c)}" ${disabled}>Court ${c}</button>`;
  return `<span class="row-r picks">${courts.map(tick).join("")}<button class="btn primary" data-act="book" data-date="${date}" data-hour="${hour}"
    ${S.busy || !chosen.length ? "disabled" : ""}>${chosen.length > 1 ? `Book ${chosen.length} courts` : "Book"}</button></span>`;
}

// The owner's form for a booking made by hand on Camden Active: a date, then any hours,
// courts and players, who paid and a note. Every chosen court at every chosen hour is a booking.
function recordCard() {
  const { newBooking } = S;
  const disabled = S.busy ? "disabled" : "";
  const payer = id => `<option value="${id}" ${String(newBooking.paid_by) === String(id) ? "selected" : ""}>`;
  return `<div class="card"><h2>Record a booking</h2><p class="sub">For courts you've booked and paid for on Camden Active.</p>
    <form class="recform" data-form="record">
      ${slotPicker("newBooking")}
      <div class="sec">Players</div>${playerPicker("newBooking")}
      <label>Paid by <select data-field="newBooking.paid_by" ${disabled}>${payer("")}Me</option>${
        (S.players ?? []).map(p => `${payer(p.id)}${esc(p.name)}</option>`).join("")}</select></label>
      <label>Note <input data-field="newBooking.note" value="${esc(newBooking.note)}" placeholder="Optional, e.g. bring balls" autocomplete="off" ${disabled}></label>
      ${S.bookingWarning ? `<div class="banner" role="alert"><b>Check this.</b> ${esc(S.bookingWarning)}</div>` : ""}
      <button class="btn primary" ${disabled}>${S.busy ? "Recording…" : "Record"}</button>
    </form></div>`;
}

// The owner's address book. Email addresses appear only here, for the owner.
function playersCard() {
  const disabled = S.busy || !S.players ? "disabled" : "";
  // data-field names where the input event keeps what's typed: S.newPlayer or S.editing.
  const fields = (form, key) => `<input data-field="${key}.name" value="${esc(form.name)}" placeholder="Name" aria-label="Name" autocomplete="off">
    <input data-field="${key}.email" value="${esc(form.email)}" placeholder="Email (optional)" aria-label="Email address" inputmode="email" autocomplete="off">`;
  const row = p => S.editing?.id === p.id
    ? `<div><form class="playerform" data-form="edit">${fields(S.editing, "editing")}
        <button class="btn primary" ${disabled}>Save</button><button type="button" class="btn ghost" data-act="cancel-edit">Cancel</button></form></div>`
    : `<div><span>${esc(p.name)} <span class="muted">${p.email ? esc(p.email) : "no email"}</span></span><span class="row-r">
        <button class="btn ghost" data-act="edit-player" data-id="${p.id}" ${disabled}>Edit</button>
        <button class="btn ghost" data-act="delete-player" data-id="${p.id}" ${disabled}>Delete</button></span></div>`;
  const list = !S.players ? `<p class="empty">Loading…</p>`
    : S.players.length ? `<div class="rows">${S.players.map(row).join("")}</div>` : `<p class="empty">No players yet.</p>`;
  return `<div class="card"><h2>Players</h2><p class="sub">Only you see this list. Players with an email address will get calendar invites.</p>
    <form class="playerform" data-form="add">${fields(S.newPlayer, "newPlayer")}<button class="btn" ${disabled}>Add</button></form>
    <div class="sec">Your players</div>${list}</div>`;
}

function datesCard() {
  const { availability: avail, window_end: windowEnd } = S.state;
  const days = calendar(avail, S.draft, londonNow(), windowEnd);
  const cells = days.map((d, i) => {
    const month = i === 0 || d.date.endsWith("-01") ? `<span class="m">${dayLabel(d.date).split(" ")[2]}</span>` : "";
    const [long, short] = d.notOpen ? ["not open", "·"] : d.free ? [`${d.free} free`, d.free] : ["full", "full"];
    return `<button class="day ${d.notOpen ? "later" : ""} ${S.date === d.date ? "sel" : ""} ${d.watching ? "has" : ""}" data-date="${d.date}"
      ${d.past ? "disabled" : ""} aria-label="${dayLabel(d.date)}, ${d.past ? "past" : long}${d.watching ? ", watching" : ""}">
      <span class="n">${Number(d.date.slice(8))}${month}</span>
      <span class="c ${d.free && !d.notOpen ? "" : "zero"}"><span class="l">${long}</span><span class="s">${short}</span></span></button>`;
  }).join("");
  return `<div class="card"><h2>Single dates</h2><p class="sub">Click a day, then the hours you want to play.</p>
    <div class="legend"><span><i style="background:var(--acc)"></i>You're watching hours that day</span><span><i class="sq" style="border:1px dashed var(--line)"></i>Not bookable yet</span></div>
    <div class="cal">${WEEKDAYS.map(d => `<div class="dh">${d}</div>`).join("")}${cells}</div></div>`;
}

// The chosen day's hours. A day not open yet says when booking opens. Watched hours list
// their free courts underneath, each linking to its booking page.
function dayCard() {
  if (!S.date) return `<div class="card"><h2>Pick a day</h2><p class="sub" style="margin:0">Click a day, then the hours you want to play.</p></div>`;
  const { availability: avail, window_end: windowEnd } = S.state;
  const notOpen = S.date > windowEnd;
  const focus = h => S.hourFocus === h.hour ? "focus" : "";
  const hour = h => {
    // Covered by a weekly watch: tapping only shows its courts.
    if (h.state === "weekly") return `<button class="hour cov ${focus(h)}" data-peek="${h.hour}" title="Already in your Weekly hours"><b>${hh(h.hour)}</b><span>✓ Weekly</span></button>`;
    const label = h.state === "watching" ? "✓ Watching" : h.state === "free" ? `${h.free} free`
      : { booked: "Booked", "not open": "Not open", "no session": "No session" }[h.state];
    return `<button class="hour ${h.state === "watching" ? "on" : h.state === "free" ? "free" : ""}" data-hour="${h.hour}" ${S.busy ? "disabled" : ""}
      aria-pressed="${h.state === "watching"}"><b>${hh(h.hour)}</b><span>${label}</span></button>`;
  };
  const hours = dayHours(avail, S.draft, S.date, windowEnd);
  return `<div class="card"><h2>${dayLabel(S.date)}</h2>
    <p class="sub">${hours.length ? "Click the hours you want to play." : "No court hours left that day."}${notOpen ? ` Booking opens at midnight on ${dayLabel(opensOn(S.date, londonNow(), windowEnd))}.` : ""}</p>
    <div class="hours">${hours.map(hour).join("")}</div>${hourDetail(hours)}${holdingNote()}</div>`;
}

// One row per hour watched that day, plus a tapped weekly hour, each with its free courts:
// for the owner a tick-and-Book control, for everyone else links to the courts' pages.
function hourDetail(hours) {
  const shown = hours.filter(h => h.state === "watching" || (h.state === "weekly" && h.hour === S.hourFocus));
  if (!shown.length) return "";
  const owner = S.state.member.is_owner;
  const links = (h, courts) => owner ? bookControl(S.date, h.hour, courts)
    : `<span class="links">${courts.map(c => `<a class="book" href="${courtPage(c)}" target="_blank" rel="noopener">Court ${c} ↗</a>`).join("")}</span>`;
  const row = (h, courts = owner ? courtsToBook(S.date, h.hour) : h.courts) => `<div><span><b>${hh(h.hour)}</b>${
    h.state === "weekly" ? ` <span class="muted">Weekly</span>` : ""}</span>${courts.length
    ? links(h, courts)
    : `<span class="chip">${{ booked: "All booked", "not open": "Not open yet", "no session": "No session" }[h.status] ?? "Booked or held"}</span>`}</div>`;
  return `<div class="detail rows">${shown.map(h => row(h)).join("")}</div>`;
}

function watchesCard() {
  const { weekly, single } = watchLines(S.draft, S.state.availability);
  const line = l => `<div><span>${l.label} <span class="muted">${l.time}</span></span><span class="row-r">
    ${l.free ? `<span class="chip f">${l.free} free</span>` : ""}
    <button class="x" data-act="remove" ${S.busy ? "disabled" : ""} data-keys="${esc(l.keys.join(" "))}" aria-label="Stop watching ${l.label} ${l.time}">×</button></span></div>`;
  const section = (title, lines) => lines.length ? `<div class="sec">${title}</div><div class="rows">${lines.map(line).join("")}</div>` : "";
  return `<div class="card"><h2>Your watches</h2>
    ${weekly.length || single.length ? section("Weekly", weekly) + section("Single dates", single) : `<p class="empty">Nothing yet. Click an hour to start.</p>`}</div>`;
}

function footer() {
  const { last_check: at, window_end: windowEnd } = S.state;
  const checked = !at ? "Courts not checked yet"
    : `Courts last checked at ${at.slice(11, 16)} ${at.slice(0, 10) === londonNow().date ? "today" : `on ${dayLabel(at.slice(0, 10))}`}`;
  return `<footer>${checked} · Bookable up to ${dayLabel(windowEnd)}</footer>`;
}

function bottomBar() {
  const { added, removed } = changes(S.saved, S.draft), n = added.length + removed.length;
  if (n) return `<div class="savebar"><div class="t">${n} unsaved change${n === 1 ? "" : "s"}
      <small>${S.error ? esc(S.error) : "Saving sends you anything already free for the new hours."}</small></div>
    <button class="btn ghost" data-act="discard" ${S.busy ? "disabled" : ""}>Discard</button>
    <button class="btn primary" data-act="save" ${S.busy ? "disabled" : ""}>${S.busy ? "Saving…" : "Save"}</button></div>`;
  return S.note || S.error ? `<div class="toast ${S.error ? "bad" : ""}">${esc(S.error || S.note)}</div>` : "";
}

function member() {
  const m = S.state.member;
  view = grid();
  return `<div class="wrap"><header><div class="brand">${BALL}<div><b>Court Watch</b><span>Lincoln's Inn Fields · 3 courts</span></div></div>
    <div class="menu"><button class="avatar" data-act="menu" aria-label="Account" aria-expanded="${S.menu}">${esc(m.first_name.slice(0, 1).toUpperCase())}</button>
    ${S.menu ? `<div class="menu-pop"><div>${esc(m.first_name)}${m.username ? ` · @${esc(m.username)}` : ""}<br>Alerts go to your Telegram DMs.</div><button data-act="logout">Log out</button></div>` : ""}</div></header>
    ${S.state.unreachable_since ? `<div class="banner" role="alert"><b>The bot can't message you.</b> Unblock it in Telegram to get alerts again. This goes away once a message gets through.</div>` : ""}
    ${tabs()}
    ${S.tab === "weekly"
      ? `<div class="layout"><div>${weeklyCard()}</div><div class="side"><div id="detail-wide">${detailCard(false)}</div>${watchesCard()}</div></div>`
      : S.tab === "dates"
      ? `<div class="layout"><div>${datesCard()}</div><div class="side">${dayCard()}${watchesCard()}</div></div>`
      : S.tab === "bookings"
      ? `<div class="layout"><div>${m.is_owner ? holdsCard() + freeCard() + recordCard() : ""}${bookingsCard()}</div><div class="side">${m.is_owner ? playersCard() : ""}</div></div>`
      : `<div class="layout"><div>${membersCard()}</div><div class="side">${invitesCard()}</div></div>`}
    ${footer()}</div>${bottomBar()}`;
}

function render() {
  const app = document.getElementById("app");
  app.innerHTML = S.screen === "loading" ? "" : S.screen === "member" ? member() : gate();
}

// Hovering changes only the detail and the focus outline, so the grid isn't rebuilt under the pointer.
function refreshDetail() {
  document.getElementById("detail-wide").innerHTML = detailCard(false);
  document.getElementById("detail-narrow").innerHTML = detailCard(true);
  document.querySelectorAll(".cell.focus").forEach(c => c.classList.remove("focus"));
  document.querySelector(`.cell[data-weekday="${S.focus.weekday}"][data-hour="${S.focus.hour}"]`)?.classList.add("focus");
}

// ---------- events ----------

// With a mouse, pressing a cell toggles it and dragging paints the same value across cells.
// Touch and keyboard toggle on click. Pressing re-renders the grid, so the click that follows
// may land elsewhere or not at all: a cell click straight after a mouse toggle is ignored.
let paint = null, mouseToggledAt = -Infinity;
const cellAt = e => {
  const c = e.target.closest?.(".cell");
  return c && { weekday: Number(c.dataset.weekday), hour: Number(c.dataset.hour) };
};
document.addEventListener("pointerdown", e => {
  const c = cellAt(e);
  if (!c || e.pointerType !== "mouse" || S.busy) return;
  paint = !S.draft.has(keyOf(c));
  mouseToggledAt = e.timeStamp;
  toggle(c.weekday, c.hour, paint);
  render();
  e.preventDefault();
});
document.addEventListener("pointerover", e => {
  const c = cellAt(e);
  if (!c) return;
  if (paint !== null && !(e.buttons & 1)) paint = null; // released outside the window
  if (paint !== null) {
    if (S.draft.has(keyOf(c)) !== paint) { toggle(c.weekday, c.hour, paint); render(); }
    return;
  }
  if (e.pointerType === "mouse" && (S.focus?.weekday !== c.weekday || S.focus?.hour !== c.hour)) {
    S.focus = c;
    refreshDetail();
  }
});
document.addEventListener("pointerup", () => { paint = null; });
document.addEventListener("pointercancel", () => { paint = null; });

document.addEventListener("click", e => {
  const c = cellAt(e);
  if (c) {
    if (e.timeStamp - mouseToggledAt < 1000 || S.busy) return;
    toggle(c.weekday, c.hour);
    render();
    return document.querySelector(`.cell[data-weekday="${c.weekday}"][data-hour="${c.hour}"]`)?.focus();
  }
  const tab = e.target.closest("[data-tab]");
  if (tab) {
    // Leaving the tab drops the new link: it was there to be copied once.
    Object.assign(S, { tab: tab.dataset.tab, menu: false, newInvite: null, editing: null, change: null });
    render();
    if (S.tab === "members") return loadTeam();
    if (S.tab === "bookings" && S.state.member.is_owner) return loadPlayers();
    return;
  }
  const day = e.target.closest(".day");
  if (day) { Object.assign(S, { date: day.dataset.date, hourFocus: null }); return render(); }
  const peek = e.target.closest(".hour[data-peek]");
  if (peek) { S.hourFocus = Number(peek.dataset.peek); return render(); }
  const hour = e.target.closest(".hour[data-hour]");
  if (hour) {
    if (S.busy) return;
    toggleDated(S.date, Number(hour.dataset.hour));
    render();
    return document.querySelector(`.hour[data-hour="${hour.dataset.hour}"]`)?.focus();
  }
  const target = e.target.closest("[data-act]");
  const act = target?.dataset.act;
  if (act === "login") return logIn();
  if (act === "logout") return logOut();
  if (act === "menu") { S.menu = !S.menu; return render(); }
  if (act === "remove") {
    if (S.busy) return;
    target.dataset.keys.split(" ").forEach(k => S.draft.delete(k));
    Object.assign(S, { note: "", error: "" });
    return render();
  }
  if (act === "discard") { Object.assign(S, { draft: new Set(S.saved), note: "", error: "" }); return render(); }
  if (act === "save") return saveWatches();
  if (act === "copy-invite") return copyLink();
  if (act === "create-invite") return createInvite();
  if (act === "revoke") return revokeInvite(Number(target.dataset.id));
  if (act === "remove-member") return removeMember(Number(target.dataset.id));
  if (act === "edit-player") {
    const p = S.players.find(p => p.id === Number(target.dataset.id));
    Object.assign(S, { editing: { id: p.id, name: p.name, email: p.email ?? "" }, error: "" });
    return render();
  }
  if (act === "cancel-edit") { S.editing = null; return render(); }
  if (act === "delete-player") return deletePlayer(Number(target.dataset.id));
  if (act === "booking-pick") {
    const { for: key, list, value } = target.dataset;
    const chosen = S[key][list], v = Number(value);
    S[key][list] = chosen.includes(v) ? chosen.filter(x => x !== v) : [...chosen, v];
    return render();
  }
  if (act === "tick") {
    if (S.busy) return;
    const { date, hour, court } = target.dataset;
    const key = tickKey(date, hour);
    S.ticked[key] = tickCourt(S.ticked[key], courtsToBook(date, Number(hour)), Number(court));
    return render();
  }
  if (act === "quick-player") return quickPlayer(target.dataset.for);
  if (act === "change-line") {
    const line = bookingLines(S.state.bookings).find(l => String(lineIds(l)) === target.dataset.ids);
    Object.assign(S, { change: { ...changeForm(line), newName: "", newEmail: "" }, changeWarning: "", error: "", note: "" });
    return render();
  }
  if (act === "close-change") { S.change = null; return render(); }
  if (act === "retry-sync") return retrySync();
  if (act === "hold-paid") return holdPaid(Number(target.dataset.id));
  if (act === "dismiss-hold") return dismissHold(Number(target.dataset.id), target.dataset.label);
  if (act === "book") return bookCourts(target.dataset.date, Number(target.dataset.hour));
  if (act === "call-off") return callOff(target.dataset.ids.split(",").map(Number), target.dataset.label);
  if (S.menu && !e.target.closest(".menu-pop")) { S.menu = false; render(); }
});

// The player and record forms: what's typed is kept in S, so a re-render doesn't lose it.
document.addEventListener("input", e => {
  const [form, field] = e.target.dataset?.field?.split(".") ?? [];
  if (form && S[form]) S[form][field] = e.target.value;
});
document.addEventListener("submit", e => {
  const form = e.target.dataset.form;
  if (!form) return;
  e.preventDefault();
  // Enter in a picker's new-player fields adds the player rather than saving the form.
  const [key, field] = document.activeElement?.dataset?.field?.split(".") ?? [];
  if (field === "newName" || field === "newEmail") return S.busy ? undefined : quickPlayer(key);
  if (form === "record") return recordBooking();
  if (form === "change") return saveChange();
  if (!S.busy) savePlayer(form === "edit" ? S.editing : S.newPlayer);
});

load();
