-- Writes are made by the authenticated Astro handler through service_role.
-- The database determines the calendar month, including DST and simultaneous posts.
alter table public.forum_topics
  add column piquero boolean not null default false,
  add column closed boolean not null default false,
  add column hidden boolean not null default false,
  add column moderated_by uuid references auth.users(id) on delete set null,
  add column moderated_at timestamptz;
alter table public.forum_replies
  add column hidden boolean not null default false,
  add column moderated_by uuid references auth.users(id) on delete set null,
  add column moderated_at timestamptz;

create unique index forum_piquero_user_month on public.forum_topics
  (user_id, date_trunc('month', created_at at time zone 'Europe/Madrid')) where piquero;

-- Hidden topics still use the allowance. Never return their IDs to readers.
create view public.forum_monthly_usage with (security_invoker = true) as
  select user_id, case when not hidden then id end as topic_id
  from public.forum_topics
  where piquero and date_trunc('month', created_at at time zone 'Europe/Madrid')
    = date_trunc('month', now() at time zone 'Europe/Madrid');
revoke all on public.forum_monthly_usage from public, anon, authenticated;
grant select on public.forum_monthly_usage to service_role;

create or replace view public.forum_topic_summaries with (security_invoker = true) as
  select t.id, t.category_id, t.title, t.signature, t.pinned, t.created_at,
         greatest(t.created_at, max(r.created_at)) as last_activity,
         count(r.id) as reply_count, t.closed, t.hidden, (t.user_id is not null) as member_topic
  from public.forum_topics t left join public.forum_replies r on r.topic_id = t.id and not r.hidden
  group by t.id;

-- Reject replies if moderation changed between loading the form and submitting it.
create function public.forum_check_reply() returns trigger language plpgsql
  set search_path = '' as $$
begin
  perform 1 from public.forum_topics where id = new.topic_id and not closed and not hidden for share;
  if not found then
    raise exception 'forum_topic_closed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.forum_check_reply() from public, anon, authenticated;
create trigger forum_check_reply before insert on public.forum_replies
  for each row execute function public.forum_check_reply();
