import type { APIRoute } from 'astro';
import { stripe } from '../../lib/stripe';
import { isAllowedRequestOrigin } from '../../lib/request-security';
import { consumeRateLimit } from '../../lib/rate-limit';
import { LEGAL_DOCUMENT_VERSIONS } from '../../config/legal';
import { EMAIL_MARKETING_COPY_VERSION } from '../../config/email-marketing';
import { supabaseAdmin } from '../../lib/supabase/admin';
export const prerender = false;
export const POST: APIRoute = async ({request}) => {
 const site = import.meta.env.PUBLIC_SITE_URL.replace(/\/$/, '');
 if (!isAllowedRequestOrigin(request, site)) return Response.json({error:'Origen no permitido'}, {status:403});
 const deadline = Date.parse('2026-12-31T23:59:59+01:00');
 if (Date.now() >= deadline - 1800000) return Response.json({error:'La preventa ha cerrado.'},{status:409});
 const body = await request.json().catch(()=>null);
 const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
 if (body?.acceptedTerms !== true) return Response.json({error:'Debes aceptar las condiciones de compra y leer la política de privacidad.'},{status:400});
 const marketingConsent = body?.marketingConsent === true;
 if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({error:'Correo no valido'},{status:400});
 try {
 if (!await consumeRateLimit({request,endpoint:'calendar_checkout',limit:10,windowSeconds:900})) return Response.json({error:'Demasiadas solicitudes'},{status:429});
 const session = await stripe.checkout.sessions.create({mode:'payment',locale:'es',customer_email:email,payment_method_types:['card'],shipping_address_collection:{allowed_countries:['ES']},line_items:[{price_data:{currency:'eur',unit_amount:1990,product_data:{name:'Calendario Imperial 2027'}},quantity:1}],metadata:{product:'calendario-2027',terms_accepted:'true',privacy_version:LEGAL_DOCUMENT_VERSIONS.privacy,marketing_consent:marketingConsent?'true':'false'},payment_intent_data:{metadata:{product:'calendario-2027',marketing_consent:marketingConsent?'true':'false'}},expires_at:Math.min(Math.floor(deadline/1000),Math.floor(Date.now()/1000)+3600),success_url:site+'/calendario-confirmacion?session_id={CHECKOUT_SESSION_ID}',cancel_url:site+'/calendario?reservar=1'});
 if(marketingConsent){
   const now=new Date().toISOString();
   const saved=await supabaseAdmin.from('marketing_leads').upsert({name:'Calendario 2027',email,source:'calendario',privacy_version:LEGAL_DOCUMENT_VERSIONS.privacy,privacy_accepted_at:now,marketing_version:EMAIL_MARKETING_COPY_VERSION,marketing_accepted_at:now},{onConflict:'email,source'});
   if(saved.error)console.error('Calendar marketing consent persistence failed',saved.error.message);
   else {const {requestMarketingVerification}=await import('../../lib/marketing-contacts');await requestMarketingVerification({email,name:'Calendario 2027',source:'calendario',contextId:session.id}).catch(()=>console.error('Calendar marketing verification pending'));}
 }
 return Response.json({url:session.url});
 } catch(error) {console.error('Calendar checkout failed',error);return Response.json({error:'No se pudo abrir el pago. Intentalo de nuevo.'},{status:503});}
};
