import type { APIRoute } from "astro";
import { consentExperimentEnabled } from "../../../lib/consent-experiment-env";
import { requestMarketingVerification } from "../../../lib/marketing-contacts";
import { normalizedContactEmail } from "../../../lib/marketing-contact-token";
import { failure, limited, privateJson, requestBody } from "../../../lib/reservations";

export const prerender = false;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST: APIRoute = async ({ request, url }) => {
  if (consentExperimentEnabled(url.hostname)) return privateJson({ ok: false }, 404);
  if (!request.headers.get("origin")) return privateJson({ ok: false }, 403);

  try {
    const body = await requestBody(request, 1024);
    const email = typeof body?.email === "string" ? normalizedContactEmail(body.email) : "";
    if (body?.accepted !== true || email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return privateJson({ ok: false }, 400);
    }

    await limited(request, "marketing_notice", 8);
    const result = await requestMarketingVerification({
      email,
      source: "cookie_banner",
      contextId: crypto.randomUUID(),
    });

    if (result === "unavailable") return privateJson({ ok: false }, 503);
    return privateJson({ ok: true }, 202);
  } catch (error) {
    return failure(error);
  }
};
