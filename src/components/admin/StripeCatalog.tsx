import { useEffect, useMemo, useState } from "preact/hooks";

type Product = {
  id: string; name: string; description: string | null; active: boolean;
  images: string[]; created: number; updated: number;
  defaultPrice: null | { id: string; active: boolean; currency: string; unitAmount: number | null; recurring: { interval: string } | null; type: string };
};
export default function StripeCatalog() {
  const [products, setProducts] = useState<Product[]>([]);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [syncedAt, setSyncedAt] = useState("");
  async function load() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/stripe-catalog", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo consultar Stripe.");
      setProducts(data.products); setSyncedAt(data.syncedAt);
    } catch (e) { setError(e instanceof Error ? e.message : "Error de conexión con Stripe."); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  const visible = useMemo(() => products.filter(p =>
    (status === "all" || (status === "active" ? p.active : !p.active)) &&
    (p.name + " " + p.id + " " + (p.description || "")).toLowerCase().includes(query.toLowerCase())
  ), [products, status, query]);
  const money = (amount: number | null, currency: string) => amount === null ? "Precio variable" :
    new Intl.NumberFormat("es-ES", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);
  return <section class="admin-stripe-catalog">
    <div class="admin-toolbar"><div><h1>Catálogo de Stripe</h1><p>Lectura directa de Stripe en tiempo real. Stripe es la fuente maestra; no se duplican productos en una tabla paralela.</p>{syncedAt && <small>Consultado: {new Date(syncedAt).toLocaleString("es-ES")}</small>}</div><button onClick={() => void load()} disabled={busy}>{busy ? "Consultando…" : "Actualizar desde Stripe"}</button></div>
    {error && <p role="alert">{error}</p>}
    <div class="admin-toolbar"><label>Buscar <input type="search" value={query} onInput={e => setQuery(e.currentTarget.value)} /></label><label>Estado <select value={status} onChange={e => setStatus(e.currentTarget.value)}><option value="all">Todos</option><option value="active">Activos</option><option value="archived">Archivados</option></select></label></div>
    <div class="admin-metrics"><div><span>Productos recibidos de Stripe</span><strong>{products.length}</strong></div><div><span>Activos</span><strong>{products.filter(p => p.active).length}</strong></div><div><span>Archivados</span><strong>{products.filter(p => !p.active).length}</strong></div></div>
    <div class="admin-table-wrap"><table><thead><tr><th>Producto</th><th>ID Stripe</th><th>Precio predeterminado</th><th>Estado</th><th>Creado</th></tr></thead><tbody>
      {visible.map(p => <tr key={p.id}><td><strong>{p.name}</strong>{p.description && <small>{p.description}</small>}</td><td><code>{p.id}</code></td><td>{p.defaultPrice ? <>{money(p.defaultPrice.unitAmount, p.defaultPrice.currency)}<small>{p.defaultPrice.id}{p.defaultPrice.recurring ? ` · ${p.defaultPrice.recurring.interval}` : ""}</small></> : "Sin precio predeterminado"}</td><td>{p.active ? "Activo" : "Archivado"}</td><td>{new Date(p.created * 1000).toLocaleDateString("es-ES")}</td></tr>)}
    </tbody></table>{!busy && !error && !visible.length && <p>No hay productos que coincidan.</p>}</div>
  </section>;
}
