import { readSavedConsent } from "./cookie-consent";
import { LEGAL_DOCUMENT_VERSIONS } from "../config/legal";
import { FUNNEL_PAGES, type FunnelFlow } from "./funnel";
import { clearCommerceIntent } from "./commerce-intent";

const pending = new Map<string, Promise<void>>();
const maxAge = 30 * 60 * 1000;
const keyOf = (flow: FunnelFlow) => `imperio-funnel-${flow}`;

function savedRun(flow: FunnelFlow) {
  const run = JSON.parse(sessionStorage.getItem(keyOf(flow)) ?? "null");
  return run && Number.isFinite(run.at) && run.at <= Date.now() && Date.now() - run.at < maxAge ? run : null;
}

function dispatch(flow: FunnelFlow): Promise<void> {
  try {
    if (!readSavedConsent(LEGAL_DOCUMENT_VERSIONS.cookies)?.analytics) return Promise.resolve();
    const run = savedRun(flow);
    if (!run?.pending?.length || !FUNNEL_PAGES.test(run.page)) return Promise.resolve();
    const steps = [...new Set(run.pending as number[])];
    const key = `${run.id}:${flow}:${steps.join(",")}`;
    const active = pending.get(key);
    if (active) return active;
    // Start the keepalive fetch now: navigation must not leave the click queued
    // behind an older, slow page-view request. The SQL upsert deduplicates replay.
    const task = fetch("/api/funnel", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: run.id, flow, steps, page: run.page }), keepalive: true,
      signal: AbortSignal.timeout(3000),
    }).then(response => {
      if (!response.ok) return;
      const current = savedRun(flow);
      if (current?.id !== run.id) return;
      current.pending = (current.pending ?? []).filter((step: number) => !steps.includes(step));
      sessionStorage.setItem(keyOf(flow), JSON.stringify(current));
    }).catch(() => {
      // Unacknowledged observations survive in this tab for the next page.
    }).finally(() => { pending.delete(key); });
    pending.set(key, task);
    return task;
  } catch { return Promise.resolve(); }
}

export async function trackFunnel(flow: FunnelFlow, step: number, page = typeof window === "undefined" ? "" : window.location.pathname) {
  try {
    if (!readSavedConsent(LEGAL_DOCUMENT_VERSIONS.cookies)?.analytics || !FUNNEL_PAGES.test(page)) return;
    const old = savedRun(flow);
    if (page !== window.location.pathname && !old) return;
    const run = old ?? { id: crypto.randomUUID(), at: Date.now(), steps: [], pending: [] };
    const observed = [...new Set([0, step])].filter(value => !run.steps.includes(value));
    run.steps = [...run.steps, ...observed];
    run.pending = [...new Set([...(run.pending ?? []), ...observed])];
    run.page = page;
    run.at = Date.now();
    sessionStorage.setItem(keyOf(flow), JSON.stringify(run));
    await Promise.race([dispatch(flow), new Promise<void>(resolve => { setTimeout(resolve, 900); })]);
  } catch { /* Analytics must never prevent a request or payment. */ }
}

// Replays only observations already queued by this tab, never inferred stages.
export function resumeFunnel(flow: FunnelFlow) { return dispatch(flow); }

export function clearFunnel() {
  if (readSavedConsent(LEGAL_DOCUMENT_VERSIONS.cookies)?.analytics) return;
  clearCommerceIntent();
  for (const flow of ["manifesto", "newsletter", "subscriptions", "shirts", "cart"]) {
    try { sessionStorage.removeItem(`imperio-funnel-${flow}`); } catch {}
  }
}
