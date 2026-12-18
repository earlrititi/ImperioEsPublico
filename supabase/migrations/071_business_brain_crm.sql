begin;

-- Persist paid calendar orders alongside shirt commerce so the admin CRM can
-- attribute revenue and product interest to the same normalised contact.
create table if not exists public.calendar_orders (
  id uuid primary key default gen_random_uuid(),
  stripe_checkout_session_id text not null unique,
  stripe_payment_intent_id text unique,
  customer_email text not null check (customer_email = lower(trim(customer_email))),
  product text not null default 'calendario-2027' check (product = 'calendario-2027'),
  total integer not null check (total >= 0),
  currency text not null check (currency = 'eur'),
  status text not null check (status in ('pending','paid','expired','refunded')),
  marketing_consent boolean not null default false,
  refunded_amount integer not null default 0 check (refunded_amount between 0 and total),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.calendar_orders add column if not exists refunded_amount integer not null default 0 check (refunded_amount between 0 and total); alter table public.calendar_orders add column if not exists marketing_consent boolean not null default false;
alter table public.calendar_orders enable row level security;
revoke all on public.calendar_orders from public, anon, authenticated;
grant select,insert,update on public.calendar_orders to service_role;

-- Preserve the actual capture channel instead of flattening every marketing
-- lead into the old generic popup_camiseta label.
create or replace view public.admin_audience_sources with (security_barrier=true) as
select lower(trim(p.email)) as email,p.full_name as name,'piquero'::text as source,p.id::text as source_id,p.created_at as created_at
from public.profiles p
union all select lower(trim(r.customer_email)),r.customer_name,case when r.pack_imperial then 'pack' else 'camiseta' end,r.id::text,r.created_at from public.reservations r
union all select lower(trim(m.email)),m.name,case when m.resource='seven_stories' then 'newsletter' else 'manifiesto' end,m.id::text,m.created_at from public.manifesto_requests m
union all select lower(trim(l.email)),l.name,l.source,l.id::text,l.created_at from public.marketing_leads l
union all select lower(trim(c.customer_email)),'','calendario',c.id::text,c.created_at from public.calendar_orders c
union all select lower(trim(s.email)),'','supresion',s.email,s.created_at from public.email_suppressions s
union all select lower(trim(v.email)),to_jsonb(v)->>'name','verificacion',v.id::text,(to_jsonb(v)->>'created_at')::timestamptz from public.marketing_email_verifications v
union all select lower(trim(s.email)),'','suscripcion_pago',s.id::text,s.created_at from public.subscriptions s where s.email is not null
union all select lower(trim(e.recipient)),'','campana',e.id::text,e.created_at from public.email_logs e where e.type='campaign'
union all select lower(trim(coalesce(j.contact_email,p.email))),'','automatizacion',j.id::text,j.created_at from public.marketing_automation_jobs j left join public.profiles p on p.id=j.user_id;
revoke all on public.admin_audience_sources from public,anon,authenticated;
grant select on public.admin_audience_sources to service_role;

create or replace view public.admin_crm_contacts with (security_barrier=true) as
with signals as (
  select lower(trim(r.customer_email)) as email,
    bool_or(r.pack_imperial) as pack_interest,
    count(distinct r.id)::integer as reservation_count,
    max(r.created_at) as last_reservation_at
  from public.reservations r
  left join public.reservation_items ri on ri.reservation_id=r.id
  where r.customer_email is not null group by lower(trim(r.customer_email))
), leads as (
  select lower(trim(l.email)) as email,
    bool_or(l.source='calendario') as calendar_interest,
    bool_or(l.source='tshirt_20_popup') as shirt_interest,
    bool_or(l.source='cookie_banner') as general_interest,
    max(l.created_at) as last_lead_at
  from public.marketing_leads l group by lower(trim(l.email))
), sales as (
  select lower(trim(o.customer_email)) as email,count(*) filter(where o.status not in ('CANCELLED','REFUNDED') and not o.pack_imperial)::integer as shirt_orders,
    count(*) filter(where o.status not in ('CANCELLED','REFUNDED') and o.pack_imperial)::integer as pack_orders,
    bool_or(o.pack_imperial) as pack_interest,
    coalesce(sum(o.total-o.refunded_amount) filter(where o.status not in ('CANCELLED','REFUNDED')),0)::bigint as shirt_revenue,
    max(coalesce(o.paid_at,o.created_at)) as last_shirt_purchase
  from public.commerce_orders o group by lower(trim(o.customer_email))
), calendar as (
  select lower(trim(c.customer_email)) as email,count(*) filter(where c.status='paid')::integer as calendar_orders,
    count(*) filter(where c.status='pending')::integer as calendar_checkouts,
    coalesce(sum(c.total-c.refunded_amount) filter(where c.status='paid'),0)::bigint as calendar_revenue,
    max(coalesce(c.paid_at,c.created_at)) as last_calendar_interaction,
    max(c.paid_at) filter(where c.status='paid') as last_calendar_purchase
  from public.calendar_orders c group by lower(trim(c.customer_email))
), subs as (
  select lower(trim(s.email)) as email,count(*) filter(where s.status='active' and s.stripe_subscription_id is not null)::integer as active_subscriptions,
    max(s.created_at) as last_subscription_at
  from public.subscriptions s where s.email is not null group by lower(trim(s.email))
)
select a.*,
  coalesce(s.reservation_count,0) as reservation_count,
  coalesce(x.shirt_orders,0) as shirt_order_count,
  coalesce(c.calendar_orders,0) as calendar_order_count,
  coalesce(x.pack_orders,0) as pack_order_count,
  coalesce(x.shirt_revenue,0)+coalesce(c.calendar_revenue,0) as lifetime_value,
  coalesce(u.active_subscriptions,0) as active_subscriptions,
  array_remove(array[
    case when coalesce(l.shirt_interest,false) or coalesce(s.reservation_count,0)>0 or coalesce(x.shirt_orders,0)>0 or coalesce(x.pack_orders,0)>0 then 'camiseta' end,
    case when coalesce(l.calendar_interest,false) or coalesce(c.calendar_orders,0)>0 or coalesce(c.calendar_checkouts,0)>0 or coalesce(s.pack_interest,false) or coalesce(x.pack_interest,false) then 'calendario' end,
    case when coalesce(s.pack_interest,false) or coalesce(x.pack_interest,false) then 'pack' end,
    case when coalesce(u.active_subscriptions,0)>0 then 'suscripcion' end
  ],null) as product_interest,
  greatest(a.created_at,s.last_reservation_at,l.last_lead_at,x.last_shirt_purchase,c.last_calendar_interaction,u.last_subscription_at,a.last_mail_at,(select max(t.occurred_at) from public.admin_audience_timeline t where t.email=a.email)) as last_interaction_at,
  case
    when coalesce(x.shirt_orders,0)+coalesce(x.pack_orders,0)+coalesce(c.calendar_orders,0)>=2 then 'cliente_recurrente'
    when coalesce(x.shirt_orders,0)+coalesce(x.pack_orders,0)+coalesce(c.calendar_orders,0)>=1 then 'cliente'
    when coalesce(u.active_subscriptions,0)>0 then 'suscriptor'
    when coalesce(s.reservation_count,0)>0 or coalesce(c.calendar_checkouts,0)>0 then 'checkout_o_reserva'
    when coalesce(l.calendar_interest,false) or coalesce(l.shirt_interest,false) then 'lead_producto'
    when coalesce(l.general_interest,false) then 'lead_general'
    else 'contacto_comunidad'
  end as commercial_segment
from public.admin_audience_contacts a
left join signals s on s.email=a.email
left join leads l on l.email=a.email
left join sales x on x.email=a.email
left join calendar c on c.email=a.email
left join subs u on u.email=a.email;
revoke all on public.admin_crm_contacts from public,anon,authenticated;
grant select on public.admin_crm_contacts to service_role;

create view public.admin_crm_timeline with (security_barrier=true) as
select * from public.admin_audience_timeline
union all
select lower(trim(c.customer_email)),c.id::text,'calendar_orders',coalesce(c.paid_at,c.created_at),
  case when c.status='paid' then 'Compra confirmada · Calendario 2027' else 'Checkout de Calendario 2027' end,c.status,
  jsonb_build_object('amount',c.total,'currency',c.currency,'stripe_session',c.stripe_checkout_session_id,'marketing_consent',c.marketing_consent)
from public.calendar_orders c;
revoke all on public.admin_crm_timeline from public,anon,authenticated;
grant select on public.admin_crm_timeline to service_role;

create view public.admin_crm_totals with (security_barrier=true) as
select 'segment'::text as dimension,commercial_segment as label,count(*)::bigint as total
from public.admin_crm_contacts group by commercial_segment
union all
select dimension,segment,total from public.admin_audience_totals
union all
select 'product',product,count(distinct email)::bigint from public.admin_crm_contacts,
  unnest(product_interest) product group by product
union all
select 'revenue','lifetime_value_cents',coalesce(sum(lifetime_value),0)::bigint from public.admin_crm_contacts;
revoke all on public.admin_crm_totals from public,anon,authenticated;
grant select on public.admin_crm_totals to service_role;

commit;
