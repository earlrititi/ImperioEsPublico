import { useEffect, useMemo, useState } from "preact/hooks";

type Price = {
  id: string; active: boolean; currency: string; unitAmount: number | null;
  recurring: { interval: string; interval_count?: number } | null; type: string;
  nickname: string | null; lookupKey: string | null; created: number; taxBehavior: string | null;
};
type Product = {
  id: string; name: string; description: string | null; active: boolean;
  images: string[]; created: number; updated: number; defaultPriceId: string | null;
  defaultPrice: Price | null; prices: Price[]; priceCount: number;
};
type Catalog = {
  products: Product[]; syncedAt: string; complete: boolean; truncated: boolean;
  counts: { products: number; activeProducts: number; archivedProducts: number; prices: number; activePrices: number };
};
const money = (amount: number | null, currency: string) => amount === null ? "Precio variable" :
  new Intl.NumberFormat("es-ES", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);
const date = (timestamp: number) => new Date(timestamp * 1000).toLocaleDateString("es-ES");
const interval = (price: Price) => price.recurring
  ? (price.recurring.interval_count && price.recurring.interval_count > 1
    ? `cada ${price.recurring.interval_count} ${price.recurring.interval === "month" ? "meses" : price.recurring.interval === "year" ? "años" : price.recurring.interval}`
    : price.recurring.interval === "month" ? "mensual" : price.recurring.interval === "year" ? "anual" : price.recurring.interval)
  : "Pago único";
export default function StripeCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/stripe-catalog", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo consultar Stripe.");
      setCatalog(data);
    } catch (e) { setError(e instanceof Error ? e.message : "Error de conexión con Stripe."); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  const visible = useMemo(() => (catalog?.products ?? []).filter(p =>
    (status === "all" || (status === "active" ? p.active : !p.active)) &&
    (p.name + " " + p.id + " " + (p.description || "") + " " + p.prices.map(price => price.id + " " + (price.nickname ?? "") + " " + (price.lookupKey ?? "")).join(" ")).toLowerCase().includes(query.toLowerCase())
  ), [catalog, status, query]);
  return <section class="admin-stripe-catalog">
    <div class="admin-toolbar"><div><h1>Catálogo de Stripe</h1><p>Sincronización de lectura completa: productos, precios únicos y recurrentes, estado y claves de consulta. Stripe sigue siendo la fuente maestra.</p>{catalog?.syncedAt && <small>Consultado: {new Date(catalog.syncedAt).toLocaleString("es-ES")}</small>}</div><button onClick={() => void load()} disabled={busy}>{busy ? "Consultando…" : "Actualizar desde Stripe"}</button></div>
    {error && <p role="alert">{error}</p>}
    {catalog?.truncated && <p role="status">Catálogo parcial: se ha alcanzado el límite de seguridad de paginación. Vuelve a consultar o revisa el catálogo en Stripe.</p>}
    {catalog && <div class="admin-metrics">
      <div><span>Productos</span><strong>{catalog.counts.products}</strong></div>
      <div><span>Productos activos</span><strong>{catalog.counts.activeProducts}</strong></div>
      <div><span>Productos archivados</span><strong>{catalog.counts.archivedProducts}</strong></div>
      <div><span>Precios totales</span><strong>{catalog.counts.prices}</strong></div>
      <div><span>Precios activos</span><strong>{catalog.counts.activePrices}</strong></div>
    </div>}
    <div class="admin-toolbar"><label>Buscar producto o precio <input type="search" value={query} onInput={e => setQuery(e.currentTarget.value)} /></label><label>Estado <select value={status} onChange={e => setStatus(e.currentTarget.value)}><option value="all">Todos</option><option value="active">Activos</option><option value="archived">Archivados</option></select></label></div>
    <div class="admin-table-wrap"><table><thead><tr><th>Producto</th><th>ID Stripe</th><th>Precios y tarifas</th><th>Estado</th><th>Creado</th></tr></thead><tbody>
      {visible.map(p => <tr key={p.id}><td><strong>{p.name}</strong>{p.description && <small>{p.description}</small>}<small>{p.images.length} imágenes · actualizado {date(p.updated)}</small></td>
        <td><code>{p.id}</code></td>
        <td>{p.prices.length ? <div class="stripe-price-list">{p.prices.map(price => <div class="stripe-price-row" key={price.id}>
          <strong>{money(price.unitAmount, price.currency)}</strong>{price.id === p.defaultPriceId && <span class="stripe-default-price">Predeterminado</span>}
          <small>{price.nickname || interval(price)} · {price.active ? "Activo" : "Archivado"}{price.taxBehavior ? ` · IVA: ${price.taxBehavior}` : ""}</small>
          <code>{price.id}</code>{price.lookupKey && <small>Clave: {price.lookupKey}</small>}
        </div>)}</div> : <span>Sin precios</span>}</td>
        <td>{p.active ? "Activo" : "Archivado"}</td><td>{date(p.created)}</td></tr>)}
    </tbody></table>{busy && !catalog && <p role="status">Consultando productos y precios de Stripe…</p>}{!busy && !error && !visible.length && <p>No hay productos que coincidan.</p>}</div>
    <p class="admin-funnel-note">Vista de solo lectura. Los cambios de productos, precios, impuestos y suscripciones deben realizarse en Stripe para evitar divergencias entre sistemas.</p>
  </section>;
}
