-- Anonymous, consented cart cohorts reuse the existing private analytics store.
-- No emails, account IDs, reservation credentials or campaign jobs are added.
-- The existing 90-day funnel_runs retention applies to this flow as well.
alter table public.funnel_runs drop constraint funnel_runs_flow_check;
alter table public.funnel_runs add constraint funnel_runs_flow_check
  check(flow in ('manifesto','newsletter','subscriptions','shirts','cart'));

create or replace function public.record_funnel_step(p_id uuid,p_flow text,p_step integer,p_page text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_id is null or p_flow is null or p_step is null or p_page is null
    or p_flow not in ('manifesto','newsletter','subscriptions','shirts','cart')
    or p_step<0 or p_step>(case when p_flow in ('shirts','cart') then 5 else 4 end)
    or p_page !~ '^/($|newsletter/?$|manifiesto/?$|suscribirse/?$|precios/?$|instagram/?$|tienda(/black-friday)?/?$|carrito/?$|reservas/?$|checkout/(camiseta-imperial|arcabucero-(monthly|annual)|maestre-campo-(monthly|annual))/?$)'
    or (p_flow='cart' and p_page !~ '^/($|instagram/?$|tienda(/black-friday)?/?$|carrito/?$|reservas/?$|checkout/camiseta-imperial/?$)') then
    raise exception 'INVALID_INPUT';
  end if;
  insert into public.funnel_runs(id,flow,page,stages) values(p_id,p_flow,p_page,jsonb_build_array(p_step))
  on conflict(id,flow) do update set
    stages=case when public.funnel_runs.stages @> jsonb_build_array(p_step) then public.funnel_runs.stages else public.funnel_runs.stages||jsonb_build_array(p_step) end,
    last_seen_at=now();
end $$;

-- Keep the same service-only RPC surface and private table. No browser role
-- receives permission to read or write cohorts or recovery recipients.
revoke all on function public.record_funnel_step(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.record_funnel_step(uuid,text,integer,text) to service_role;

-- Observing an existing cart after sign-in can link it to an eligible account,
-- but refreshing a page must not re-anchor or restart the recovery sequence.
create function public.observe_marketing_cart(p_user uuid,p_version text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_user is null or p_version is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('marketing-user:'||p_user,0));
  if exists(select 1 from public.marketing_automation_activity where user_id=p_user and cart_at is not null) then return false; end if;
  return public.record_marketing_automation_activity(p_user,'cart',p_version);
end $$;
revoke all on function public.observe_marketing_cart(uuid,text) from public,anon,authenticated;
grant execute on function public.observe_marketing_cart(uuid,text) to service_role;
