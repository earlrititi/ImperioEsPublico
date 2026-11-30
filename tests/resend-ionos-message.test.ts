import assert from "node:assert/strict";
import test from "node:test";
import PostalMime from "postal-mime";
import { fetchResendArchiveMessage } from "../src/lib/resend-ionos-message";

const id = "00000000-0000-4000-8000-000000000001";
const attachmentId = "00000000-0000-4000-8000-000000000002";
const inlineId = "00000000-0000-4000-8000-000000000003";
const emlId = "00000000-0000-4000-8000-000000000004";
const input = { apiKey: "fixture-key-not-real", direction: "sent" as const, providerId: id };
const base = () => ({ id, from: "Imperio Español <contacto@imperioes.com>", to: ["José Núñez <recipient@example.invalid>"],
  cc: ["copy@example.invalid"], bcc: ["blind@example.invalid"], reply_to: ["Respuestas <reply@example.invalid>"],
  subject: "Tu compra está pendiente — Camiseta Imperial", created_at: "2026-11-28T16:42:41.718Z",
  message_id: "<original@example.invalid>", last_event: "delivered", html: '<p>¡Hola! <img src="cid:logo"></p>', text: "¡Hola! Tu camiseta.",
});
type MockOptions = {
  email?: Record<string, unknown>; pages?: Record<string, unknown>[];
  files?: Map<string, Buffer>; raw?: Buffer; status?: number;
  downloadResponse?: () => Response;
};
function mock(options: MockOptions = {}) {
  const calls: Array<{ url: string; method?: string; auth: string | null; redirect?: RequestRedirect }> = [];
  const email = options.email ?? base();
  const fetcher: typeof fetch = async (value, init) => {
    const url = new URL(value instanceof Request ? value.url : value.toString());
    const headers = new Headers(init?.headers);
    calls.push({ url: url.href, method: init?.method, auth: headers.get("authorization"), redirect: init?.redirect });
    assert.equal(init?.method, "GET", "Retrieval must never send or mutate messages");
    assert.equal(init?.redirect, "error", "Never follow a signed download redirect");
    assert.ok(init?.signal);
    if (url.hostname === "api.resend.com") {
      assert.equal(headers.get("authorization"), "Bearer fixture-key-not-real");
      if (options.status) return new Response("sensitive-provider-error-not-for-logs", { status: options.status });
      if (url.pathname.endsWith("/attachments")) {
        const page = url.searchParams.has("after") ? 1 : 0;
        return Response.json(options.pages?.[page] ?? { data: [], has_more: false });
      }
      return Response.json(email);
    }
    assert.equal(headers.get("authorization"), null, "Never leak API credentials to signed download URLs");
    if (options.downloadResponse) return options.downloadResponse();
    const bytes = options.files?.get(url.href) ?? options.raw;
    assert.ok(bytes, `Unexpected fixture download ${url.pathname}`);
    return new Response(new Uint8Array(bytes));
  };
  return { fetch: fetcher, calls };
}
const file = (overrides: Record<string, unknown> = {}) => ({ id: attachmentId, filename: "documento.pdf", size: 4,
  content_type: "application/pdf", content_disposition: "attachment", content_id: null,
  download_url: "https://files.resend.com/document.pdf", ...overrides });
const bytes = (value: ArrayBuffer | Uint8Array | string) => typeof value === "string" ? Buffer.from(value) : Buffer.from(new Uint8Array(value));

test("received raw MIME is preserved exactly, including original Message-ID, Date and attachments", async () => {
  const raw = Buffer.from("From: sender@example.invalid\r\nTo: contacto@imperioes.com\r\nMessage-ID: <raw@example.invalid>\r\nDate: Fri, 27 Nov 2026 12:00:00 +0100\r\nContent-Type: text/plain\r\n\r\nOriginal body\r\n");
  const fixture = mock({ email: { ...base(), raw: { download_url: "https://files.resend.com/original.eml", expires_at: "2026-12-01T00:00:00Z" }, attachments: [{ id: attachmentId }] }, raw });
  const result = await fetchResendArchiveMessage({ ...input, direction: "received" }, fixture);
  assert.deepEqual(result.raw, raw);
  assert.equal(result.messageId, "<raw@example.invalid>");
  assert.equal(result.date.toISOString(), "2026-11-27T11:00:00.000Z");
  assert.equal(result.attachmentsCount, 1);
  assert.equal(fixture.calls.length, 2);
  assert.match(fixture.calls[0].url, /html_format=cid/);
});

