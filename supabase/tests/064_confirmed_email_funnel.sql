-- Authorized operator checks only: no fixtures, data updates or provider calls.
begin transaction isolation level repeatable read read only;

do $$
declare
  target_view regclass := pg_catalog.to_regclass('public.admin_email_funnel_contacts');
  expected_count bigint;
  actual_count bigint;
  differing_count bigint;
begin
  if target_view is null or not exists (
    select 1 from pg_catalog.pg_class where oid=target_view and relkind='v'
  ) then
    raise exception 'EMAIL_FUNNEL_MIGRATION_REQUIRED';
  end if;
  if pg_catalog.has_table_privilege('anon',target_view,'select')
    or pg_catalog.has_table_privilege('authenticated',target_view,'select')
    or not pg_catalog.has_table_privilege('service_role',target_view,'select') then
    raise exception 'Invalid confirmed funnel grants';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class
    where oid=target_view and 'security_barrier=true'=any(coalesce(reloptions,'{}'::text[]))
  ) then
    raise exception 'Confirmed funnel must retain its security barrier';
  end if;
  if exists (select 1 from public.admin_email_funnel_contacts where verified_at is null) then
    raise exception 'Unconfirmed address remains in the email funnel';
  end if;

  -- Confirmation belongs to the exact normalized address. Current commercial
  -- consent is intentionally not required for confirmed historical reporting.
  with expected as (
    select c.email from public.admin_audience_contacts c
    where exists (
      select 1 from auth.users u
      where lower(trim(u.email))=c.email
        and u.email_confirmed_at is not null and u.deleted_at is null
    ) or exists (
      select 1 from public.marketing_email_verifications v
      where v.email=c.email and v.verified_at is not null
    )
  ), actual as (
    select email from public.admin_email_funnel_contacts
  )
  select (select count(*) from expected), (select count(*) from actual),
    (select count(*) from actual a full join expected e using(email)
      where a.email is null or e.email is null)
  into expected_count,actual_count,differing_count;

  if actual_count<>expected_count or differing_count<>0 then
    raise exception 'Confirmed funnel differs from canonical audience: actual %, expected %, differing %',
      actual_count,expected_count,differing_count;
  end if;
end $$;

rollback;
