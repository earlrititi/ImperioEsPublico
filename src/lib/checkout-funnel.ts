import type Stripe from "stripe";

type Checkout = Pick<Stripe.Checkout.Session, "mode" | "livemode" | "success_url" | "metadata"> & {
  return_url?: string | null;
};

// Elements returns through return_url; hosted Checkout uses success_url.
// Count provider sessions for this shop only, excluding synthetic readiness
// checks and Stripe Test from the production sales report.
export function checkoutFunnelKind(session: Checkout, site: string): "shirts" | "subscriptions" | null {
  if (session.livemode !== true || session.metadata?.readiness_check) return null;
  try {
    const expected = new URL(site.replace(/\/$/, ""));
    const destination = session.success_url ?? session.return_url;
    if (!destination) return null;
    const actual = new URL(destination);
    const prefix = expected.pathname.replace(/\/$/, "");
    if (actual.origin !== expected.origin || actual.username || actual.password ||
        !actual.pathname.startsWith(`${prefix}/`)) return null;
  } catch { return null; }
  if (session.mode === "subscription" && session.metadata?.termsVersion) return "subscriptions";
  if (session.mode === "payment" && session.metadata?.reservationAttemptId) return "shirts";
  return null;
}
