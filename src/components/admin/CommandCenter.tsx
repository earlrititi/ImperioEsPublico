import { useEffect, useState } from "preact/hooks";

type Economy = { mrr_cents: number; arr_cents: number; total_revenue_cents: number; shop_revenue_cents: number; subscription_revenue_cents: number; active_maestre: number; active_arcabucero: number; buyers: number };
type FunnelSummary = { generated_at: string; kpis: { entered: number; active: number; converted: number; conversion_rate: number | null; buyers: number; sent: number; delivered: number; clicked: number; unsubscribed: number; errors: number }; email_health: { delivery_rate: number | null; click_rate: number | null; bounce_rate: number | null; complaint_rate: number | null }; phases: { phase: number; label: string; people: number; share: number | null }[]; economy: Economy; previous: { entered: number; converted: number; total_revenue_cents: number } | null };
type CrmSummary = { report: { generated_at: string; audience: { eligible: number; captured: number; verified_accounts: number; unsubscribed: number; blocked: number }; health_24h: { accepted: number; delivered: number; bounced: number; complained: number; failed: number }; policy: { paused: boolean; kinds: string[] } }; alerts: string[]; sendsEnabled: boolean; ga4: { status: string; items: { key: string; sessions: number; purchases: number; revenue: number }[] } };
type FunnelRunSummary = { funnels: { flow: string; stages: { label: string; count: number }[]; inProgress: number }[]; paidOrders: number };
type AnalyticsSummary = { ga4?: { status: string; totals: { metrics: number[] }[] } };
const money = (cents: number | null | undefined) => typeof cents === "number" && Number.isFinite(cents) ? (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" }) : "No disponible";
const number = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("es-ES") : "No disponible";
const percent = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? `${(value * 100).toFixed(1)} %` : "Sin muestra";
const date = (value?: string) => value ? new Date(value).toLocaleString("es-ES", { timeZone: "Europe/Madrid", dateStyle: "short", timeStyle: "short" }) : "No consta";

export default function CommandCenter() {
  const [funnel, setFunnel] = useState<FunnelSummary | null>(null);
  const [crm, setCrm] = useState<CrmSummary | null>(null);
  const [runs, setRuns] = useState<FunnelRunSummary | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    const requests = [
      ["CRM y economía", "/api/admin/email-funnel?period=30d&pageSize=1", setFunnel],
      ["Salud operativa", "/api/admin/crm", setCrm],
      ["Recorridos de conversión", "/api/admin/funnel?days=30", setRuns],
      ["Analítica web", "/api/admin/analytics?days=30", setAnalytics],
    ] as const;
    Promise.all(requests.map(async ([label, url, setter]) => {
      try {
        const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
        const value = await response.json();
        if (!response.ok) throw new Error(value.error ?? `No se pudo cargar ${label.toLowerCase()}.`);
        setter(value as never);
        return null;
      } catch (error) {
        if (controller.signal.aborted) return null;
        return `${label}: ${error instanceof Error ? error.message : "fuente no disponible"}`;
      }
    })).then(results => setErrors(results.filter((item): item is string => Boolean(item))))
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [refresh]);

  const economy = funnel?.economy;
  const kpis = funnel?.kpis;
  const sessions = analytics?.ga4?.status === "available" ? analytics.ga4.totals[0]?.metrics[1] : undefined;
  const warnings = [...(crm?.alerts ?? []), ...(crm?.report.policy.paused ? ["La política comercial global está pausada."] : [])];
  const phaseMax = Math.max(1, ...(funnel?.phases ?? []).map(phase => phase.people));

  return <section class="command-center" aria-labelledby="command-center-title">
    <header class="command-center-heading"><div><span class="admin-eyebrow">VISIÓN TRANSVERSAL · ÚLTIMOS 30 DÍAS</span><h2 id="command-center-title">Centro de mando comercial</h2><p>CRM, ventas, automatizaciones y captación en una misma lectura.</p></div><div class="command-center-controls"><span class="command-center-status">{busy ? "Sincronizando fuentes…" : errors.length ? `${4 - errors.length}/4 fuentes disponibles` : "4 fuentes conectadas"}</span><button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)}>↻ Sincronizar</button></div></header>
    {errors.length > 0 && <div class="command-center-errors" role="status"><strong>Información parcial</strong>{errors.map(error => <p key={error}>{error}</p>)}Los datos de las fuentes no disponibles no se sustituyen por estimaciones.</div>}
    <div class="command-center-kpis">
      <article><span>Ingresos registrados · periodo</span><strong>{money(economy?.total_revenue_cents)}</strong><small>{money(economy?.shop_revenue_cents)} tienda · {money(economy?.subscription_revenue_cents)} suscripciones</small></article>
      <article><span>MRR actual</span><strong>{money(economy?.mrr_cents)}</strong><small>ARR estimado: {money(economy?.arr_cents)}</small></article>
      <article><span>Leads incorporados</span><strong>{number(kpis?.entered)}</strong><small>{number(kpis?.active)} activos · {number(kpis?.unsubscribed)} bajas</small></article>
      <article><span>Conversión CRM</span><strong>{percent(kpis?.conversion_rate)}</strong><small>{number(kpis?.converted)} conversiones verificadas</small></article>
      <article><span>Compradores</span><strong>{number(kpis?.buyers)}</strong><small>{number(economy ? economy.active_maestre + economy.active_arcabucero : undefined)} suscripciones activas</small></article>
      <article><span>Tráfico medido · GA4</span><strong>{number(sessions)}</strong><small>Sesiones con consentimiento · 30 días</small></article>
      <article><span>Entrega confirmada</span><strong>{percent(funnel?.email_health.delivery_rate)}</strong><small>{number(kpis?.delivered)} entregas · {number(kpis?.sent)} envíos</small></article>
      <article><span>Salud comercial · 24 h</span><strong>{crm ? `${crm.report.health_24h.bounced + crm.report.health_24h.complained + crm.report.health_24h.failed} incidencias` : "No disponible"}</strong><small>{crm ? `${number(crm.report.health_24h.delivered)} entregas confirmadas de ${number(crm.report.health_24h.accepted)} aceptados` : "Sin datos operativos"}</small></article>
    </div>

    <div class="command-center-lower">
      <section class="command-center-panel"><div class="command-center-panel-title"><div><span class="admin-eyebrow">ESTADO DEL CRM</span><h3>Recorrido de clientes</h3></div><a href="/admin/embudo">Abrir embudo ↗</a></div>
        {funnel?.phases.map(phase => <div class="command-phase" key={phase.phase}><div><span>{phase.label}</span><strong>{number(phase.people)}</strong></div><div class="command-phase-track"><i style={{ width: `${Math.max(0, phase.people / phaseMax * 100)}%` }}/></div></div>)}
        {!funnel && <p class="command-empty">Resumen del CRM no disponible.</p>}
        {funnel?.previous && <p class="command-footnote">Periodo anterior: {number(funnel.previous.entered)} leads · {number(funnel.previous.converted)} conversiones · {money(funnel.previous.total_revenue_cents)}.</p>}
      </section>
      <section class="command-center-panel"><div class="command-center-panel-title"><div><span class="admin-eyebrow">ACTIVIDAD POR CANAL</span><h3>Captación y automatizaciones</h3></div><a href="/admin/mail">Abrir comunicaciones ↗</a></div>
        {crm ? <><div class="command-channel-row"><span>Contactos capturados</span><strong>{number(crm.report.audience.captured)}</strong></div><div class="command-channel-row"><span>Elegibles para comunicación</span><strong>{number(crm.report.audience.eligible)}</strong></div><div class="command-channel-row"><span>Cuentas verificadas</span><strong>{number(crm.report.audience.verified_accounts)}</strong></div><div class="command-channel-row"><span>Bajas / bloqueados</span><strong>{number(crm.report.audience.unsubscribed)} / {number(crm.report.audience.blocked)}</strong></div><div class="command-channel-row"><span>Automatizaciones</span><strong>{crm.sendsEnabled ? "Aprobadas por configuración" : "Sin aprobación activa"}</strong></div><div class="command-channel-row"><span>Política global</span><strong>{crm.report.policy.paused ? "Pausada" : "Activa"}</strong></div></> : <p class="command-empty">Datos del CRM no disponibles.</p>}
        {crm?.ga4.status === "available" && <div class="command-attribution"><strong>Campañas con atribución GA4</strong>{crm.ga4.items.slice(0, 3).map(item => <div class="command-channel-row" key={item.key}><span>{item.key}</span><strong>{number(item.sessions)} sesiones · {number(item.purchases)} compras</strong></div>)}</div>}
      </section>
    </div>

    {warnings.length > 0 && <section class="command-center-warnings" aria-label="Alertas de operación"><strong>Atención operativa</strong>{warnings.map(warning => <p key={warning}>{warning}</p>)}</section>}
    {runs && <div class="command-center-footer"><span>Recorridos web medidos: {number(runs.funnels.reduce((sum, flow) => sum + flow.inProgress, 0))} en curso · {number(runs.paidOrders)} pedidos contabilizados.</span><span>Actualizado: {date(funnel?.generated_at)}</span></div>}
    <p class="command-center-disclaimer">Ingresos y MRR proceden del registro económico del CRM; GA4 solo mide visitas consentidas. Las compras atribuidas por GA4 no sustituyen pagos verificados. Los importes de suscripciones pueden tener histórico incompleto anterior a la conciliación. No se calcula beneficio sin costes completos.</p>
  </section>;
}
