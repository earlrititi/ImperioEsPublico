import type { APIRoute } from "astro";
import { database, failure, limited, privateJson, requestBody, requireAdmin, rpc } from "../../../lib/reservations";
import { renderAdminMail, validateMail } from "../../../lib/admin-mail-template";
import { mailApproval, verifyMailApproval } from "../../../lib/admin-mail";
import { NEWSLETTER_SEGMENTS, newsletterAudience } from "../../../lib/newsletter-audience";
import { UUID } from "../../../lib/reservation-validation";
import { auditAdmin } from "../../../lib/admin-data";
import { corporateEmailPreview } from "../../../lib/corporate-email";
export const prerender = false;
export const GET: APIRoute = async context => {
  try {
    await requireAdmin(context);
    const result = await (await database()).from("newsletter_campaigns").select("*").order("created_at",{ascending:false}).limit(100);
    if(result.error) throw new Error("DATABASE_UNAVAILABLE");
    const logs=await (await database()).from("email_logs").select("campaign_id,status,delivery_status,provider_delivery_confirmed_at,provider_message_id").not("campaign_id","is",null).limit(10001);
    if(logs.error || logs.data.length>10000)throw Error("DATABASE_UNAVAILABLE");
    const db = await database();
    const ids = [...new Set(logs.data.map(l=>l.provider_message_id).filter(Boolean))];
    const events: {provider_message_id:string;event_type:string;url:string|null}[] = [];
    for(let i=0;i<ids.length;i+=100){
      const batch=await db.from("email_provider_events").select("provider_message_id,event_type,url").in("provider_message_id",ids.slice(i,i+100)).in("event_type",["opened","clicked","delivered"]).limit(10001);
      if(batch.error || batch.data.length>10000) throw Error("DATABASE_UNAVAILABLE");
      events.push(...batch.data);
    }
    const engagement=(id:string)=>{
      const messages=new Set(logs.data.filter(l=>l.campaign_id===id).map(l=>l.provider_message_id));
      const rows=events.filter(e=>messages.has(e.provider_message_id));
      const opens=rows.filter(e=>e.event_type==="opened"), clicks=rows.filter(e=>e.event_type==="clicked");
      const links=Object.entries(clicks.reduce<Record<string,number>>((a,e)=>{if(e.url)a[e.url]=(a[e.url]??0)+1;return a;},{})).map(([url,count])=>({url,count}));
      return {observed:rows.length>0,opened:new Set(opens.map(e=>e.provider_message_id)).size,clicked:new Set(clicks.map(e=>e.provider_message_id)).size,opens:opens.length,clicks:clicks.length,links};
    };
    return privateJson({items:result.data.map(c=>({...c,engagement:engagement(c.id),delivery:{
      accepted:logs.data.filter(l=>l.campaign_id===c.id&&l.status==="sent").length,
      delivered:logs.data.filter(l=>l.campaign_id===c.id&&l.provider_delivery_confirmed_at&&!['bounced','complained','failed'].includes(l.delivery_status)).length,
      bounced:logs.data.filter(l=>l.campaign_id===c.id&&l.delivery_status==="bounced").length,
      failed:logs.data.filter(l=>l.campaign_id===c.id&&["failed","review"].includes(l.status)).length,
    }}))});
  } catch(error) { return failure(error); }
};
export const POST: APIRoute = async context => {
  try {
    const user = await requireAdmin(context);
    await limited(context.request,"admin_newsletter",20);
    const body = await requestBody(context.request);
    const content = validateMail(body);
    if (!NEWSLETTER_SEGMENTS.includes(body.segment) || !UUID.test(body.requestId ?? "")) throw new Error("INVALID_INPUT");
    if(body.action==="save" || body.action==="preview"){
      if(!Number.isInteger(body.revision)||body.revision<0)throw Error("INVALID_INPUT");
      const revision=await rpc("save_newsletter_draft",{p_id:body.requestId,p_actor:user.id,p_revision:body.revision,p_segment:body.segment,p_content:content});
      if(body.action==="save")return privateJson({id:body.requestId,revision,status:"draft"});
      body.revision=revision;
    }
    const audience = await newsletterAudience(body.segment);
    const payload = {content,segment:body.segment,recipients:[...audience.recipients].sort(),requestId:body.requestId,revision:body.revision};
    if(body.action === "preview") {
      const expires = Date.now()+15*60*1000;
      return privateJson({...corporateEmailPreview(renderAdminMail(content),context.url.origin),audience,expires,revision:body.revision,token:mailApproval(user.id,payload,expires)});
    }
    if(body.action !== "send" || body.confirm !== "ENVIAR" || !audience.recipients.length || !verifyMailApproval(user.id,payload,body.expires,body.token)) throw new Error("INVALID_INPUT");
    const db = await database();
    const saved = await db.from("newsletter_campaigns").upsert({id:body.requestId,name:content.subject,segment:body.segment,...content,created_by:user.id},{onConflict:"id",ignoreDuplicates:true});
    if(saved.error) throw new Error("DATABASE_UNAVAILABLE");
    const campaign = await db.from("newsletter_campaigns").select("*").eq("id",body.requestId).single();
    if(campaign.error || campaign.data.created_by !== user.id || campaign.data.segment !== body.segment || JSON.stringify(validateMail(campaign.data)) !== JSON.stringify(content)) throw new Error("INVALID_INPUT");
    if(campaign.data.status !== "draft") return privateJson({id:body.requestId,status:campaign.data.status,recipients:campaign.data.recipient_count});
    if(campaign.data.revision!==body.revision)throw Error("REQUEST_CONFLICT");
    await auditAdmin(user.id,"newsletter",body.requestId,"NEWSLETTER_CONFIRMED");
    const count = await rpc("queue_newsletter_revision",{p_id:body.requestId,p_emails:audience.recipients,p_actor:user.id,p_revision:body.revision});
    return privateJson({id:body.requestId,status:"pending",recipients:count},202);
  } catch(error) {
    if(error instanceof Error && error.message==="REQUEST_CONFLICT")return privateJson({error:"El borrador ha cambiado. Abre su version actual antes de continuar.",code:"REQUEST_CONFLICT"},409);
    return failure(error);
  }
};
