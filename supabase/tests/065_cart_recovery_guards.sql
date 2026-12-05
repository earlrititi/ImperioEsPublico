-- Target ONLY joicpkgvggfxzrdazisx, after real Stripe Test browser verification.
-- Execute with an explicitly Test-bound connection; this refuses live orders.
-- Requires one real paid Test order and one real OPEN Test checkout belonging
-- to a different, unpaid email. No payment, reservation, provider call or
-- persistent runtime activation is created by this fixture.
begin;
set local statement_timeout = '20s';
set local lock_timeout = '3s';

do $$
declare
  policy_version text := '2026-10-25';
  digest text := repeat('f',64);
  proof public.commerce_orders;
  open_email text;
  eligible uuid := gen_random_uuid();
  unverified uuid := gen_random_uuid();
  no_marketing uuid := gen_random_uuid();
  no_analytics uuid := gen_random_uuid();
  withdrawn uuid := gen_random_uuid();
  bounced uuid := gen_random_uuid();
  person uuid;
  buyer uuid;
  payer uuid;
  address text;
  consent uuid;
  job uuid;
  queued uuid;
  cart_anchor timestamptz := now()-interval '6 hours';
  initial_orders bigint;
  initial_attempts bigint;
  initial_receipts bigint;
begin
  if exists(select 1 from public.commerce_orders where stripe_checkout_session_id like 'cs_live_%') then
    raise exception 'Refusing a database containing live Stripe orders';
  end if;
  select * into proof from public.commerce_orders
    where stripe_checkout_session_id like 'cs_test_%'
      and stripe_payment_intent_id like 'pi_%' and paid_at is not null
      and total>0 and refunded_amount=0 and status not in ('CANCELLED','REFUNDED')
    order by paid_at desc limit 1;
  if proof.id is null then raise exception 'A verified real Stripe Test paid order is required first';end if;
  select lower(trim(r.customer_email)) into open_email
    from public.reservations r join public.reservation_payment_attempts pa on pa.reservation_id=r.id
    where pa.status='OPEN' and pa.stripe_session_id like 'cs_test_%'
      and not exists(select 1 from public.commerce_orders o where lower(trim(o.customer_email))=lower(trim(r.customer_email)))
    order by pa.created_at desc limit 1;
  if open_email is null then raise exception 'A real OPEN Stripe Test attempt for an unpaid email is required first';end if;

  select count(*) into initial_orders from public.commerce_orders;
  select count(*) into initial_attempts from public.reservation_payment_attempts;
  select count(*) into initial_receipts from public.customer_mail_deliveries;

  foreach person in array array[eligible,unverified,no_marketing,no_analytics,withdrawn,bounced] loop
    address := 'cart-recovery-'||person||'@example.invalid';
    insert into auth.users(id,email,email_confirmed_at,created_at,raw_user_meta_data)
      values(person,address,case when person=unverified then null else now()-interval '4 days' end,
        now()-interval '4 days','{}');
    insert into public.profiles(id,email) values(person,address) on conflict(id) do nothing;
    if person<>no_marketing then
      insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,created_at)
        values(person,'marketing_email',policy_version,true,'cart_recovery_test',now()-interval '3 days');
    end if;
    if person<>no_analytics then
      insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,created_at)
        values(person,'cookies_analytics',policy_version,true,'cart_recovery_test',now()-interval '3 days');
    end if;
  end loop;

  -- Configuration exists only inside this rolled-back transaction. It uses the
  -- real paid Test proof above, never a manufactured succeeded payment.
  update public.marketing_automation_runtime set enabled=true,approved_by=eligible,
    approved_at=now()-interval '2 days',enrollment_starts_at=now()-interval '14 days',
    recovery_activity_starts_at=now()-interval '2 days',purchase_proof_id=proof.id,
    template_digest=digest,commercial_paused=false,commercial_paused_kinds='{}';

  if not public.record_marketing_automation_activity(eligible,'cart',policy_version) then
    raise exception 'Confirmed, consented account activity was refused';end if;
  if not public.record_marketing_automation_activity(eligible,'checkout',policy_version) then
    raise exception 'Confirmed checkout intent was refused';end if;
  if public.record_marketing_automation_activity(eligible,'cart','outdated-policy') then
    raise exception 'Outdated analytics consent was accepted';end if;
  foreach person in array array[unverified,no_marketing,no_analytics] loop
    if public.record_marketing_automation_activity(person,'cart',policy_version) then
      raise exception 'Unverified or unconsented account activity was accepted';end if;
  end loop;

  select consent_id into consent from public.marketing_automation_enrolled_subjects where user_id=eligible;
  if consent is null then raise exception 'Confirmed account is missing from approved enrollment';end if;
  update public.marketing_automation_activity set cart_at=cart_anchor,checkout_at=null where user_id=eligible;
  if public.observe_marketing_cart(eligible,policy_version)
    or (select cart_at from public.marketing_automation_activity where user_id=eligible) is distinct from cart_anchor then
    raise exception 'Reloading an existing cart re-anchored recovery';end if;
  job := public.queue_marketing_automation(eligible,consent,'cart','hour4',cart_anchor,cart_anchor+interval '4 hours',0,digest);
  if job is null then raise exception 'Current eligible cart did not queue';end if;
  queued := public.queue_marketing_automation(eligible,consent,'cart','hour4',cart_anchor,cart_anchor+interval '4 hours',0,digest);
  if queued is not null or (select count(*) from public.marketing_automation_jobs
      where user_id=eligible and key='cart' and step='hour4' and marketing_automation_jobs.anchor=cart_anchor)<>1 then
    raise exception 'Duplicate intent queued more than one recovery';end if;
  if not public.commercial_automation_eligible(job,policy_version) then
    raise exception 'Eligible current intent failed final commercial gate';end if;
  if public.queue_marketing_automation(eligible,consent,'cart','hour24',now()-interval '3 days',now()-interval '2 days',0,digest) is not null then
    raise exception 'Intent predating recovery approval queued retrospectively';end if;

  -- Clearing must revoke an already claimed job and wipe behavioral anchors.
  update public.marketing_automation_jobs set status='processing',claim_id=gen_random_uuid(),claimed_at=now() where id=job;
  if not public.record_marketing_automation_activity(eligible,'cart_cleared',policy_version) then
    raise exception 'Cleared cart was refused';end if;
  if exists(select 1 from public.marketing_automation_activity where user_id=eligible
      and (cart_at is not null or checkout_at is not null))
    or not exists(select 1 from public.marketing_automation_jobs where id=job
      and status='suppressed' and claim_id is null and provider_payload is null)
    or public.commercial_automation_eligible(job,policy_version) then
    raise exception 'Cleared cart retained a sendable recovery';end if;

  -- A withdrawal or provider bounce after enqueue must invalidate the job,
  -- not merely prevent future enrollment.
  foreach person in array array[withdrawn,bounced] loop
    if not public.record_marketing_automation_activity(person,'cart',policy_version) then
      raise exception 'Pre-withdrawal eligible fixture was refused';end if;
    update public.marketing_automation_activity set cart_at=cart_anchor where user_id=person;
    select consent_id into consent from public.marketing_automation_enrolled_subjects where user_id=person;
    job := public.queue_marketing_automation(person,consent,'cart','hour4',cart_anchor,cart_anchor+interval '4 hours',0,digest);
    if job is null then raise exception 'Pre-withdrawal fixture did not queue';end if;
    if person=withdrawn then
      insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,withdrawn_at)
        values(person,'marketing_email',policy_version,false,'cart_recovery_test',now());
    else
      select lower(trim(email)) into address from auth.users where id=person;
      perform public.suppress_marketing_email(address,'provider_bounced');
    end if;
    if public.record_marketing_automation_activity(person,'cart',policy_version)
      or public.commercial_automation_eligible(job,policy_version)
      or not exists(select 1 from public.marketing_automation_jobs where id=job and status='suppressed') then
      raise exception 'Withdrawal or bounce retained a recovery recipient';end if;
  end loop;

  -- Reuse identities from real Test financial records. No synthetic financial
  -- record is inserted, changed or promoted to paid/open by this fixture.
  foreach address in array array[lower(trim(proof.customer_email)),open_email] loop
    select id into person from auth.users where lower(trim(email))=address and deleted_at is null limit 1;
    if person is null then
      person:=gen_random_uuid();
      insert into auth.users(id,email,email_confirmed_at,created_at,raw_user_meta_data)
        values(person,address,now()-interval '4 days',now()-interval '4 days','{}');
      insert into public.profiles(id,email) values(person,address) on conflict(id) do nothing;
    end if;
    insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,created_at)
      values(person,'marketing_email',policy_version,true,'cart_recovery_test',now()-interval '1 minute') returning id into consent;
    insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,created_at)
      values(person,'cookies_analytics',policy_version,true,'cart_recovery_test',now()-interval '1 minute');
    -- Older Test accounts enter only through the same explicit preference
    -- boundary as production, also rolled back with all other fixture data.
    insert into public.account_email_preferences(email,user_id,accepted,consent_id,updated_at)
      values(address,person,true,consent,now()) on conflict(email) do update
      set user_id=excluded.user_id,accepted=true,consent_id=excluded.consent_id,updated_at=excluded.updated_at;
    select consent_id into consent from public.marketing_automation_enrolled_subjects where user_id=person;
    if consent is null then raise exception 'Real Test financial identity is not an otherwise eligible confirmed account';end if;
    if address=lower(trim(proof.customer_email)) then
      buyer:=person;
      if (public.commercial_contact_state(address)->>'paid_at') is null then raise exception 'Real Test paid proof was not recognized';end if;
      if public.record_marketing_automation_activity(person,'cart',policy_version) then raise exception 'Buyer was enrolled in behavioral recovery';end if;
    else
      payer:=person;
      if not (public.commercial_contact_state(address)->>'payment_in_progress')::boolean then
        raise exception 'Real Test open checkout was not recognized';end if;
    end if;
    if public.queue_marketing_automation(person,consent,'checkout','hour1',now()-interval '30 seconds',now()-interval '30 seconds',0,digest) is not null then
      raise exception 'Buyer or payment-in-progress queued recovery';end if;
  end loop;

  foreach address in array array['anon','authenticated'] loop
    if has_function_privilege(address,'public.record_marketing_automation_activity(uuid,text,text)','EXECUTE')
      or has_function_privilege(address,'public.queue_marketing_automation(uuid,uuid,text,text,timestamptz,timestamptz,integer,text)','EXECUTE')
      or has_table_privilege(address,'public.marketing_automation_activity','SELECT')
      or has_table_privilege(address,'public.marketing_automation_jobs','SELECT') then
      raise exception 'Recovery identities or writer RPCs are exposed to browser roles';end if;
  end loop;
  if (select count(*) from public.commerce_orders)<>initial_orders
    or (select count(*) from public.reservation_payment_attempts)<>initial_attempts
    or (select count(*) from public.customer_mail_deliveries)<>initial_receipts then
    raise exception 'Fixture changed financial or provider transport records';end if;
end $$;

rollback;
select 'cart_recovery_guards_rolled_back' as verified;
