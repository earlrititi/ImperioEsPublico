-- Restrict only the funnel projection to confirmed email ownership. Keep the
-- audience, accounts, orders, consent, queues and service messages unchanged.
begin;

do $$
declare
  target_view regclass := pg_catalog.to_regclass('public.admin_email_funnel_contacts');
  current_definition text;
begin
  if target_view is null or not exists (
    select 1 from pg_catalog.pg_class where oid=target_view and relkind='v'
  ) then
    raise exception 'EMAIL_FUNNEL_MIGRATION_REQUIRED';
  end if;

  -- Wrap the installed projection rather than copy its aggregation logic.
  -- CREATE OR REPLACE retains the existing columns, owner and privileges.
  current_definition := pg_catalog.regexp_replace(
    pg_catalog.pg_get_viewdef(target_view,true), ';[[:space:]]*$', ''
  );
  execute pg_catalog.format(
    'create or replace view public.admin_email_funnel_contacts with (security_barrier=true) as
       select confirmed_contact.* from (%s) as confirmed_contact
       where confirmed_contact.verified_at is not null',
    current_definition
  );
end $$;

-- Preserve the private reporting boundary from the original projection.
revoke all on public.admin_email_funnel_contacts from public,anon,authenticated;
grant select on public.admin_email_funnel_contacts to service_role;

commit;
