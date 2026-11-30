begin;

do $$
declare
  recipient uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  address text := recipient || '@example.invalid';
  other_address text := other_user || '@example.invalid';
  service_message uuid := gen_random_uuid();
  commercial_message uuid := gen_random_uuid();
  state jsonb;
begin
  if has_function_privilege('anon','public.set_notice_email_preference(uuid,text,boolean,text,text,text)','execute')
    or has_function_privilege('authenticated','public.set_notice_email_preference(uuid,text,boolean,text,text,text)','execute')
    or not has_function_privilege('service_role','public.set_notice_email_preference(uuid,text,boolean,text,text,text)','execute') then
    raise exception 'Invalid consent function grants';
  end if;

  insert into auth.users(id,email,email_confirmed_at) values
    (recipient,address,now()),(other_user,other_address,now());
  insert into public.email_logs(id,recipient,type,purpose,subject,content,admin_id,status) values
    (service_message,address,'individual','service','Service fixture','Body',recipient,'pending'),
    (commercial_message,address,'individual','commercial','Commercial fixture','Body',recipient,'pending');

  begin
    perform public.set_notice_email_preference(recipient,other_address,true,'2026-10-21','2026-11-28','Synthetic opt-in text');
    raise exception 'Accepted the wrong address';
  exception when raise_exception then
    if sqlerrm <> 'ACCOUNT_CHANGED' then raise; end if;
  end;

  state := public.set_notice_email_preference(recipient,address,true,'2026-10-21','2026-11-28','Synthetic opt-in text');
  if (state->>'active') is distinct from 'true'
    or not exists(select 1 from public.marketing_email_contacts where email=address)
    or exists(select 1 from public.marketing_email_contacts where email=other_address) then
    raise exception 'Only the verified recipient can be added to the commercial audience';
  end if;
  if (select status from public.email_logs where id=service_message) <> 'pending'
    or (select status from public.email_logs where id=commercial_message) <> 'suppressed' then
    raise exception 'Service and commercial deliveries must remain independent';
  end if;

  state := public.set_notice_email_preference(recipient,address,false,'2026-10-21','2026-11-28','Synthetic opt-in text');
  if (state->>'active') is distinct from 'false'
    or exists(select 1 from public.marketing_email_contacts where email=address)
    or (select status from public.email_logs where id=service_message) <> 'pending' then
    raise exception 'Withdrawal did not remove only the commercial permission';
  end if;

  update public.email_suppressions set reason='provider_bounced' where email=address;
  begin
    perform public.set_notice_email_preference(recipient,address,true,'2026-10-21','2026-11-28','Synthetic opt-in text');
    raise exception 'A provider block was ignored';
  exception when raise_exception then
    if sqlerrm <> 'EMAIL_BLOCKED' then raise; end if;
  end;
end $$;

rollback;
