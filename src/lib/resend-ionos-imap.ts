import { ImapFlow } from "imapflow";
import { SITE } from "../config/site";

const MAX_RAW_BYTES = 50 * 1024 * 1024;
const MAX_HEADER_BYTES = 256 * 1024;
const SENTINEL_HEADER = "X-Imperio-Resend-ID";
const providerIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validMessageId = (value: unknown): value is string => typeof value === "string" && value.length <= 998 &&
  /^[\x21-\x7e]+$/.test(value) && /^<[^<>@]+@[^<>@]+>$/.test(value);
export type ResendArchiveInput = {
  password: string;
  direction: "sent" | "received";
  providerId: string;
  raw: Buffer;
  messageId: string;
  date: Date;
};
export type ResendArchiveResult = {
  folder: string;
  uid: number | null;
  uidValidity: string | null;
  duplicate: boolean;
};
export type ResendArchiveImapClient = Pick<ImapFlow,
  "connect" | "list" | "getMailboxLock" | "search" | "fetchOne" | "append" | "logout" | "close" | "on" | "mailbox"
>;
export const resendArchiveImapOptions = (password: string) => ({
  host: "imap.ionos.es", port: 993, secure: true,
  auth: { user: SITE.contactEmail, pass: password },
  logger: false as const, disableAutoIdle: true,
  connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" as const },
});

function headerValues(raw: Buffer, name: string): string[] {
  const lines = raw.toString("latin1").replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ").split("\n");
  return lines.flatMap(line => {
    const colon = line.indexOf(":");
    return colon > 0 && line.slice(0, colon).toLowerCase() === name.toLowerCase()
      ? [line.slice(colon + 1).trim()] : [];
  });
}
function rawHeaders(raw: Buffer): Buffer {
  const crlf = raw.indexOf("\r\n\r\n"), lf = raw.indexOf("\n\n");
  const end = crlf < 0 ? lf : lf < 0 ? crlf : Math.min(crlf, lf);
  if (end < 1 || end > MAX_HEADER_BYTES) throw Error("IONOS_COPY_INVALID_MIME");
  const headers = raw.subarray(0, end);
  if (headers.includes(0)) throw Error("IONOS_COPY_INVALID_MIME");
  return headers;
}
const validUid = (uid: unknown): uid is number => typeof uid === "number" && Number.isSafeInteger(uid) && uid > 0 && uid <= 4294967295;
const checkAbort = (signal?: AbortSignal) => { if (signal?.aborted) throw Error("IONOS_COPY_ABORTED"); };
function uidValidity(client: ResendArchiveImapClient): string {
  const value = client.mailbox && client.mailbox.uidValidity;
  if (typeof value !== "bigint" || value <= 0n || value > 4294967295n) throw Error("IONOS_COPY_INVALID_UIDVALIDITY");
  return value.toString();
}
async function findExactHeader(client: ResendArchiveImapClient, name: string, value: string, signal?: AbortSignal): Promise<number | null> {
  checkAbort(signal);
  const candidates = await client.search({ header: { [name]: value } }, { uid: true });
  checkAbort(signal);
  if (!Array.isArray(candidates) || candidates.length > 200 || candidates.some(uid => !validUid(uid)))
    throw Error("IONOS_COPY_SEARCH_UNAVAILABLE");
  // IMAP HEADER is a substring search. Check the actual header before treating
  // a candidate as this message. Header fetches use PEEK and never set Seen.
  for (const uid of candidates) {
    const found = await client.fetchOne(String(uid), { uid: true, headers: [name] }, { uid: true });
    checkAbort(signal);
    if (found && found.headers && headerValues(found.headers, name).includes(value)) return uid;
  }
  return null;
}

