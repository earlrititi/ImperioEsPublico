begin;

-- This ledger records copies into the corporate mailbox. It contains no mail
-- bodies, addresses or credentials and never authorises a new recipient send.
create table public.resend_ionos_copies (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('sent','received')),
  provider_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending','processing','copied','failed','unavailable','skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  claim_id uuid,
  claimed_at timestamptz,
  folder text,
  uid bigint check (uid is null or uid between 1 and 4294967295),
  uid_validity text check (uid_validity is null or (case when uid_validity ~ '^[0-9]{1,10}$'
    then uid_validity::numeric between 1 and 4294967295 else false end)),
  copied_at timestamptz,
  error text check (error is null or error ~ '^[A-Z0-9_:-]{1,100}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (direction,provider_id),
  check ((status='processing') = (claim_id is not null and claimed_at is not null)),
  check (status<>'copied' or (copied_at is not null and folder is not null))
);
create index resend_ionos_copies_due_idx
  on public.resend_ionos_copies(next_attempt_at,created_at,id)
  where status in ('pending','failed','processing');
alter table public.resend_ionos_copies enable row level security;
revoke all on public.resend_ionos_copies from public,anon,authenticated;
grant select,insert,update on public.resend_ionos_copies to service_role;

create table public.resend_ionos_sync_runtime (
  id boolean primary key default true check (id=true),
  enabled boolean not null default false,
  sent_cursor uuid,
  received_cursor uuid,
  sent_discovered_at timestamptz,
  received_discovered_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.resend_ionos_sync_runtime(id) values(true);
alter table public.resend_ionos_sync_runtime enable row level security;
revoke all on public.resend_ionos_sync_runtime from public,anon,authenticated;
grant select,update on public.resend_ionos_sync_runtime to service_role;

create function public.enqueue_resend_ionos_copy(p_direction text,p_provider uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_direction not in ('sent','received') or p_direction is null or p_provider is null then
    raise exception 'RESEND_IONOS_INVALID_INPUT';
  end if;
  insert into public.resend_ionos_copies(direction,provider_id)
    values(p_direction,p_provider) on conflict(direction,provider_id) do nothing;
end $$;

-- A page and its cursor commit together. An old discovery process can neither
-- skip a page nor overwrite a cursor advanced by another invocation.
create function public.commit_resend_ionos_discovery(
  p_direction text,p_expected_cursor uuid,p_ids uuid[],p_next_cursor uuid
) returns boolean language plpgsql security definer set search_path='' as $$
declare runtime public.resend_ionos_sync_runtime;
begin
  if p_direction is null or p_direction not in ('sent','received') or p_ids is null
    or cardinality(p_ids)>100 or coalesce(array_ndims(p_ids),1)<>1
    or array_position(p_ids,null) is not null
    or (p_next_cursor is distinct from p_expected_cursor and p_next_cursor is not null
      and not (p_next_cursor=any(p_ids))) then
    raise exception 'RESEND_IONOS_INVALID_INPUT';
  end if;
  select * into runtime from public.resend_ionos_sync_runtime where id=true for update;
  if not found or not runtime.enabled then return false; end if;
  if (case when p_direction='sent' then runtime.sent_cursor else runtime.received_cursor end)
    is distinct from p_expected_cursor then return false; end if;
  insert into public.resend_ionos_copies(direction,provider_id)
    select p_direction,provider from unnest(p_ids) as provider
    on conflict(direction,provider_id) do nothing;
  if p_direction='sent' then
    update public.resend_ionos_sync_runtime
      set sent_cursor=p_next_cursor,sent_discovered_at=clock_timestamp(),updated_at=clock_timestamp()
      where id=true;
  else
    update public.resend_ionos_sync_runtime
      set received_cursor=p_next_cursor,received_discovered_at=clock_timestamp(),updated_at=clock_timestamp()
      where id=true;
  end if;
  return true;
end $$;

create function public.claim_resend_ionos_copy()
returns setof public.resend_ionos_copies
language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  if not exists(select 1 from public.resend_ionos_sync_runtime where id=true and enabled) then return; end if;
  select id into target from public.resend_ionos_copies
    where next_attempt_at<=clock_timestamp()
      and (status in ('pending','failed')
        or (status='processing' and claimed_at<clock_timestamp()-interval '5 minutes'))
    order by next_attempt_at,created_at,id for update skip locked limit 1;
  if target is null then return; end if;
  return query update public.resend_ionos_copies
    set status='processing',claim_id=gen_random_uuid(),claimed_at=clock_timestamp(),
      attempts=attempts+1,error=null,updated_at=clock_timestamp()
    where id=target returning *;
end $$;

create function public.complete_resend_ionos_copy(
  p_id uuid,p_claim uuid,p_folder text,p_uid bigint,p_uid_validity text
) returns boolean language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
  if p_folder is null or length(trim(p_folder))=0 or length(p_folder)>1024
    or p_folder ~ '[[:cntrl:]]' or p_uid is null or p_uid not between 1 and 4294967295
    or p_uid_validity is null or (case when p_uid_validity ~ '^[0-9]{1,10}$'
      then p_uid_validity::numeric not between 1 and 4294967295 else true end) then
    raise exception 'RESEND_IONOS_COPY_EVIDENCE_REQUIRED';
  end if;
  update public.resend_ionos_copies
    set status='copied',folder=p_folder,uid=p_uid,uid_validity=p_uid_validity,
      copied_at=clock_timestamp(),claim_id=null,claimed_at=null,error=null,updated_at=clock_timestamp()
    where id=p_id and claim_id=p_claim and status='processing';
  get diagnostics changed=row_count;
  return changed=1;
end $$;

create function public.fail_resend_ionos_copy(
  p_id uuid,p_claim uuid,p_code text,p_terminal text default null
) returns boolean language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
  if p_code is null or p_code!~'^[A-Z0-9_:-]{1,100}$'
    or (p_terminal is not null and p_terminal not in ('unavailable','skipped')) then
    raise exception 'RESEND_IONOS_INVALID_INPUT';
  end if;
  update public.resend_ionos_copies
    set status=coalesce(p_terminal,'failed'),claim_id=null,claimed_at=null,error=p_code,
      next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,60*power(2,least(attempts,6))::integer)),
      updated_at=clock_timestamp()
    where id=p_id and claim_id=p_claim and status='processing';
  get diagnostics changed=row_count;
  return changed=1;
