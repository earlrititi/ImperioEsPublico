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
 const checkoutSaved=await supabaseAdmin.from('calendar_orders').upsert({stripe_checkout_session_id:session.id,customer_email:email,total:1990,currency:'eur',status:'pending',marketing_consent:marketingConsent},{onConflict:'stripe_checkout_session_id'});
 if(checkoutSaved.error)throw new Error('CALENDAR_CHECKOUT_TRACKING_FAILED');
 const now=new Date().toISOString();
 const prior=await supabaseAdmin.from('marketing_leads').select('id,marketing_accepted_at').eq('email',email).eq('source','calendario').maybeSingle();
 if(prior.error)throw new Error('CALENDAR_LEAD_LOOKUP_FAILED');
 if(!prior.data){
   const inserted=await supabaseAdmin.from('marketing_leads').insert({name:'Calendario 2027',email,source:'calendario',privacy_version:LEGAL_DOCUMENT_VERSIONS.privacy,privacy_accepted_at:now,marketing_version:marketingConsent?EMAIL_MARKETING_COPY_VERSION:null,marketing_accepted_at:marketingConsent?now:null});
   if(inserted.error&&inserted.error.code!=='23505')throw new Error('CALENDAR_LEAD_SAVE_FAILED');
 }
 let newMarketingConsent=marketingConsent&&!prior.data?.marketing_accepted_at;
 if(newMarketingConsent&&prior.data){
   const updated=await supabaseAdmin.from('marketing_leads').update({marketing_version:EMAIL_MARKETING_COPY_VERSION,marketing_accepted_at:now,privacy_version:LEGAL_DOCUMENT_VERSIONS.privacy,privacy_accepted_at:now}).eq('id',prior.data.id).is('marketing_accepted_at',null);
   if(updated.error)throw new Error('CALENDAR_MARKETING_CONSENT_SAVE_FAILED');
 }
 if(newMarketingConsent){
   const {requestMarketingVerification}=await import('../../lib/marketing-contacts');
   await requestMarketingVerification({email,name:'Calendario 2027',source:'calendario',contextId:session.id}).catch(()=>console.error('Calendar marketing verification pending'));
 }
 return Response.json({url:session.url});
 } catch(error) {console.error('Calendar checkout failed',error);return Response.json({error:'No se pudo abrir el pago. Intentalo de nuevo.'},{status:503});}
};
