-- A small cursor on the existing private behavior row orders cart transitions.
-- It establishes neither identity nor payment: the existing subject/consent/
-- financial guards still decide eligibility, and activity timestamps stay server-side.
alter table public.marketing_automation_activity
  add column last_commerce_intent_at timestamptz,
  add column last_commerce_intent_stream uuid,
  add column last_commerce_intent_sequence bigint,
  add column last_commerce_intent_kind text,
  add constraint marketing_commerce_intent_cursor_check check (
    (last_commerce_intent_at is null and last_commerce_intent_stream is null and
      last_commerce_intent_sequence is null and last_commerce_intent_kind is null)
    or (last_commerce_intent_at is not null and last_commerce_intent_kind is not null and last_commerce_intent_kind in ('cart','checkout','cart_cleared') and
      ((last_commerce_intent_stream is null and last_commerce_intent_sequence is null)
        or (last_commerce_intent_stream is not null and last_commerce_intent_sequence is not null and last_commerce_intent_sequence between 1 and 1000000)))
  );

-- Preserve the original guards and effects in a private core. A legacy server
-- or cached client cannot bypass the cursor through the old public recorder.
create function private.record_marketing_activity_core(p_user uuid,p_kind text,p_version text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_kind is null or p_kind not in ('site','viewed_product','cart','checkout','cart_cleared') then raise exception 'INVALID_INPUT';end if;
  if not exists(select 1 from public.marketing_automation_subjects where user_id=p_user and analytics_accepted and analytics_withdrawn_at is null
    and analytics_version=p_version and analytics_at>now()-interval '365 days' and analytics_at<=now() and paid_at is null and not billing_record) then return false;end if;
  if p_kind='cart_cleared' then
    update public.marketing_automation_activity set visited_at=null,product_at=null,cart_at=null,checkout_at=null,updated_at=now() where user_id=p_user;
    update public.marketing_automation_jobs set status='suppressed',reason='CART_CLEARED',provider_payload=null,claim_id=null
      where user_id=p_user and key<>'welcome' and status in ('pending','processing');
    return true;
  end if;
  insert into public.marketing_automation_activity(user_id,visited_at,product_at,cart_at,checkout_at)
    values(p_user,case when p_kind='site' then now() end,case when p_kind='viewed_product' then now() end,
      case when p_kind='cart' then now() end,case when p_kind='checkout' then now() end)
    on conflict(user_id) do update set visited_at=coalesce(excluded.visited_at,marketing_automation_activity.visited_at),
      product_at=coalesce(excluded.product_at,marketing_automation_activity.product_at),cart_at=coalesce(excluded.cart_at,marketing_automation_activity.cart_at),
      checkout_at=coalesce(excluded.checkout_at,marketing_automation_activity.checkout_at),updated_at=now();
  return true;
end $$;
revoke all on function private.record_marketing_activity_core(uuid,text,text) from public,anon,authenticated,service_role;

create or replace function public.record_marketing_automation_activity(p_user uuid,p_kind text,p_version text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_user is null then return false;end if;
  perform pg_advisory_xact_lock(hashtextextended('marketing-user:'||p_user,0));
  if p_kind in ('cart','checkout','cart_cleared') and exists(
    select 1 from public.marketing_automation_activity where user_id=p_user and last_commerce_intent_at is not null
  ) then return false;end if;
  return private.record_marketing_activity_core(p_user,p_kind,p_version);
end $$;
revoke all on function public.record_marketing_automation_activity(uuid,text,text) from public,anon,authenticated;
grant execute on function public.record_marketing_automation_activity(uuid,text,text) to service_role;

create function public.record_marketing_commerce_intent(
  p_user uuid,p_kind text,p_version text,p_stream uuid,p_sequence bigint,p_at_ms bigint
) returns boolean language plpgsql security definer set search_path='' as $$
declare previous public.marketing_automation_activity; stamp timestamptz; server_checkout boolean;
begin
  if p_user is null then return false;end if;
  if p_kind is null or p_kind not in ('cart','checkout','cart_cleared') then raise exception 'INVALID_INPUT';end if;
  -- The null envelope is reserved for the internal call after Stripe session
  -- preparation. The public HTTP route requires a complete browser envelope.
  server_checkout:=p_kind='checkout' and p_stream is null and p_sequence is null and p_at_ms is null;
  if not server_checkout then
    if p_stream is null or p_stream::text!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      or p_sequence is null or p_sequence not between 1 and 1000000 or p_at_ms is null
      or p_at_ms<floor(extract(epoch from clock_timestamp())*1000)-300000
      or p_at_ms>floor(extract(epoch from clock_timestamp())*1000)+30000 then raise exception 'INVALID_INPUT';end if;
    stamp:=to_timestamp(p_at_ms/1000.0);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('marketing-user:'||p_user,0));
  select * into previous from public.marketing_automation_activity where user_id=p_user;
  if server_checkout then
    -- Do not let a delayed session response resurrect an explicitly cleared
    -- cart. Preserve the browser cursor, so its next intent remains ordered.
    if previous.last_commerce_intent_kind='cart_cleared' then return false;end if;
  elsif previous.last_commerce_intent_at is not null then
    if previous.last_commerce_intent_stream=p_stream then
      if p_sequence<=previous.last_commerce_intent_sequence then return false;end if;
      if p_sequence-previous.last_commerce_intent_sequence>1000 then raise exception 'INVALID_INPUT';end if;
    elsif stamp<=previous.last_commerce_intent_at then return false;end if;
  end if;
  if not private.record_marketing_activity_core(p_user,p_kind,p_version) then return false;end if;
  -- A clear must leave a tombstone even when no earlier activity row existed.
  insert into public.marketing_automation_activity(user_id) values(p_user) on conflict(user_id) do nothing;
  if server_checkout and previous.last_commerce_intent_at is not null then
    update public.marketing_automation_activity set last_commerce_intent_kind='checkout' where user_id=p_user;
  else
    update public.marketing_automation_activity set
      last_commerce_intent_at=case when server_checkout then clock_timestamp() else greatest(stamp,previous.last_commerce_intent_at) end,
      last_commerce_intent_stream=p_stream,last_commerce_intent_sequence=p_sequence,last_commerce_intent_kind=p_kind
      where user_id=p_user;
  end if;
  return true;
end $$;
revoke all on function public.record_marketing_commerce_intent(uuid,text,text,uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function public.record_marketing_commerce_intent(uuid,text,text,uuid,bigint,bigint) to service_role;

create or replace function public.observe_marketing_cart(p_user uuid,p_version text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_user is null or p_version is null then return false;end if;
  perform pg_advisory_xact_lock(hashtextextended('marketing-user:'||p_user,0));
  if exists(select 1 from public.marketing_automation_activity where user_id=p_user and
    (cart_at is not null or last_commerce_intent_at is not null)) then return false;end if;
  return private.record_marketing_activity_core(p_user,'cart',p_version);
end $$;
revoke all on function public.observe_marketing_cart(uuid,text) from public,anon,authenticated;
grant execute on function public.observe_marketing_cart(uuid,text) to service_role;
