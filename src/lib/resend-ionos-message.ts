import { createHash } from "node:crypto";
import { isIP } from "node:net";

const API = "https://api.resend.com";
const MAX_BYTES = 50 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_ID = /^<[^<>\s@\x00-\x1f\x7f-\uffff]+@[^<>\s@\x00-\x1f\x7f-\uffff]+>$/;
type Json = Record<string, any>;
type Direction = "sent" | "received";
type FilePart = { bytes: Buffer; filename: string; type: string; disposition: "inline" | "attachment"; contentId?: string };

const fail = (code: string): never => { throw Error(code); };
const object = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
function header(value: unknown): string {
  if (typeof value !== "string" || value.length > 10000 || /[\x00-\x1f\x7f]/.test(value) || Buffer.from(value).toString("utf8") !== value) return fail("RESEND_MESSAGE_INVALID");
  return value;
}
function encoded(value: string) {
  if (/^[\x20-\x7e]*$/.test(value) && value.length <= 70) return value;
  const words: string[] = [];
  let chunk = "";
  for (const character of value) {
    if (Buffer.byteLength(chunk + character) > 42 && chunk) { words.push(chunk); chunk = ""; }
    chunk += character;
  }
  if (chunk) words.push(chunk);
  return words.map(word => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join("\r\n ");
}
function address(value: unknown): string {
  const clean = header(value).trim();
  const match = clean.match(/^(.*?)<([^<>]+)>$/);
  const mailbox = (match ? match[2] : clean).trim();
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/.test(mailbox) || mailbox.includes("..") || mailbox.length > 254)
    return fail("RESEND_MESSAGE_INVALID");
  if (!match || !match[1].trim()) return mailbox;
  const name = match[1].trim().replace(/^"(.*)"$/, "$1").replace(/\\(["\\])/g, "$1");
  return `${/^[\x20-\x7e]*$/.test(name) && name.length <= 60 ? `"${name.replace(/["\\]/g, "\\$&")}"` : encoded(name)} <${mailbox}>`;
}
function addresses(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000) return fail("RESEND_MESSAGE_INVALID");
  return value.map(address);
}
function validMessageId(value: unknown) { return typeof value === "string" && value.length <= 900 && /^[\x21-\x7e]+$/.test(value) && MESSAGE_ID.test(value) ? value : null; }
function dateOf(value: unknown): Date {
  const millis = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(millis)) return fail("RESEND_MESSAGE_INVALID");
  return new Date(millis);
}
function downloadUrl(value: unknown): URL {
  if (typeof value !== "string") return fail("RESEND_MESSAGE_INVALID");
  let url: URL;
  try { url = new URL(value); } catch { return fail("RESEND_MESSAGE_INVALID"); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443" || isIP(host) ||
    (host !== "cdn.resend.app" && !["resend.com", "resend.dev", "cloudfront.net", "amazonaws.com"].some(domain => host === domain || host.endsWith(`.${domain}`))))
    return fail("RESEND_DOWNLOAD_URL_INVALID");
  return url;
}
async function bytesOf(response: Response): Promise<Buffer> {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) return fail("RESEND_MESSAGE_TOO_LARGE");
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(), chunks: Buffer[] = [];
  let lengthRead = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      lengthRead += value.byteLength;
      if (lengthRead > MAX_BYTES) { await reader.cancel(); return fail("RESEND_MESSAGE_TOO_LARGE"); }
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    if (error instanceof Error && error.message === "RESEND_MESSAGE_TOO_LARGE") throw error;
    return fail("RESEND_FETCH_FAILED");
  }
  return Buffer.concat(chunks, lengthRead);
}
function rawHeaders(raw: Buffer): Record<string, string> {
  const crlf = raw.indexOf("\r\n\r\n"), lf = raw.indexOf("\n\n");
  const end = crlf >= 0 ? crlf : lf;
  if (end < 0 || end > 1024 * 1024 || !raw.length) return fail("RESEND_INCOMPLETE_MESSAGE");
  const result: Record<string, string> = {};
  for (const line of raw.subarray(0, end).toString("utf8").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9-]+):[ \t]*(.*)$/);
    if (!match) return fail("RESEND_MESSAGE_INVALID");
    const key = match[1].toLowerCase();
    if (key === "message-id" && result[key]) return fail("RESEND_MESSAGE_INVALID");
    result[key] = match[2].trim();
  }
  if (!result.from) return fail("RESEND_INCOMPLETE_MESSAGE");
  return result;
}
const base64 = (bytes: Buffer) => bytes.toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
function parameter(name: string, value: string): string {
  if (/^[\x20-\x7e]{1,65}$/.test(value)) return `; ${name}="${value.replace(/["\\]/g, "\\$&")}"`;
  const tokens = Array.from(value).map(character => encodeURIComponent(character).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`));
  const chunks: string[] = [];
  let chunk = "";
  for (const token of tokens) { if (chunk.length + token.length > 45 && chunk) { chunks.push(chunk); chunk = ""; } chunk += token; }
  if (chunk) chunks.push(chunk);
  return chunks.map((part, index) => `;\r\n ${name}*${index}*=${index === 0 ? "UTF-8''" : ""}${part}`).join("");
}
function filePart(file: FilePart): Buffer {
  // RFC 2046 forbids base64 transfer encoding for message/rfc822 parts.
  const embedded = file.type.toLowerCase() === "message/rfc822";
  const headers = `Content-Type: ${file.type}${parameter("name", file.filename)}\r\nContent-Disposition: ${file.disposition}${parameter("filename", file.filename)}\r\n${file.contentId ? `Content-ID: <${file.contentId}>\r\n` : ""}Content-Transfer-Encoding: ${embedded ? "binary" : "base64"}\r\n\r\n`;
  return Buffer.concat([Buffer.from(headers), embedded ? file.bytes : Buffer.from(base64(file.bytes))]);
}
function mime(email: Json, files: FilePart[], messageId: string, date: Date, key: string): Buffer {
  const from = address(email.from), to = addresses(email.to), cc = addresses(email.cc), bcc = addresses(email.bcc), reply = addresses(email.reply_to);
  if (!to.length && !cc.length && !bcc.length) return fail("RESEND_MESSAGE_INVALID");
  const subject = encoded(header(email.subject));
  const text = typeof email.text === "string" ? email.text : null, html = typeof email.html === "string" ? email.html : null;
  if (!text && !html) return fail("RESEND_INCOMPLETE_MESSAGE");
  let sequence = 0;
  const multi = (type: string, parts: Buffer[]) => {
    let boundary = "";
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = `resend-${createHash("sha256").update(`${key}:${sequence++}`).digest("hex").slice(0, 40)}`;
      if (parts.every(part => !part.includes(candidate))) { boundary = candidate; break; }
    }
    if (!boundary) return fail("RESEND_MESSAGE_INVALID");
    return Buffer.concat([Buffer.from(`Content-Type: multipart/${type}; boundary="${boundary}"\r\nContent-Transfer-Encoding: binary\r\n\r\n`),
      ...parts.flatMap(part => [Buffer.from(`--${boundary}\r\n`), part, Buffer.from("\r\n")]), Buffer.from(`--${boundary}--`)]);
  };
  const bodyPart = (type: string, body: string) => Buffer.from(`Content-Type: text/${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64(Buffer.from(body))}`);
  const inline = files.filter(file => file.disposition === "inline"), attachments = files.filter(file => file.disposition !== "inline");
  const plain = text !== null ? bodyPart("plain", text) : null;
  let rich = html !== null ? bodyPart("html", html) : null;
  if (inline.length) rich = multi("related", [rich ?? plain!, ...inline.map(filePart)]);
  let body = plain && rich ? multi("alternative", [plain, rich]) : rich ?? plain!;
  if (attachments.length) body = multi("mixed", [body, ...attachments.map(filePart)]);
  const headers = [`From: ${from}`, ...(to.length ? [`To: ${to.join(",\r\n ")}`] : []), ...(cc.length ? [`Cc: ${cc.join(",\r\n ")}`] : []),
    ...(bcc.length ? [`Bcc: ${bcc.join(",\r\n ")}`] : []), ...(reply.length ? [`Reply-To: ${reply.join(",\r\n ")}`] : []),
    `Subject: ${subject}`, `Date: ${date.toUTCString()}`, `Message-ID: ${messageId}`, "MIME-Version: 1.0"];
  if (object(email.headers)) for (const key of ["in-reply-to", "references"]) {
    const entry = Object.entries(email.headers).find(([name]) => name.toLowerCase() === key);
    if (entry) {
      const value = header(entry[1]);
      if (value.length > 900 || !value.split(/ +/).every(id => validMessageId(id))) return fail("RESEND_MESSAGE_INVALID");
      headers.push(`${key === "in-reply-to" ? "In-Reply-To" : "References"}: ${value}`);
    }
  }
  const raw = Buffer.concat([Buffer.from(`${headers.join("\r\n")}\r\n`), body, Buffer.from("\r\n")]);
  if (raw.length > MAX_BYTES) return fail("RESEND_MESSAGE_TOO_LARGE");
  return raw;
}

/** Read-only retrieval. Returned bytes are archived with IMAP APPEND, never sent. */
export async function fetchResendArchiveMessage(input: { apiKey: string; direction: Direction; providerId: string }, dependencies: { fetch?: typeof fetch } = {}): Promise<{ raw: Buffer; messageId: string; date: Date; attachmentsCount: number }> {
  if (!UUID.test(input.providerId) || !["sent", "received"].includes(input.direction) || !input.apiKey || /[\r\n]/.test(input.apiKey)) return fail("RESEND_MESSAGE_INVALID");
  const fetcher = dependencies.fetch ?? fetch;
  const request = async (url: string, api = false): Promise<Response> => {
    let response: Response;
    try { response = await fetcher(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(20000), headers: api ? { Authorization: `Bearer ${input.apiKey}` } : undefined }); }
    catch { return fail("RESEND_FETCH_FAILED"); }
    if (response.status === 429) return fail("RESEND_RATE_LIMITED");
    if (response.status >= 500) return fail("RESEND_PROVIDER_UNAVAILABLE");
    if (response.status === 404 && api) return fail("RESEND_MESSAGE_UNAVAILABLE");
    if (response.status !== 200) return fail(api ? "RESEND_PROVIDER_REQUEST_FAILED" : "RESEND_DOWNLOAD_UNAVAILABLE");
    return response;
  };
  const json = async (url: string): Promise<Json> => {
    const bytes = await bytesOf(await request(url, true));
    let value: unknown;
    try { value = JSON.parse(bytes.toString("utf8")); } catch { return fail("RESEND_MESSAGE_INVALID"); }
    return object(value) ? value : fail("RESEND_MESSAGE_INVALID");
  };
  const prefix = `${API}/emails/${input.direction === "received" ? "receiving/" : ""}${input.providerId}`;
  const email = await json(prefix + (input.direction === "received" ? "?html_format=cid" : ""));
  if (typeof email.id !== "string" || email.id.toLowerCase() !== input.providerId.toLowerCase()) return fail("RESEND_MESSAGE_INVALID");
  if (input.direction === "sent") {
    if (["scheduled", "queued"].includes(email.last_event)) return fail("RESEND_MESSAGE_NOT_SENT_YET");
    if (["canceled", "cancelled"].includes(email.last_event)) return fail("RESEND_MESSAGE_CANCELLED");
    if (!["sent", "delivered", "delivery_delayed", "opened", "clicked", "bounced", "complained", "failed", "suppressed"].includes(email.last_event)) return fail("RESEND_MESSAGE_INVALID");
  }
  let messageId = validMessageId(email.message_id) ?? `<resend.${input.direction}.${input.providerId.toLowerCase()}@imperioes.com>`;
  let date = dateOf(email.created_at);
  if (input.direction === "received" && email.raw !== null && email.raw !== undefined) {
    if (!object(email.raw) || !Array.isArray(email.attachments)) return fail("RESEND_MESSAGE_INVALID");
    const raw = await bytesOf(await request(downloadUrl(email.raw.download_url).href));
    const headers = rawHeaders(raw);
    messageId = validMessageId(headers["message-id"]) ?? messageId;
    if (headers.date && Number.isFinite(Date.parse(headers.date))) date = new Date(headers.date);
    return { raw, messageId, date, attachmentsCount: email.attachments.length };
  }
  const files: FilePart[] = [], ids = new Set<string>();
  let after = "", totalSize = 0;
  while (true) {
    const page = await json(`${prefix}/attachments?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`);
    if (!Array.isArray(page.data) || typeof page.has_more !== "boolean" || page.data.length > 100) return fail("RESEND_MESSAGE_INVALID");
    for (const file of page.data) {
      if (!object(file) || typeof file.id !== "string" || !UUID.test(file.id) || ids.has(file.id) || ids.size >= 1000 ||
        !Number.isSafeInteger(file.size) || file.size < 0) return fail("RESEND_INCOMPLETE_MESSAGE");
      ids.add(file.id);
      const filename = file.filename === null || file.filename === undefined ? `attachment-${file.id}` : header(file.filename);
      if (!filename || filename.length > 2000) return fail("RESEND_MESSAGE_INVALID");
      const type = header(file.content_type);
      if (type.length > 120 || !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(type) || !["inline", "attachment"].includes(file.content_disposition)) return fail("RESEND_MESSAGE_INVALID");
      const contentId = file.content_id === null || file.content_id === undefined ? undefined : header(file.content_id).replace(/^<(.*)>$/, "$1");
      if (contentId !== undefined && (!contentId || contentId.length > 900 || /[<>\s]/.test(contentId))) return fail("RESEND_MESSAGE_INVALID");
      totalSize += file.size;
      if (totalSize > MAX_BYTES) return fail("RESEND_MESSAGE_TOO_LARGE");
      const bytes = await bytesOf(await request(downloadUrl(file.download_url).href));
      if (bytes.length !== file.size) return fail("RESEND_INCOMPLETE_MESSAGE");
      files.push({ bytes, filename, type, disposition: file.content_disposition, ...(contentId ? { contentId } : {}) });
    }
    if (!page.has_more) break;
    if (!page.data.length) return fail("RESEND_INCOMPLETE_MESSAGE");
    after = page.data[page.data.length - 1].id;
  }
  if (input.direction === "received") {
    if (!Array.isArray(email.attachments) || email.attachments.length !== files.length || email.attachments.some((file: unknown) => !object(file) || !ids.has(file.id)))
      return fail("RESEND_INCOMPLETE_MESSAGE");
  }
  return { raw: mime(email, files, messageId, date, `${input.direction}:${input.providerId}`), messageId, date, attachmentsCount: files.length };
}
