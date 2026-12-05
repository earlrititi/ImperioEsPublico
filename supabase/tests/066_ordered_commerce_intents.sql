-- Test project only, with all scheduled sends disabled. No provider calls,
-- payments or persistent changes. The same fixture also runs in isolation.
begin;
set local statement_timeout='20s';
set local lock_timeout='3s';
do $$
declare person uuid:=gen_random_uuid(); denied uuid:=gen_random_uuid(); stream uuid:=gen_random_uuid(); other_stream uuid:=gen_random_uuid();
  stamp bigint:=floor(extract(epoch from clock_timestamp())*1000)-1000; saved public.marketing_automation_activity;
  jobs bigint; orders bigint; attempts bigint; receipts bigint;
begin
  if exists(select 1 from public.commerce_orders where stripe_checkout_session_id like 'cs_live_%') then raise exception 'Refusing live database';end if;
  select count(*) into jobs from public.marketing_automation_jobs;
  select count(*) into orders from public.commerce_orders;
  select count(*) into attempts from public.reservation_payment_attempts;
  select count(*) into receipts from public.customer_mail_deliveries;
  insert into auth.users(id,email,email_confirmed_at,created_at,raw_user_meta_data) values
    (person,'ordered-'||person||'@example.invalid',now()-interval '2 days',now()-interval '2 days','{}'),
    (denied,'ordered-'||denied||'@example.invalid',now()-interval '2 days',now()-interval '2 days','{}');
  insert into public.profiles(id,email) values(person,'ordered-'||person||'@example.invalid'),(denied,'ordered-'||denied||'@example.invalid') on conflict(id) do nothing;
  insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,created_at) values
    (person,'marketing_email','2026-10-25',true,'ordered_intent_test',now()-interval '1 day'),
    (person,'cookies_analytics','2026-10-25',true,'ordered_intent_test',now()-interval '1 day');
  if not public.record_marketing_commerce_intent(person,'cart','2026-10-25',stream,1,stamp) then raise exception 'Eligible cart rejected';end if;
  -- The newer checkout arrives before the older clear, with the same clock tick.
  if not public.record_marketing_commerce_intent(person,'checkout','2026-10-25',stream,3,stamp) then raise exception 'Checkout rejected';end if;
  if public.record_marketing_commerce_intent(person,'cart_cleared','2026-10-25',stream,2,stamp) then raise exception 'Old clear accepted';end if;
  select * into saved from public.marketing_automation_activity where user_id=person;
  if saved.checkout_at is null or saved.last_commerce_intent_sequence<>3 then raise exception 'Old clear erased checkout';end if;
  -- Observations must not advance the ordering cursor or invalidate an intent.
  perform public.record_marketing_automation_activity(person,'site','2026-10-25');
  perform public.record_marketing_automation_activity(person,'viewed_product','2026-10-25');
  perform public.observe_marketing_cart(person,'2026-10-25');
  if (select last_commerce_intent_sequence from public.marketing_automation_activity where user_id=person)<>3 then raise exception 'Observation advanced intent';end if;
  -- The newer clear arrives before the older checkout; neither replay nor legacy
  -- browser/server requests may resurrect it.
  if not public.record_marketing_commerce_intent(person,'cart_cleared','2026-10-25',stream,5,stamp) then raise exception 'Clear rejected';end if;
  if public.record_marketing_commerce_intent(person,'checkout','2026-10-25',stream,4,stamp)
    or public.record_marketing_commerce_intent(person,'cart_cleared','2026-10-25',stream,5,stamp)
    or public.record_marketing_commerce_intent(person,'checkout','2026-10-25',null,null,null)
    or public.record_marketing_automation_activity(person,'cart','2026-10-25')
    or public.record_marketing_automation_activity(person,'checkout','2026-10-25')
    or public.record_marketing_automation_activity(person,'cart_cleared','2026-10-25')
    or public.observe_marketing_cart(person,'2026-10-25') then raise exception 'Cleared cart resurrected or duplicate accepted';end if;
  select * into saved from public.marketing_automation_activity where user_id=person;
  if saved.cart_at is not null or saved.checkout_at is not null or saved.last_commerce_intent_kind<>'cart_cleared' then raise exception 'Clear tombstone missing';end if;
  if not public.record_marketing_commerce_intent(person,'cart','2026-10-25',stream,6,stamp) then raise exception 'New intent rejected';end if;
  if not public.record_marketing_commerce_intent(person,'checkout','2026-10-25',null,null,null) then raise exception 'Internal checkout rejected';end if;
  if (select last_commerce_intent_sequence from public.marketing_automation_activity where user_id=person)<>6 then raise exception 'Internal marker advanced browser cursor';end if;
  if public.record_marketing_commerce_intent(person,'cart_cleared','2026-10-25',stream,5,stamp) then raise exception 'Old clear erased internal checkout';end if;
  if not public.record_marketing_commerce_intent(person,'cart_cleared','2026-10-25',stream,7,stamp) then raise exception 'New clear rejected after internal checkout';end if;
  if public.record_marketing_commerce_intent(person,'cart','2026-10-25',other_stream,1,stamp-1) then raise exception 'Older stream accepted';end if;
  if not public.record_marketing_commerce_intent(person,'cart','2026-10-25',other_stream,1,stamp+1) then raise exception 'Newer stream rejected';end if;
  if public.record_marketing_commerce_intent(denied,'cart','2026-10-25',stream,1,stamp) or
    exists(select 1 from public.marketing_automation_activity where user_id=denied) then raise exception 'Unconsented identity recorded';end if;
  begin
    perform public.record_marketing_commerce_intent(person,'cart','2026-10-25',other_stream,2,stamp-600000);
    raise exception 'Expired intent accepted';
  exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin
    perform public.record_marketing_commerce_intent(person,'checkout','2026-10-25',other_stream,2,stamp+600000);
    raise exception 'Future intent accepted';
  exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin
    perform public.record_marketing_commerce_intent(person,'cart','2026-10-25',other_stream,2000,stamp+2);
    raise exception 'Sequence jump accepted';
  exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin
    update public.marketing_automation_activity set last_commerce_intent_kind=null where user_id=person;
    raise exception 'Null cursor kind accepted';
  exception when check_violation then null;end;
  begin
    update public.marketing_automation_activity set last_commerce_intent_sequence=null where user_id=person;
    raise exception 'Null cursor sequence accepted';
  exception when check_violation then null;end;
  if has_function_privilege('authenticated','public.record_marketing_commerce_intent(uuid,text,text,uuid,bigint,bigint)','EXECUTE')
    or has_function_privilege('anon','public.record_marketing_commerce_intent(uuid,text,text,uuid,bigint,bigint)','EXECUTE')
    or has_function_privilege('service_role','private.record_marketing_activity_core(uuid,text,text)','EXECUTE') then raise exception 'Intent core exposed';end if;
  if (select count(*) from public.marketing_automation_jobs)<>jobs or (select count(*) from public.commerce_orders)<>orders
    or (select count(*) from public.reservation_payment_attempts)<>attempts or (select count(*) from public.customer_mail_deliveries)<>receipts then raise exception 'Intent created a job, payment or email';end if;
end $$;
rollback;
