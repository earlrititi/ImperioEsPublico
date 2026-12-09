-- Cookie/banner lead capture (startup consent banner email).
alter table public.marketing_leads
  drop constraint if exists marketing_leads_source_check;
alter table public.marketing_leads
  add constraint marketing_leads_source_check
  check (source in ('tshirt_20_popup', 'cookie_banner'));

alter table public.admin_notification_history
  drop constraint if exists admin_notification_history_kind_check;
alter table public.admin_notification_history
  add constraint admin_notification_history_kind_check
  check (kind in ('registration','checkout_interest','manifesto','newsletter','paid_subscription','paid_order','cookie_banner'));