end $$;

revoke all on function public.enqueue_resend_ionos_copy(text,uuid) from public,anon,authenticated;
revoke all on function public.commit_resend_ionos_discovery(text,uuid,uuid[],uuid) from public,anon,authenticated;
revoke all on function public.claim_resend_ionos_copy() from public,anon,authenticated;
revoke all on function public.complete_resend_ionos_copy(uuid,uuid,text,bigint,text) from public,anon,authenticated;
revoke all on function public.fail_resend_ionos_copy(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.enqueue_resend_ionos_copy(text,uuid) to service_role;
grant execute on function public.commit_resend_ionos_discovery(text,uuid,uuid[],uuid) to service_role;
grant execute on function public.claim_resend_ionos_copy() to service_role;
grant execute on function public.complete_resend_ionos_copy(uuid,uuid,text,bigint,text) to service_role;
grant execute on function public.fail_resend_ionos_copy(uuid,uuid,text,text) to service_role;

-- Independent of the commercial maintenance dispatcher: a quiet shop must still
-- discover incoming mail and sends made outside the application.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create function private.dispatch_resend_ionos_sync() returns bigint
language plpgsql security definer set search_path='' as $$
declare request_id bigint; secret text;
begin
  if not exists(select 1 from public.resend_ionos_sync_runtime where id=true and enabled) then return null; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='imperio_commerce_job_secret';
  if secret is null then raise exception 'RESEND_IONOS_JOB_SECRET_MISSING'; end if;
  select net.http_post(url:='https://imperioes.com/api/resend-ionos-maintenance',
    headers:=jsonb_build_object('Authorization','Bearer '||secret,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=55000) into request_id;
  return request_id;
end $$;
revoke all on function private.dispatch_resend_ionos_sync() from public,anon,authenticated;
grant execute on function private.dispatch_resend_ionos_sync() to service_role;
do $cron$
begin
  if not exists(select 1 from cron.job where jobname='imperio-resend-ionos-sync') then
    perform cron.schedule('imperio-resend-ionos-sync','* * * * *','select private.dispatch_resend_ionos_sync()');
  end if;
end $cron$;

commit;
