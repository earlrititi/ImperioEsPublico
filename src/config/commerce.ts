import { BLACK_FRIDAY_PRICE_CENTS, blackFridayOfferActive } from "./black-friday";

export const SHIRT_PRODUCT_PRICE_CENTS = 2699;
export const PACK_IMPERIAL_PRICE_CENTS = 3990;
export const PACK_IMPERIAL_DEADLINE = Date.parse('2026-12-31T23:30:00+01:00');
export const packImperialActive = (now = Date.now()) => now < PACK_IMPERIAL_DEADLINE;
export const SHIRT_SHIPPING_PRICE_CENTS = 300;
export const SHIRT_FINAL_PRICE_CENTS = SHIRT_PRODUCT_PRICE_CENTS + SHIRT_SHIPPING_PRICE_CENTS;
export const SHIRT_DELIVERY_OPTIONS = [
  { id: "standard", label: "Envío estándar", description: "Gestión del envío en hasta 5 días", amount: 0 },
  { id: "priority", label: "Envío prioritario", description: "Gestión del envío en 24 horas", amount: 699 },
] as const;
export type ShirtDelivery = typeof SHIRT_DELIVERY_OPTIONS[number]["id"];
export const shirtDeliveryOption = (id: unknown) => SHIRT_DELIVERY_OPTIONS.find(option => option.id === id);
export const TSHIRT_DISCOUNT_PERCENT = 15;
export const RESERVATION_TERMS_VERSION = "2026-09-22";
export const RESERVATION_PURCHASE_NOTICE =
  "Recibiras por correo el enlace privado para revisar tu reserva y confirmar la compra cuando el pago este disponible.";
export const formatMoney = (cents: number) =>
  new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
export const publicShirtPriceCents = (now = Date.now()) =>
  blackFridayOfferActive(now) ? BLACK_FRIDAY_PRICE_CENTS : SHIRT_PRODUCT_PRICE_CENTS;
export const shirtPriceCopy = (now = Date.now()) =>
  `${formatMoney(publicShirtPriceCents(now))} por camiseta, IVA incluido`;
export const SHIRT_PRICE_COPY = shirtPriceCopy();
export const PROVINCES = [
  ["01", "Alava"],
  ["02", "Albacete"],
  ["03", "Alicante"],
  ["04", "Almeria"],
  ["05", "Avila"],
  ["06", "Badajoz"],
  ["08", "Barcelona"],
  ["09", "Burgos"],
  ["10", "Caceres"],
  ["11", "Cadiz"],
  ["12", "Castellon"],
  ["13", "Ciudad Real"],
  ["14", "Cordoba"],
  ["15", "A Coruna"],
  ["16", "Cuenca"],
  ["17", "Girona"],
  ["18", "Granada"],
  ["19", "Guadalajara"],
  ["20", "Gipuzkoa"],
  ["21", "Huelva"],
  ["22", "Huesca"],
  ["23", "Jaen"],
  ["24", "Leon"],
  ["25", "Lleida"],
  ["26", "La Rioja"],
  ["27", "Lugo"],
  ["28", "Madrid"],
  ["29", "Malaga"],
  ["30", "Murcia"],
  ["31", "Navarra"],
  ["32", "Ourense"],
  ["33", "Asturias"],
  ["34", "Palencia"],
  ["36", "Pontevedra"],
  ["37", "Salamanca"],
  ["39", "Cantabria"],
  ["40", "Segovia"],
  ["41", "Sevilla"],
  ["42", "Soria"],
  ["43", "Tarragona"],
  ["44", "Teruel"],
  ["45", "Toledo"],
  ["46", "Valencia"],
  ["47", "Valladolid"],
  ["48", "Bizkaia"],
  ["49", "Zamora"],
  ["50", "Zaragoza"],
] as const;
export const RESERVATION_STATUS: Record<string, string> = {
  WAITLIST: "Lista de espera",
  RESERVED: "Reservada",
  PURCHASE_AVAILABLE: "Compra disponible",
  PAYMENT_PENDING: "Pago pendiente",
  PAYMENT_FAILED: "Pago no completado",
  PAID: "Pagada",
  CONVERTED_TO_ORDER: "Pedido confirmado",
  CANCELLED: "Cancelada",
  EXPIRED: "Caducada",
  READY_FOR_FULFILLMENT: "Lista para preparar",
  PREPARING: "En preparacion",
  READY_TO_SHIP: "Lista para enviar",
  SHIPPED: "Enviada",
  DELIVERED: "Entregada",
  REFUNDED: "Reembolsada",
};
