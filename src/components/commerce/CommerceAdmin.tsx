import { useEffect, useState } from "preact/hooks";
import { formatMoney, RESERVATION_STATUS } from "../../config/commerce";
import { AddressSummary, api, ItemsSummary } from "./shared";
import DeliveryActions from "./DeliveryActions";
import AdminOrderPricing, { AdminSaleUnitPrices } from "./AdminOrderPricing";
import type { OwnerShipmentDeclaration as OwnerShipmentDeclarationData } from "../../lib/owner-shipment-declaration";

export function OwnerShipmentDeclaration({ order }: { order: {
  ownerShipmentDeclaration?: OwnerShipmentDeclarationData | null;
  shipped_at?: string | null; carrier_delivered_at?: string | null; customer_received_at?: string | null;
} }) {
  if (!order.ownerShipmentDeclaration) return null;
  return <div class="commerce-owner-shipment" style={{ display: "grid", gap: "0.25rem" }}>
    <small><strong>Enviado según titular · Correos ordinario · sin seguimiento</strong></small>
    <small>{order.shipped_at ? `Despacho registrado: ${new Date(order.shipped_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}` : "Fecha efectiva de despacho desconocida"}</small>
    <small>{order.customer_received_at ? "Recepción confirmada por el cliente" : order.carrier_delivered_at ? "Entrega acreditada; recepción del cliente sin confirmar" : "Recepción sin acreditar"}</small>
    <small>Declaración del 21/11/2026; no acredita la recepción.</small>
  </div>;
}

