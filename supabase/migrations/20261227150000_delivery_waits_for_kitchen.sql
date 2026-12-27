-- Restaurant deliveries wait for the kitchen (agreed 2026-12-27): a rider can be assigned only once the
-- kitchen marks the order Ready.
--
--   * Applies to deliveries whose sale has a kitchen ticket that is still New or Preparing. Orders with
--     nothing for the kitchen (no ticket), and shops, are unchanged.
--   * Refused: naming a rider (from the list, typed in, or an outside service) or sending it out
--     (On the way / Delivered / Not delivered) before Ready.
--   * Checked only when the rider or the status changes, so the address, notes, fee etc. can still be
--     edited while the food is being made, and an order sent back to Preparing after a rider was
--     assigned doesn't lock its delivery.

begin;

create or replace function public.deliveries_wait_for_kitchen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kitchen text;
  v_has_rider boolean := new.rider_id is not null
    or btrim(coalesce(new.rider_name, '')) <> ''
    or btrim(coalesce(new.delivery_service, '')) <> '';
begin
  if new.sale_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.rider_id is not distinct from old.rider_id
     and new.rider_name is not distinct from old.rider_name
     and new.delivery_service is not distinct from old.delivery_service
     and new.status is not distinct from old.status then
    return new;
  end if;
  if not (v_has_rider or new.status in ('on_the_way', 'delivered', 'failed')) then
    return new;
  end if;

  select k.status into v_kitchen from public.kitchen_tickets k where k.sale_id = new.sale_id;
  if v_kitchen in ('new', 'preparing') then
    raise exception 'A rider can be assigned once the kitchen marks this order ready.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.deliveries_wait_for_kitchen() from public, anon, authenticated;

-- Runs after deliveries_before_write (trigger names fire in alphabetical order), which links sale_id.
drop trigger if exists deliveries_wait_for_kitchen on public.deliveries;
create trigger deliveries_wait_for_kitchen
  before insert or update on public.deliveries
  for each row execute function public.deliveries_wait_for_kitchen();

commit;
