import { assertEquals, assertMatch } from "jsr:@std/assert@1";
import { basketItems, continueForm, decodePayLink, holdCourts, holdMessage } from "./hold.ts";

const BASKET = await Deno.readTextFile(new URL("../../../docs/research/sample_basket.html", import.meta.url));

Deno.test("basketItems reads the court, date, hour and price of each item in the saved basket", () => {
  assertEquals(basketItems(BASKET), [
    { text: "Lincoln's Inn Fields Tennis Court 1 - 10 December 2026 15:00", court: 1, date: "2026-12-10", hour: 15, cost: 14.3 },
  ]);
});

// The saved basket with Court 2 at the same hour added after Court 1, as a two-court
// basket would list it.
const TWO_COURTS = BASKET.replace(/(<div class="basket-item-name">\s*<strong>Lincoln[\s\S]*?<div class="basket-item-cost">[\s\S]*?<\/div>)/,
  (court) => court + court.replace("Tennis Court 1", "Tennis Court 2").replace("£14.30", "£13.70"));

Deno.test("basketItems reads each court of a two-court basket", () => {
  assertEquals(basketItems(TWO_COURTS), [
    { text: "Lincoln's Inn Fields Tennis Court 1 - 10 December 2026 15:00", court: 1, date: "2026-12-10", hour: 15, cost: 14.3 },
    { text: "Lincoln's Inn Fields Tennis Court 2 - 10 December 2026 15:00", court: 2, date: "2026-12-10", hour: 15, cost: 13.7 },
  ]);
});

Deno.test("basketItems marks anything that isn't a court at Lincoln's Inn Fields as unknown", () => {
  const swim = BASKET.replace("<strong>Lincoln's Inn Fields Tennis Court 1</strong> - 10 December 2026 15:00",
    "<strong>Swiss Cottage Swim &amp; Fitness</strong> - 1 month");

  assertEquals(basketItems(swim), [
    { text: "Swiss Cottage Swim & Fitness - 1 month", court: null, date: null, hour: null, cost: 14.3 },
  ]);
});

Deno.test("basketItems is null for a page that isn't the basket", () => {
  assertEquals(basketItems("<html><head><title>Log in - Camden Active</title></head></html>"), null);
});

Deno.test("continueForm posts back every input of the saved basket, with Proceed to payment as the target", () => {
  const form = continueForm(BASKET)!;

  assertEquals(form.action, "https://camdenactive.camden.gov.uk/basket/?r=1&b=1");
  const fields = new URLSearchParams(form.body);
  assertEquals(fields.get("__EVENTTARGET"), "ctl00$PageContent$btnContinue");
  assertEquals(fields.get("__EVENTARGUMENT"), "");
  assertEquals(fields.get("__VIEWSTATE"), "REDACTED");
  assertEquals(fields.get("__VIEWSTATEGENERATOR"), "1253EDFA");
  assertEquals(fields.get("__EVENTVALIDATION"), "REDACTED");
  assertEquals(fields.get("ctl00$PageContent$repBasket$ctl01$ExtraCharges1$fdBasketItemIndex"), "2");
  assertEquals(fields.get("ctl00$PageContent$repBasket$ctl01$AppliedConcesssions1$fdKey"), "");
  assertEquals(fields.get("ctl00$fdSearch"), "");
});

Deno.test("continueForm is null without a Proceed to payment button", () => {
  assertEquals(continueForm(BASKET.replace("ctl00$PageContent$btnContinue", "ctl00$PageContent$btnElse")), null);
});

// A payment link of the shape recorded on 2026-12-08, with made-up values.
const PAY_DATA = {
  returnUrl: "https://camdenactive.camden.gov.uk/payment/callback.aspx?fdPaymentId=5551&fdCourseBookingId=4441",
  cancelUrl: "https://camdenactive.camden.gov.uk/payment/error.aspx?fdPaymentId=5551",
  amount: 1430,
  singleUse: true,
  expiresAt: "2026-12-08T15:30:00.000Z",
};
const payLink = (data: unknown = PAY_DATA, extra = "&fdHeyCentricTransactionCourseBookingId=98765") =>
  `https://pay.camden.heycentric.io/c0ffee-portal?data=${encodeURIComponent(btoa(JSON.stringify(data)))}&signature=abc123${extra}`;