export default function CommerceAdmin() {
  const [view, setView] = useState("reservations"),
    [page, setPage] = useState(0),
    [calendarPage, setCalendarPage] = useState(0),
    [data, setData] = useState<any>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [updatedAt, setUpdatedAt] = useState<Date | null>(null),
    [loadError, setLoadError] = useState(""),
    [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    try {
      const d = await api(`/api/commerce-admin?view=${view}&page=${page}&calendarPage=${calendarPage}`);
      setData(d);
      setUpdatedAt(new Date());
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "No se pudo actualizar el panel.");
    } finally {
      setRefreshing(false);
    }
  }
  useEffect(() => {
    let active = true;
    setData(null);
    setMessage("");
    const load = () =>
      api(`/api/commerce-admin?view=${view}&page=${page}&calendarPage=${calendarPage}`)
        .then((d) => {
          if (active) {
            setData(d);
            setUpdatedAt(new Date());
            setLoadError("");
          }
        })
        .catch((e) => {
          if (active) setLoadError(e.message);
        });
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [view, page, calendarPage]);
  async function action(
    action: string,
    id?: string,
    extra: Record<string, unknown> = {},
  ) {
    if (
      ["cancel", "open", "campaign-activate", "invite-next"].includes(action) &&
      !confirm(
        action === "cancel"
          ? "Cancelar y liberar el stock?"
          : "Abrir la compra y notificar al cliente?",
      )
    )
      return;
    setBusy(true);
    try {
      const result = await api("/api/commerce-admin", {
        action,
        id,
        requestId: crypto.randomUUID(),
        ...extra,
      });
      setMessage(
        result.disabled
          ? "El envio de correo esta desactivado en este entorno."
          : "Operacion completada.",
      );
      await refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Operacion no disponible.");
    } finally {
      setBusy(false);
    }
  }
  const stats = data?.stats;
  const inventory = [...(data?.inventory ?? [])].sort((a, b) => {
    const sizes = ["S", "M", "L", "XL", "XXL"];
    return sizes.indexOf(a.sku.split("-").at(-1)) - sizes.indexOf(b.sku.split("-").at(-1));
  });
  const available = inventory.reduce((total, v) => total + v.available_stock, 0);
  return (
    <section class="commerce-admin">
      <div class="commerce-dashboard-heading">
        <div><h2>Stock y reservas</h2><p class="commerce-sync" role="status">{loadError ? "Actualizacion interrumpida" : updatedAt ? `Actualizado a las ${updatedAt.toLocaleTimeString("es-ES")}` : "Conectando..."}</p></div>
        <button class="btn btn-ghost" disabled={refreshing || busy} onClick={() => void refresh()}>{refreshing ? "Actualizando..." : "Actualizar"}</button>
      </div>
      {loadError && <p class="commerce-load-error" role="alert">{loadError}. {data ? "Se muestran los ultimos datos recibidos." : "Pulsa Actualizar para reintentar."}</p>}
      {!data && !loadError && <p role="status">Cargando reservas...</p>}
      {message && <p role="status" aria-live="polite">{message}</p>}
      {data && <>
        <p class="commerce-sync">Las ventas e ingresos confirmados se calculan con pedidos registrados tras el pago en Stripe; las visitas y conversiones de GA4 solo reflejan a quienes aceptaron la analitica. No interpretes una diferencia entre ambas fuentes como ventas perdidas.</p>
        <div class="commerce-dashboard-totals">
          <div><span>Disponibles para reservar</span><strong>{available}</strong></div>
          <div><span>Unidades reservadas</span><strong>{inventory.reduce((total, v) => total + v.reserved_stock, 0)}</strong></div>
          <div><span>Unidades vendidas</span><strong>{inventory.reduce((total, v) => total + v.sold_stock, 0)}</strong></div>
          <div><span>Reservas activas</span><strong>{stats?.reservations ?? 0}</strong></div>
          <div><span>Reservas de Calendario 2027</span><strong>{data.calendarReservations?.count ?? "—"}</strong></div>
        </div>
        <section class="commerce-size-overview" aria-label="Stock por talla">
          {inventory.map((v: any) => <article class="commerce-size-stock" key={v.id}>
            <header><h3>{v.sku.split("-").at(-1)}</h3><span class={v.available_stock === 0 ? "commerce-stock-empty" : "commerce-stock-available"}>{v.available_stock === 0 ? "Sin disponibles" : "Disponible"}</span></header>
            <strong class="commerce-size-quantity">{v.available_stock}<small>disponibles</small></strong>
            <dl><div><dt>Reservadas</dt><dd>{v.reserved_stock}</dd></div><div><dt>Vendidas</dt><dd>{v.sold_stock}</dd></div><div><dt>Pendientes de vender</dt><dd>{v.available_stock + v.reserved_stock}</dd></div></dl>
          </article>)}
        </section>
      </>}
      <nav class="commerce-admin-nav" aria-label="Gestion comercial">
        <button class="btn btn-ghost" aria-pressed={view === "waitlist"} onClick={() => { setView("waitlist"); setPage(0); }}>Lista de espera</button>
        <a class="btn btn-ghost" href="/api/commerce-export">Exportar pedidos pagados</a>
        <button
          class="btn btn-ghost"
          aria-pressed={view === "reservations"}
          onClick={() => {
            setView("reservations");
            setPage(0);
          }}
        >
          Reservas
        </button>
        <button
          class="btn btn-ghost"
          aria-pressed={view === "orders"}
          onClick={() => {
            setView("orders");
            setPage(0);
            setCalendarPage(0);
          }}
        >
          Pedidos
        </button>
        <button
          class="btn btn-ghost"
          disabled={busy}
          onClick={() => action("mail")}
        >
          Procesar correos pendientes
        </button>
      </nav>
      {data?.campaign && <CampaignSettings campaign={data.campaign} busy={busy} onSave={(config) => action("campaign-configure", undefined, { config })} onActivate={() => action("campaign-activate")} disabled={data.reservationMode} />}
      {data && <div class="commerce-stats">
        <span><strong>{data.campaign.edition_total ?? "Pendiente"}</strong>Total de edicion</span>
        <span><strong>{data.waiting}</strong>En lista de espera</span>
        <span><strong>{data.expired}</strong>Reservas expiradas</span>
      </div>}
      {data?.legalPending?.length > 0 && <details><summary>Revision legal pendiente</summary><ul>{data.legalPending.map((text: string) => <li key={text}>{text}</li>)}</ul></details>}
      {stats && (
        <div class="commerce-stats">
          <span>
            <strong>{stats.reservations}</strong>Reservas activas
          </span>
          <span>
            <strong>{stats.reservedUnits}</strong>Unidades reservadas
          </span>
          <span>
            <strong>{formatMoney(stats.potentialValue)}</strong>Valor potencial
            de reservas
          </span>
          <span>
            <strong>{formatMoney(stats.collectedRevenue)}</strong>Ingresos
            cobrados netos de reembolsos
          </span>
          <span>
            <strong>{stats.paidOrders}</strong>Pedidos pagados
          </span>
          <span>
            <strong>{stats.paidUnits}</strong>Unidades vendidas
          </span>
          <span>
            <strong>{stats.pendingEmails}</strong>Correos pendientes (
            {stats.reviewEmails} en revision)
          </span>
        </div>
      )}
      <details class="commerce-inventory">
      <summary>Consultar inventario por talla</summary>
      <div class="commerce-table-wrap">
        <table>
          <caption>Inventario</caption>
          <thead>
            <tr>
              <th>SKU / talla / color</th>
              <th>Stock vendible</th>
              <th>Promocionales registradas</th>
              <th>Reservado</th>
              <th>Vendido</th>
              <th>Disponible</th>
              <th>Lista de espera</th>
            </tr>
          </thead>
          <tbody>
            {data?.inventory.map((v: any) => (
              <tr key={v.id}>
                <th scope="row">
                  {v.sku}
                  <small>
                    {v.name} · {v.color}
                  </small>
                </th>
                <td>{v.physical_stock}</td>
                <td>{v.promotional_stock}</td>
                <td>{v.reserved_stock}</td>
                <td>{v.sold_stock}</td>
                <td>{v.available_stock}</td>
                <td><button class="btn btn-ghost" disabled={busy || v.available_stock < 1} onClick={() => action("invite-next", undefined, { sku: v.sku })}>Invitar siguiente</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>
      {view === "orders" && data && <CalendarReservations
        reservations={data.calendarReservations}
        onPage={setCalendarPage}
      />}
      {view === "orders" && data && <CalendarPaidOrders
        orders={data.calendarPaidOrders ?? []}
        count={data.calendarPaidOrdersCount ?? 0}
      />}
      <div class="commerce-table-wrap commerce-reservations-table" role="region" aria-label="Listado de reservas y pedidos" tabIndex={0}>
        <table>
          <caption>{view === "orders" ? "Pedidos de camisetas" : view === "waitlist" ? "Lista de espera" : "Reservas"}</caption>
          <thead>
            <tr>
              <th>Reserva / nombre</th>
              <th>Direccion de entrega</th>
              <th>Talla y cantidad</th>
              <th>Total camisetas</th>
              <th>{view === "orders" ? "Total cobrado" : "Valor reservado"}</th>
              <th>Estado</th>
              <th>Detalle y acciones</th>
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((r: any) => (
              <tr key={r.id}>
                <th scope="row">
                  <span class="commerce-reference">{r.number ?? r.reservation_number}</span>
                  <small>{r.customer_name}</small>
                  <small>{r.customer_email}</small>
                </th>
                <td class="commerce-delivery-address">
                  {r.shipping_address ? <AddressSummary address={r.shipping_address} /> : <span>Direccion pendiente</span>}
                </td>
                <td>
                  <ul class="commerce-size-list">
                    {(r.reservation_items ?? r.commerce_order_items ?? []).map((item: any) => (
                      <li key={item.id ?? item.sku}><strong>{item.size}</strong>: {item.quantity} {item.quantity === 1 ? "camiseta" : "camisetas"}</li>
                    ))}
                  </ul>
                </td>
                <td>{r.total_quantity}</td>
                <td>
                  {formatMoney(r.paidOrder?.total ?? r.total ?? r.total_price_snapshot)}
                  <small>IVA y envio incluidos</small>
                  {r.paidOrder && <small>Importe cobrado en el pedido confirmado</small>}
                  {(view === "orders" || r.paidOrder) && <AdminSaleUnitPrices order={r.paidOrder ?? r} />}
                </td>
                <td>{RESERVATION_STATUS[r.status]}{view === "orders" && <OwnerShipmentDeclaration order={r} />}</td>
                <td>
                  <details>
                    <summary>Ver detalle</summary>
                    <p>{r.customer_phone}</p>
                    <p>Creada: {new Date(r.created_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}</p>
                    {r.expires_at && <p>Fecha limite: {new Date(r.expires_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}</p>}
                    {r.stripe_checkout_session_id && <p class="commerce-reference">Stripe: {r.stripe_checkout_session_id}</p>}
                    {r.order_id && <p class="commerce-reference">Pedido: {r.order_id}</p>}
                    {view !== "orders" && <p>Marketing: {r.marketing_consent ? "Aceptado" : "No aceptado"}</p>}
                    {view !== "orders" ? (
                      <>
                        {r.paidOrder ? <>
                          <p>Pedido confirmado: {r.paidOrder.number}</p>
                          <AdminOrderPricing order={r.paidOrder} />
                          <p>Importe de la reserva original: {formatMoney(r.total_price_snapshot)}</p>
                        </> : <ItemsSummary
                          items={r.reservation_items}
                          total={r.total_price_snapshot}
                        />}
                        <a href={`/reservas/gestionar?id=${r.id}`}>
                          Ver reserva
                        </a>
                        <div class="commerce-actions">
                          <button
                            class="btn btn-ghost"
                            disabled={
                              busy ||
                              ![
                                "WAITLIST",
                                "RESERVED",
                                "PURCHASE_AVAILABLE",
                                "PAYMENT_FAILED",
                                "PAYMENT_PENDING",
                              ].includes(r.status)
                            }
                            onClick={() => action("cancel", r.id)}
                          >
                            Cancelar
                          </button>
                          <button
                            class="btn btn-ghost"
                            disabled={busy}
                            onClick={() => action("resend", r.id)}
                          >
                            Reenviar email
                          </button>
                          <button
                            class="btn btn-primary"
                            disabled={
                              busy ||
                              data.reservationMode ||
                              r.status !== "RESERVED"
                            }
                            onClick={() => action("open", r.id)}
                          >
                            Abrir compra
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p>Reserva: {r.reservation_number}</p>
                        <AdminOrderPricing order={r} />
                        <Fulfillment
                          order={r}
                          busy={busy}
                          onSave={(extra) => action("fulfillment", r.id, extra)}
                          onChange={refresh}
                        />
                      </>
                    )}
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data?.rows.length === 0 && <p>No hay registros.</p>}
      <div class="commerce-admin-nav">
        <button
          class="btn btn-ghost"
          disabled={page === 0}
          onClick={() => setPage(page - 1)}
        >
          Anterior
        </button>
        <span>Pagina {page + 1}{data ? ` de ${Math.max(1, Math.ceil(data.count / 20))} · ${data.count} registros` : ""}</span>
        <button
          class="btn btn-ghost"
          disabled={!data || (page + 1) * 20 >= data.count}
          onClick={() => setPage(page + 1)}
        >
          Siguiente
        </button>
      </div>
    </section>
  );
}
export function CalendarPaidOrders({ orders, count }: {
  orders: any[];
  count: number;
}) {
  const statusLabel: Record<string, string> = {
    PAID: "Pagado",
    PARTIALLY_REFUNDED: "Reembolso parcial",
    REFUNDED: "Reembolsado",
  };
  return <section aria-label="Pedidos pagados de Calendario 2027">
    <h3>Pedidos pagados · Calendario Imperial 2027 <small>({count})</small></h3>
    <p>Compras confirmadas por Stripe y registradas mediante webhook. Se muestran aparte de los pedidos de camisetas y no afectan a su inventario.</p>
    <div class="commerce-table-wrap" role="region" aria-label="Pedidos pagados del calendario" tabIndex={0}>
      <table>
        <caption>Calendario Imperial 2027 · Pagos confirmados</caption>
        <thead><tr><th>Comprador</th><th>Dirección de envío</th><th>Fecha de pago</th><th>Importe</th><th>Estado</th><th>Referencia Stripe</th></tr></thead>
        <tbody>{orders.map((order: any) => {
          const address = order.shipping_address ?? {};
          const addressText = [address.name, address.line1, address.line2, address.postal_code,
            address.city, address.state, address.country].filter(Boolean).join(", ");
          return <tr key={order.id}>
            <th scope="row">Calendario Imperial 2027<small>{order.customer_name}</small><small>{order.customer_email}</small></th>
            <td class="commerce-delivery-address">{addressText || "Dirección no disponible"}</td>
            <td><time dateTime={order.paid_at}>{new Date(order.paid_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}</time></td>
            <td>{formatMoney(Number(order.total) - Number(order.refunded_amount ?? 0))}<small>Pagado: {formatMoney(Number(order.total))}</small>{Number(order.refunded_amount ?? 0) > 0 && <small>Reembolsado: {formatMoney(Number(order.refunded_amount))}</small>}</td>
            <td>{statusLabel[order.status] ?? order.status}</td>
            <td><code class="commerce-reference">{order.stripe_checkout_session_id}</code></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {!orders.length && <p>No hay pedidos pagados de calendario en esta página.</p>}
  </section>;
}
export function CalendarReservations({ reservations, onPage }: {
  reservations: { rows: { id: string; email: string; created_at: string }[]; count: number; page: number } | null;
  onPage: (page: number) => void;
}) {
  return <section aria-label="Reservas de Calendario 2027">
    <h3>Reservas de Calendario 2027 {reservations && <small>({reservations.count})</small>}</h3>
    <p>Solicitudes de reserva por correo. No se ha cobrado ningún importe; no se incluyen en los pedidos pagados ni en el stock de camisetas.</p>
    {reservations ? <>
      <div class="commerce-table-wrap" role="region" aria-label="Listado de reservas de calendario" tabIndex={0}>
        <table>
          <caption>Calendario 2027 · Pendiente de pago</caption>
          <thead><tr><th>Producto</th><th>Correo electrónico</th><th>Fecha de reserva</th><th>Estado</th></tr></thead>
          <tbody>{reservations.rows.map(row => <tr key={row.id}>
            <th scope="row">Calendario 2027</th>
            <td>{row.email}</td>
            <td><time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}</time></td>
            <td>Pendiente de pago</td>
          </tr>)}</tbody>
        </table>
      </div>
      {!reservations.rows.length && <p>No hay reservas de calendario en esta página.</p>}
      <div class="commerce-admin-nav">
        <button class="btn btn-ghost" disabled={reservations.page === 0} onClick={() => onPage(reservations.page - 1)}>Anterior</button>
        <span>Página {reservations.page + 1} de {Math.max(1, Math.ceil(reservations.count / 20))} · {reservations.count} reservas</span>
        <button class="btn btn-ghost" disabled={(reservations.page + 1) * 20 >= reservations.count} onClick={() => onPage(reservations.page + 1)}>Siguiente</button>
      </div>
    </> : <p role="alert">No se han podido consultar las reservas del calendario. Pulsa Actualizar para reintentar.</p>}
  </section>;
}
function CampaignSettings({ campaign, busy, disabled, onSave, onActivate }: {
  campaign: any; busy: boolean; disabled: boolean; onSave: (config: Record<string, unknown>) => void; onActivate: () => void;
}) {
  const [draft, setDraft] = useState(campaign);
  useEffect(() => setDraft(campaign), [campaign.updated_at]);
  return <details><summary>Campana de pre-reservas</summary>
    <form onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
      <fieldset disabled={busy || campaign.purchase_activated}>
        <legend>Configuracion</legend>
        <label>Total de edicion (pendiente si esta vacio)<input type="number" min="1" step="1" value={draft.edition_total ?? ""} onInput={(e) => setDraft({ ...draft, edition_total: e.currentTarget.value ? Number(e.currentTarget.value) : null })} /></label>
        <label>Maximo por pre-reserva (vacio: solo limita el stock)<input type="number" min="1" max="50" step="1" value={draft.max_reservation_quantity ?? ""} onInput={(e) => setDraft({ ...draft, max_reservation_quantity: e.currentTarget.value ? Number(e.currentTarget.value) : null })} /></label>
        <label>Ventana de compra (horas)<input type="number" required min="1" max="8760" step="1" value={draft.purchase_window_hours} onInput={(e) => setDraft({ ...draft, purchase_window_hours: Number(e.currentTarget.value) })} /></label>
        {([['reservations_open_at', 'Inicio de pre-reservas (UTC)'], ['purchase_open_at', 'Inicio de compra prioritaria (UTC)']] as const).map(([key, label]) => <label key={key}>{label}
          <input type="datetime-local" value={draft[key] ? new Date(draft[key]).toISOString().slice(0, 16) : ""} onInput={(e) => setDraft({ ...draft, [key]: e.currentTarget.value ? new Date(`${e.currentTarget.value}:00Z`).toISOString() : null })} />
        </label>)}
        <button class="btn btn-ghost" type="submit">Guardar campana</button>
      </fieldset>
    </form>
    <p>Estado: {campaign.purchase_activated ? "Compra prioritaria activada" : "Compra prioritaria desactivada"}</p>
    <button class="btn btn-primary" disabled={busy || disabled || campaign.purchase_activated} onClick={onActivate}>Activar periodo de compra</button>
  </details>;
}

function Fulfillment({
  order,
  busy,
  onSave,
  onChange,
}: {
  order: any;
  busy: boolean;
  onSave: (data: Record<string, string>) => void;
  onChange: () => Promise<void>;
}) {
  const [carrier, setCarrier] = useState(order.carrier ?? "Correos"),
    [tracking, setTracking] = useState(order.tracking_number ?? "");
  const next: Record<string, string> = {
    READY_FOR_FULFILLMENT: "PREPARING",
    PREPARING: "READY_TO_SHIP",
    READY_TO_SHIP: "SHIPPED",
  };
  return (
    <><form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ status: next[order.status], carrier, tracking });
      }}
    >
      <label>
        Transportista
        <input
          value={carrier}
          maxLength={80}
          onInput={(e) => setCarrier(e.currentTarget.value)}
        />
      </label>
      <label>
        Seguimiento
        <input
          value={tracking}
          maxLength={150}
          required={next[order.status] === "SHIPPED"}
          onInput={(e) => setTracking(e.currentTarget.value)}
        />
      </label>
      {next[order.status] && (
        <button class="btn btn-primary" disabled={busy}>
          Marcar: {RESERVATION_STATUS[next[order.status]]}
        </button>
      )}
    </form><DeliveryActions order={order} busy={busy} onChange={onChange} /></>
  );
}
