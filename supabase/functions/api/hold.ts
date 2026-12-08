// The booking run: logging in to Camden Active as the owner, putting courts in the basket
// and taking it as far as the payment page, whose link the owner's browser goes to. The
// owner pays there by hand; nothing here ever enters payment details. Steps and pages as
// recorded on 2026-12-08 (docs/research/camden_active_platform.md).

import { type CamdenCredentials, challenged, LOGIN, ORIGIN, PAUSE_MS, TIMEOUT_MS, title as pageTitle, UA } from "./camden.ts";

export type Slot = { court: number; date: string; hour: number };

// What a run reached. `slots` are the courts that made it to the basket and `missing` the
// ones that didn't (it carries on with the rest); `amount` is the basket's price for
// `slots`, and `camdenRef` and `expiresAt` are what the payment link says, each null when
// unknown. A run that stopped says why in words for the owner.
export type HoldResult =
  | { ok: true; payUrl: string; camdenRef: string | null; expiresAt: string | null; amount: number | null; slots: Slot[]; missing: Slot[] }
  | { ok: false; message: string };

// Each court's page, and the event id its booking links use: as COURTS in notifier/scraper.py.
const COURTS: Record<number, { page: string; event: number }> = {
  1: { page: "/courses/detail/171/lincoln-s-inn-fields-tennis-court-1/", event: 192 },
  2: { page: "/courses/detail/176/lincoln-s-inn-fields-tennis-court-2/", event: 199 },
  3: { page: "/courses/detail/177/lincoln-s-inn-fields-tennis-court-3/", event: 200 },
};

// A reason to stop, with the owner's words for it.
class Stop extends Error {}

