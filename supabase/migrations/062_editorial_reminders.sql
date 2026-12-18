-- Private idempotency ledger for Adri's scheduled editorial reminders.
-- The cron endpoint uses the service-role client; no browser or user access is needed.
begin;

create table public.editorial_reminders (
  day date primary key,
  status text not null check (status in ('claimed','accepted','failed')),
  provider_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.editorial_reminders enable row level security;
revoke all on public.editorial_reminders from public, anon, authenticated;
grant all on public.editorial_reminders to service_role;

commit;
