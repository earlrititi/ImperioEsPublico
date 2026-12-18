-- Add privacy-preserving weekday/hour activity heatmap to existing aggregate analytics.
begin;
create or replace function public.admin_analytics_summary(p_days integer default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  with consent_history as (
    select *, lag(accepted) over(partition by coalesce(user_id::text,anonymous_id::text),consent_type order by created_at,id) as previous
    from public.legal_consents where source in ('cookie_banner','cookie_settings')
      and consent_type in ('cookies_analytics','cookies_marketing','cookies_preferences')
  ), period as (
    select * from consent_history where created_at >= now()-make_interval(days=>greatest(1,least(p_days,365)))
  )
  select jsonb_build_object(
    'interactions',coalesce((select jsonb_agg(x) from (
      select page,target,event,sum(count) as count from public.site_interactions
      where hour>=now()-make_interval(days=>greatest(1,least(p_days,365)))
      group by page,target,event order by sum(count) desc limit 500
    )x),'[]'::jsonb),
    'daily',coalesce((select jsonb_agg(x) from (
      select hour::date as day,event,sum(count) as count from public.site_interactions
      where hour>=now()-make_interval(days=>greatest(1,least(p_days,365)))
      group by hour::date,event order by hour::date
    )x),'[]'::jsonb),
    'heatmap',coalesce((select jsonb_agg(x order by weekday,hour_of_day) from (
      select extract(isodow from hour)::int as weekday,extract(hour from hour)::int as hour_of_day,
        sum(count) filter(where event='page_view') as views,
        sum(count) filter(where event='click') as clicks,
        sum(count) as interactions
      from public.site_interactions
      where hour>=now()-make_interval(days=>greatest(1,least(p_days,365)))
      group by weekday,hour_of_day
    )x),'[]'::jsonb),
    'consents',coalesce((select jsonb_agg(x) from (
      select consent_type,count(*) as decisions,
        count(*) filter(where accepted) as accepted,
        count(*) filter(where not accepted) as rejected,
        count(*) filter(where not accepted and previous=true) as withdrawals,
        count(distinct coalesce(user_id::text,anonymous_id::text)) as identities
      from period group by consent_type
    )x),'[]'::jsonb)
  );
$$;
revoke all on function public.admin_analytics_summary(integer) from public,anon,authenticated;
grant execute on function public.admin_analytics_summary(integer) to service_role;

commit;
