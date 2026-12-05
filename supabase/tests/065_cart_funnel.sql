begin;
do $$
declare run uuid:=gen_random_uuid(); saved public.funnel_runs; mails bigint;
begin
  select count(*) into mails from public.marketing_automation_jobs;
  perform public.record_funnel_step(run,'cart',0,'/tienda');
  perform public.record_funnel_step(run,'cart',1,'/tienda');
  perform public.record_funnel_step(run,'cart',1,'/carrito');
  perform public.record_funnel_step(run,'cart',2,'/carrito');
  perform public.record_funnel_step(run,'cart',3,'/reservas');
  perform public.record_funnel_step(run,'cart',4,'/reservas');
  perform public.record_funnel_step(run,'cart',5,'/reservas');
  select * into saved from public.funnel_runs where id=run and flow='cart';
  if saved.stages <> '[0,1,2,3,4,5]'::jsonb then raise exception 'Cart steps missing or duplicated'; end if;
  if has_table_privilege('anon','public.funnel_runs','SELECT')
    or has_table_privilege('authenticated','public.funnel_runs','INSERT')
    or has_function_privilege('anon','public.record_funnel_step(uuid,text,integer,text)','EXECUTE')
    or has_function_privilege('authenticated','public.observe_marketing_cart(uuid,text)','EXECUTE') then
    raise exception 'Cart analytics or identity function exposed';
  end if;
  begin
    perform public.record_funnel_step(run,'cart',1,'/reservas?email=private@example.invalid');
    raise exception 'Private URL accepted';
  exception when others then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
  begin
    perform public.record_funnel_step(run,'cart',6,'/carrito');
    raise exception 'Invalid step accepted';
  exception when others then if sqlerrm <> 'INVALID_INPUT' then raise; end if; end;
  if public.observe_marketing_cart(gen_random_uuid(),'2026-12-04') then raise exception 'Unknown identity captured'; end if;
  if (select count(*) from public.marketing_automation_jobs)<>mails then raise exception 'Analytics queued a marketing email'; end if;
end $$;
rollback;
