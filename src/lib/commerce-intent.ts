export const COMMERCE_INTENT_KEY = "imperio-commerce-intent-v1";
export const COMMERCE_INTENT_MAX_SEQUENCE = 1_000_000;
export const COMMERCE_INTENT_PAST_MS = 5 * 60 * 1000;
export const COMMERCE_INTENT_FUTURE_MS = 30 * 1000;
const retention = 30 * 60 * 1000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export type CommerceIntentKind = "cart" | "checkout" | "cart_cleared";
export type CommerceIntent = { stream: string; sequence: number; at: number };
export type ActivityKind = CommerceIntentKind | "site" | "viewed_product" | "cart_observed";
export type MarketingActivity = { kind: CommerceIntentKind; intent: CommerceIntent } |
  { kind: "site" | "viewed_product" | "cart_observed"; intent?: never };

export function isCommerceIntentKind(kind: string): kind is CommerceIntentKind {
  return kind === "cart" || kind === "checkout" || kind === "cart_cleared";
}

export function validCommerceIntent(value: unknown, now = Date.now()): value is CommerceIntent {
  if (!value || typeof value !== "object") return false;
  const intent = value as CommerceIntent;
  return Object.keys(intent).sort().join() === "at,sequence,stream" && uuid.test(intent.stream) &&
    Number.isSafeInteger(intent.sequence) && intent.sequence >= 1 && intent.sequence <= COMMERCE_INTENT_MAX_SEQUENCE &&
    Number.isSafeInteger(intent.at) && intent.at >= now - COMMERCE_INTENT_PAST_MS && intent.at <= now + COMMERCE_INTENT_FUTURE_MS;
}

export function validMarketingActivity(value: unknown, now = Date.now()): value is MarketingActivity {
  if (!value || typeof value !== "object") return false;
  const activity = value as MarketingActivity;
  if (typeof activity.kind !== "string") return false;
  return isCommerceIntentKind(activity.kind)
    ? Object.keys(activity).sort().join() === "intent,kind" && validCommerceIntent(activity.intent, now)
    : ["site", "viewed_product", "cart_observed"].includes(activity.kind) && Object.keys(activity).join() === "kind";
}

let memory: CommerceIntent | null = null;
export function currentCommerceIntent(now = Date.now()): CommerceIntent | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(COMMERCE_INTENT_KEY) ?? "null");
    if (saved && uuid.test(saved.stream) && Number.isSafeInteger(saved.sequence) && saved.sequence > 0 &&
        saved.sequence <= COMMERCE_INTENT_MAX_SEQUENCE && Number.isSafeInteger(saved.at) &&
        saved.at <= now + COMMERCE_INTENT_FUTURE_MS && now - saved.at < retention) return saved;
  } catch { /* A transient in-memory stream still orders this page's requests. */ }
  return memory && memory.at <= now + COMMERCE_INTENT_FUTURE_MS && now - memory.at < retention ? memory : null;
}

// This cursor orders browser behavior only. Authentication, permission and paid
// state are resolved independently by the server; no email or order ID is stored.
export function nextCommerceIntent(now = Date.now()): CommerceIntent {
  const previous = currentCommerceIntent(now);
  const intent = previous && previous.sequence < COMMERCE_INTENT_MAX_SEQUENCE
    ? { stream: previous.stream, sequence: previous.sequence + 1, at: Math.max(now, previous.at) }
    : { stream: crypto.randomUUID(), sequence: 1, at: now };
  memory = intent;
  try { sessionStorage.setItem(COMMERCE_INTENT_KEY, JSON.stringify(intent)); } catch { /* Storage is optional. */ }
  return intent;
}

export function clearCommerceIntent() {
  memory = null;
  try { sessionStorage.removeItem(COMMERCE_INTENT_KEY); } catch { /* Storage is optional. */ }
}
