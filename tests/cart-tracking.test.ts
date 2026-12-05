import assert from "node:assert/strict";
import test from "node:test";
import { LEGAL_DOCUMENT_VERSIONS } from "../src/config/legal";
import { canTrackCommercePage, canTrackGooglePage, trackAutomationActivity, trackGoogleCommerce } from "../src/lib/google-analytics";
import { clearFunnel, resumeFunnel } from "../src/lib/funnel-client";
import { currentCartFunnel, trackCartCheckoutStep, trackCartObserved } from "../src/lib/cart-funnel";
import { clearCommerceIntent, validCommerceIntent } from "../src/lib/commerce-intent";

const items = [{ size: "M" as const, quantity: 1 }];

async function browser(run: (fixture: ReturnType<typeof setup>) => Promise<void>) {
  const keys = ["window", "document", "location", "sessionStorage", "fetch"] as const;
  const saved = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const fixture = setup();
  clearCommerceIntent();
  try { await run(fixture); }
  finally { clearCommerceIntent(); for (const [key, value] of saved) { if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); } }
}

function setup() {
  let consent = true;
  let failures = 0;
  let held: { path: string; used: boolean; release: () => void; promise: Promise<void> } | undefined;
  const storage = new Map<string, string>();
  const location = new URL("https://imperioes.com/tienda");
  const requests: { path: string; body: any }[] = [];
  const localStorage = { getItem: () => consent ? JSON.stringify({ version: LEGAL_DOCUMENT_VERSIONS.cookies,
    preferences: false, analytics: true, marketing: false, updatedAt: new Date().toISOString() }) : null };
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: { location, localStorage } },
    document: { configurable: true, value: { cookie: "", documentElement: { hasAttribute: () => false } } },
    location: { configurable: true, value: location },
    sessionStorage: { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) } },
    fetch: { configurable: true, value: async (path: string, options: RequestInit) => {
      requests.push({ path, body: JSON.parse(String(options.body)) });
      if (held?.path === path && !held.used) { held.used = true; await held.promise; }
      if (failures > 0) { failures--; return new Response(null, { status: 503 }); }
      return new Response(null, { status: 204 });
    } },
  });
  return { requests, storage, location, consent: (value: boolean) => { consent = value; }, fail: (count: number) => { failures = count; },
    hold: (path: string) => { let release = () => {}; const promise = new Promise<void>(resolve => { release = resolve; }); held = { path, promise, release, used: false }; return release; } };
}

test("first-party cart and checkout capture work without Google, contain no contact data and deduplicate in flight", async () => {
  await browser(async f => {
    assert.equal(trackGoogleCommerce("add_to_cart", items), true);
    await trackAutomationActivity("cart");
    await trackCartObserved(true);
    const intents = f.requests.filter(r => r.path === "/api/marketing/activity").map(r => r.body);
    assert.deepEqual(intents.map(body => body.kind), ["cart"]);
    assert.ok(validCommerceIntent(intents[0].intent));
    assert.deepEqual(Object.keys(intents[0]).sort(), ["intent", "kind"]);
    assert.deepEqual(f.requests.filter(r => r.path === "/api/funnel").flatMap(r => r.body.steps), [0, 1]);
    const id = currentCartFunnel()!.id;
    f.location.pathname = "/carrito";
    assert.equal(trackGoogleCommerce("begin_checkout", items), true);
    await trackAutomationActivity("checkout");
    await trackCartCheckoutStep(2);
    const funnel = f.requests.filter(r => r.path === "/api/funnel");
    assert.deepEqual(funnel.flatMap(r => r.body.steps), [0, 1, 2]);
    assert.ok(funnel.every(r => r.body.id === id));
    assert.ok(funnel.every(r => Object.keys(r.body).sort().join() === "flow,id,page,steps"));
    assert.doesNotMatch(JSON.stringify(f.requests), /email|customer|token|address|reservation|quantity|size|unitPrice/);
  });
});

test("anonymous cart observation does not need identity, and reload uses a non-reanchoring signal", async () => {
  await browser(async f => {
    f.location.pathname = "/carrito";
    assert.equal(trackGoogleCommerce("view_cart", items), true);
    await trackAutomationActivity("cart_observed");
    await trackCartObserved(true);
    assert.deepEqual(f.requests.filter(r => r.path === "/api/marketing/activity").map(r => r.body), [{ kind: "cart_observed" }]);
    assert.deepEqual(f.requests.filter(r => r.path === "/api/funnel").flatMap(r => r.body.steps), [0, 1]);
  });
});

test("no analytics consent means no activity requests or cart flow storage; withdrawal clears the cohort", async () => {
  await browser(async f => {
    f.consent(false);
    assert.equal(trackGoogleCommerce("add_to_cart", items), false);
    await trackCartObserved(true);
    await trackAutomationActivity("checkout");
    assert.equal(f.requests.length, 0);
    assert.equal(f.storage.size, 0);
    f.consent(true); await trackCartObserved(true);
    assert.ok(currentCartFunnel());
    f.consent(false); clearFunnel();
    assert.equal(f.storage.has("imperio-funnel-cart"), false);
    assert.equal(currentCartFunnel(), null);
  });
});

