-- What kind of item this is, so a restaurant's item form opens in the right layout and the item
-- list can label food:
--   goods - drinks, water and anything bought in and resold (every shop item is this)
--   batch - food cooked in batches (stock counted in portions; "Cooked today" / waste)
--   made  - food cooked when ordered (stock not counted; same as track_stock = false)
-- item_kind and track_stock are kept in step by the guard trigger: made <=> track_stock = false.

begin;

alter table public.inventory
  add column if not exists item_kind text not null default 'goods';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inventory_item_kind_check') then
    alter table public.inventory
      add constraint inventory_item_kind_check check (item_kind in ('goods', 'batch', 'made'));
  end if;
end $$;

update public.inventory set item_kind = 'made' where track_stock = false and item_kind <> 'made';

create or replace function public.inventory_track_stock_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.businesses b where b.id = new.business_id and b.business_type = 'restaurant'
  ) then
    -- Shops only have ordinary stock-counted goods.
    new.track_stock := true;
    new.item_kind := 'goods';
    return new;
  end if;

  if tg_op = 'UPDATE' and new.item_kind is not distinct from old.item_kind then
    -- Only track_stock was changed (older app versions): follow it.
    if new.track_stock is distinct from true then
      new.item_kind := 'made';
    elsif new.item_kind = 'made' then
      new.item_kind := 'goods';
    end if;
  elsif tg_op = 'INSERT' and new.item_kind = 'goods' and new.track_stock is distinct from true then
    new.item_kind := 'made';
  end if;

  new.track_stock := new.item_kind <> 'made';
  return new;
end;
$$;

drop trigger if exists inventory_track_stock_guard on public.inventory;
create trigger inventory_track_stock_guard
  before insert or update of track_stock, item_kind on public.inventory
  for each row execute function public.inventory_track_stock_guard();

-- Switching a restaurant to a shop: every item becomes ordinary goods.
create or replace function public.admin_set_business_type(p_business uuid, p_type text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business public.businesses%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_converted integer := 0;
  v_names text;
begin
  if not public.is_platform_admin() then
    raise exception 'Only GeoStella administrators can do this.';
  end if;
  if p_type is null or p_type not in ('general', 'restaurant') then
    raise exception 'Choose Restaurant / Food or Shop / General business.';
  end if;

  select * into v_business from public.businesses where id = p_business for update;
  if not found then
    raise exception 'Business not found.';
  end if;
  if v_business.business_type = p_type then
    return jsonb_build_object('business_type', p_type, 'converted_items', 0);
  end if;
  if v_business.status <> 'pending' and (v_reason is null or length(v_reason) < 5) then
    raise exception 'Give a reason for the change (at least 5 characters).';
  end if;

  update public.businesses set business_type = p_type where id = p_business;

  if v_business.business_type = 'restaurant' and p_type = 'general' then
    select string_agg(i.product_name, ', ' order by i.product_name), count(*)
      into v_names, v_converted
    from public.inventory i
    where i.business_id = p_business and i.track_stock = false;

    -- The business is a shop now, so the guard turns these into counted goods.
    update public.inventory set item_kind = 'goods', track_stock = true
    where business_id = p_business and (track_stock = false or item_kind <> 'goods');
  end if;

  perform public.log_business_activity(
    p_business, 'settings', 'update',
    format('GeoStella administrator changed the business type from %s to %s.%s%s',
      public.business_type_label(v_business.business_type),
      public.business_type_label(p_type),
      case when v_reason is not null then ' Reason: ' || left(v_reason, 500) || '.' else '' end,
      case when v_converted > 0
        then format(' %s made-to-order item%s now counted as stock: %s.', v_converted,
               case when v_converted = 1 then ' is' else 's are' end, left(v_names, 1000))
        else '' end));

  return jsonb_build_object('business_type', p_type, 'converted_items', v_converted);
end;
$$;

commit;
