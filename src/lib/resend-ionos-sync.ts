import type { SupabaseClient } from "@supabase/supabase-js";
import { database, optionalEnv } from "./reservations";
import { UUID } from "./reservation-validation";
import { archiveResendMessage } from "./resend-ionos-imap";
import { fetchResendArchiveMessage } from "./resend-ionos-message";

// Resend uses UUIDv7; the reservation validator intentionally accepts older
// versions only and must not be reused for provider IDs or pagination cursors.
const RESEND_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export type ArchiveDirection = "sent" | "received";
export type ArchiveJob = { id: string; claim_id: string; provider_id: string; direction: ArchiveDirection };
type ArchiveRuntime = { enabled: boolean; sent_cursor: string | null; received_cursor: string | null };
type ArchiveResult = Awaited<ReturnType<typeof archiveResendMessage>>;
type Terminal = "unavailable" | "skipped" | null;
export interface ResendIonosStore {
  runtime(): Promise<ArchiveRuntime>;
  password(): Promise<string>;
  discovery(direction: ArchiveDirection, expected: string | null, ids: string[], next: string | null): Promise<boolean>;
  claim(): Promise<ArchiveJob | null>;
  complete(job: ArchiveJob, result: ArchiveResult): Promise<boolean>;
  fail(job: ArchiveJob, code: string, terminal: Terminal): Promise<boolean>;
}

/** Only IDs, claims and copy receipts enter the database; MIME stays in memory. */
export function createResendIonosStore(db: Pick<SupabaseClient, "from" | "rpc">): ResendIonosStore {
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await db.rpc(name, args);
    if (result.error) throw Error("IONOS_ARCHIVE_STORE_UNAVAILABLE");
    return result.data;
  };
  return {
    async runtime() {
      const result = await db.from("resend_ionos_sync_runtime").select("enabled,sent_cursor,received_cursor").eq("id", true).single();
      if (result.error || !result.data) throw Error("IONOS_ARCHIVE_STORE_UNAVAILABLE");
      return result.data as ArchiveRuntime;
    },
    async password() {
      const saved = await call("read_corporate_mailbox_secret");
      return typeof saved === "string" && saved ? saved : optionalEnv("IONOS_IMAP_PASSWORD");
    },
    discovery: (direction, expected, ids, next) => call("commit_resend_ionos_discovery", {
      p_direction: direction, p_expected_cursor: expected, p_ids: ids, p_next_cursor: next,
    }),
    async claim() {
      const rows = await call("claim_resend_ionos_copy");
      return rows?.[0] ?? null;
    },
    complete: (job, result) => call("complete_resend_ionos_copy", {
      p_id: job.id, p_claim: job.claim_id, p_folder: result.folder, p_uid: result.uid, p_uid_validity: result.uidValidity,
    }),
    fail: (job, code, terminal) => call("fail_resend_ionos_copy", {
      p_id: job.id, p_claim: job.claim_id, p_code: code, p_terminal: terminal,
    }),
  };
}

type Dependencies = {
  store?: ResendIonosStore;
  apiKey?: () => string;
  fetch?: typeof fetch;
  message?: typeof fetchResendArchiveMessage;
  archive?: typeof archiveResendMessage;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
};
const safeCode = (error: unknown) => {
  const code = error instanceof Error ? error.message : "";
  return /^(?:RESEND_|IONOS_)[A-Z_]{1,80}$/.test(code) ? code : "IONOS_ARCHIVE_COPY_FAILED";
};