test("a transient capture failure reuses its cursor and cart transitions start without a queue", async () => {
  await browser(async f => {
    f.fail(1);
    await trackAutomationActivity("cart");
    assert.deepEqual(f.requests.map(r => r.body.kind), ["cart", "cart"]);
    assert.deepEqual(f.requests[0].body.intent, f.requests[1].body.intent);
    f.requests.length = 0;
    const before = trackAutomationActivity("cart");
    const clear = trackAutomationActivity("cart_cleared");
    const after = trackAutomationActivity("cart");
    await Promise.all([before, clear, after]);
    assert.deepEqual(f.requests.map(r => r.body.kind), ["cart", "cart_cleared", "cart"]);
    assert.ok(f.requests.every(r => r.body.intent.stream === f.requests[0].body.intent.stream));
    assert.deepEqual(f.requests.map(r => r.body.intent.sequence), [2, 3, 4]);
  });
});

test("late clear and late checkout carry logical order independently of arrival order", async () => {
  await browser(async f => {
    const release = f.hold("/api/marketing/activity");
    const cart = trackAutomationActivity("cart");
    const clear = trackAutomationActivity("cart_cleared");
    const again = trackAutomationActivity("cart");
    const checkout = trackAutomationActivity("checkout");
    assert.deepEqual(f.requests.map(r => r.body.kind), ["cart", "cart_cleared", "cart", "checkout"]);
    assert.deepEqual(f.requests.map(r => r.body.intent.sequence), [1, 2, 3, 4]);
    await Promise.all([clear, again, checkout]);
    release(); await cart;
    const olderCheckout = trackAutomationActivity("checkout");
    const newerClear = trackAutomationActivity("cart_cleared");
    await Promise.all([olderCheckout, newerClear]);
    assert.deepEqual(f.requests.slice(-2).map(r => [r.body.kind, r.body.intent.sequence]), [["checkout", 5], ["cart_cleared", 6]]);
  });
});

test("checkout stages never manufacture cart intent and keep private URLs out of analytics", async () => {
  await browser(async f => {
    f.location.pathname = "/reservas";
    f.location.search = "?size=M&quantity=1";
    assert.equal(trackGoogleCommerce("begin_checkout", items), true);
    await trackAutomationActivity("checkout");
    await trackCartCheckoutStep(3);
    assert.equal(f.storage.has("imperio-funnel-cart"), false);
    f.location.pathname = "/carrito"; f.location.search = "";
    await trackCartObserved(true); await trackCartCheckoutStep(2);
    f.location.pathname = "/reservas";
    await trackCartCheckoutStep(3); await trackCartCheckoutStep(4);
    f.location.pathname = "/compra/completada";
    await trackCartCheckoutStep(5);
    assert.deepEqual(f.requests.filter(r => r.path === "/api/funnel").flatMap(r => r.body.steps), [0, 1, 2, 3, 4, 5]);
    assert.ok(f.requests.every(r => r.body.page === undefined || !/[?#]|completada/.test(r.body.page)));
  });
});

test("navigation starts checkout and batched intent immediately despite an older slow request", async () => {
  await browser(async f => {
    const releaseFunnel = f.hold("/api/funnel");
    const first = trackCartObserved(true);
    f.location.pathname = "/carrito";
    const next = trackCartCheckoutStep(2);
    const batches = f.requests.filter(r => r.path === "/api/funnel");
    assert.equal(batches.length, 2, "checkout fetch started before the first request completed");
    assert.deepEqual(batches[1].body.steps, [0, 1, 2]);
    releaseFunnel(); await Promise.all([first, next]);
    assert.deepEqual(JSON.parse(f.storage.get("imperio-funnel-cart")!).pending, []);
    f.requests.length = 0;
    const releaseActivity = f.hold("/api/marketing/activity");
    const cart = trackAutomationActivity("cart");
    const checkout = trackAutomationActivity("checkout");
    assert.deepEqual(f.requests.map(r => r.body.kind), ["cart", "checkout"]);
    await checkout; releaseActivity(); await cart;
  });
});

test("a failed batch stays pending across navigation and is replayed without inventing steps", async () => {
  await browser(async f => {
    f.fail(1); await trackCartObserved(true);
    assert.deepEqual(JSON.parse(f.storage.get("imperio-funnel-cart")!).pending, [0, 1]);
    f.location.pathname = "/reservas";
    await resumeFunnel("cart");
    assert.deepEqual(f.requests.map(r => r.body.steps), [[0, 1], [0, 1]]);
    assert.deepEqual(JSON.parse(f.storage.get("imperio-funnel-cart")!).pending, []);
    assert.deepEqual(JSON.parse(f.storage.get("imperio-funnel-cart")!).steps, [0, 1]);
  });
});

test("regular quantity URLs are measurable while private and malformed URLs stay excluded", () => {
  for (const url of ["https://imperioes.com/reservas?size=M&quantity=1", "https://imperioes.com/reservas?cart=1"]) {
    assert.equal(canTrackGooglePage(url), true);
    assert.equal(canTrackCommercePage(url), true);
  }
  assert.equal(canTrackCommercePage("http://127.0.0.1:4321/reservas?size=M&quantity=1"), true);
  assert.equal(canTrackCommercePage("https://preview.vercel.app/checkout/camiseta-imperial"), true);
  assert.equal(canTrackGooglePage("https://imperioes.com/checkout/camiseta-imperial"), false);
  for (const suffix of ["?email=someone@example.invalid", "?quantity=0", "?quantity=-1", "?quantity=1.5", "?quantity=secret", "#secret.token"]) {
    assert.equal(canTrackCommercePage(`https://imperioes.com/reservas${suffix}`), false);
  }
});