test("sent MIME decodes UTF-8 headers, all address fields, body alternatives and paginated files", async () => {
  const pdf = Buffer.from([0, 255, 1, 2]);
  const image = Buffer.from([137, 80, 78, 71]);
  const eml = Buffer.from("From: original@example.invalid\r\nTo: test@example.invalid\r\nSubject: Attached mail\r\n\r\nNested mail body\r\n");
  const fixture = mock({ pages: [
    { has_more: true, data: [file({ filename: "Información — factura.pdf" })] },
    { has_more: false, data: [file({ id: inlineId, filename: "logo.png", content_type: "image/png", content_disposition: "inline", content_id: "logo", download_url: "https://files.resend.com/logo.png" }),
      file({ id: emlId, filename: "correo.eml", content_type: "message/rfc822", size: eml.length, download_url: "https://files.resend.com/message.eml" })] },
  ], files: new Map([["https://files.resend.com/document.pdf", pdf], ["https://files.resend.com/logo.png", image], ["https://files.resend.com/message.eml", eml]]) });
  const result = await fetchResendArchiveMessage(input, fixture);
  const parsed = await PostalMime.parse(result.raw, { rfc822Attachments: true });
  assert.equal(parsed.from?.name, "Imperio Español");
  assert.equal(parsed.to?.[0].name, "José Núñez");
  assert.equal(parsed.cc?.[0].address, "copy@example.invalid");
  assert.equal(parsed.bcc?.[0].address, "blind@example.invalid");
  assert.equal(parsed.replyTo?.[0].address, "reply@example.invalid");
  assert.equal(parsed.subject, base().subject);
  assert.equal(parsed.text, base().text);
  assert.equal(parsed.html, base().html);
  assert.equal(parsed.messageId, base().message_id);
  assert.equal(parsed.attachments.length, 3);
  const document = parsed.attachments.find(part => part.filename === "Información — factura.pdf")!;
  assert.deepEqual(bytes(document.content), pdf);
  const logo = parsed.attachments.find(part => part.contentId === "<logo>")!;
  assert.equal(logo.disposition, "inline");
  assert.deepEqual(bytes(logo.content), image);
  const nested = parsed.attachments.find(part => part.filename === "correo.eml")!;
  // The parser normalizes line endings when exposing embedded RFC822 mail;
  // the MIME output itself must retain the original attachment bytes.
  assert.ok(bytes(nested.content).toString().includes("Nested mail body"));
  assert.ok(result.raw.includes(eml));
  assert.equal(result.attachmentsCount, 3);
  assert.ok(fixture.calls.some(call => call.url.includes(`after=${attachmentId}`)));
  assert.ok(!result.raw.toString().includes("fixture-key-not-real"));
});

test("received fallback retains threading and refuses missing attachment content", async () => {
  const email = { ...base(), raw: null, headers: { "In-Reply-To": "<thread@example.invalid>", references: "<first@example.invalid> <thread@example.invalid>" }, attachments: [] };
  const result = await fetchResendArchiveMessage({ ...input, direction: "received" }, mock({ email }));
  const parsed = await PostalMime.parse(result.raw);
  assert.equal(parsed.inReplyTo, "<thread@example.invalid>");
  assert.equal(parsed.references, "<first@example.invalid> <thread@example.invalid>");
  await assert.rejects(fetchResendArchiveMessage({ ...input, direction: "received" }, mock({ email: { ...email, attachments: [{ id: attachmentId }] } })), /RESEND_INCOMPLETE_MESSAGE/);
});

test("fallback Message-ID and MIME boundaries stay stable across retries", async () => {
  const email = { ...base(), message_id: null };
  const one = await fetchResendArchiveMessage(input, mock({ email }));
  const two = await fetchResendArchiveMessage(input, mock({ email }));
  assert.equal(one.messageId, `<resend.sent.${id}@imperioes.com>`);
  assert.deepEqual(one.raw, two.raw);
});

test("header injection in metadata is rejected rather than adding MIME headers", async () => {
  for (const patch of [
    { subject: "safe\r\nBcc: attacker@example.invalid" }, { from: "sender@example.invalid\nX-Forged: value" },
    { to: ["customer@example.invalid\r\nBcc: attacker@example.invalid"] }, { reply_to: ["reply@example.invalid\0"] },
    { headers: { references: "<ok@example.invalid>\r\nBcc: attacker@example.invalid" } },
  ]) await assert.rejects(fetchResendArchiveMessage(input, mock({ email: { ...base(), ...patch } })), /RESEND_MESSAGE_INVALID/);
  for (const patch of [{ filename: "doc.pdf\r\nX-Forged: value" }, { content_type: "application/pdf\r\nX-Forged: value" }, { content_id: "bad id" }]) {
    await assert.rejects(fetchResendArchiveMessage(input, mock({ pages: [{ has_more: false, data: [file(patch)] }], files: new Map([["https://files.resend.com/document.pdf", Buffer.alloc(4)]]) })), /RESEND_MESSAGE_INVALID/);
  }
});

