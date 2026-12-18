import type { APIRoute } from "astro";
import { timingSafeEqual } from "node:crypto";
import { database, privateJson } from "../../../lib/reservations";
import { resend } from "../../../lib/resend";
export const prerender=false;
export const GET: APIRoute=async ({request})=>{
  const secret=process.env.CRON_SECRET;
  const actual=Buffer.from(request.headers.get("authorization")??"");
  const expected=Buffer.from("Bearer "+(secret??""));
  if(!secret||actual.length!==expected.length||!timingSafeEqual(actual,expected))return privateJson({error:"FORBIDDEN"},403);
  if(process.env.VERCEL_ENV!=="production"||process.env.EDITORIAL_REMINDERS_ENABLED!=="true")return privateJson({status:"disabled"});
  const now=new Date();
  const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
  const weekday=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Madrid",weekday:"short"}).format(now);
  const hour=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Madrid",hour:"2-digit",hourCycle:"h23"}).format(now);
  if(!["Mon","Fri"].includes(weekday)||!["09","10"].includes(hour))return privateJson({status:"outside_schedule"});
  const db=await database();
  const claim=await db.from("editorial_reminders").insert({day,status:"claimed"}).select("day").single();
  if(claim.error){if(claim.error.code==="23505")return privateJson({status:"already_claimed"});return privateJson({error:"CLAIM_FAILED"},503);}
  try{
    const subject="[IE Editorial "+day+"] "+(weekday==="Mon"?"Adri, ¿qué historia contamos esta semana?":"Adri, ¿preparamos otro artículo?");
    const result=await resend.emails.send({from:"IMPERIO ESPAÑOL <contacto@imperioes.com>",to:"imperio_e@hotmail.com",replyTo:"contacto@imperioes.com",subject,text:"¡Buenas, Adri! Responde a este correo con tus apuntes o el texto del artículo. Prepararemos el borrador editorial, su SEO y portada para revisión. No necesitas entrar en el panel. Gracias por seguir divulgando nuestra historia."},{idempotencyKey:"editorial-reminder-"+day});
    const accepted=Boolean(result.data?.id)&&!result.error;
    const saved=await db.from("editorial_reminders").update({status:accepted?"accepted":"failed",provider_id:result.data?.id??null}).eq("day",day);
    if(saved.error)return privateJson({error:"AUDIT_FAILED"},503);
    return privateJson({status:accepted?"accepted":"failed"},accepted?200:502);
  }catch{await db.from("editorial_reminders").update({status:"failed"}).eq("day",day);return privateJson({error:"SEND_FAILED"},502);}
};
