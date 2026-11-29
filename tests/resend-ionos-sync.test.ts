import assert from "node:assert/strict";
import test from "node:test";
import { createResendIonosSync, type ArchiveJob, type ResendIonosStore } from "../src/lib/resend-ionos-sync";

const id = "00000000-0000-4000-8000-000000000001";
const older = "00000000-0000-4000-8000-000000000002";
const claim = "00000000-0000-4000-8000-000000000003";
const job: ArchiveJob = { id, claim_id: claim, provider_id: id, direction: "sent" };
const message = { raw: Buffer.from("Message-ID: <original@example.invalid>\r\n\r\nprivate body"), messageId: "<original@example.invalid>", date: new Date("2026-11-28T16:42:41Z"), attachmentsCount: 0 };
const receipt = { folder: "Elementos enviados", uid: 37, uidValidity: "123", duplicate: false };

function fixture(enabled = true) {
  const commits: unknown[] = [], completions: unknown[] = [], failures: unknown[] = [], requests: URL[] = [];
  const jobs = [structuredClone(job)];
  const runtime = { enabled, sent_cursor: null as string | null, received_cursor: null as string | null };
  let copied = 0;
  const store: ResendIonosStore = {
    runtime: async () => runtime,
    password: async () => "fixture-password",
    discovery: async (...args) => { commits.push(args); return true; },
    claim: async () => jobs.shift() ?? null,
    complete: async (...args) => { completions.push(args); return true; },
    fail: async (...args) => { failures.push(args); return true; },
  };
  const dependencies = {
    store, apiKey: () => "fixture-key", pause: async () => {},
    fetch: (async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      requests.push(url);
      assert.equal(request.method, "GET");
      assert.equal(url.origin, "https://api.resend.com");
      assert.equal(request.headers.get("authorization"), "Bearer fixture-key");
      return Response.json({ data: [], has_more: false });
    }) as typeof fetch,
    message: async () => message,
    archive: async (input: Parameters<typeof import("../src/lib/resend-ionos-imap").archiveResendMessage>[0]) => {
      copied++;
      assert.equal(input.password, "fixture-password");
      assert.equal(input.raw, message.raw);
      assert.equal(input.messageId, message.messageId);
      assert.equal(input.date, message.date);
      return receipt;
    },
  };
  return { dependencies, store, runtime, jobs, commits, completions, failures, requests, get copied() { return copied; } };
}

test("disabled archive performs no provider requests, password reads, claims or mailbox writes", async () => {
  const f = fixture(false);
  f.store.password = async () => { throw Error("must not read a secret"); };
  const result = await createResendIonosSync(f.dependencies)();
  assert.equal(result.enabled, false);
  assert.equal(f.requests.length + f.commits.length + f.completions.length + f.failures.length + f.copied, 0);
});

test("sent and received discovery uses GET only; copied requires an IMAP receipt and unchanged original metadata", async () => {
  const f = fixture();
  const result = await createResendIonosSync(f.dependencies)();
  assert.deepEqual(f.requests.map(url => url.pathname), ["/emails", "/emails/receiving"]);
  assert.equal(result.copied, 1);
  assert.equal(f.copied, 1);
  assert.equal(f.completions.length, 1);
  assert.equal(f.failures.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /fixture-password|fixture-key|private body|original@/);
});

test("new mail is discovered while an older historical page continues, without skipping its cursor", async () => {
  const f = fixture();
  f.runtime.sent_cursor = older;
  f.dependencies.fetch = (async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    f.requests.push(url);
    return Response.json(url.pathname === "/emails/receiving" ? { data: [], has_more: false }
      : { data: [{ id }], has_more: !url.searchParams.has("after") });
  }) as typeof fetch;
  await createResendIonosSync(f.dependencies)();
  assert.deepEqual(f.commits.slice(0, 2), [["sent", older, [id], older], ["sent", older, [id], null]]);
  assert.equal(f.requests[1].searchParams.get("after"), older);
});

