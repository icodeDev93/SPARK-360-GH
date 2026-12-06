-- Staff rules agreed with the product owner (2026-12-06):
--   * Only GeoStella platform administrators can delete Activity Log entries.
--   * A cashier works in one shop only: someone who is a cashier in a shop can't belong to any
--     other shop, and someone who already belongs to a shop can't be made a cashier in another.
--     (Archived shops don't count.)
--   * Only managers and the owner can record cooked food and waste in a restaurant.

begin;

-- ── Activity Log: platform administrators only ───────────────────────────────────────────────
drop policy if exists user_logs_owner_delete on public.user_logs;
drop policy if exists user_logs_platform_admin_delete on public.user_logs;
create policy user_logs_platform_admin_delete on public.user_logs
  for delete to authenticated
  using (public.is_platform_admin());

-- Platform administrators can see every business's entries (they can already see every business),
-- so they can find an entry they've been asked to remove.
drop policy if exists user_logs_platform_admin_select on public.user_logs;
create policy user_logs_platform_admin_select on public.user_logs
  for select to authenticated
  using (public.is_platform_admin());

-- ── One shop per cashier ─────────────────────────────────────────────────────────────────────
create or replace function public.guard_cashier_single_shop()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_other text;
  v_name text;
begin
  if (select b.status from public.businesses b where b.id = new.business_id) = 'archived' then
    return new;
  end if;

  if new.role = 'cashier' then
    -- A cashier can't also belong to another shop.
    select b.business_name into v_other
    from public.business_users bu
    join public.businesses b on b.id = bu.business_id
    where bu.user_id = new.user_id and bu.business_id <> new.business_id and b.status <> 'archived'
    order by b.business_name
    limit 1;
    if v_other is not null then
      v_name := coalesce((select nullif(p.name, '') from public.profiles p where p.id = new.user_id), 'This person');
      raise exception '% already works at %. A cashier can work in only one shop. Remove them from % first, or make them a manager.',
        v_name, v_other, v_other;
    end if;
  else
    -- Nobody who is a cashier elsewhere can be added to this shop.
    select b.business_name into v_other
    from public.business_users bu
    join public.businesses b on b.id = bu.business_id
    where bu.user_id = new.user_id and bu.business_id <> new.business_id and bu.role = 'cashier' and b.status <> 'archived'
    order by b.business_name
    limit 1;
    if v_other is not null then
      v_name := coalesce((select nullif(p.name, '') from public.profiles p where p.id = new.user_id), 'This person');
      raise exception '% is a cashier at %. A cashier can work in only one shop. Remove them from % first, or make them a manager there.',
        v_name, v_other, v_other;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_cashier_single_shop on public.business_users;
create trigger guard_cashier_single_shop
  before insert or update of role, user_id, business_id on public.business_users
  for each row execute function public.guard_cashier_single_shop();

-- Reactivating an archived shop could put a cashier in two shops again.
create or replace function public.guard_cashier_single_shop_on_restore()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_other text;
begin
  if old.status = 'archived' and new.status <> 'archived' then
    select p.name, b.business_name into v_name, v_other
    from public.business_users bu
    join public.business_users other on other.user_id = bu.user_id and other.business_id <> bu.business_id
    join public.businesses b on b.id = other.business_id and b.status <> 'archived'
    left join public.profiles p on p.id = bu.user_id
    where bu.business_id = new.id and (bu.role = 'cashier' or other.role = 'cashier')
    limit 1;
    if v_other is not null then
      raise exception '% would then work in two shops (also at %), but a cashier can work in only one shop. Remove them from one shop first.',
        coalesce(nullif(v_name, ''), 'A staff member'), v_other;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_cashier_single_shop_on_restore on public.businesses;
create trigger guard_cashier_single_shop_on_restore
  before update of status on public.businesses
  for each row execute function public.guard_cashier_single_shop_on_restore();

-- ── Cooked food and waste: managers and the owner only ───────────────────────────────────────
create or replace function public.record_food_stock(
  p_business uuid,
  p_product_code text,
  p_kind text,
  p_quantity integer,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.inventory%rowtype;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
  v_new_stock integer;
  v_name text;
begin
  if p_kind not in ('cooked', 'waste') then
    raise exception 'Unknown food record.';
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 100000 then
    raise exception 'Enter a quantity between 1 and 100,000.';
  end if;
  if not exists (
    select 1 from public.businesses b
    where b.id = p_business and b.business_type = 'restaurant' and b.status = 'active'
  ) then
    raise exception 'Cooked food and waste can only be recorded in a restaurant business.';
  end if;
  if not public.has_business_permission('inventory', p_business) then
    raise exception 'You don''t have permission to change stock in this business.';
  end if;
  -- Recording cooked food and waste is for managers (and the owner), not cashiers.
  if coalesce(public.business_role_for(p_business), '') not in ('owner', 'manager') then
    raise exception 'Only a manager or the owner can record cooked food and waste.';
  end if;

  select * into v_item from public.inventory
  where business_id = p_business and product_code = upper(btrim(p_product_code))
  for update;
  if not found then
    raise exception 'Item not found.';
  end if;
  if not v_item.track_stock then
    raise exception '% is made to order, so its stock is not counted.', v_item.product_name;
  end if;
  if p_kind = 'waste' and p_quantity > v_item.current_stock then
    raise exception 'Only % of % left, so you can''t record % as waste.',
      v_item.current_stock, v_item.product_name, p_quantity;
  end if;

  v_new_stock := case when p_kind = 'cooked' then v_item.current_stock + p_quantity
                      else v_item.current_stock - p_quantity end;

  v_name := coalesce((select nullif(p.name, '') from public.profiles p where p.id = auth.uid()), 'Staff');

  insert into public.food_stock_movements
    (business_id, inventory_id, product_code, product_name, kind, quantity, reason, recorded_by, recorded_by_name)
  values
    (p_business, v_item.id, v_item.product_code, v_item.product_name, p_kind, p_quantity, v_reason, auth.uid(), v_name);

  update public.inventory
  set current_stock = v_new_stock,
      wholesale_quantity = case when quantity_per_box > 0 then floor(v_new_stock::numeric / quantity_per_box)::integer else 0 end,
      single_quantity = case when quantity_per_box > 0 then mod(v_new_stock, quantity_per_box) else v_new_stock end,
      updated_at = now()
  where id = v_item.id;

  perform public.log_business_activity(
    p_business, 'inventory', case when p_kind = 'cooked' then 'create' else 'delete' end,
    case when p_kind = 'cooked'
      then format('Cooked %s x %s (%s). Stock now %s.', p_quantity, v_item.product_name, v_item.product_code, v_new_stock)
      else format('Recorded %s x %s (%s) as waste%s. Stock now %s.', p_quantity, v_item.product_name, v_item.product_code,
             case when v_reason is not null then ': ' || v_reason else '' end, v_new_stock)
    end);

  return jsonb_build_object('product_code', v_item.product_code, 'current_stock', v_new_stock);
end;
$$;

commit;
