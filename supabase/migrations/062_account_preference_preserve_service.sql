-- Account preferences affect the commercial audience. Preserve in-flight service mail.
create or replace function public.set_account_email_preference(p_user uuid,p_accepted boolean,p_version text,p_copy_version text,p_copy text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare target auth.users; stamp timestamptz; consent uuid; state jsonb;
begin
  select * into target from auth.users where id=p_user and deleted_at is null and email_confirmed_at is not null
    and (banned_until is null or banned_until<now());
  if target.id is null then raise exception 'UNAUTHORIZED';end if;
  if p_accepted is null or p_version is null or p_copy_version is null or p_copy is null or p_version!~'^\d{4}-\d{2}-\d{2}$' or p_copy_version!~'^\d{4}-\d{2}-\d{2}$' or length(p_copy) not between 10 and 500 then raise exception 'INVALID_INPUT';end if;
  perform pg_advisory_xact_lock(hashtextextended('marketing-email:'||lower(trim(target.email)),0));
  state:=public.get_account_email_preference(p_user);
  if p_accepted and (state->>'blocked')::boolean then raise exception 'EMAIL_BLOCKED';end if;
  if p_accepted=(state->>'active')::boolean and exists(select 1 from public.account_email_preferences where email=lower(trim(target.email)) and accepted=p_accepted) then return state;end if;
  stamp:=clock_timestamp();
  insert into public.legal_consents(user_id,consent_type,document_version,accepted,source,created_at,withdrawn_at,metadata)
    values(p_user,'marketing_email',p_version,p_accepted,'account_preferences',stamp,case when p_accepted then null else stamp end,
      jsonb_build_object('copy_version',p_copy_version,'consent_text',p_copy)) returning id into consent;
  insert into public.account_email_preferences(email,user_id,accepted,consent_id,updated_at)
    values(lower(trim(target.email)),p_user,p_accepted,consent,stamp)
    on conflict(email) do update set user_id=excluded.user_id,accepted=excluded.accepted,consent_id=excluded.consent_id,updated_at=excluded.updated_at;
  if p_accepted then
    delete from public.email_suppressions where email=lower(trim(target.email)) and reason='unsubscribe';
  else
    -- Preserve an email-level withdrawal even if the account is later deleted.
    insert into public.email_suppressions(email,reason) values(lower(trim(target.email)),'unsubscribe') on conflict(email) do nothing;
  end if;
  update public.marketing_automation_jobs set status='suppressed',reason='PREFERENCE_CHANGED',provider_payload=null,claim_id=null
    where user_id=p_user and status in ('pending','processing');
  update public.email_logs set status='suppressed',provider_payload=null,claim_id=null
    where lower(trim(recipient))=lower(trim(target.email)) and purpose='commercial'
      and type<>'test' and status in ('pending','processing','failed');
  return public.get_account_email_preference(p_user);
end $$;

create function public.set_notice_email_preference(
  p_user uuid,
  p_email text,
  p_accepted boolean,
  p_version text,
  p_copy_version text,
  p_copy text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  verified_email text;
begin
  -- Bind the displayed address to the write, even if it changes during the request.
  select lower(trim(email)) into verified_email
  from auth.users
  where id=p_user and deleted_at is null and email_confirmed_at is not null
    and (banned_until is null or banned_until<now())
  for no key update;

  if verified_email is null or verified_email is distinct from lower(trim(p_email)) then
    raise exception 'ACCOUNT_CHANGED';
  end if;

  return public.set_account_email_preference(p_user,p_accepted,p_version,p_copy_version,p_copy);
end $$;

revoke all on function public.set_notice_email_preference(uuid,text,boolean,text,text,text) from public,anon,authenticated;
grant execute on function public.set_notice_email_preference(uuid,text,boolean,text,text,text) to service_role;
