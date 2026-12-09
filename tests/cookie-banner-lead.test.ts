import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("cookie banner lead migration keeps existing lead sources and notification kinds", () => {
  const sql = readFileSync(new URL("../supabase/migrations/068_cookie_banner_lead.sql", import.meta.url), "utf8");
  assert.match(sql, /source in \('tshirt_20_popup', 'cookie_banner'\)/);
  assert.match(sql, /kind in \('registration','checkout_interest','manifesto','newsletter','paid_subscription','paid_order','cookie_banner'\)/);
});

test("accepting the home banner records the lead and accepts every consent", () => {
  const source = readFileSync(new URL("../src/components/CookieConsent.astro", import.meta.url), "utf8");
  assert.match(source, /\/api\/marketing\/cookie-banner-lead/);
  assert.match(source, /preferences: true, analytics: true, marketing: true/);
  const api = readFileSync(new URL("../src/pages/api/marketing/cookie-banner-lead.ts", import.meta.url), "utf8");
  assert.match(api, /notifyLead\(\{ kind: "cookie_banner", reference: email, email \}\)/);
  assert.match(api, /source: "cookie_banner"/);
});
