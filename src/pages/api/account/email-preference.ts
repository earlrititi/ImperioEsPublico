import type { APIRoute } from "astro";
import { privateAuthHeaders, readAuthForm } from "../../../lib/auth-forms";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import { getEmailPreference, setEmailPreference, setNoticeEmailPreference } from "../../../lib/email-preferences";
import { consentExperimentEnabled } from "../../../lib/consent-experiment-env";

export const prerender = false;
export const GET: APIRoute = async ({ request, cookies, url }) => {
  const headers = new Headers();
  privateAuthHeaders(headers);
  if (consentExperimentEnabled(url.hostname)) return new Response(null, { status: 404, headers });
  const signedIn = /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(request.headers.get("cookie") ?? "");
  if (!signedIn) return Response.json({ account: null }, { headers });
  try {
    const { data: { user }, error } = await createSupabaseServerClient({ request, cookies }).auth.getUser();
    if (error || !user?.email_confirmed_at || !user.email) return Response.json({ account: null }, { headers });
    const preference = await getEmailPreference(user.id);
    if (!preference.verified) return Response.json({ account: null }, { headers });
    return Response.json({
      account: { email: user.email, active: preference.active, blocked: preference.blocked },
    }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
};

export const POST: APIRoute = async ({ request, cookies, url }) => {
  const headers = new Headers(); privateAuthHeaders(headers);
  const notice = url.searchParams.get("source") === "notice";
  if (consentExperimentEnabled(url.hostname)) return new Response(null, { status: 404, headers });
  let outcome = "error";
  try {
    const form = await readAuthForm(request, "account_email_preference");
    if (!["yes", "no"].includes(form.get("enabled") ?? "")) throw Error("INVALID_INPUT");
    const { data: { user }, error } = await createSupabaseServerClient({ request, cookies }).auth.getUser();
    if (error || !user?.email_confirmed_at) throw Error("UNAUTHORIZED");
    const enabled = form.get("enabled") === "yes";
    if (notice) {
      if (!user.email || form.get("email") !== user.email) throw Error("ACCOUNT_CHANGED");
      const result = await setNoticeEmailPreference(user.id, user.email, enabled);
      return Response.json({ active: result.active, blocked: result.blocked }, { headers });
    }
    const result = await setEmailPreference(user.id, enabled);
    outcome = result.active ? "on" : "off";
  } catch {
    if (notice) return Response.json({ error: "No se pudo guardar el permiso de correo." }, { status: 409, headers });
  }
  headers.set("Location", `/cuenta?comunicaciones=${outcome}#comunicaciones`);
  return new Response(null, { status: 303, headers });
};
