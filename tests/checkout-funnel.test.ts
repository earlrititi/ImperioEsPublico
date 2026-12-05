import assert from "node:assert/strict";
import test from "node:test";
import { checkoutFunnelKind } from "../src/lib/checkout-funnel";

const site = "https://imperioes.com";
const shirt = { mode: "payment" as const, livemode: true, success_url: null,
  return_url: `${site}/compra/completada`, metadata: { reservationAttemptId: "synthetic-attempt" } };

test("the sales funnel counts both Elements and hosted shirt Checkout", () => {
  assert.equal(checkoutFunnelKind(shirt, site), "shirts");
  assert.equal(checkoutFunnelKind({ ...shirt, success_url: `${site}/compra/completada`, return_url: null }, `${site}/`), "shirts");
  assert.equal(checkoutFunnelKind({ ...shirt, mode: "subscription", metadata: { termsVersion: "synthetic-terms" } }, site), "subscriptions");
});

test("Test sessions, readiness checks and unrelated payment sessions are excluded", () => {
  assert.equal(checkoutFunnelKind({ ...shirt, livemode: false }, site), null);
  assert.equal(checkoutFunnelKind({ ...shirt, metadata: { ...shirt.metadata, readiness_check: "true" } }, site), null);
  assert.equal(checkoutFunnelKind({ ...shirt, metadata: {} }, site), null);
  assert.equal(checkoutFunnelKind({ ...shirt, mode: "setup" }, site), null);
});

test("sessions for unexpected origins or URLs with credentials are excluded", () => {
  for (const return_url of [null, "invalid", "https://imperioes.com.example.invalid/compra/completada",
    "https://example.invalid/compra/completada", "https://user@imperioes.com/compra/completada",
    "http://imperioes.com/compra/completada"]) {
    assert.equal(checkoutFunnelKind({ ...shirt, return_url }, site), null);
  }
});
