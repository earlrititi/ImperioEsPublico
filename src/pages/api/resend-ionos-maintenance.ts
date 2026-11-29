import type { APIRoute } from "astro";
import { failure, optionalEnv, privateJson, safeEqual } from "../../lib/reservations";
import { runResendIonosSync } from "../../lib/resend-ionos-sync";

export const prerender = false;
// This endpoint only archives provider mail. It never dispatches commerce mail.
export const POST: APIRoute = async ({ request }) => {
  try {
    const secret = optionalEnv("COMMERCE_JOB_SECRET");
    if (secret.length < 32 || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) throw Error("FORBIDDEN");
    return privateJson(await runResendIonosSync());
  } catch (error) { return failure(error); }
};
