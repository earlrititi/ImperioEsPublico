import assert from "node:assert/strict";
import test from "node:test";
import {
  archiveResendMessage, resendArchiveImapOptions,
  type ResendArchiveInput, type ResendArchiveImapClient,
} from "../src/lib/resend-ionos-imap";

const id = "00000000-0000-4000-8000-000000000001";
const messageId = "<original-message@example.invalid>";
const raw = Buffer.from(`From: Sender <sender@example.invalid>\r\nTo: contacto@imperioes.com\r\nMessage-ID: ${messageId}\r\nSubject: Original\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=fixture\r\n\r\n--fixture\r\nContent-Type: text/plain\r\n\r\nOriginal content\r\n--fixture\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\nAQIDBA==\r\n--fixture--\r\n`);
function input(patch: Partial<ResendArchiveInput> = {}): ResendArchiveInput {
  return { password: "fixture-private-password", direction: "sent", providerId: id, raw,
    messageId, date: new Date("2026-11-28T16:42:41Z"), ...patch };
}
type Saved = { folder: string; raw: Buffer; flags: string[]; date: Date };
function fixture() {
  const messages = new Map<number, Saved>();
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let folders = [
    { path: "INBOX", specialUse: "\\Inbox", flags: new Set<string>() },
    { path: "INBOX.Enviados", specialUse: "\\Sent", flags: new Set<string>() },
  ];
  let selected = "", locked = false, failAfterAppend = false, hideAppended = false, validity = 123n;
  let afterAppend: (() => void) | undefined;
  const factory = (options: ReturnType<typeof resendArchiveImapOptions>) => {
    assert.deepEqual(options, { host: "imap.ionos.es", port: 993, secure: true,
      auth: { user: "contacto@imperioes.com", pass: "fixture-private-password" },
      logger: false, disableAutoIdle: true, connectionTimeout: 10000,
      greetingTimeout: 10000, socketTimeout: 15000, tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" } });
    const client: any = {
      mailbox: false,
      on: (event: string) => { assert.equal(event, "error"); return client; },
      connect: async () => { calls.push({ method: "connect", args: [] }); },
      list: async () => folders,
      getMailboxLock: async (folder: string, options: unknown) => {
        calls.push({ method: "lock", args: [folder, options] });
        assert.equal(locked, false); locked = true; selected = folder;
        client.mailbox = { uidValidity: validity, readOnly: false };
        return { release: () => { locked = false; calls.push({ method: "release", args: [] }); } };
      },
      search: async (query: { header: Record<string, string> }, options: unknown) => {
        assert.equal(locked, true); assert.deepEqual(options, { uid: true });
        calls.push({ method: "search", args: [query] });
        const [name, value] = Object.entries(query.header)[0];
        return [...messages.entries()].flatMap(([uid, saved]) => {
          const header = saved.raw.toString().split("\r\n\r\n")[0];
          const matches = header.split("\r\n").some(line => line.toLowerCase().startsWith(name.toLowerCase() + ":") && line.includes(value));
          return saved.folder === selected && matches && !hideAppended ? [uid] : [];
        });
      },
      fetchOne: async (uid: string, query: unknown, options: unknown) => {
        assert.equal(locked, true); assert.deepEqual(options, { uid: true });
        assert.deepEqual(Object.keys(query as object).sort(), ["headers", "uid"]);
        calls.push({ method: "fetch-headers", args: [uid, query] });
        const saved = messages.get(Number(uid));
        return saved ? { uid: Number(uid), headers: Buffer.from(saved.raw.toString().split("\r\n\r\n")[0]) } : false;
      },
      append: async (folder: string, source: Buffer, flags: string[], date: Date) => {
        assert.equal(locked, true); assert.equal(folder, selected);
        calls.push({ method: "append", args: [folder, flags, date] });
        const uid = 50 + messages.size;
        messages.set(uid, { folder, raw: source, flags, date });
        afterAppend?.();
        if (failAfterAppend) { failAfterAppend = false; throw Error("Socket error fixture-private-password"); }
        return { uid, uidValidity: validity };
      },
      logout: async () => { calls.push({ method: "logout", args: [] }); },
      close: () => { calls.push({ method: "close", args: [] }); },
    };
    return client as ResendArchiveImapClient;
  };
  return { factory, messages, calls, get locked() { return locked; },
    setFolders: (value: typeof folders) => { folders = value; },
    failAfterAppend: () => { failAfterAppend = true; }, hideAppended: () => { hideAppended = true; },
    afterAppend: (callback: () => void) => { afterAppend = callback; },
    invalidValidity: () => { validity = 0n; } };
}

test("copies sent MIME to the discovered sent folder, preserving bytes, attachments, date and sender", async () => {
  const f = fixture();
  const result = await archiveResendMessage(input(), { clientFactory: f.factory });
  assert.deepEqual(result, { folder: "INBOX.Enviados", uid: 50, uidValidity: "123", duplicate: false });
  const saved = f.messages.get(50)!;
  assert.deepEqual(saved.raw, Buffer.concat([Buffer.from(`X-Imperio-Resend-ID: sent:${id}\r\n`), raw]));
  assert.deepEqual(saved.flags, ["\\Seen"]);
  assert.equal(saved.date.toISOString(), input().date.toISOString());
  assert.deepEqual(f.calls.find(call => call.method === "lock")?.args, ["INBOX.Enviados", { readOnly: false, acquireTimeout: 10000 }]);
  assert.equal(f.calls.filter(call => call.method === "append").length, 1);
  assert.equal(f.calls.at(-1)?.method, "logout"); assert.equal(f.locked, false);
});

test("copies received mail to INBOX unread and repeated jobs do not append twice", async () => {
  const f = fixture(), mail = input({ direction: "received" });
  const first = await archiveResendMessage(mail, { clientFactory: f.factory });
  const next = await archiveResendMessage(mail, { clientFactory: f.factory });
  assert.equal(first.folder, "INBOX"); assert.deepEqual(f.messages.get(50)?.flags, []);
  assert.equal(next.duplicate, true); assert.equal(next.uid, first.uid);
  assert.equal(f.calls.filter(call => call.method === "append").length, 1);
});

test("an original already delivered natively to IONOS is matched by exact Message-ID without marking it read", async () => {
  const f = fixture();
  const existing = { folder: "INBOX", raw, flags: [], date: input().date };
  f.messages.set(7, existing);
  const result = await archiveResendMessage(input({ direction: "received" }), { clientFactory: f.factory });
  assert.deepEqual(result, { folder: "INBOX", uid: 7, uidValidity: "123", duplicate: true });
  assert.equal(f.calls.some(call => call.method === "append"), false);
  assert.equal(f.messages.get(7), existing); assert.deepEqual(existing.flags, []);
});

test("substring header collisions are not treated as exact duplicate messages", async () => {
  const f = fixture();
  f.messages.set(7, { folder: "INBOX.Enviados", raw: Buffer.from(`X-Imperio-Resend-ID: sent:${id}-other\r\nMessage-ID: <different@example.invalid>\r\n\r\nDifferent`), flags: [], date: input().date });
  const result = await archiveResendMessage(input(), { clientFactory: f.factory });
  assert.equal(result.duplicate, false); assert.equal(f.calls.filter(call => call.method === "append").length, 1);
});

test("ambiguous APPEND completion is retried by finding the stored copy, never by sending again", async () => {
  const f = fixture(); f.failAfterAppend();
  await assert.rejects(archiveResendMessage(input(), { clientFactory: f.factory }), /^Error: IONOS_COPY_UNAVAILABLE$/);
  assert.equal(f.messages.size, 1); assert.equal(f.locked, false);
  const recovered = await archiveResendMessage(input(), { clientFactory: f.factory });
  assert.equal(recovered.duplicate, true); assert.equal(recovered.uid, 50);
  assert.equal(f.calls.filter(call => call.method === "append").length, 1);
});

test("a missing special-use hint falls back to a known Sent folder and missing folders fail without creation", async () => {
  const f = fixture(); f.setFolders([{ path: "Sent", specialUse: "", flags: new Set() }]);
  assert.equal((await archiveResendMessage(input(), { clientFactory: f.factory })).folder, "Sent");
  const missing = fixture(); missing.setFolders([{ path: "INBOX", specialUse: "", flags: new Set() }]);
  await assert.rejects(archiveResendMessage(input(), { clientFactory: missing.factory }), /IONOS_COPY_FOLDER_UNAVAILABLE/);
  assert.equal(missing.calls.some(call => call.method === "append"), false);
});

test("success requires post-append visibility and valid UIDVALIDITY, not provider or APPEND acceptance alone", async () => {
  const invisible = fixture(); invisible.hideAppended();
  await assert.rejects(archiveResendMessage(input(), { clientFactory: invisible.factory }), /IONOS_COPY_APPEND_UNVERIFIED/);
  assert.equal(invisible.locked, false);
  const invalid = fixture(); invalid.invalidValidity();
  await assert.rejects(archiveResendMessage(input(), { clientFactory: invalid.factory }), /IONOS_COPY_INVALID_UIDVALIDITY/);
  assert.equal(invalid.calls.some(call => call.method === "append"), false);
});

test("invalid identifiers, MIME and dates fail before opening a connection", async () => {
  let connections = 0;
  const factory = () => { connections++; throw Error("Unexpected connection"); };
  for (const patch of [
    { providerId: "not-a-provider-id" }, { providerId: `${id}\r\nInjected: yes` },
    { password: "" }, { messageId: "plain@example.invalid" }, { messageId: "<ok@example.invalid>\r\nBcc: victim@example.invalid" },
    { messageId: "<multiple@at@example.invalid>" }, { messageId: "<control\u0001@example.invalid>" },
    { messageId: "<delete\u007f@example.invalid>" }, { messageId: "<unicodeā@example.invalid>" },
    { messageId: `<${"a".repeat(701)}@${"b".repeat(295)}>` },
    { date: new Date("invalid") }, { raw: Buffer.alloc(0) }, { raw: Buffer.from("no MIME separator") },
    { raw: Buffer.from("Message-ID: <wrong@example.invalid>\r\n\r\nBody") },
  ]) await assert.rejects(archiveResendMessage(input(patch), { clientFactory: factory }), /IONOS_COPY_/);
  assert.equal(connections, 0);
});

test("a MIME without Message-ID receives the stable supplied ID without changing its body", async () => {
  const f = fixture(), source = Buffer.from("Subject: Original\r\nContent-Type: text/plain\r\n\r\nBody");
  await archiveResendMessage(input({ raw: source }), { clientFactory: f.factory });
  assert.deepEqual(f.messages.get(50)?.raw, Buffer.concat([Buffer.from(`X-Imperio-Resend-ID: sent:${id}\r\nMessage-ID: ${messageId}\r\n`), source]));
});

test("a valid long ASCII Message-ID up to 998 characters is accepted without rewriting it", async () => {
  const longId = `<${"a".repeat(700)}@${"b".repeat(295)}>`;
  assert.equal(longId.length, 998);
  const f = fixture(), source = Buffer.from(`From: sender@example.invalid\r\nMessage-ID: ${longId}\r\n\r\nBody`);
  const result = await archiveResendMessage(input({ messageId: longId, raw: source }), { clientFactory: f.factory });
  assert.equal(result.duplicate, false);
  assert.deepEqual(f.messages.get(50)?.raw, Buffer.concat([Buffer.from(`X-Imperio-Resend-ID: sent:${id}\r\n`), source]));
});

test("an already aborted operation never opens IONOS", async () => {
  const signal = AbortSignal.abort();
  const f = fixture();
  await assert.rejects(archiveResendMessage(input(), { clientFactory: f.factory, signal }), /^Error: IONOS_COPY_ABORTED$/);
  assert.equal(f.calls.length, 0);
});

test("aborting closes the active transport and a subsequent retry finds an uncertain appended copy", async () => {
  const controller = new AbortController(), f = fixture();
  f.afterAppend(() => controller.abort());
  await assert.rejects(archiveResendMessage(input(), { clientFactory: f.factory, signal: controller.signal }), /^Error: IONOS_COPY_ABORTED$/);
  assert.equal(f.calls.filter(call => call.method === "close").length, 1);
  assert.equal(f.locked, false); assert.equal(f.messages.size, 1);
  const recovered = await archiveResendMessage(input(), { clientFactory: f.factory });
  assert.equal(recovered.duplicate, true);
  assert.equal(f.calls.filter(call => call.method === "append").length, 1);
});
