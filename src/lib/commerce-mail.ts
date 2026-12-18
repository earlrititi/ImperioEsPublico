import {
  formatMoney,
  PROVINCES,
  RESERVATION_STATUS,
  RESERVATION_PURCHASE_NOTICE,
  shirtDeliveryOption,
  SHIRT_SHIPPING_PRICE_CENTS,
} from "../config/commerce";
import { LEGAL_BUSINESS } from "../config/legal";
import {
  database,
  managementLink,
  optionalEnv,
  readReservation,
  rpc,
} from "./reservations";
import { getRequiredEnv } from "./env";
import { SITE } from "../config/site";
import { ADMIN_NOTIFICATION_EMAIL, reservationNotification } from "./admin-notifications";
import { assertMailRecipient } from "./mail-delivery";
import { prepareCorporateEmail } from "./corporate-email";
import { createCorporateMailClient, sendCorporateMail } from "./customer-mail-service";
import { UUID } from "./reservation-validation";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

function messageKey() {
  return createHash("sha256")
    .update(`commerce-mail:${getRequiredEnv("RESERVATION_TOKEN_SECRET")}`)
    .digest();
}
function seal(message: unknown, id: string) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", messageKey(), nonce);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(message), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString(
    "base64",
  );
}
function unseal(value: string, id: string) {
  const b = Buffer.from(value, "base64"),
    cipher = createDecipheriv("aes-256-gcm", messageKey(), b.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(b.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]).toString(
      "utf8",
    ),
  );
}

// An outbox event keeps its own meaning on retry. It must not turn an old
// purchase invitation into a second confirmation after the reservation changes.
export function reservationMailEventEligible(r: any, kind: string, now = Date.now()) {
  if (kind === "ORDER_PAID") return Boolean(r.commerce_orders?.paid_at) &&
    !["CANCELLED", "REFUNDED"].includes(r.commerce_orders.status);
  if (kind === "RESHIP_EMAIL") return true; // Explicit operator request for the current state.
  if (kind === "PURCHASE_AVAILABLE") return r.status === kind && !r.commerce_orders &&
    !r.reservation_payment_attempts?.some((attempt: any) => attempt.status === "OPEN") &&
    Boolean(r.expires_at) && Number.isFinite(Date.parse(r.expires_at)) && Date.parse(r.expires_at) > now;
  return ["RESERVED", "WAITLIST", "CANCELLED", "EXPIRED"].includes(kind) && r.status === kind && !r.commerce_orders;
}

