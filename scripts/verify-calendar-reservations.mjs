import assert from "node:assert/strict";
import { Socket } from "node:net";

Socket.prototype.connect = () => { throw Error("Real network forbidden in calendar fixtures"); };
Object.assign(process.env, {
  PUBLIC_SITE_URL: "https://imperioes.com", PUBLIC_SUPABASE_URL: "https://fixture.supabase.co",
  PUBLIC_SUPABASE_ANON_KEY: "fixture-anon", SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
  RATE_LIMIT_SECRET: "fixture-rate-limit", RESEND_API_KEY: "re_fixture",
  COMMERCE_EMAIL_MODE: "live",
});
const admin = { id: "24f42701-98e0-4716-810c-363ae1cc8fa2", email: "fixture@example.invalid",
  email_confirmed_at: "2026-10-01T00:00:00Z", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const expires = Math.floor(Date.now()/1000) + 3600;
const token = `${encode({alg:"HS256",typ:"JWT"})}.${encode({sub:admin.id,exp:expires,role:"authenticated"})}.fixture`;
const cookie = `sb-fixture-auth-token=base64-${encode({access_token:token,refresh_token:"fixture",token_type:"bearer",expires_at:expires,expires_in:3600,user:admin})}`;
const existing = {id:"00000000-0000-4000-8000-000000000001",email:"anterior@example.invalid",source:"calendario",created_at:"2026-12-15T10:00:00Z"};
const leads = [existing,{...existing,id:"00000000-0000-4000-8000-000000000002",email:"camiseta@example.invalid",source:"tshirt_20_popup"}];
const events = new Map(), sends=[], history=[];
let adminReads=0, providerFails=false;
const json=(value,status=200,headers={})=>Response.json(value,{status,headers});
globalThis.fetch=async(input,init)=>{
  const req=input instanceof Request?input:new Request(input,init),u=new URL(req.url),m=req.method;
  const body=["GET","HEAD"].includes(m)?null:await req.json();
  if(u.pathname==="/auth/v1/user")return json(admin);
  if(u.pathname==="/rest/v1/rpc/consume_rate_limit")return json(true);
  if(u.pathname==="/rest/v1/marketing_leads"){
    assert.equal(u.searchParams.get("source"),m==="POST"?null:"eq.calendario");
    if(m==="POST"){
      assert.equal(body.source,"calendario");assert.equal(body.marketing_version,null);assert.equal(body.marketing_accepted_at,null);
      if(leads.some(l=>l.email===body.email&&l.source===body.source))return json({code:"23505"},409);
      leads.push({...body,id:`00000000-0000-4000-8000-${String(leads.length+1).padStart(12,"0")}`,created_at:"2026-12-16T17:00:00Z"});
      return json([]);
    }
    const rows=leads.filter(l=>l.source==="calendario");
    if(u.searchParams.has("email"))return json(rows.filter(l=>"eq."+l.email===u.searchParams.get("email")).map(l=>({id:l.id})));
    adminReads++;
    assert.equal(u.searchParams.get("select"),"id,email,created_at");
    if(m==="HEAD")return new Response(null,{headers:{"Content-Range":`0-${rows.length-1}/${rows.length}`}});
    assert.equal(u.searchParams.get("order"),"created_at.desc,id.desc");
    const start=Number(u.searchParams.get("offset")??0), limit=Number(u.searchParams.get("limit")??20);
    const result=rows.slice().reverse().slice(start,start+limit).map(({id,email,created_at})=>({id,email,created_at}));
    return json(result,200,{"Content-Range":`${start}-${start+result.length-1}/${rows.length}`});
  }
  if(u.pathname==="/rest/v1/stripe_webhook_events"){
    if(m==="POST"){
      if(events.has(body.event_id))return json({code:"23505"},409);
      events.set(body.event_id,{...body,attempts:1,received_at:new Date().toISOString()});return json([]);
    }
    const id=u.searchParams.get("event_id")?.replace("eq.","");
    if(m==="GET")return json(events.get(id));
    Object.assign(events.get(id),body);
    return json(u.searchParams.has("select")?{event_id:id}:[]);
  }
  if(u.pathname==="/rest/v1/admin_notification_history"){history.push(body);return json([]);}
  if(u.hostname==="api.resend.com"&&u.pathname==="/emails"){
    sends.push({body,key:req.headers.get("idempotency-key")});
    return providerFails?json({name:"application_error",message:"Fixture unavailable"},500):json({id:"mail-fixture"});
  }
  if(u.pathname==="/rest/v1/rpc/commerce_summary")return json({paidOrders:0,collectedRevenue:0});
  if(["/rest/v1/product_variants","/rest/v1/commerce_orders","/rest/v1/reservations"].includes(u.pathname))return m==="HEAD"?new Response(null,{headers:{"Content-Range":"*/0"}}):json([],200,{"Content-Range":"*/0"});
  if(u.pathname==="/rest/v1/commerce_campaign")return json({id:"shirt-first-edition"});
  throw Error(`Unexpected fixture ${m} ${u.pathname}`);
};
const {default:app}=await import("../.vercel/output/functions/_render.func/dist/server/entry.mjs");
const base="https://imperioes.com";
const reserve=email=>app.fetch(new Request(base+"/api/calendario-lead",{method:"POST",headers:{origin:base,"content-type":"application/json"},body:JSON.stringify({email})}));
const list=(query="",authenticated=true)=>app.fetch(new Request(base+"/api/commerce-admin?view=orders"+query,{headers:authenticated?{cookie}:{}}));
assert.equal((await list("",false)).status,403);assert.equal(adminReads,0);
let res=await reserve(" NUEVO@example.invalid ");assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,existing:false});
assert.deepEqual(sends[0].body.to,["earlrititi@gmail.com","imperio_e@hotmail.com"]);assert.match(sends[0].body.subject,/Calendario 2027/);assert.match(sends[0].body.text,/nuevo@example.invalid/);
assert.match(sends[0].body.text,/no se ha realizado ningún cobro/);assert.equal(history.length,1);
res=await reserve("nuevo@example.invalid");assert.deepEqual(await res.json(),{ok:true,existing:true});assert.equal(sends.length,1);
res=await list();assert.equal(res.status,200);assert.match(res.headers.get("cache-control"),/no-store/);
let data=await res.json();assert.equal(data.calendarReservations.count,2);assert.deepEqual(data.calendarReservations.rows.map(r=>r.email),["nuevo@example.invalid","anterior@example.invalid"]);assert.equal(data.stats.paidOrders,0);assert.equal(data.stats.collectedRevenue,0);
res=await list("&calendarPage=1");assert.equal(res.status,200);data=await res.json();assert.equal(data.calendarReservations.count,2);assert.equal(data.calendarReservations.page,1);assert.deepEqual(data.calendarReservations.rows,[]);
providerFails=true;
res=await reserve("retry@example.invalid");assert.equal(res.status,200);assert.equal([...events.values()].at(-1).status,"failed");
providerFails=false;
res=await reserve("retry@example.invalid");assert.deepEqual(await res.json(),{ok:true,existing:true});
assert.equal(sends.at(-1).key,sends.at(-2).key);assert.equal([...events.values()].at(-1).status,"completed");
process.env.COMMERCE_EMAIL_MODE="test";process.env.COMMERCE_TEST_EMAIL="test@example.invalid";
res=await reserve("sandbox@example.invalid");assert.equal(res.status,200);assert.equal(sends.at(-1).body.to,"test@example.invalid");
console.log("Calendar: two recipients, normalized unique reservation, historical and new entries, admin-only list, pagination, payment totals unchanged, retry and test routing verified. No real emails or records.");