Deno.test("decodePayLink keeps the link and reads the booking number and when the link lapses", () => {
  const link = payLink();

  assertEquals(decodePayLink(link), { payUrl: link, camdenRef: "98765", expiresAt: "2026-12-08T15:30:00.000Z" });
});

Deno.test("decodePayLink finds the booking number in the return address when the link itself lacks it", () => {
  const data = { ...PAY_DATA, returnUrl: `${PAY_DATA.returnUrl}&fdHeyCentricTransactionCourseBookingId=12345` };

  assertEquals(decodePayLink(payLink(data, ""))?.camdenRef, "12345");
});

Deno.test("decodePayLink leaves out what the data doesn't say, but keeps the link", () => {
  const link = payLink({ singleUse: true }, "");

  assertEquals(decodePayLink(link), { payUrl: link, camdenRef: null, expiresAt: null });
  assertEquals(decodePayLink("https://pay.camden.heycentric.io/c0ffee-portal?data=not-base64!&signature=x")?.expiresAt, null);
});

Deno.test("decodePayLink refuses a link that isn't Camden's payment page", () => {
  assertEquals(decodePayLink("https://camdenactive.camden.gov.uk/basket/"), null);
  assertEquals(decodePayLink(payLink().replace("https:", "http:")), null);
  assertEquals(decodePayLink("not a link"), null);
});

// --- the booking run --------------------------------------------------------------

const COURT_PAGE = await Deno.readTextFile(new URL("../../../docs/research/sample_week0_court1.html", import.meta.url));
const OWNER = { username: "owner@example.com", password: "hunter2" };
// The saved basket holds Court 1 at 15:00 on Thu 10 Dec 2026.
const COURT_1 = { court: 1, date: "2026-12-10", hour: 15 };

type Call = { url: string; method: string; headers: Headers; body: string | null; redirect?: RequestRedirect };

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
      redirect: init?.redirect,
    });
    const next = responses.shift();
    if (!next) throw new Error("the run made more requests than expected");
    return next();
  }) as typeof fetch;
  const sleep = (ms: number) => {
    pauses.push(ms);
    return Promise.resolve();
  };
  const asked = () => calls.map((c) => `${c.method} ${new URL(c.url).pathname}${new URL(c.url).search}`);
  return { calls, pauses, fetchFn, sleep, asked };
}

const loggedIn = () => {
  const headers = new Headers();
  headers.append("Set-Cookie", "RTSI=abc; path=/; HttpOnly");
  headers.append("Set-Cookie", ".ASPXAUTH=owner; path=/; HttpOnly");
  return Response.json({ isLoggedIn: true }, { headers });
};
const html = (body: string, init: ResponseInit = {}) => () => new Response(body, { status: 200, ...init });
const redirect = (location: string, cookie?: string) => () => {
  const headers = new Headers({ Location: location });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
};
const BASKET_URL = "https://camdenactive.camden.gov.uk/basket/?r=1&b=1";

// A run in which Camden behaves as recorded: the booking link leads to the basket, which
// holds the court, and "Proceed to payment" leads to the payment page.
const asRecorded = (basket = BASKET, payment = redirect(payLink())) => [
  loggedIn,
  html(COURT_PAGE),
  redirect("/basket/", "__cf_bm=xyz; path=/"),
  redirect("/basket/?r=1&b=1"),
  html(basket),
  payment,
];

Deno.test("a run logs in, opens the court, takes its booking link to the basket and proceeds to payment", async () => {
  const camden = fakeCamden(...asRecorded());

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result, {
    ok: true, payUrl: payLink(), camdenRef: "98765", expiresAt: "2026-12-08T15:30:00.000Z", amount: 14.3,
    slots: [COURT_1], missing: [],
  });
  assertEquals(camden.asked(), [
    "POST /api/security/login/",
    "GET /courses/detail/171/lincoln-s-inn-fields-tennis-court-1/",
    "GET /courses/book.aspx?fdCourseEventId=192&fdDate=10%2F12%2F2026&fdTime=15",
    "GET /basket/",
    "GET /basket/?r=1&b=1",
    "POST /basket/?r=1&b=1",
  ]);
  assertEquals(JSON.parse(camden.calls[0].body!), { userName: "owner@example.com", password: "hunter2" });
  // Every request after the login carries the cookies set so far, as a browser's would.
  assertEquals(camden.calls[1].headers.get("Cookie"), "RTSI=abc; .ASPXAUTH=owner");
  assertEquals(camden.calls[5].headers.get("Cookie"), "RTSI=abc; .ASPXAUTH=owner; __cf_bm=xyz");
  assertEquals(new URLSearchParams(camden.calls[5].body!).get("__EVENTTARGET"), "ctl00$PageContent$btnContinue");
  assertEquals(camden.calls[5].headers.get("Content-Type"), "application/x-www-form-urlencoded");
  // The payment redirect is read, never followed.
  assertEquals(camden.calls[5].redirect, "manual");
  // Pages are 2 seconds apart; redirects are followed at once.
  assertEquals(camden.pauses, [2000, 2000, 2000]);
});

