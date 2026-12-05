import assert from "node:assert/strict";
import test from "node:test";
import { validCommerceIntent, validMarketingActivity } from "../src/lib/commerce-intent";

const now = Date.now();
const intent = { stream: "b96d58ba-6d3b-4af6-85d8-6c8c963f601e", sequence: 1, at: now };

test("ordered behavior requires a bounded cursor and contains no identity or payment claims", () => {
  assert.ok(validCommerceIntent(intent, now));
  for (const kind of ["cart", "checkout", "cart_cleared"]) {
    assert.ok(validMarketingActivity({ kind, intent }, now));
    assert.equal(validMarketingActivity({ kind }, now), false, "public legacy body cannot use the internal server marker");
    assert.equal(validMarketingActivity({ kind, intent, server: true }, now), false);
    assert.equal(validMarketingActivity({ kind, intent, paid: true }, now), false);
    assert.equal(validMarketingActivity({ kind, intent, email: "synthetic@example.invalid" }, now), false);
  }
  for (const invalid of [{ stream: "invalid" }, { sequence: 0 }, { sequence: 1.5 }, { sequence: 1000001 },
    { at: now - 300001 }, { at: now + 30001 }, { at: Infinity }, { at: "now" }, { email: "synthetic@example.invalid" }]) {
    assert.equal(validCommerceIntent({ ...intent, ...invalid }, now), false);
  }
});

test("observations do not carry or advance the commerce intent cursor", () => {
  for (const kind of ["site", "viewed_product", "cart_observed"]) {
    assert.ok(validMarketingActivity({ kind }, now));
    assert.equal(validMarketingActivity({ kind, intent }, now), false);
  }
});
