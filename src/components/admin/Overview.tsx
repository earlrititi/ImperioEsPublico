import {useEffect,useState} from "preact/hooks";
import {formatMoney} from "../../config/commerce";
import CommandCenter from "./CommandCenter";
type Account={id:string;email:string;name:string;confirmed:boolean;plan:string;created_at:string;notifications:number};
type Notice={id:string;subject:string;customer_email:string;occurred_at:string;kind:string;delivery_status:string;source_url?:string};
type Result={accounts:Account[];notices:Notice[];subscriptions:{verified:{status:string}[];unresolved:unknown[];archived:unknown[]};reservations:{status:string;total_quantity:number}[];orders:FinancialOrder[];calendarOrders?:FinancialOrder[];orderNotices?:{status:string;delivery_status:string|null}[];checkouts:{status:string}[];interaction:{events?:unknown[]}};
type FinancialOrder={total:number;status:string;paid_at:string|null;refunded_amount?:number;pack_imperial?:boolean};
function Finance({orders,calendarOrders}:{orders:FinancialOrder[];calendarOrders:FinancialOrder[]}){
 const [days,setDays]=useState(30);
 const today=new Date().toISOString().slice(0,10);
 const end=Date.parse(today)+86400000;
 const start=end-days*86400000;
 const rows=[...orders.map(o=>({...o,product:o.pack_imperial?"Pack Imperial":"Camiseta"})),...calendarOrders.map(o=>({...o,product:"Calendario"}))].filter(o=>o.paid_at&&o.status!=="CANCELLED");
 const period=(a:number,b:number)=>rows.filter(o=>Date.parse(o.paid_at!)>=a&&Date.parse(o.paid_at!)<b);
 const current=period(start,end),previous=period(start-days*86400000,start);
 const gross=(r:FinancialOrder[])=>r.reduce((s,o)=>s+Number(o.total),0);
 const refunds=(r:FinancialOrder[])=>r.reduce((s,o)=>s+Number(o.refunded_amount??0),0);
 const net=(r:FinancialOrder[])=>gross(r)-refunds(r);
 const delta=net(previous)>0?((net(current)/net(previous)-1)*100).toFixed(1)+" %":"Sin base comparable";
 const step=days>90?7:days>30?3:1;
 const buckets=Array.from({length:Math.ceil(days/step)},(_,i)=>{const a=start+i*step*86400000;const b=Math.min(end,a+step*86400000);return {label:new Date(a).toLocaleDateString("es-ES",{day:"numeric",month:"short",timeZone:"UTC"}),value:net(period(a,b))};});
 const max=Math.max(1,...buckets.map(b=>b.value));
 const products=["Camiseta","Calendario","Pack Imperial"].map(product=>({product,rows:current.filter(o=>o.product===product)}));
 return <section class="finance-panel"><div class="admin-toolbar"><h2>Evolución comercial</h2><label>Periodo <select value={days} onChange={e=>setDays(Number(e.currentTarget.value))}>{[7,30,90,365].map(d=><option value={d}>{d} días</option>)}</select></label></div>
 <div class="admin-metrics"><div><span>Ventas brutas registradas</span><strong>{formatMoney(gross(current))}</strong></div><div><span>Reembolsos acumulados</span><strong>{formatMoney(refunds(current))}</strong></div><div><span>Importe tras reembolsos</span><strong>{formatMoney(net(current))}</strong></div><div><span>Pedidos pagados</span><strong>{current.length}</strong></div><div><span>Ticket medio bruto</span><strong>{formatMoney(current.length?Math.round(gross(current)/current.length):0)}</strong></div><div><span>Variación frente al periodo anterior</span><strong>{delta}</strong></div><div><span>Beneficio y margen</span><strong style={{fontSize:"18px"}}>Sin costes completos</strong></div></div>
 <h3>Evolución de ventas tras reembolsos</h3><div style={{display:"flex",alignItems:"end",gap:"3px",height:"180px",borderBottom:"1px solid #666",padding:"8px 0"}} role="img" aria-label="Gráfica de ventas por periodo">{buckets.map(b=><div title={b.label+": "+formatMoney(b.value)} style={{flex:1,minWidth:0,height:Math.max(1,b.value/max*100)+"%",background:"#c74650"}}/>)}</div><div style={{display:"flex",justifyContent:"space-between",fontSize:"12px"}}><span>{buckets[0]?.label}</span><span>{buckets.at(-1)?.label}</span></div>
 <details><summary>Consultar valores de la gráfica</summary><table><thead><tr><th>Inicio del tramo (UTC)</th><th>Importe</th></tr></thead><tbody>{buckets.map(b=><tr><td>{b.label}</td><td>{formatMoney(b.value)}</td></tr>)}</tbody></table></details>
 <h3>Ventas por producto</h3><div class="admin-table-wrap"><table><thead><tr><th>Producto</th><th>Pedidos</th><th>Bruto</th><th>Reembolsos</th><th>Importe resultante</th></tr></thead><tbody>{products.map(p=><tr><td>{p.product}</td><td>{p.rows.length}</td><td>{formatMoney(gross(p.rows))}</td><td>{formatMoney(refunds(p.rows))}</td><td>{formatMoney(net(p.rows))}</td></tr>)}</tbody></table></div><p>Fuente: pedidos registrados en Supabase, por fecha de pago UTC. Los reembolsos se atribuyen al pedido original. No incluye suscripciones, pagos históricos sin conciliar, IVA desglosado ni costes; no equivale a beneficio contable.</p></section>;
}
export function accountVerificationCounts(accounts: { confirmed: boolean }[]) {
  const confirmed = accounts.filter(account => account.confirmed).length;
  return { total: accounts.length, confirmed, pending: accounts.length - confirmed };
}
export default function Overview(){
  const [data,setData]=useState<Result|null>(null),[error,setError]=useState(""),[query,setQuery]=useState(""),[tab,setTab]=useState("accounts"),[refresh,setRefresh]=useState(0);
  const [verification,setVerification]=useState("all");
  useEffect(()=>{const controller=new AbortController();setError("");
    fetch("/api/admin/overview",{cache:"no-store",signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error??"No se pudo cargar el resumen.");return d;}).then(setData).catch(e=>{if(e.name!=="AbortError")setError(e.message);});return()=>controller.abort();},[refresh]);
  const date=(v:string)=>new Date(v).toLocaleString("es-ES",{timeZone:"Europe/Madrid"});
  const visible=(v:string)=>v.toLowerCase().includes(query.trim().toLowerCase());
  const accounts = data ? accountVerificationCounts(data.accounts) : null;
  const outstanding=data?.orderNotices?.filter(n=>n.status!=="SENT"||["bounced","complained","failed","suppressed"].includes(n.delivery_status??"")).length??0;
  const activeReservations=data?.reservations.filter(r=>["RESERVED","PURCHASE_AVAILABLE","PAYMENT_PENDING","PAYMENT_FAILED"].includes(r.status)).length??0;
  const failedReservations=data?.reservations.filter(r=>r.status==="PAYMENT_FAILED").length??0;
  const alerts=data?[...(outstanding?[{tone:"warning",title:"Avisos de pedidos",detail:`${outstanding} comunicaciones pendientes o con incidencia de entrega.`,href:"/admin/comercio",action:"Revisar pedidos"}]:[]),...(accounts?.pending?[{tone:"info",title:"Cuentas sin confirmar",detail:`${accounts.pending} personas todavía no han verificado su correo.`,href:"/admin/audiencia",action:"Ver audiencia"}]:[]),...(failedReservations?[{tone:"danger",title:"Pagos de reserva fallidos",detail:`${failedReservations} reservas tienen un intento de pago fallido.`,href:"/admin/comercio",action:"Resolver incidencias"}]:[])]:[];
  const delivery=(status:string)=>status==="received_in_owner_inbox"?"Recibido en Gmail":status==="delivered"?"Entregado":
    ["bounced","complained","failed","suppressed"].includes(status)?"Error de entrega":status==="review"?"Requiere revision":"Aceptado por proveedor";
  return <section class="admin-dashboard"><header class="admin-dashboard-hero"><div><span class="admin-eyebrow">EL IMPERIO ESPAÑOL · CENTRO DE MANDO</span><h1>Resumen ejecutivo</h1><p>Una visión unificada de ventas, clientes y actividad comercial.</p></div><div class="admin-dashboard-actions"><span class="admin-live-indicator"><i/>Datos privados · actualización manual</span><button onClick={()=>setRefresh(n=>n+1)}>↻ Actualizar</button></div></header>{error&&<p role="alert" class="admin-error">{error}</p>}{!data&&!error&&<p role="status" class="admin-loading">Cargando actividad comercial...</p>}
    {data&&<><CommandCenter/><Finance orders={data.orders} calendarOrders={data.calendarOrders??[]}/><section class="admin-alert-center" aria-labelledby="admin-alert-title"><div class="admin-alert-heading"><div><span class="admin-eyebrow">SEGUIMIENTO OPERATIVO</span><h2 id="admin-alert-title">Centro de alertas</h2></div><span class={`admin-alert-count ${alerts.length?"has-alerts":"is-clear"}`}>{alerts.length?`${alerts.length} por revisar`:"Todo al día"}</span></div>{alerts.length?<div class="admin-alert-grid">{alerts.map((alert,i)=><article class={`admin-alert-card is-${alert.tone}`} style={{animationDelay:`${i*80}ms`}}><span class="admin-alert-dot"/><div><h3>{alert.title}</h3><p>{alert.detail}</p><a href={alert.href}>{alert.action} <span aria-hidden="true">↗</span></a></div></article>)}</div>:<p class="admin-all-clear"><span aria-hidden="true">✓</span> No hay incidencias operativas detectadas en los datos disponibles.</p>}</section><div class="admin-dashboard-section-heading"><div><span class="admin-eyebrow">SALUD DEL NEGOCIO</span><h2>Indicadores principales</h2></div><span>Datos consolidados del panel</span></div><div class="admin-metrics admin-dashboard-metrics">
      <div><span>Cuentas registradas, incluidas pendientes</span><strong>{accounts?.total}</strong></div><div><span>Correos confirmados</span><strong>{accounts?.confirmed}</strong></div>
      <div><span>Pendientes de confirmar</span><strong>{accounts?.pending}</strong></div>
      <div><span>Suscripciones activas verificadas</span><strong>{data.subscriptions.verified.filter(s=>s.status==="active").length}</strong></div><div><span>Avisos registrados</span><strong>{data.notices.length}</strong></div>
      <div><span>Reservas activas</span><strong>{activeReservations}</strong></div>
      <div><span>Pedidos pagados</span><strong>{data.orders.filter(o=>!['CANCELLED','REFUNDED'].includes(o.status)).length}</strong></div>
      <div><span>Avisos de pedidos pendientes</span><strong>{outstanding}</strong></div>
      <div><span>Historicas archivadas</span><strong>{data.subscriptions.archived.length}</strong></div>
    </div><nav class="admin-dashboard-shortcuts" aria-label="Accesos rápidos"><a href="/admin/comercio"><span>01</span><strong>Ventas y stock</strong><small>Pedidos, reservas y productos</small><b>↗</b></a><a href="/admin/audiencia"><span>02</span><strong>Clientes y leads</strong><small>Perfiles, compras e intereses</small><b>↗</b></a><a href="/admin/embudo"><span>03</span><strong>Embudo comercial</strong><small>Captación y conversión</small><b>↗</b></a><a href="/admin/articles"><span>04</span><strong>Contenido</strong><small>Artículos y publicaciones</small><b>↗</b></a></nav>
    <div class="admin-toolbar" role="tablist" aria-label="Actividad"><button role="tab" aria-selected={tab==="accounts"} onClick={()=>setTab("accounts")}>Cuentas</button><button role="tab" aria-selected={tab==="notices"} onClick={()=>setTab("notices")}>Avisos de correo</button></div>
    <div class="admin-toolbar"><label>Buscar <input type="search" value={query} onInput={e=>setQuery(e.currentTarget.value)}/></label>
      {tab==="accounts"&&<label>Estado del correo <select value={verification} onChange={e=>setVerification(e.currentTarget.value)}><option value="all">Todos</option><option value="confirmed">Confirmados</option><option value="pending">Pendientes de confirmar</option></select></label>}</div>
    {tab==="accounts"&&<p>Una cuenta sin confirmar no es un lector verificado. Confirmar el correo no implica actividad ni consentimiento comercial.</p>}
    <div class="admin-table-wrap" role="tabpanel">{tab==="accounts"?<table><thead><tr><th>Nombre</th><th>Correo</th><th>Cuenta</th><th>Plan</th><th>Registro</th><th>Avisos</th></tr></thead><tbody>{data.accounts.filter(a=>visible(a.email+" "+a.name)&&(verification==="all"||(verification==="confirmed"?a.confirmed:!a.confirmed))).map(a=><tr key={a.id}><td>{a.name||"No facilitado"}</td><td>{a.email}</td><td>{a.confirmed?"Confirmada":"Pendiente de confirmar"}</td><td>{a.plan==="piquero"?"Piquero gratuito":a.plan==="arcabucero"?"Arcabucero":"Maestre de Campo"}</td><td>{date(a.created_at)}</td><td>{a.notifications}</td></tr>)}</tbody></table>:<table><thead><tr><th>Fecha</th><th>Aviso</th><th>Correo</th><th>Tipo</th><th>Entrega</th></tr></thead><tbody>{data.notices.filter(n=>visible(n.customer_email+" "+n.subject)).map(n=><tr key={n.id}><td>{date(n.occurred_at)}</td><td>{n.source_url?<a href={n.source_url} target="_blank" rel="noopener noreferrer">{n.subject}</a>:n.subject}</td><td>{n.customer_email}</td><td>{n.kind==="newsletter"?"Newsletter y PDF":n.kind==="registration"?"Registro gratuito":n.kind==="checkout_interest"?"Intento sin pago confirmado":n.kind==="paid_order"?"Pedido pagado":n.kind==="paid_subscription"?"Suscripcion pagada":"Manifiesto"}</td><td>{delivery(n.delivery_status)}</td></tr>)}</tbody></table>}</div></>}
  </section>;
}