export async function holdCourts(
  credentials: CamdenCredentials,
  slots: Slot[],
  fetchFn: typeof fetch = fetch,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<HoldResult> {
  const wanted = [...slots].sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.court - b.court);
  const cookies = new Map<string, string>();
  // Once a booking link has been opened, the courts may be in the basket whatever happens.
  let leftover = "";

  // One request with the cookies so far, keeping those it sets. Camden's own redirects
  // are followed unless `follow` is false; the final address goes with the answer.
  async function ask(url: string, init: RequestInit = {}, follow = true): Promise<{ res: Response; body: string; url: string }> {
    for (let hops = 0;; hops++) {
      const headers = new Headers(init.headers);
      headers.set("User-Agent", UA);
      if (cookies.size) headers.set("Cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
      const res = await fetchFn(url, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(";");
        const cut = pair.indexOf("=");
        if (cut > 0) cookies.set(pair.slice(0, cut).trim(), pair.slice(cut + 1).trim());
      }
      const body = await res.text();
      if (challenged(res, body)) throw new Stop("Camden Active asked for a browser check (Cloudflare), so the system stopped.");
      const location = res.headers.get("Location");
      if (!follow || !location || res.status < 300 || res.status > 399) return { res, body, url };
      const next = new URL(location, url);
      if (next.origin !== ORIGIN || hops >= 5) return { res, body, url };
      url = next.href;
      init = {};
    }
  }

  try {
    const login = await ask(LOGIN, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ userName: credentials.username, password: credentials.password }),
    });
    let reply: { isLoggedIn?: unknown } | null = null;
    try {
      reply = JSON.parse(login.body);
    } catch { /* a page, not JSON: named by its title below */ }
    if (!login.res.ok || reply?.isLoggedIn !== true) {
      const detail = reply ? JSON.stringify(reply).slice(0, 200) : pageTitle(login.body) || `HTTP ${login.res.status}`;
      throw new Stop(`Camden Active refused the login (${detail}). Check the username and password with scripts/camden.sh check.`);
    }

    let basket: { body: string; url: string } | null = null;
    for (const slot of wanted) {
      const court = COURTS[slot.court];
      await sleep(PAUSE_MS);
      const page = await ask(ORIGIN + court.page);
      if (!page.res.ok || !page.body.includes("facility-hour")) {
        throw new Stop(`Court ${slot.court}'s page wasn't what the system expects (${pageTitle(page.body) || `HTTP ${page.res.status}`}).`);
      }
      await sleep(PAUSE_MS);
      const [y, m, d] = slot.date.split("-");
      const link = new URL(`${ORIGIN}/courses/book.aspx`);
      link.search = new URLSearchParams({ fdCourseEventId: String(court.event), fdDate: `${d}/${m}/${y}`, fdTime: String(slot.hour) }).toString();
      leftover = ` ${listed(wanted)} may be in your Camden basket: check it before booking by hand.`;
      const landed = await ask(link.href);
      basket = new URL(landed.url).pathname === "/basket/" ? landed : null;
    }
    if (!basket) {
      await sleep(PAUSE_MS);
      basket = await ask(`${ORIGIN}/basket/`);
    }

    const items = basketItems(basket.body);
    if (!items) throw new Stop(`The basket page wasn't what the system expects (${pageTitle(basket.body)}).`);
    const ours = (i: BasketItem) => wanted.some((s) => s.court === i.court && s.date === i.date && s.hour === i.hour);
    const others = items.filter((i) => !ours(i));
    if (others.length) {
      throw new Stop(`Your Camden basket also has ${others.map((i) => i.text).join(", ")}, which the system didn't put there. ` +
        "Nothing was paid for or removed: finish or empty the basket on Camden Active.");
    }
    const held = wanted.filter((s) => items.some((i) => i.court === s.court && i.date === s.date && i.hour === s.hour));
    const missing = wanted.filter((s) => !held.includes(s));
    if (!held.length) {
      leftover = "";
      throw new Stop(`Camden Active didn't put ${listed(missing)} in your basket. It may have gone.`);
    }

    const form = continueForm(basket.body);
    if (!form) throw new Stop("The basket page had no Proceed to payment button.");
    await sleep(PAUSE_MS);
    const paying = await ask(form.action, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.body,
    }, false);
    const location = paying.res.headers.get("Location");
    const pay = location ? decodePayLink(new URL(location, form.action).href) : null;
    if (!pay) {
      throw new Stop(`Proceed to payment didn't lead to the payment page (${location ?? `HTTP ${paying.res.status}`}).`);
    }
    const costs = items.map((i) => i.cost);
    const amount = costs.every((c) => c !== null) ? Math.round(costs.reduce((t, c) => t + c!, 0) * 100) / 100 : null;
    return { ok: true, ...pay, amount, slots: held, missing };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, message: `${e.message}${leftover || (e.message.includes("Cloudflare") ? " Book by hand on Camden Active." : "")}` };
    const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return { ok: false, message: `Camden Active didn't answer (${why}).${leftover}` };
  }
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// "Court 1 at 15:00 on Thu 10 Dec", joined with "and".
export function listed(slots: Slot[]): string {
  const one = (s: Slot) => {
    const day = new Date(`${s.date}T12:00:00Z`);
    return `Court ${s.court} at ${String(s.hour).padStart(2, "0")}:00 on ${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()].slice(0, 3)}`;
  };
  const all = slots.map(one);
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0];
}

// One line of the basket. A court at Lincoln's Inn Fields has its court, date and hour;
// anything else in the basket has them null, so the run can tell it isn't ours.
export type BasketItem = { text: string; court: number | null; date: string | null; hour: number | null; cost: number | null };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
  "November", "December"];
const COURT_ITEM = /^Lincoln's Inn Fields Tennis Court (\d) - (\d{1,2}) ([A-Za-z]+) (\d{4}) (\d{2}):00$/;

// The basket page's items, or null when the page isn't the basket.
export function basketItems(html: string): BasketItem[] | null {
  if (!/^Basket\b/.test(title(html))) return null;
  const items: BasketItem[] = [];
  const cells = /<div class="basket-item-name">([\s\S]*?)<\/div>\s*<div class="basket-item-cost">([\s\S]*?)<\/div>/g;
  for (const [, name, cost] of html.matchAll(cells)) {
    const text = plain(name);
    if (text === "Course Name") continue; // the column headings
    const [, court, day, month, year, hour] = text.match(COURT_ITEM) ?? [];
    const monthNumber = MONTHS.indexOf(month) + 1;
    const known = court && monthNumber > 0;
    const price = plain(cost).match(/£\s*([\d,]+\.\d{2})/)?.[1];
    items.push({
      text,
      court: known ? Number(court) : null,
      date: known ? `${year}-${String(monthNumber).padStart(2, "0")}-${day.padStart(2, "0")}` : null,
      hour: known ? Number(hour) : null,
      cost: price ? Number(price.replace(/,/g, "")) : null,
    });
  }
  return items;
}

