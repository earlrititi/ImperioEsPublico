-- Calendario 2027 reservation lead capture.
alter table public.marketing_leads
  drop constraint if exists marketing_leads_source_check;
alter table public.marketing_leads
  add constraint marketing_leads_source_check
  check (source in ('tshirt_20_popup', 'cookie_banner', 'calendario'));

alter table public.admin_notification_history
  drop constraint if exists admin_notification_history_kind_check;
alter table public.admin_notification_history
  add constraint admin_notification_history_kind_check
  check (kind in ('registration','checkout_interest','manifesto','paid_subscription','paid_order','newsletter','cookie_banner','calendario'));