test("Resend UUIDv7 IDs are valid for discovery, historical cursors and copy claims", async () => {
  const f = fixture();
  const providerId = "01a22309-928d-75f4-a26c-8f7c848f06a0";
  f.runtime.sent_cursor = providerId;
  f.jobs[0] = { ...job, provider_id: providerId };
  f.dependencies.fetch = (async input => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return Response.json({ data: url.pathname === "/emails" ? [{ id: providerId }] : [], has_more: false });
  }) as typeof fetch;
  const result = await createResendIonosSync(f.dependencies)();
  assert.equal(result.copied, 1);
  assert.deepEqual(result.discoveryErrors, []);
  assert.equal(f.completions.length, 1);
});

test("expired discovery cursor resets safely and never treats a missing page as copied mail", async () => {
  const f = fixture();
  f.jobs.length = 0;
  f.runtime.sent_cursor = older;
  f.dependencies.fetch = (async input => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.searchParams.has("after") ? new Response("", { status: 404 }) : Response.json({ data: [], has_more: false });
  }) as typeof fetch;
  const result = await createResendIonosSync(f.dependencies)();
  assert.deepEqual(f.commits[1], ["sent", older, [], null]);
  assert.equal(result.copied, 0);
});

test("an existing mailbox message records a duplicate receipt without another recipient send", async () => {
  const f = fixture();
  f.dependencies.archive = async () => ({ ...receipt, duplicate: true });
  const result = await createResendIonosSync(f.dependencies)({ discover: false });
  assert.equal(result.copied, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(f.requests.length, 0);
});

test("unavailable and canceled provider messages remain distinct from completed copies", async () => {
  for (const [code, terminal] of [["RESEND_MESSAGE_UNAVAILABLE", "unavailable"], ["RESEND_MESSAGE_CANCELLED", "skipped"]] as const) {
    const f = fixture();
    f.dependencies.message = async () => { throw Error(code); };
    const result = await createResendIonosSync(f.dependencies)({ discover: false });
    assert.equal(result[terminal], 1);
    assert.equal(result.copied, 0);
    assert.equal(f.copied + f.completions.length, 0);
    assert.deepEqual(f.failures[0], [job, code, terminal]);
  }
});

test("transient failures are retried without exposing provider responses or claiming a completed copy", async () => {
  const f = fixture();
  f.dependencies.archive = async () => { throw Error("private token=secret provider details"); };
  const result = await createResendIonosSync(f.dependencies)({ discover: false });
  assert.equal(result.failed, 1);
  assert.equal(result.copied, 0);
  assert.deepEqual(f.failures, [[job, "IONOS_ARCHIVE_COPY_FAILED", null]]);
  assert.doesNotMatch(JSON.stringify(result), /private|secret|token/);
});

test("unverified mailbox evidence and lost database claims cannot mark a job copied", async () => {
  const f = fixture();
  f.dependencies.archive = async () => ({ ...receipt, uid: 0 });
  const result = await createResendIonosSync(f.dependencies)({ discover: false });
  assert.equal(result.failed, 1);
  assert.equal(f.completions.length, 0);
  for (const uidValidity of ["0", "4294967296", "123private"]) {
    const invalid = fixture();
    invalid.dependencies.archive = async () => ({ ...receipt, uidValidity });
    assert.equal((await createResendIonosSync(invalid.dependencies)({ discover: false })).copied, 0);
    assert.equal(invalid.completions.length, 0);
  }
  const g = fixture();
  g.store.complete = async () => false;
  g.store.fail = async () => false;
  await assert.rejects(createResendIonosSync(g.dependencies)({ discover: false }), /IONOS_ARCHIVE_CLAIM_LOST/);
});

test("worker validates provider IDs and stops claiming mail when the request budget is exhausted", async () => {
  const f = fixture();
  f.jobs[0] = { ...job, provider_id: "untrusted/header\r\n" };
  await assert.rejects(createResendIonosSync(f.dependencies)({ discover: false }), /IONOS_ARCHIVE_INVALID_CLAIM/);
  const g = fixture();
  let time = 0;
  const run = createResendIonosSync({ ...g.dependencies, now: () => { time += 16000; return time; } });
  const result = await run({ discover: false, budgetMs: 16000 });
  assert.equal(result.copied, 0);
  assert.equal(g.jobs.length, 1);
  await assert.rejects(run({ limit: 101 }), /IONOS_ARCHIVE_INVALID_OPTIONS/);
});
