// Reaching Camden Active as the owner. The username and password are Edge Function
// secrets set by scripts/camden.sh, never stored anywhere else.

export type CamdenCredentials = { username: string; password: string };

export const ORIGIN = "https://camdenactive.camden.gov.uk";
// Each court's page, and the event id its booking links use: as COURTS in notifier/scraper.py.
export const COURTS: Record<number, { page: string; event: number }> = {
  1: { page: "/courses/detail/171/lincoln-s-inn-fields-tennis-court-1/", event: 192 },
  2: { page: "/courses/detail/176/lincoln-s-inn-fields-tennis-court-2/", event: 199 },
  3: { page: "/courses/detail/177/lincoln-s-inn-fields-tennis-court-3/", event: 200 },
};
// Court 1's page, which the check opens before logging in.
const COURT_PAGE = ORIGIN + COURTS[1].page;
export const LOGIN = `${ORIGIN}/api/security/login/`;
// The scanner's browser User-Agent (notifier/scraper.py), which Camden has always answered.
export const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";
export const PAUSE_MS = 2000;
// Camden takes about 7 seconds a page; this is well past that.
export const TIMEOUT_MS = 30_000;

// How Camden answered one request.
export type Answer = {
  outcome: "normal" | "challenged" | "refused" | "no_answer";
  status?: number;
  detail: string;
};

// GET /camden's report: the court page, then the login, which isn't tried when the page
// didn't answer normally.
export type CamdenCheck = { page: Answer; login: Answer | null };

// The owner-only check that Camden answers this host: one court page, then the login,
// about 2 seconds apart. It never touches the basket.
export async function checkCamdenLogin(
  credentials: CamdenCredentials,
  fetchFn: typeof fetch = fetch,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<CamdenCheck> {
  // The cookies Camden and Cloudflare set on the page (RTSI, __cf_bm) go with the login,
  // as a browser's would.
  let cookies = "";
  const page = await ask(fetchFn, COURT_PAGE, { headers: { "User-Agent": UA } }, (res, body) => {
    cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return courtPageAnswer(res, body);
  });
  if (page.outcome !== "normal") return { page, login: null };

  await sleep(PAUSE_MS);
  const login = await ask(fetchFn, LOGIN, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...cookies ? { Cookie: cookies } : {},
    },
    body: JSON.stringify({ userName: credentials.username, password: credentials.password }),
  }, loginAnswer);
  return { page, login };
}

// One request and how Camden answered it, or why there was no answer. A Cloudflare
// challenge is the same on any request; anything else is for `classify` to read.
async function ask(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  classify: (res: Response, body: string) => Answer,
): Promise<Answer> {
  try {
    const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.text();
    if (challenged(res, body)) {
      return { outcome: "challenged", status: res.status, detail: "Cloudflare asked for a browser challenge." };
    }
    return classify(res, body);
  } catch (e) {
    return { outcome: "no_answer", detail: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}

// Logged in when Camden says isLoggedIn: true. Otherwise its JSON is the detail, cut short,
// since how it words a refusal (or a two-factor request) hasn't been seen yet.
function loginAnswer(res: Response, body: string): Answer {
  let reply: unknown;
  try {
    reply = JSON.parse(body);
  } catch {
    return refusedPage(res, body);
  }
  if (res.ok && (reply as { isLoggedIn?: unknown })?.isLoggedIn === true) {
    return { outcome: "normal", status: res.status, detail: "" };
  }
  return { outcome: "refused", status: res.status, detail: JSON.stringify(reply).slice(0, 300) };
}

// Cloudflare marks a challenge with this header, and titles its interstitial "Just a moment...".
// Its challenge script alone is no sign: Camden's normal pages load it for passive bot scoring.
export function challenged(res: Response, body: string): boolean {
  return res.headers.get("cf-mitigated") === "challenge" || /<title>\s*Just a moment/i.test(body);
}

function courtPageAnswer(res: Response, body: string): Answer {
  if (!res.ok) return refusedPage(res, body);
  // Each hour of the week's grid, booked or free, is in one of these.
  if (!body.includes("facility-hour")) {
    return { outcome: "refused", status: res.status, detail: `The page had no court hours: ${title(body)}` };
  }
  return { outcome: "normal", status: res.status, detail: "" };
}

// A refusal that came as a page: Cloudflare's or Camden's own, named by its title.
function refusedPage(res: Response, body: string): Answer {
  return { outcome: "refused", status: res.status, detail: title(body) || `HTTP ${res.status}` };
}

function title(html: string): string {
  return html.match(/<title>([\s\S]*?)<\/title>/i)?.[1].replace(/\s+/g, " ").trim() ?? "";
}
