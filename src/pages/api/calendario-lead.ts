import type { APIRoute } from "astro";
import { LEGAL_DOCUMENT_VERSIONS } from "../../config/legal";
import { notifyLead } from "../../lib/lead-notifications";
import { normalizeEmail, validEmail } from "../../lib/newsletter-audience";
import { consumeRateLimit } from "../../lib/rate-limit";
import { isAllowedRequestOrigin } from "../../lib/request-security";
import { supabaseAdmin } from "../../lib/supabase/admin";

export const prerender = false;

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

export const POST: APIRoute = async ({ request }) => {
  if (!isAllowedRequestOrigin(request, import.meta.env.PUBLIC_SITE_URL)) {
    return json({ error: "Origen no permitido." }, 403);
  }

  const body = await request.json().catch(() => null);
  const email = normalizeEmail(body?.email);
  if (!validEmail(email)) {
    return json({ error: "Introduce un correo electrónico válido." }, 400);
  }

  try {
    const allowed = await consumeRateLimit({
      request,
      endpoint: "calendario_lead",
      limit: 10,
      windowSeconds: 15 * 60,
    });
    if (!allowed) {
      return json({ error: "Demasiadas solicitudes. Inténtalo más tarde." }, 429);
    }
  } catch (error) {
    console.error(
      "calendario-lead rate limit failed:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return json({ error: "No se pudo registrar la reserva." }, 503);
  }

  try {
    const existing = await supabaseAdmin
      .from("marketing_leads")
      .select("id")
      .eq("source", "calendario")
      .eq("email", email)
      .maybeSingle();

    if (existing.error) throw new Error("DATABASE_UNAVAILABLE");

    let alreadyExists = Boolean(existing.data);

    if (!existing.data) {
      const inserted = await supabaseAdmin.from("marketing_leads").insert({
        email,
        name: "Calendario 2027",
        source: "calendario",
        privacy_version: LEGAL_DOCUMENT_VERSIONS.privacy,
        marketing_version: null,
        marketing_accepted_at: null,
      });

      if (inserted.error) {
        if (inserted.error.code === "23505") {
          alreadyExists = true;
        } else {
          throw new Error("DATABASE_UNAVAILABLE");
        }
      }
    }

    try {
      await notifyLead({ kind: "calendario", reference: email, email });
    } catch (notifyError) {
      console.error(
        "calendario-lead notification failed:",
        notifyError instanceof Error ? notifyError.message : "Unknown error"
      );
    }

    return json({ ok: true, existing: alreadyExists });
  } catch (error) {
    console.error(
      "calendario-lead failed:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return json({ error: "No se pudo guardar tu correo en este momento." }, 503);
  }
};