const COURT_2 = { court: 2, date: "2026-12-10", hour: 15 };

Deno.test("a run for two courts puts both in the same basket, 2 seconds apart, and proceeds to one payment for the total", async () => {
  const camden = fakeCamden(
    loggedIn,
    html(COURT_PAGE),
    redirect("/basket/"),
    redirect("/basket/?r=1&b=1"),
    html(BASKET),
    html(COURT_PAGE),
    redirect("/basket/"),
    redirect("/basket/?r=1&b=1"),
    html(TWO_COURTS),
    redirect(payLink()),
  );

  const result = await holdCourts(OWNER, [COURT_2, COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result, {
    ok: true, payUrl: payLink(), camdenRef: "98765", expiresAt: "2026-12-08T15:30:00.000Z", amount: 28,
    slots: [COURT_1, COURT_2], missing: [],
  });
  assertEquals(camden.asked(), [
    "POST /api/security/login/",
    "GET /courses/detail/171/lincoln-s-inn-fields-tennis-court-1/",
    "GET /courses/book.aspx?fdCourseEventId=192&fdDate=10%2F12%2F2026&fdTime=15",
    "GET /basket/",
    "GET /basket/?r=1&b=1",
    "GET /courses/detail/176/lincoln-s-inn-fields-tennis-court-2/",
    "GET /courses/book.aspx?fdCourseEventId=199&fdDate=10%2F12%2F2026&fdTime=15",
    "GET /basket/",
    "GET /basket/?r=1&b=1",
    "POST /basket/?r=1&b=1",
  ]);
  assertEquals(camden.pauses, [2000, 2000, 2000, 2000, 2000]);
});

Deno.test("a ticked court that has gone is left out: the run holds the rest and names the missing one", async () => {
  const camden = fakeCamden(
    loggedIn,
    html(COURT_PAGE),
    redirect("/basket/"),
    redirect("/basket/?r=1&b=1"),
    html(BASKET),
    html(COURT_PAGE),
    // Camden sends a booking link for a court that has gone back to the court page.
    redirect("/courses/detail/176/lincoln-s-inn-fields-tennis-court-2/"),
    html(COURT_PAGE),
    redirect("/basket/?r=1&b=1"),
    html(BASKET),
    redirect(payLink()),
  );

  const result = await holdCourts(OWNER, [COURT_1, COURT_2], camden.fetchFn, camden.sleep);

  assertEquals(result, {
    ok: true, payUrl: payLink(), camdenRef: "98765", expiresAt: "2026-12-08T15:30:00.000Z", amount: 14.3,
    slots: [COURT_1], missing: [COURT_2],
  });
  assertEquals(camden.asked().at(-1), "POST /basket/?r=1&b=1");
});

Deno.test("a basket holding anything the run didn't put there stops the run before payment", async () => {
  const extra = BASKET.replace(/<div class="basket-item-name">\s*<strong>Lincoln/, (court) =>
    '<div class="basket-item-name"><strong>Swiss Cottage Swim</strong> - 1 month</div>' +
    `<div class="basket-item-cost">£30.00</div>${court}`);
  assertEquals(basketItems(extra)?.length, 2);
  const camden = fakeCamden(...asRecorded(extra).slice(0, 5));

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result.ok, false);
  assertMatch((result as { message: string }).message, /Swiss Cottage Swim - 1 month/);
  assertMatch((result as { message: string }).message, /Nothing was paid for or removed/);
  assertEquals(camden.asked().at(-1), "GET /basket/?r=1&b=1");
});