export function reservationMailText(r: any, kind: string, url: string) {
  const paid = Boolean(r.commerce_orders);
  const a = paid ? r.commerce_orders.shipping_address : r.shipping_address;
  const isInitialReservation = kind === "RESERVED" && r.status === "RESERVED";
  const order = r.commerce_orders;
  const pendingCheckout = !paid && ["PURCHASE_AVAILABLE", "PAYMENT_PENDING", "PAYMENT_FAILED"].includes(r.status);
  const delivery = shirtDeliveryOption(order?.shipping_method);
  const units = r.reservation_items.reduce((sum: number, item: any) => sum + item.quantity, 0);
  const pack = r.pack_imperial === true;
  const shipping = order?.shipping_amount ?? (pack ? 0 : units * SHIRT_SHIPPING_PRICE_CENTS);
  const discount = order?.discount_amount ?? 0;
  const total = order?.total ?? r.total_price_snapshot;
  const productSubtotal = order?.product_subtotal ?? r.total_price_snapshot - shipping;
  return [
    isInitialReservation
      ? "¡Gracias por reservar tu pedacito de historia!"
      : null,
    isInitialReservation
      ? "Recibiras la invitacion de compra en cuanto el pago este disponible."
      : null,
    isInitialReservation
      ? "Empieza a formar parte de nuestra comunidad hasta entonces:"
      : null,
    isInitialReservation
      ? `${SITE.url}/suscribirse`
      : null,
    paid ? "Pedido confirmado" : "Reserva anticipada",
    r.number,
    `Estado: ${RESERVATION_STATUS[r.status] ?? r.status}`,
    ...r.reservation_items.map(
      (i: any) =>
        `${i.product_name}, ${i.sku}, talla ${i.size}, ${i.color}: ${i.quantity} x ${formatMoney(i.unit_price_snapshot - (pack ? 0 : SHIRT_SHIPPING_PRICE_CENTS))} = ${formatMoney(i.quantity * (i.unit_price_snapshot - (pack ? 0 : SHIRT_SHIPPING_PRICE_CENTS)))}`,
    ),
    `${pack ? "Pack Imperial" : "Camisetas"} (IVA incluido): ${formatMoney(productSubtotal)}`,
    pendingCheckout ? null : `${delivery?.label ?? "Envio"}: ${formatMoney(shipping)}`,
    discount ? `Descuento en camisetas: -${formatMoney(discount)}` : null,
    pendingCheckout ? "Consulta el total con el envío elegido antes de pagar." : `Total ${paid ? "pagado" : "informativo reservado"}: ${formatMoney(total)}`,
    typeof order?.vat_amount === "number" ? `IVA incluido: ${formatMoney(order.vat_amount)}` : null,
    a?.name,
    a?.line1,
    a?.line2,
    a ? `${a.postalCode} ${a.city}, ${PROVINCES.find(([code]) => code === a.province)?.[1] ?? a.province}, Espana` : null,
    r.customer_phone ? `Telefono: ${r.customer_phone}` : null,
    paid
      ? delivery
        ? `Tu compra se ha realizado correctamente. ${delivery.description}${pack ? " desde el 31 de diciembre (envío conjunto de camiseta y calendario)" : ""}. Solo España peninsular.`
        : "Tu compra se ha realizado correctamente. Preparacion en un maximo de 48 horas y entrega en un maximo de 7 dias laborables. Solo Espana peninsular."
      : ["PAYMENT_PENDING", "PAYMENT_FAILED"].includes(r.status)
        ? "El pago no se ha confirmado todavia."
        : "NO SE HA REALIZADO NINGUN COBRO.",
    paid ? null : r.expires_at
      ? `Reserva valida hasta: ${new Date(r.expires_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })} (hora peninsular)`
      : "Recibiras el plazo de compra en la invitacion. No tienes obligacion de comprar.",
    r.status === "WAITLIST" ? "Lista de espera: no se ha asignado stock. Avisaremos por orden de entrada si se libera una unidad." : null,
    paid ? null : kind === "PURCHASE_AVAILABLE"
      ? "Ya puedes revisar tu reserva y confirmar expresamente el pago."
      : "La reserva no autoriza cargos futuros.",
    !paid && r.status === "RESERVED" ? RESERVATION_PURCHASE_NOTICE : null,
    !paid && r.status === "RESERVED"
      ? `Consultar o gestionar tu reserva (este no es el enlace de compra): ${url}`
      : `Consultar o gestionar: ${url}`,
    `Soporte: ${SITE.contactEmail}`,
    `Vendedor: ${LEGAL_BUSINESS.tradeName}`,
  ]
    .filter(Boolean)
    .join("\n");
}
export async function drainCommerceMail(limit = 10, jobId?: string) {
  const mode = optionalEnv("COMMERCE_EMAIL_MODE");
  if (!["test", "live"].includes(mode)) return { sent: 0, disabled: true };
  if (mode === "test" && !optionalEnv("COMMERCE_TEST_EMAIL"))
    throw new Error("EMAIL_TEST_RECIPIENT_REQUIRED");
  if (jobId && !UUID.test(jobId)) throw new Error("INVALID_INPUT");
  const db = await database();
  let sent = 0;
  for (let n = 0; n < limit; n++) {
    const jobs = jobId
      ? await rpc("claim_commerce_mail_by_id", { p_id: jobId })
      : await rpc("claim_commerce_mail");
    const job = jobs?.[0];
    if (!job) break;
    try {
      const client = createCorporateMailClient(getRequiredEnv("RESEND_API_KEY"));
      const reservation = await readReservation(job.reservation_id);
      const markObsolete = async () => {
        const saved = await db.from("commerce_outbox").update({ status: "REVIEW" }).eq("id", job.id)
          .eq("claim_id", job.claim_id).eq("status", "PROCESSING").select("id");
        if (saved.error || saved.data?.length !== 1) throw Error("EMAIL_RECEIPT_UNAVAILABLE");
      };
      if (!reservationMailEventEligible(reservation, job.kind)) {
        await markObsolete(); continue;
      }
      let message;
      if (job.encrypted_message)
        message = unseal(job.encrypted_message, job.id);
      else {
        const r = reservation;
        message = {
          from: `Imperio Espanol <${SITE.contactEmail}>`,
          to:
            mode === "test"
              ? getRequiredEnv("COMMERCE_TEST_EMAIL")
              : r.customer_email,
          subject: job.kind === "RESERVED" && r.status === "RESERVED"
            ? "Tu camiseta Imperio E est\u00e1 reservada"
            : `${r.commerce_orders ? "Pedido" : "Reserva"} ${r.number}: ${RESERVATION_STATUS[r.status] ?? r.status}`,
          text: reservationMailText(r, job.kind, managementLink(r)),
          replyTo: SITE.contactEmail,
          adminNotification: ["RESERVED", "WAITLIST"].includes(job.kind)
            ? {
                from: `Imperio Espanol <${SITE.contactEmail}>`,
                to: mode === "test" ? getRequiredEnv("COMMERCE_TEST_EMAIL") : ADMIN_NOTIFICATION_EMAIL,
                replyTo: SITE.contactEmail,
                ...reservationNotification(r),
              }
            : undefined,
        };
        message = prepareCorporateEmail(message);
        if (message.adminNotification) message.adminNotification = prepareCorporateEmail(message.adminNotification);
        const saved = await db
          .from("commerce_outbox")
          .update({ encrypted_message: seal(message, job.id) })
          .eq("id", job.id)
          .eq("claim_id", job.claim_id)
          .is("encrypted_message", null)
          .select("id");
        if (saved.error || saved.data?.length !== 1)
          throw new Error("EMAIL_SNAPSHOT_UNAVAILABLE");
      }
      const { adminNotification, ...customerMessage } = message;
      assertMailRecipient(customerMessage, mode, optionalEnv("COMMERCE_TEST_EMAIL"));
      if (adminNotification) assertMailRecipient(adminNotification, mode, optionalEnv("COMMERCE_TEST_EMAIL"));
      const latest = await readReservation(job.reservation_id);
      const lease = await db.from("commerce_outbox").select("status,claim_id").eq("id", job.id).single();
      if (lease.error) throw Error("DATABASE_UNAVAILABLE");
      if (lease.data.status !== "PROCESSING" || lease.data.claim_id !== job.claim_id) continue;
      if (!reservationMailEventEligible(latest, job.kind)) {
        await markObsolete(); continue;
      }
      const recipient = mode === "test" ? getRequiredEnv("COMMERCE_TEST_EMAIL") : latest.customer_email;
      if (customerMessage.to !== recipient || customerMessage.cc || customerMessage.bcc) throw Error("EMAIL_RECIPIENT_CHANGED");
      const response = await sendCorporateMail(client, customerMessage, {
        idempotencyKey: `commerce-mail-${job.id}`,
      }, { preserveSnapshot: Boolean(job.encrypted_message) });
      if (response.error || !response.data)
        throw new Error("EMAIL_PROVIDER_UNAVAILABLE");
      if (adminNotification) {
        const notice = await sendCorporateMail(client, adminNotification, {
          idempotencyKey: `commerce-admin-${job.id}`,
        }, { preserveSnapshot: Boolean(job.encrypted_message) });
        if (notice.error || !notice.data) throw new Error("ADMIN_EMAIL_PROVIDER_UNAVAILABLE");
      }
      const receipt = await db
        .from("commerce_outbox")
        .update({
          status: "SENT",
          sent_at: new Date().toISOString(),
          provider_id: response.data.id,
          encrypted_message: null,
        })
        .eq("id", job.id)
        .eq("claim_id", job.claim_id)
        .eq("status", "PROCESSING")
        .select("id");
      if (receipt.error || receipt.data?.length !== 1) throw new Error("EMAIL_RECEIPT_UNAVAILABLE");
      sent++;
    } catch {
      // Leave the durable lease for a later retry with the same provider idempotency key.
    }
  }
  return { sent, disabled: false };
}
