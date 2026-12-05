import { LEGAL_DOCUMENT_VERSIONS } from "../config/legal";
import { readSavedConsent } from "./cookie-consent";
import { trackFunnel } from "./funnel-client";

const retention = 30 * 60 * 1000;

// Only an observed cart starts this cohort. A direct purchase is a different
// path, and must not invent an add-to-cart event or a contact identity.
export function trackCartObserved(hasItems: boolean) {
  return trackFunnel("cart", hasItems ? 1 : 0);
}

export function currentCartFunnel() {
  if (!readSavedConsent(LEGAL_DOCUMENT_VERSIONS.cookies)?.analytics) return null;
  try {
    const run = JSON.parse(sessionStorage.getItem("imperio-funnel-cart") ?? "null");
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(run?.id) ||
      !Number.isFinite(run.at) || run.at > Date.now() || Date.now() - run.at >= retention || !Array.isArray(run.steps)) return null;
    return run;
  } catch { return null; }
}

export function trackCartCheckoutStep(step: 2 | 3 | 4 | 5) {
  const run = currentCartFunnel();
  // Never synthesize missing stages. This preserves measurable cohorts, and
  // prevents a private order link from being reported as a cart checkout.
  if (!run?.steps.includes(1) || (step > 2 && !run.steps.includes(2))) return Promise.resolve();
  return trackFunnel("cart", step, step < 3 ? location.pathname : "/reservas");
}