Deno.test("a court that didn't reach the basket stops the run before payment", async () => {
  const empty = BASKET.replace(/<div class="basket-item-name">\s*<strong>Lincoln[\s\S]*?<\/div>\s*<div class="basket-item-cost">[\s\S]*?<\/div>/, "");
  const camden = fakeCamden(
    loggedIn,
    html(COURT_PAGE),
    redirect("/courses/detail/171/lincoln-s-inn-fields-tennis-court-1/"),
    html(COURT_PAGE),
    redirect("/basket/?r=1&b=1"),
    html(empty),
  );

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result, { ok: false, message: "Camden Active didn't put Court 1 at 15:00 on Thu 10 Dec in your basket. It may have gone." });
  assertEquals(camden.asked().at(-1), "GET /basket/?r=1&b=1");
});

Deno.test("a refused login stops the run at once", async () => {
  const camden = fakeCamden(() => Response.json({ isLoggedIn: false, message: "Invalid username or password" }));

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result.ok, false);
  assertMatch((result as { message: string }).message, /^Camden Active refused the login/);
  assertEquals(camden.calls.length, 1);
});

Deno.test("a Cloudflare challenge stops the run and says so", async () => {
  const camden = fakeCamden(loggedIn, html("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } }));

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result, { ok: false, message: "Camden Active asked for a browser check (Cloudflare), so the system stopped. Book by hand on Camden Active." });
});

Deno.test("a court page without court hours stops the run before the booking link", async () => {
  const camden = fakeCamden(loggedIn, html("<title>Sorry - Camden Active</title>"));

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result.ok, false);
  assertMatch((result as { message: string }).message, /Court 1's page wasn't what the system expects \(Sorry - Camden Active\)/);
  assertEquals(camden.calls.length, 2);
});

Deno.test("a basket page that isn't one stops the run, saying the court may be in the basket", async () => {
  const camden = fakeCamden(...asRecorded("<title>Log in - Camden Active</title>").slice(0, 5));

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result.ok, false);
  assertMatch((result as { message: string }).message, /The basket page wasn't what the system expects \(Log in - Camden Active\)/);
  assertMatch((result as { message: string }).message, /Court 1 at 15:00 on Thu 10 Dec may be in your Camden basket/);
});

Deno.test("Proceed to payment leading anywhere but the payment page stops the run", async () => {
  const camden = fakeCamden(...asRecorded(BASKET, redirect("/basket/?error=1")));

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result.ok, false);
  assertMatch((result as { message: string }).message, /didn't lead to the payment page/);
  assertMatch((result as { message: string }).message, /may be in your Camden basket/);
  assertEquals(camden.calls.length, 6);
});

Deno.test("Camden not answering stops the run and says where it got to", async () => {
  const camden = fakeCamden(loggedIn, html(COURT_PAGE), () => {
    throw new DOMException("Signal timed out.", "TimeoutError");
  });

  const result = await holdCourts(OWNER, [COURT_1], camden.fetchFn, camden.sleep);

  assertEquals(result.ok, false);
  assertMatch((result as { message: string }).message, /^Camden Active didn't answer \(TimeoutError/);
  assertMatch((result as { message: string }).message, /may be in your Camden basket/);
});

Deno.test("the owner's Telegram message names the court, when the link lapses in London, and links to payment", () => {
  const link = "https://pay.camden.heycentric.io/p?data=e30&signature=a<b";

  assertEquals(
    holdMessage({ payUrl: link, expiresAt: "2026-12-08T15:30:00.000Z", slots: [COURT_1], missing: [] }),
    "Court 1 at 15:00 on Thu 10 Dec is held for you until 15:30. Pay on Camden Active: " +
      '<a href="https://pay.camden.heycentric.io/p?data=e30&amp;signature=a&lt;b">payment page</a>',
  );
  assertEquals(
    holdMessage({ payUrl: link, expiresAt: null, slots: [COURT_1], missing: [{ court: 2, date: "2026-12-10", hour: 15 }] }),
    "Court 1 at 15:00 on Thu 10 Dec is held for you. Court 2 at 15:00 on Thu 10 Dec didn't make it to the basket. " +
      'Pay on Camden Active: <a href="https://pay.camden.heycentric.io/p?data=e30&amp;signature=a&lt;b">payment page</a>',
  );
});
