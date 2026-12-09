import type { APIRoute } from "astro";
import { LEGAL_DOCUMENT_VERSIONS } from "../../../config/legal";
import { notifyLead } from "../../../lib/lead-notifications";
import { normalizeEmail, validEmail } from "../../../lib/newsletter-audience";
import { consumeRateLimit } from "../../../lib/rate-limit";
import { isAllowedRequestOrigin } from "../../../lib/request-security";
import { supabaseAdmin } from "../../../lib/supabase/admin";

export const prerender = false;
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

export const POST: APIRoute = async ({ request }) => {
  if (!isAllowedRequestOrigin(request, import.meta.env.PUBLIC_SITE_URL)) return json({ error: "Origen no permitido." }, 403);
  const body = await request.json().catch(() => null);
  const email = normalizeEmail(body?.email);
  if (!validEmail(email)) return json({ error: "Introduce un correo válido." }, 400);

  try {
    const allowed = await consumeRateLimit({ request, endpoint: "cookie_banner_lead", limit: 10, windowSeconds: 15 * 60 });
    if (!allowed) return json({ error: "Demasiadas solicitudes. Inténtalo más tarde." }, 429);
  } catch (error) {
    console.error("cookie-banner-lead rate limit failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "No se pudo registrar el correo." }, 503);
  }

  try {
    const existing = await supabaseAdmin.from("marketing_leads").select("id")
      .eq("source", "cookie_banner").eq("email", email).maybeSingle();
    if (existing.error) throw new Error("DATABASE_UNAVAILABLE");

    if (!existing.data) {
      const inserted = await supabaseAdmin.from("marketing_leads").insert({
        email,
        name: "Banner inicio",
        source: "cookie_banner",
        privacy_version: LEGAL_DOCUMENT_VERSIONS.cookies,
        marketing_version: null,
        marketing_accepted_at: null,
      });
      // Unique race: another request inserted first; safe to continue.
      if (inserted.error && inserted.error.code !== "23505") throw new Error("DATABASE_UNAVAILABLE");
    }
  } catch (error) {
    // Keep the admin notice working while migration 068 is still pending.
    console.error("cookie-banner-lead storage failed:", error instanceof Error ? error.message : "Unknown error");
  }

  try {
    // Idempotent: only the first successful claim sends the admin email.
    await notifyLead({ kind: "cookie_banner", reference: email, email });

    return json({ ok: true });
  } catch (error) {
    console.error("cookie-banner-lead failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "No se pudo registrar el correo." }, 503);
  }
};
