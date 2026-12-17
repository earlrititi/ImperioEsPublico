import type { APIRoute } from 'astro';
import { stripe } from '../../lib/stripe';
import { isAllowedRequestOrigin } from '../../lib/request-security';
import { consumeRateLimit } from '../../lib/rate-limit';
export const prerender = false;
export const POST: APIRoute = async ({request}) => {
 const site = import.meta.env.PUBLIC_SITE_URL.replace(/\/$/, '');
 if (!isAllowedRequestOrigin(request, site)) return Response.json({error:'Origen no permitido'}, {status:403});
 const deadline = Date.parse('2026-12-31T23:59:59+01:00');
 if (Date.now() >= deadline - 1800000) return Response.json({error:'La preventa ha cerrado.'},{status:409});
 const body = await request.json().catch(()=>null);
 const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
 if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({error:'Correo no valido'},{status:400});
 try {
 if (!await consumeRateLimit({request,endpoint:'calendar_checkout',limit:10,windowSeconds:900})) return Response.json({error:'Demasiadas solicitudes'},{status:429});
 const session = await stripe.checkout.sessions.create({mode:'payment',locale:'es',customer_email:email,payment_method_types:['card'],shipping_address_collection:{allowed_countries:['ES']},line_items:[{price_data:{currency:'eur',unit_amount:1990,product_data:{name:'Calendario Imperial 2027'}},quantity:1}],metadata:{product:'calendario-2027'},payment_intent_data:{metadata:{product:'calendario-2027'}},expires_at:Math.min(Math.floor(deadline/1000),Math.floor(Date.now()/1000)+3600),success_url:site+'/calendario-confirmacion?session_id={CHECKOUT_SESSION_ID}',cancel_url:site+'/calendario?reservar=1'});
 return Response.json({url:session.url});
 } catch(error) {console.error('Calendar checkout failed',error);return Response.json({error:'No se pudo abrir el pago. Intentalo de nuevo.'},{status:503});}
};