export function createResendIonosSync(dependencies: Dependencies = {}) {
  const now = dependencies.now ?? Date.now;
  const pause = dependencies.pause ?? (ms => new Promise(resolve => { setTimeout(resolve, ms); }));
  return async function sync(options: { limit?: number; budgetMs?: number; discover?: boolean } = {}) {
    const limit = options.limit ?? 10, budget = options.budgetMs ?? 40000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(budget) || budget < 1000 || budget > 45000)
      throw Error("IONOS_ARCHIVE_INVALID_OPTIONS");
    const store = dependencies.store ?? createResendIonosStore(await database());
    const runtime = await store.runtime();
    const summary = { enabled: runtime.enabled, discovered: 0, copied: 0, duplicates: 0, failed: 0, unavailable: 0, skipped: 0, discoveryErrors: [] as string[] };
    if (!runtime.enabled) return summary;
    const apiKey = (dependencies.apiKey ?? (() => optionalEnv("RESEND_API_KEY")))();
    const password = await store.password();
    if (!apiKey || !password) throw Error("IONOS_ARCHIVE_NOT_CONFIGURED");
    const deadline = now() + budget;
    let lastProviderRequest = -Infinity;
    const providerFetch: typeof fetch = async (input, init) => {
      // Shared pacing also covers attachment and raw downloads made by the MIME loader.
      const wait = Math.max(0, lastProviderRequest + 150 - now());
      if (wait) await pause(wait);
      if (now() >= deadline) throw Error("IONOS_ARCHIVE_DEFERRED");
      lastProviderRequest = now();
      const signal = AbortSignal.timeout(Math.max(1, Math.min(20000, deadline - now())));
      return (dependencies.fetch ?? fetch)(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal });
    };
    const page = async (direction: ArchiveDirection, cursor: string | null) => {
      if (cursor !== null && !RESEND_UUID.test(cursor)) throw Error("IONOS_ARCHIVE_INVALID_CURSOR");
      const path = direction === "sent" ? "/emails" : "/emails/receiving";
      const url = new URL(path, "https://api.resend.com");
      url.searchParams.set("limit", "100");
      if (cursor) url.searchParams.set("after", cursor);
      const response = await providerFetch(url, { method: "GET", headers: { Authorization: `Bearer ${apiKey}` } });
      if ((response.status === 400 || response.status === 404) && cursor) {
        await store.discovery(direction, cursor, [], null);
        return null;
      }
      if (response.status === 429) throw Error("RESEND_RATE_LIMITED");
      if (!response.ok) throw Error("RESEND_PROVIDER_UNAVAILABLE");
      const payload = await response.json();
      if (!Array.isArray(payload.data) || payload.data.length > 100 || typeof payload.has_more !== "boolean" ||
        payload.data.some((item: unknown) => !item || typeof item !== "object" || !("id" in item) || typeof item.id !== "string" || !RESEND_UUID.test(item.id)) ||
        (payload.has_more && payload.data.length === 0)) throw Error("RESEND_MESSAGE_INVALID");
      const ids = payload.data.map((item: { id: string }) => item.id) as string[];
      return { ids, next: payload.has_more ? ids.at(-1)! : null };
    };
    if (options.discover !== false) {
      for (const direction of ["sent", "received"] as const) {
        if (now() >= deadline) break;
        try {
          const cursor = runtime[`${direction}_cursor`];
          // Always include new arrivals while an older historical sweep is in progress.
          if (cursor) {
            const latest = await page(direction, null);
            if (latest && await store.discovery(direction, cursor, latest.ids, cursor)) summary.discovered += latest.ids.length;
          }
          const next = await page(direction, cursor);
          if (next && await store.discovery(direction, cursor, next.ids, next.next)) summary.discovered += next.ids.length;
        } catch (error) { summary.discoveryErrors.push(safeCode(error)); }
      }
    }
    for (let index = 0; index < limit && now() + 15000 < deadline; index++) {
      const job = await store.claim();
      if (!job) break;
      if (!UUID.test(job.id) || !UUID.test(job.claim_id) || !RESEND_UUID.test(job.provider_id) || !["sent", "received"].includes(job.direction))
        throw Error("IONOS_ARCHIVE_INVALID_CLAIM");
      try {
        const message = await (dependencies.message ?? fetchResendArchiveMessage)({ apiKey, direction: job.direction, providerId: job.provider_id }, { fetch: providerFetch });
        if (now() + 1000 >= deadline) throw Error("IONOS_ARCHIVE_DEFERRED");
        const result = await (dependencies.archive ?? archiveResendMessage)({
          password, direction: job.direction, providerId: job.provider_id,
          raw: message.raw, messageId: message.messageId, date: message.date,
        }, { signal: AbortSignal.timeout(Math.max(1, Math.min(15000, deadline - now()))) });
        if (!Number.isSafeInteger(result.uid) || !result.uid || result.uid > 4294967295 || !result.uidValidity ||
          !/^\d{1,10}$/.test(result.uidValidity) || Number(result.uidValidity) < 1 || Number(result.uidValidity) > 4294967295)
          throw Error("IONOS_ARCHIVE_COPY_UNVERIFIED");
        if (!await store.complete(job, result)) throw Error("IONOS_ARCHIVE_CLAIM_LOST");
        summary.copied++;
        if (result.duplicate) summary.duplicates++;
      } catch (error) {
        const code = safeCode(error);
        const terminal = code === "RESEND_MESSAGE_UNAVAILABLE" ? "unavailable" : code === "RESEND_MESSAGE_CANCELLED" ? "skipped" : null;
        if (!await store.fail(job, code, terminal)) throw Error("IONOS_ARCHIVE_CLAIM_LOST");
        if (terminal) summary[terminal]++;
        else summary.failed++;
        if (code === "RESEND_RATE_LIMITED" || code.startsWith("IONOS_")) break;
      }
    }
    return summary;
  };
}

export const runResendIonosSync = createResendIonosSync();
