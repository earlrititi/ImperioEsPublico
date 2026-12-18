begin;
create table if not exists public.editorial_reminders (day date primary key,status text not null check(status in ('claimed','accepted','failed')),provider_id text,created_at timestamptz not null default now());
alter table public.editorial_reminders enable row level security;
revoke all on public.editorial_reminders from public,anon,authenticated;
grant select,insert,update on public.editorial_reminders to service_role;
commit;
