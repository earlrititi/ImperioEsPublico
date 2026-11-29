import assert from "node:assert/strict";
import { Socket } from "node:net";
Socket.prototype.connect = () => { throw Error("Real network disabled in archive endpoint fixtures"); };
const secret = "synthetic-copy-worker-secret-at-least-32-characters";
Object.assign(process.env, {
  PUBLIC_SITE_URL: "https://imperioes.com", PUBLIC_SUPABASE_URL: "https://fixture.supabase.co",
  PUBLIC_SUPABASE_ANON_KEY: "fixture-anon", SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
  COMMERCE_JOB_SECRET: secret, RESEND_API_KEY: "fixture-resend",
});
let enabled = false, databaseReads = 0, providerReads = 0, claims = 0;
globalThis.fetch = async (input, init) => {
  const request = input instanceof Request ? input : new Request(input, init), url = new URL(request.url);
  if (url.origin === "https://api.resend.com") {
    providerReads++;
    assert.equal(request.method, "GET");
    assert.ok(["/emails", "/emails/receiving"].includes(url.pathname));
    assert.equal(request.headers.get("authorization"), "Bearer fixture-resend");
    return Response.json({ data: [], has_more: false });
  }
  assert.equal(url.origin, "https://fixture.supabase.co");
  if (url.pathname === "/rest/v1/resend_ionos_sync_runtime") {
    databaseReads++;
    assert.equal(request.method, "GET");
    return Response.json({ enabled, sent_cursor: null, received_cursor: null });
  }
  assert.equal(request.method, "POST");
  const body = await request.json();
  if (url.pathname === "/rest/v1/rpc/read_corporate_mailbox_secret") return Response.json("fixture-password");
  if (url.pathname === "/rest/v1/rpc/commit_resend_ionos_discovery") {
    assert.ok(["sent", "received"].includes(body.p_direction));
    assert.deepEqual(body.p_ids, []);
    assert.equal(body.p_next_cursor, null);
    return Response.json(true);
  }
  if (url.pathname === "/rest/v1/rpc/claim_resend_ionos_copy") { claims++; return Response.json([]); }
  throw Error(`Unpermitted fixture operation ${request.method} ${url.pathname}`);
};
const { default: app } = await import("../.vercel/output/functions/_render.func/dist/server/entry.mjs");
const post = value => app.fetch(new Request("https://imperioes.com/api/resend-ionos-maintenance", {
  method: "POST", headers: value ? { authorization: `Bearer ${value}` } : {},
}));
assert.equal((await post()).status, 403);
assert.equal((await post("wrong-secret")).status, 403);
assert.equal(databaseReads, 0);
let response = await post(secret);
assert.equal(response.status, 200);
assert.match(response.headers.get("cache-control"), /no-store/);
assert.equal((await response.json()).enabled, false);
assert.equal(providerReads + claims, 0);
enabled = true;
response = await post(secret);
assert.equal(response.status, 200);
const body = await response.json();
assert.equal(body.enabled, true);
assert.equal(body.copied, 0);
assert.equal(providerReads, 2);
assert.equal(claims, 1);
assert.doesNotMatch(JSON.stringify(body), /fixture-|password|Bearer|resend.com/);
console.log("Resend/IONOS compiled endpoint: secret-gated, disabled by default, GET-only provider discovery, service-only copy queue, private response, no commerce dispatch or recipient sends. Synthetic services only.");
