import type { APIRoute } from "astro";
import { database, failure, optionalEnv, privateJson, safeEqual } from "../../lib/reservations";
import { drainAdminMail, reconcileAdminDelivery } from "../../lib/admin-mail";

export const prerender = false;

/** Dedicated Vercel cron worker for the existing, consent-filtered admin mail queue. */
export const GET: APIRoute = async ({ request }) => {
  try {
    const secret = optionalEnv("CRON_SECRET");
    if (secret.length < 32 || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
      return new Response("Unauthorized", { status: 401 });
    }

    const [mail, delivery] = await Promise.all([
      drainAdminMail(20),
      reconcileAdminDelivery(20),
    ]);

    const db = await database();
    const campaign = await db.from("newsletter_campaigns")
      .select("id,name,status,recipient_count,sent_at")
      .ilike("name", "%Papá Noel%")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (campaign.error) throw new Error("DATABASE_UNAVAILABLE");

    if (!campaign.data) return privateJson({ mail, delivery, campaign: null });
    const logs = await db.from("email_logs")
      .select("status,delivery_status,provider_delivery_confirmed_at")
      .eq("campaign_id", campaign.data.id)
      .limit(10000);
    if (logs.error || (logs.data?.length ?? 0) > 10000) throw new Error("DATABASE_UNAVAILABLE");

    const rows = logs.data ?? [];
    const counts = {
      total: rows.length,
      pending: rows.filter(row => row.status === "pending").length,
      processing: rows.filter(row => row.status === "processing").length,
      accepted: rows.filter(row => row.status === "sent").length,
      delivered: rows.filter(row => Boolean(row.provider_delivery_confirmed_at)).length,
      bounced: rows.filter(row => row.delivery_status === "bounced").length,
      failed: rows.filter(row => ["failed", "review"].includes(row.status)).length,
      suppressed: rows.filter(row => row.status === "suppressed").length,
    };

    return privateJson({ mail, delivery, campaign: { ...campaign.data, counts } });
  } catch (error) {
    return failure(error);
  }
};
