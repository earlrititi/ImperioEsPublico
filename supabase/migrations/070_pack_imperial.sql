-- Pack Imperial 2027: one shirt stock unit plus one made-to-order calendar.
alter table public.reservations add column pack_imperial boolean not null default false;
alter table public.commerce_orders add column pack_imperial boolean not null default false;
alter table public.reservation_items drop constraint reservation_items_unit_price_snapshot_check;
alter table public.reservation_items add constraint reservation_items_unit_price_snapshot_check check (unit_price_snapshot in (2999,3990));
alter table public.reservations add constraint pack_imperial_reservation_check check (not pack_imperial or (total_quantity=1 and total_price_snapshot=3990));
alter table public.commerce_orders add constraint pack_imperial_order_check check (not pack_imperial or (total_quantity=1 and shipping_method in ('standard','priority') and discount_amount=0));

create function public.create_pack_reservation(p_request_id uuid,p_payload_hash text,p_token_hash text,p_user_id uuid,
  p_customer jsonb,p_address jsonb,p_items jsonb,p_terms text,p_privacy text,p_expires_hours integer default 0,
  p_marketing boolean default false,p_waitlist boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; r public.reservations;
begin
  if now() >= timestamptz '2026-12-31 23:30:00+01' or p_waitlist or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) <> 1
     or (p_items->0->>'quantity') is distinct from '1' then raise exception 'INVALID_ITEMS'; end if;
  rid := public.create_shirt_reservation(p_request_id,p_payload_hash,p_token_hash,p_user_id,p_customer,p_address,p_items,p_terms,p_privacy,p_expires_hours,p_marketing,false);
  select * into r from public.reservations where id=rid for update;
  if r.pack_imperial then return rid; end if;
  if r.status <> 'PURCHASE_AVAILABLE' then raise exception 'CAMPAIGN_NOT_OPEN'; end if;
  update public.reservations set pack_imperial=true,total_price_snapshot=3990 where id=rid;
  update public.reservation_items set unit_price_snapshot=3990,product_name='Pack Imperial 2027 (Camiseta + Calendario)' where reservation_id=rid;
  return rid;
end $$;
revoke all on function public.create_pack_reservation(uuid,text,text,uuid,jsonb,jsonb,jsonb,text,text,integer,boolean,boolean) from public,anon,authenticated;
grant execute on function public.create_pack_reservation(uuid,text,text,uuid,jsonb,jsonb,jsonb,text,text,integer,boolean,boolean) to service_role;
create or replace function public.set_shirt_order_breakdown()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.reservation_id is not null then
    if new.total_quantity < 1 or new.total::bigint + new.discount_amount <> new.subtotal then
      raise exception 'PAYMENT_TOTAL_MISMATCH';
    end if;
    if new.pack_imperial then
      if new.shipping_method is null or new.shipping_amount is null or new.subtotal <> 3990 + new.shipping_amount or new.discount_amount <> 0 then raise exception 'PAYMENT_TOTAL_MISMATCH'; end if;
    elsif new.shipping_method is null then
      if new.subtotal <> new.total_quantity::bigint * 2999 then raise exception 'PAYMENT_TOTAL_MISMATCH'; end if;
      new.shipping_amount := new.total_quantity * 300;
    elsif new.shipping_amount is null or new.subtotal <> new.total_quantity::bigint * 2699 + new.shipping_amount then
      raise exception 'PAYMENT_TOTAL_MISMATCH';
    end if;
    new.product_subtotal := new.subtotal - new.shipping_amount;
    if new.discount_amount > new.product_subtotal then raise exception 'PAYMENT_TOTAL_MISMATCH'; end if;
  end if;
  return new;
end $$;

create or replace function public.complete_shirt_payment(
  p_attempt uuid, p_session text, p_intent text, p_total integer,
  p_currency text, p_tax integer, p_shipping integer, p_discount integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  a public.reservation_payment_attempts;
  r public.reservations;
  oid uuid;
  i record;
  gross_total integer;
  order_unit_price integer;
begin
  select * into a from public.reservation_payment_attempts where id = p_attempt;
  if not found then raise exception 'UNKNOWN_PAYMENT_ATTEMPT'; end if;
  select * into r from public.reservations where id = a.reservation_id for update;
  select * into a from public.reservation_payment_attempts where id = p_attempt for update;
  if a.stripe_session_id is not null and a.stripe_session_id <> p_session then raise exception 'SESSION_MISMATCH'; end if;
  if r.status = 'CONVERTED_TO_ORDER' then
    if r.stripe_checkout_session_id <> p_session or r.stripe_payment_intent_id <> p_intent then raise exception 'DUPLICATE_PAYMENT'; end if;
    return r.order_id;
  end if;
  if a.status <> 'OPEN' or r.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED') then raise exception 'INVALID_PAYMENT_STATE'; end if;
  if r.pack_imperial and (a.shipping_method is null or p_discount <> 0) then raise exception 'PAYMENT_TOTAL_MISMATCH'; end if;
  gross_total := case when r.pack_imperial then 3990 + a.shipping_amount when a.shipping_method is null then r.total_price_snapshot
    else r.total_quantity * 2699 + a.shipping_amount end;
  if a.expected_total is null or p_total is distinct from a.expected_total or p_discount is distinct from a.discount_amount
    or p_total::bigint + p_discount is distinct from gross_total or p_currency is distinct from 'eur'
    or p_shipping is distinct from coalesce(a.shipping_amount, 0)
    or p_intent is null or p_tax is null or p_tax < 0 or p_tax > p_total then raise exception 'PAYMENT_TOTAL_MISMATCH'; end if;
  insert into public.commerce_orders(
    reservation_id, reservation_number, customer_name, customer_email, customer_phone, shipping_address,
    total_quantity, subtotal, total, currency, vat_amount, discount_amount, promotion_lead_id,
    stripe_checkout_session_id, stripe_payment_intent_id, shipping_method, shipping_amount, pack_imperial
  ) values (
    r.id, r.number, r.customer_name, r.customer_email, r.customer_phone, a.shipping_address,
    r.total_quantity, gross_total, p_total, 'eur', p_tax, p_discount, a.promotion_lead_id,
    p_session, p_intent, a.shipping_method, a.shipping_amount, r.pack_imperial
  ) returning id into oid;
  for i in select * from public.reservation_items where reservation_id = r.id order by sku loop
    update public.product_variants set reserved_stock = reserved_stock - i.quantity, sold_stock = sold_stock + i.quantity
      where id = i.variant_id;
    order_unit_price := case when r.pack_imperial then 3990 when a.shipping_method is null then i.unit_price_snapshot else 2699 end;
    insert into public.commerce_order_items(order_id, reservation_item_id, sku, product_name, size, color, quantity, unit_price, line_total, currency)
      values (oid, i.id, i.sku, i.product_name, i.size, i.color, i.quantity, order_unit_price, i.quantity * order_unit_price, i.currency);
  end loop;
  update public.reservation_payment_attempts set status = 'PAID', stripe_session_id = p_session, stripe_payment_intent_id = p_intent
    where id = a.id;
  update public.reservations set status = 'CONVERTED_TO_ORDER', converted_at = now(), order_id = oid,
    stripe_checkout_session_id = p_session, stripe_payment_intent_id = p_intent where id = r.id;
  if a.promotion_lead_id is not null then
    update public.marketing_leads set redeemed_at = now(), updated_at = now() where id = a.promotion_lead_id and redeemed_at is null;
  end if;
  insert into public.commerce_outbox(reservation_id, kind) values (r.id, 'ORDER_PAID') on conflict do nothing;
  return oid;
end $$;

notify pgrst, 'reload schema';