test("the Resend attachment CDN preserves all bytes without trusting other resend.app hosts", async () => {
  const url = "https://cdn.resend.app/fixture/document.pdf";
  const document = Buffer.from([0, 255, 1, 2]);
  const fixture = mock({ pages: [{ data: [file({ download_url: url })], has_more: false }], files: new Map([[url, document]]) });
  const result = await fetchResendArchiveMessage(input, fixture);
  const parsed = await PostalMime.parse(result.raw);
  assert.equal(result.attachmentsCount, 1);
  assert.deepEqual(bytes(parsed.attachments[0].content), document);
});

test("signed downloads reject unsafe schemes, hosts, credentials, ports and redirects", async () => {
  for (const url of ["http://files.resend.com/a", "https://localhost/a", "https://127.0.0.1/a", "https://[::1]/a", "https://files.resend.com.evil.invalid/a", "https://user:secret@files.resend.com/a", "https://files.resend.com:444/a", "https://untrusted.resend.app/a", "https://cdn.resend.app.evil.invalid/a", "https://untrusted.cdn.resend.app/a"]) {
    const fixture = mock({ pages: [{ data: [file({ download_url: url })], has_more: false }] });
    await assert.rejects(fetchResendArchiveMessage(input, fixture), /RESEND_DOWNLOAD_URL_INVALID/);
    assert.equal(fixture.calls.length, 2);
  }
  const fixture = mock({ pages: [{ data: [file()], has_more: false }], downloadResponse: () => new Response(null, { status: 302, headers: { location: "http://localhost/private" } }) });
  await assert.rejects(fetchResendArchiveMessage(input, fixture), /RESEND_DOWNLOAD_UNAVAILABLE/);
});

test("large, missing and partial message data never produce an incomplete archive", async () => {
  await assert.rejects(fetchResendArchiveMessage(input, mock({ email: { ...base(), text: null, html: null } })), /RESEND_INCOMPLETE_MESSAGE/);
  for (const raw of [Buffer.alloc(0), Buffer.from("body without MIME headers")]) {
    await assert.rejects(fetchResendArchiveMessage({ ...input, direction: "received" }, mock({ email: { ...base(), raw: { download_url: "https://files.resend.com/raw" }, attachments: [] }, raw })), /RESEND_INCOMPLETE_MESSAGE/);
  }
  await assert.rejects(fetchResendArchiveMessage(input, mock({ pages: [{ data: [file({ size: 50 * 1024 * 1024 + 1 })], has_more: false }] })), /RESEND_MESSAGE_TOO_LARGE/);
  await assert.rejects(fetchResendArchiveMessage(input, mock({ pages: [{ data: [file()], has_more: false }], downloadResponse: () => new Response("", { headers: { "content-length": String(50 * 1024 * 1024 + 1) } }) })), /RESEND_MESSAGE_TOO_LARGE/);
  await assert.rejects(fetchResendArchiveMessage(input, mock({ pages: [{ data: [file()], has_more: false }], files: new Map([["https://files.resend.com/document.pdf", Buffer.alloc(3)]]) })), /RESEND_INCOMPLETE_MESSAGE/);
  await assert.rejects(fetchResendArchiveMessage(input, mock({ pages: [{ data: [], has_more: true }] })), /RESEND_INCOMPLETE_MESSAGE/);
});

test("provider error classes and non-sent states are static and do not leak bodies or credentials", async () => {
  for (const [status, code] of [[404, "RESEND_MESSAGE_UNAVAILABLE"], [429, "RESEND_RATE_LIMITED"], [503, "RESEND_PROVIDER_UNAVAILABLE"], [403, "RESEND_PROVIDER_REQUEST_FAILED"]] as const) {
    await assert.rejects(fetchResendArchiveMessage(input, mock({ status })), error => error instanceof Error && error.message === code);
  }
  for (const [last_event, code] of [["scheduled", "RESEND_MESSAGE_NOT_SENT_YET"], ["queued", "RESEND_MESSAGE_NOT_SENT_YET"], ["canceled", "RESEND_MESSAGE_CANCELLED"]]) {
    const fixture = mock({ email: { ...base(), last_event } });
    await assert.rejects(fetchResendArchiveMessage(input, fixture), error => error instanceof Error && error.message === code);
    assert.equal(fixture.calls.length, 1);
  }
  await assert.rejects(fetchResendArchiveMessage({ ...input, providerId: "../../private" }, mock()), /RESEND_MESSAGE_INVALID/);
  await assert.rejects(fetchResendArchiveMessage(input, { fetch: async () => { throw Error("private-url-or-secret"); } }), error => error instanceof Error && error.message === "RESEND_FETCH_FAILED");
});
