import { assertEquals } from "jsr:@std/assert@1";
import { checkCamdenLogin } from "./camden.ts";

const COURT_PAGE = await Deno.readTextFile(new URL("../../../docs/research/sample_week0_court1.html", import.meta.url));
const OWNER = { username: "owner@example.com", password: "hunter2" };

type Call = { url: string; method: string; headers: Headers; body: string | null };

// A Camden that answers each request with the next response, recording what was asked.
function fakeCamden(...responses: (() => Response)[]) {
  const calls: Call[] = [];
  const pauses: number[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : null,
    });
    const next = responses.shift();
    if (!next) throw new Error("the check made more requests than expected");
    return next();
  }) as typeof fetch;
  const sleep = (ms: number) => {
    pauses.push(ms);
    return Promise.resolve();
  };
  return { calls, pauses, fetchFn, sleep };
}

function page(body = COURT_PAGE, init: ResponseInit = {}) {
  return () => {
    const headers = new Headers(init.headers);
    headers.append("Set-Cookie", "RTSI=abc; path=/; HttpOnly");
    headers.append("Set-Cookie", "__cf_bm=xyz; path=/; secure");
    return new Response(body, { status: 200, ...init, headers });
  };
}

const loggedIn = () => Response.json({ isLoggedIn: true, requiresTFA: false });

Deno.test("a normal page and login: two requests, 2 s apart, the login keeping the page's cookies", async () => {
  const camden = fakeCamden(page(), loggedIn);

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report.page.outcome, "normal");
  assertEquals(report.login?.outcome, "normal");
  assertEquals(camden.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [
    "GET /courses/detail/171/lincoln-s-inn-fields-tennis-court-1/",
    "POST /api/security/login/",
  ]);
  assertEquals(camden.pauses, [2000]);
  const login = camden.calls[1];
  assertEquals(login.headers.get("Cookie"), "RTSI=abc; __cf_bm=xyz");
  assertEquals(login.headers.get("Content-Type"), "application/json");
  assertEquals(JSON.parse(login.body!).userName, "owner@example.com");
  assertEquals(JSON.parse(login.body!).password, "hunter2");
});

const CHALLENGE = `<!DOCTYPE html><html><head><title>Just a moment...</title></head>
<body><script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script></body></html>`;

Deno.test("a Cloudflare challenge on the court page: challenged, and no login is tried", async () => {
  const camden = fakeCamden(page(CHALLENGE, { status: 403, headers: { "cf-mitigated": "challenge" } }));

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report, {
    page: { outcome: "challenged", status: 403, detail: "Cloudflare asked for a browser challenge." },
    login: null,
  });
  assertEquals(camden.calls.length, 1);
});

const BLOCKED = `<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head>
<body><h1>Sorry, you have been blocked</h1><span>Error 1020</span></body></html>`;

Deno.test("a blocked court page: refused, with what Cloudflare said, and no login is tried", async () => {
  const camden = fakeCamden(page(BLOCKED, { status: 403 }));

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report, {
    page: { outcome: "refused", status: 403, detail: "Attention Required! | Cloudflare" },
    login: null,
  });
});

Deno.test("a court page without the court's hours: refused, since it isn't the page asked for", async () => {
  const camden = fakeCamden(page("<html><head><title>Maintenance</title></head><body></body></html>"));

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report, {
    page: { outcome: "refused", status: 200, detail: "The page had no court hours: Maintenance" },
    login: null,
  });
});

Deno.test("a login Camden turns down: refused, with Camden's own answer", async () => {
  const camden = fakeCamden(page(), () => Response.json({ isLoggedIn: false, message: "Invalid username or password" }));

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report.login, {
    outcome: "refused",
    status: 200,
    detail: '{"isLoggedIn":false,"message":"Invalid username or password"}',
  });
});

Deno.test("a challenged login: challenged", async () => {
  const camden = fakeCamden(page(), page(CHALLENGE, { status: 403, headers: { "cf-mitigated": "challenge" } }));

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report.login, { outcome: "challenged", status: 403, detail: "Cloudflare asked for a browser challenge." });
});

Deno.test("a login answered with a page instead of JSON: refused, with the page's title", async () => {
  const camden = fakeCamden(page(), page(BLOCKED, { status: 403 }));

  const report = await checkCamdenLogin(OWNER, camden.fetchFn, camden.sleep);

  assertEquals(report.login, { outcome: "refused", status: 403, detail: "Attention Required! | Cloudflare" });
});

Deno.test("no answer: the page's timeout is reported, and the login's", async () => {
  const timeout = () => {
    throw new DOMException("Signal timed out.", "TimeoutError");
  };

  const pageless = fakeCamden(timeout);
  assertEquals(await checkCamdenLogin(OWNER, pageless.fetchFn, pageless.sleep), {
    page: { outcome: "no_answer", detail: "TimeoutError: Signal timed out." },
    login: null,
  });

  const loginless = fakeCamden(page(), timeout);
  const report = await checkCamdenLogin(OWNER, loginless.fetchFn, loginless.sleep);
  assertEquals(report.login, { outcome: "no_answer", detail: "TimeoutError: Signal timed out." });
});