const CONTINUE = "ctl00$PageContent$btnContinue";

// The basket's "Proceed to payment": a WebForms postback of the page's form with every
// input as the page has it and the button as the event target. {action, body} with an
// absolute action and a form-encoded body, or null when the page has no such button.
export function continueForm(html: string): { action: string; body: string } | null {
  const form = html.match(/<form\b([^>]*\bid="aspnetForm"[^>]*)>([\s\S]*?)<\/form>/i);
  if (!form || !form[2].includes(`__doPostBack(&#39;${CONTINUE}&#39;`)) return null;
  const fields = new URLSearchParams();
  for (const [, tag] of form[2].matchAll(/<input\b([^>]*)>/gi)) {
    const a = attributes(tag);
    const type = (a.type ?? "text").toLowerCase();
    if (!a.name || ["submit", "button", "image", "reset", "file"].includes(type)) continue;
    if ((type === "checkbox" || type === "radio") && !("checked" in a)) continue;
    fields.set(a.name, a.value ?? "");
  }
  fields.set("__EVENTTARGET", CONTINUE);
  fields.set("__EVENTARGUMENT", "");
  const base = html.match(/<base\b[^>]*href="([^"]*)"/i)?.[1] ?? `${ORIGIN}/basket/`;
  return { action: new URL(decode(attributes(form[1]).action ?? ""), decode(base)).href, body: fields.toString() };
}

const PAY_HOST = "pay.camden.heycentric.io";
const REF = "fdHeyCentricTransactionCourseBookingId";

// The payment link "Proceed to payment" redirects to, read: {payUrl, camdenRef, expiresAt}.
// `data` is base64 JSON with the return and cancel addresses and `expiresAt`; Camden's
// booking number is a query parameter of the link or, failing that, of an address in
// `data`. What isn't there is null. Null for a link that isn't Camden's https payment page,
// which the owner's browser must never be sent to.
export function decodePayLink(link: string): { payUrl: string; camdenRef: string | null; expiresAt: string | null } | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== PAY_HOST) return null;
  let data: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(atob((url.searchParams.get("data") ?? "").replace(/-/g, "+").replace(/_/g, "/")));
    if (parsed && typeof parsed === "object") data = parsed;
  } catch {
    // Unreadable data: the link still works, only the details are unknown.
  }
  const refIn = (address: unknown) => {
    try {
      return typeof address === "string" ? new URL(address).searchParams.get(REF) : null;
    } catch {
      return null;
    }
  };
  const camdenRef = url.searchParams.get(REF) ?? Object.values(data).map(refIn).find((r) => r) ?? null;
  const expiresAt = typeof data.expiresAt === "string" && !isNaN(Date.parse(data.expiresAt)) ? data.expiresAt : null;
  return { payUrl: link, camdenRef, expiresAt };
}

// A tag's attributes, values decoded; a bare attribute (checked) has the value "".
function attributes(tag: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, name, quoted, single, bare] of tag.matchAll(/([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    found[name.toLowerCase()] = decode(quoted ?? single ?? bare ?? "");
  }
  return found;
}

// An HTML fragment as plain text: no tags, entities decoded, spaces collapsed.
function plain(html: string): string {
  return decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function decode(text: string): string {
  return text.replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    if (e[0] !== "#") return named[e.toLowerCase()];
    return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

function title(html: string): string {
  return plain(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
}

// The owner's Telegram message for a hold, with the same payment link the browser went to,
// so closing the tab doesn't lose it. Telegram HTML.
export function holdMessage(
  { payUrl, expiresAt, slots, missing }: { payUrl: string; expiresAt: string | null; slots: Slot[]; missing: Slot[] },
): string {
  const until = expiresAt
    ? ` until ${new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(expiresAt))}`
    : "";
  const lost = missing.length ? ` ${listed(missing)} didn't make it to the basket.` : "";
  const href = payUrl.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `${listed(slots)} ${slots.length > 1 ? "are" : "is"} held for you${until}.${lost} Pay on Camden Active: <a href="${href}">payment page</a>`;
}