/** Stores a mailbox copy only: this adapter has no SMTP or recipient-send path. */
export async function archiveResendMessage(input: ResendArchiveInput, options: {
  clientFactory?: (options: ReturnType<typeof resendArchiveImapOptions>) => ResendArchiveImapClient;
  signal?: AbortSignal;
} = {}): Promise<ResendArchiveResult> {
  checkAbort(options.signal);
  if (!input || typeof input.password !== "string" || !input.password || input.password.length > 4096 ||
    !["sent", "received"].includes(input.direction) || !providerIdPattern.test(input.providerId) ||
    !validMessageId(input.messageId) ||
    !(input.date instanceof Date) || !Number.isFinite(input.date.getTime()) ||
    !Buffer.isBuffer(input.raw) || !input.raw.length) throw Error("IONOS_COPY_INVALID_INPUT");
  if (input.raw.length > MAX_RAW_BYTES) throw Error("IONOS_COPY_TOO_LARGE");
  const headers = rawHeaders(input.raw), messageIds = headerValues(headers, "Message-ID");
  if (messageIds.length > 1 || (messageIds.length === 1 && messageIds[0] !== input.messageId))
    throw Error("IONOS_COPY_MESSAGE_ID_MISMATCH");
  const sentinel = `${input.direction}:${input.providerId.toLowerCase()}`;
  const prefix = `${SENTINEL_HEADER}: ${sentinel}\r\n${messageIds.length ? "" : `Message-ID: ${input.messageId}\r\n`}`;
  const raw = Buffer.concat([Buffer.from(prefix, "ascii"), input.raw]);
  const createClient = options.clientFactory ?? (configuration => new ImapFlow(configuration));
  const client = createClient(resendArchiveImapOptions(input.password));
  // The emitter can report transport errors independently of the pending
  // command. Do not log provider errors that may contain private credentials.
  client.on("error", () => undefined);
  const abort = () => { try { client.close(); } catch { /* Closed transports have no further action. */ } };
  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    checkAbort(options.signal);
    await client.connect();
    checkAbort(options.signal);
    const folders = (await client.list()).filter(folder =>
      typeof folder.path === "string" && folder.path.length > 0 && folder.path.length <= 1000 &&
      !/[\r\n\u0000]/.test(folder.path) && !folder.flags?.has("\\Noselect"));
    checkAbort(options.signal);
    const selected = input.direction === "received"
      ? folders.find(folder => folder.path.toUpperCase() === "INBOX")
      : folders.find(folder => folder.specialUse === "\\Sent") ??
        folders.find(folder => /(?:^|[./])(?:sent|sent items|sent messages|enviados)$/i.test(folder.path));
    if (!selected) throw Error("IONOS_COPY_FOLDER_UNAVAILABLE");
    const folder = selected.path;
    const lock = await client.getMailboxLock(folder, { readOnly: false, acquireTimeout: 10000 });
    try {
      checkAbort(options.signal);
      const validity = uidValidity(client);
      const existing = await findExactHeader(client, SENTINEL_HEADER, sentinel, options.signal) ??
        await findExactHeader(client, "Message-ID", input.messageId, options.signal);
      if (existing !== null) return { folder, uid: existing, uidValidity: validity, duplicate: true };
      // A timeout after APPEND may still mean that the server stored the copy.
      // The caller retries this same job; the exact header search above then
      // finds it instead of appending again.
      await client.append(folder, raw, input.direction === "sent" ? ["\\Seen"] : [], input.date);
      checkAbort(options.signal);
      const verified = await findExactHeader(client, SENTINEL_HEADER, sentinel, options.signal);
      if (verified === null) throw Error("IONOS_COPY_APPEND_UNVERIFIED");
      if (uidValidity(client) !== validity) throw Error("IONOS_COPY_UIDVALIDITY_CHANGED");
      return { folder, uid: verified, uidValidity: validity, duplicate: false };
    } finally {
      lock.release();
    }
  } catch (error) {
    if (options.signal?.aborted) throw Error("IONOS_COPY_ABORTED");
    if (error instanceof Error && /^IONOS_COPY_[A-Z_]+$/.test(error.message)) throw error;
    throw Error("IONOS_COPY_UNAVAILABLE");
  } finally {
    options.signal?.removeEventListener("abort", abort);
    try { await client.logout(); } catch { try { client.close(); } catch { /* Best-effort transport cleanup. */ } }
  }
}
