import { useEffect, useMemo, useState } from "preact/hooks";
type Price={id:string;active:boolean;currency:string;unitAmount:number|null;recurring:{interval:string;interval_count?:number}|null;type:string;nickname:string|null;lookupKey:string|null;taxBehavior:string|null};
type Product={id:string;name:string;description:string|null;active:boolean;images:string[];created:number;updated:number;defaultPriceId:string|null;prices:Price[];priceCount:number};
type Catalog={products:Product[];syncedAt:string;complete:boolean;truncated:boolean;counts:{products:number;activeProducts:number;archivedProducts:number;prices:number;activePrices:number}};
const money=(n:number|null,c:string)=>n===null?"Precio variable":new Intl.NumberFormat("es-ES",{style:"currency",currency:c.toUpperCase()}).format(n/100);
const date=(n:number)=>new Date(n*1000).toLocaleDateString("es-ES");
const interval=(p:Price)=>p.recurring?(p.recurring.interval_count&&p.recurring.interval_count>1?`cada ${p.recurring.interval_count} ${p.recurring.interval}`:p.recurring.interval==="month"?"mensual":p.recurring.interval==="year"?"anual":p.recurring.interval):"Pago único";
export default function StripeCatalog(){
 const [data,setData]=useState<Catalog|null>(null),[status,setStatus]=useState("all"),[query,setQuery]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(){setBusy(true);setError("");try{const r=await fetch("/api/admin/stripe-catalog",{cache:"no-store",credentials:"same-origin"});const j=await r.json();if(!r.ok)throw Error(j.error||"No se pudo consultar Stripe");setData(j);}catch(e){setError(e instanceof Error?e.message:"Error de conexión");}finally{setBusy(false);}}
 useEffect(()=>{void load();},[]);
 const visible=useMemo(()=>data?.products.filter(p=>(status==="all"||(status==="active"?p.active:!p.active))&&(p.name+" "+p.id+" "+(p.description||"")+" "+p.prices.map(x=>x.id+" "+(x.nickname||"")+" "+(x.lookupKey||"")).join(" ")).toLowerCase().includes(query.toLowerCase()))??[],[data,status,query]);
 return <section class="admin-stripe-catalog">
  <div class="admin-toolbar"><div><h1>Catálogo de Stripe</h1><p>Productos, precios únicos y recurrentes. Stripe es la fuente maestra.</p>{data&&<small>Consultado: {new Date(data.syncedAt).toLocaleString("es-ES")}</small>}</div><button onClick={()=>void load()} disabled={busy}>{busy?"Consultando…":"Actualizar desde Stripe"}</button></div>
  {error&&<p role="alert" class="admin-error">{error}</p>}{data?.truncated&&<p role="status">Catálogo parcial: se alcanzó el límite de paginación.</p>}
  {data&&<div class="admin-metrics"><div><span>Productos</span><strong>{data.counts.products}</strong></div><div><span>Activos</span><strong>{data.counts.activeProducts}</strong></div><div><span>Archivados</span><strong>{data.counts.archivedProducts}</strong></div><div><span>Precios</span><strong>{data.counts.prices}</strong></div><div><span>Precios activos</span><strong>{data.counts.activePrices}</strong></div></div>}
  <div class="admin-toolbar"><label>Buscar <input type="search" value={query} onInput={e=>setQuery(e.currentTarget.value)}/></label><label>Estado <select value={status} onChange={e=>setStatus(e.currentTarget.value)}><option value="all">Todos</option><option value="active">Activos</option><option value="archived">Archivados</option></select></label></div>
  <div class="admin-table-wrap"><table><thead><tr><th>Producto</th><th>ID</th><th>Precios</th><th>Estado</th><th>Creado</th></tr></thead><tbody>
  {visible.map(p=><tr key={p.id}><td><strong>{p.name}</strong>{p.description&&<small>{p.description}</small>}<small>{p.images.length} imágenes · actualizado {date(p.updated)}</small></td><td><code>{p.id}</code></td><td>{p.prices.length?p.prices.map(x=><div class="stripe-price-row" key={x.id}><strong>{money(x.unitAmount,x.currency)}</strong>{x.id===p.defaultPriceId&&<span class="stripe-default-price">Predeterminado</span>}<small>{x.nickname||interval(x)} · {x.active?"Activo":"Archivado"}{x.taxBehavior?` · IVA: ${x.taxBehavior}`:""}</small><code>{x.id}</code>{x.lookupKey&&<small>Clave: {x.lookupKey}</small>}</div>):"Sin precios"}</td><td>{p.active?"Activo":"Archivado"}</td><td>{date(p.created)}</td></tr>)}
  </tbody></table>{busy&&!data&&<p role="status">Consultando Stripe…</p>}{!busy&&!error&&!visible.length&&<p>No hay productos coincidentes.</p>}</div>
  <p class="admin-funnel-note">Vista de solo lectura. Los cambios comerciales se realizan en Stripe para evitar divergencias.</p>
 </section>;
}
