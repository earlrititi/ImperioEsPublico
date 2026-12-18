-- Durable paid-order ledger for Calendario Imperial 2027.
-- Version 071 was applied to the production Supabase project before this
-- migration file was added to source control; keep this migration idempotent.
create table if not exists public.calendar_orders (
  id uuid primary key default gen_random_uuid(),
  stripe_checkout_session_id text not null unique,
  stripe_payment_intent_id text not null unique,
  customer_email text not null,
  customer_name text not null default '',
  shipping_address jsonb not null default '{}'::jsonb,
  total integer not null check (total > 0),
  currency text not null check (currency = 'eur'),
  status text not null default 'PAID'
    check (status in ('PAID','PARTIALLY_REFUNDED','REFUNDED')),
  refunded_amount integer not null default 0
    check (refunded_amount >= 0 and refunded_amount <= total),
  paid_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists calendar_orders_paid_at_idx
  on public.calendar_orders(paid_at desc);

create index if not exists calendar_orders_email_idx
  on public.calendar_orders(lower(customer_email));

alter table public.calendar_orders enable row level security;
revoke all on public.calendar_orders from anon, authenticated;
grant select, insert, update on public.calendar_orders to service_role;
