-- Business types (Shop / General business, Restaurant / Food) and the restaurant features:
-- made-to-order items that are never stock-counted, "cooked today" and "waste" records for food
-- cooked in batches, a daily food summary, and a "Food ingredients" expense category.
--
-- Rules agreed with the product owner:
--   * The owner picks the type when adding a business and may change it while the business is
--     still waiting for approval. After approval it is locked both ways for the owner.
--   * A platform admin can change it at any time, with a reason once the business is approved.
--     The change is written to the business's Activity Log. Switching a restaurant to a shop turns
--     every made-to-order item back into a stock-counted item.

begin;

-- ── Business type ────────────────────────────────────────────────────────────────────────────
alter table public.businesses
  add column if not exists business_type text not null default 'general';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'businesses_business_type_check') then
    alter table public.businesses
      add constraint businesses_business_type_check check (business_type in ('general', 'restaurant'));
  end if;
end $$;

-- Owners set the type when they add a business. Changing it later goes through the functions
-- below; this trigger also stops a direct table update that skips them.
grant insert (business_type) on public.businesses to authenticated;

create or replace function public.guard_business_type_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.business_type is distinct from old.business_type
     and not public.is_platform_admin()
     and not (old.owner_id = auth.uid() and old.status = 'pending') then
    raise exception 'The business type can''t be changed after the business is approved. Contact Support to change it.'
      using hint = 'business_type_locked';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_business_type_change on public.businesses;
create trigger guard_business_type_change
  before update of business_type on public.businesses
  for each row execute function public.guard_business_type_change();

create or replace function public.business_type_label(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_type when 'restaurant' then 'Restaurant / Food' else 'Shop / General business' end;
$$;

-- A restaurant gets a "Food ingredients" expense category, once.
create or replace function public.ensure_food_expense_category(p_business uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.expense_categories c
    where c.business_id = p_business
      and lower(btrim(c.name)) = 'food ingredients'
      and c.sync_deleted_at is null
  ) then
    insert into public.expense_categories (business_id, name) values (p_business, 'Food ingredients');
  end if;
exception when others then
  -- A missing category must never stop the business from being saved.
  null;
end;
$$;

revoke all on function public.ensure_food_expense_category(uuid) from public, anon, authenticated;

create or replace function public.business_type_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.business_type = 'restaurant'
     and (tg_op = 'INSERT' or old.business_type is distinct from new.business_type) then
    perform public.ensure_food_expense_category(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists business_type_after_change on public.businesses;
create trigger business_type_after_change
  after insert or update of business_type on public.businesses
  for each row execute function public.business_type_after_change();

-- Owner: change the type while the business is waiting for approval.
create or replace function public.set_business_type(p_business uuid, p_type text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business public.businesses%rowtype;
begin
  if p_type is null or p_type not in ('general', 'restaurant') then
    raise exception 'Choose Restaurant / Food or Shop / General business.';
  end if;

  select * into v_business from public.businesses where id = p_business;
  if not found or v_business.owner_id is distinct from auth.uid() then
    raise exception 'Only the owner of this business can choose its type.';
  end if;

  if v_business.business_type = p_type then
    return p_type;
  end if;

  if v_business.status <> 'pending' then
    raise exception 'The business type can''t be changed after the business is approved. Contact Support to change it.'
      using hint = 'business_type_locked';
  end if;

  update public.businesses set business_type = p_type where id = p_business;
  return p_type;
end;
$$;

revoke all on function public.set_business_type(uuid, text) from public, anon;
grant execute on function public.set_business_type(uuid, text) to authenticated;

-- ── Made-to-order items ──────────────────────────────────────────────────────────────────────
alter table public.inventory
  add column if not exists track_stock boolean not null default true;

-- Only restaurants have made-to-order items.
create or replace function public.inventory_track_stock_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.track_stock is distinct from true then
    if not exists (
      select 1 from public.businesses b where b.id = new.business_id and b.business_type = 'restaurant'
    ) then
      new.track_stock := true;
    else
      new.track_stock := false;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists inventory_track_stock_guard on public.inventory;
create trigger inventory_track_stock_guard
  before insert or update of track_stock on public.inventory
  for each row execute function public.inventory_track_stock_guard();

-- Selling a made-to-order item leaves stock alone; so do returns and deletes of those sales.
create or replace function public.apply_sale_item_stock()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  units_per_qty numeric;
  restored_units integer;
  v_business uuid := case when tg_op = 'DELETE' then old.business_id else new.business_id end;
  v_code text := case when tg_op = 'DELETE' then old.product_code else new.product_code end;
  v_untracked boolean;
begin
  v_untracked := exists (
    select 1 from public.inventory i
    where i.business_id = v_business and i.product_code = v_code and i.track_stock = false
  );

  if tg_op = 'INSERT' then
    if new.stock_units_deducted <= 0 then
      new.stock_units_deducted = new.quantity;
    end if;

    if v_untracked then
      return new;
    end if;

    update public.inventory
    set current_stock = greatest(0, current_stock - new.stock_units_deducted),
        wholesale_quantity = case
          when quantity_per_box > 0 then floor(greatest(0, current_stock - new.stock_units_deducted)::numeric / quantity_per_box)::integer
          else 0
        end,
        single_quantity = case
          when quantity_per_box > 0 then mod(greatest(0, current_stock - new.stock_units_deducted), quantity_per_box)
          else greatest(0, current_stock - new.stock_units_deducted)
        end,
        updated_at = now()
    where business_id = new.business_id
      and product_code = new.product_code;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.returned_quantity > old.returned_quantity and not v_untracked then
      units_per_qty := case when old.quantity > 0 then old.stock_units_deducted::numeric / old.quantity else 1 end;
      restored_units := greatest(0, round((new.returned_quantity - old.returned_quantity) * units_per_qty)::integer);

      update public.inventory
      set current_stock = current_stock + restored_units,
          wholesale_quantity = case
            when quantity_per_box > 0 then floor((current_stock + restored_units)::numeric / quantity_per_box)::integer
            else 0
          end,
          single_quantity = case
            when quantity_per_box > 0 then mod(current_stock + restored_units, quantity_per_box)
            else current_stock + restored_units
          end,
          updated_at = now()
      where business_id = new.business_id
        and product_code = new.product_code;
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    if v_untracked then
      return old;
    end if;

    units_per_qty := case when old.quantity > 0 then old.stock_units_deducted::numeric / old.quantity else 1 end;
    restored_units := greatest(0, round((old.quantity - old.returned_quantity) * units_per_qty)::integer);

    update public.inventory
    set current_stock = current_stock + restored_units,
        wholesale_quantity = case
          when quantity_per_box > 0 then floor((current_stock + restored_units)::numeric / quantity_per_box)::integer
          else 0
        end,
        single_quantity = case
          when quantity_per_box > 0 then mod(current_stock + restored_units, quantity_per_box)
          else current_stock + restored_units
        end,
        updated_at = now()
    where business_id = old.business_id
      and product_code = old.product_code;

    return old;
  end if;

  return null;
end;
$function$;

-- ── Admin: change the type ───────────────────────────────────────────────────────────────────
create or replace function public.admin_made_to_order_items(p_business uuid)
returns table (product_code text, product_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only GeoStella administrators can do this.';
  end if;
  return query
    select i.product_code, i.product_name
    from public.inventory i
    where i.business_id = p_business and i.track_stock = false
    order by i.product_name;
end;
$$;

revoke all on function public.admin_made_to_order_items(uuid) from public, anon;
grant execute on function public.admin_made_to_order_items(uuid) to authenticated;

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

  if v_business.business_type = 'restaurant' and p_type = 'general' then
    select string_agg(i.product_name, ', ' order by i.product_name), count(*)
      into v_names, v_converted
    from public.inventory i
    where i.business_id = p_business and i.track_stock = false;

    -- Shops have no made-to-order items, so these go back to being counted. Admins are not
    -- stopped by the subscription read-only guard.
    update public.inventory set track_stock = true
    where business_id = p_business and track_stock = false;
  end if;

  update public.businesses set business_type = p_type where id = p_business;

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

revoke all on function public.admin_set_business_type(uuid, text, text) from public, anon;
grant execute on function public.admin_set_business_type(uuid, text, text) to authenticated;

-- ── Cooked food and waste ────────────────────────────────────────────────────────────────────
create table if not exists public.food_stock_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  inventory_id uuid references public.inventory(id) on delete set null,
  product_code text not null,
  product_name text not null,
  kind text not null check (kind in ('cooked', 'waste')),
  quantity integer not null check (quantity > 0),
  reason text,
  recorded_by uuid,
  recorded_by_name text,
  recorded_at timestamptz not null default now(),
  business_day date not null default (now() at time zone 'Africa/Accra')::date
);

create index if not exists food_stock_movements_business_day
  on public.food_stock_movements (business_id, business_day);

alter table public.food_stock_movements enable row level security;

drop policy if exists food_stock_movements_select on public.food_stock_movements;
create policy food_stock_movements_select on public.food_stock_movements
  for select to authenticated using (public.can_access_business(business_id));

revoke all on public.food_stock_movements from anon, authenticated;
grant select on public.food_stock_movements to authenticated;

drop trigger if exists billing_read_only on public.food_stock_movements;
create trigger billing_read_only
  before insert or update or delete on public.food_stock_movements
  for each row execute function billing.guard_business_write('business_id');

drop trigger if exists rate_limit_food_stock_movements_write on public.food_stock_movements;
create trigger rate_limit_food_stock_movements_write
  before insert on public.food_stock_movements
  for each row execute function public.rate_limit_business_write();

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

revoke all on function public.record_food_stock(uuid, text, text, integer, text) from public, anon;
grant execute on function public.record_food_stock(uuid, text, text, integer, text) to authenticated;

-- Per item for one day (Ghana time): cooked, sold, wasted, and what is left now.
create or replace function public.food_daily_summary(p_business uuid, p_day date default null)
returns table (
  product_code text,
  product_name text,
  cooked integer,
  sold integer,
  wasted integer,
  left_now integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_day date := coalesce(p_day, (now() at time zone 'Africa/Accra')::date);
begin
  if not public.can_access_business(p_business) or not public.has_business_permission('inventory', p_business) then
    raise exception 'You don''t have access to this business.';
  end if;

  return query
  with food_items as (
    -- Items this restaurant cooks in batches: anything ever recorded as cooked.
    select distinct m.product_code
    from public.food_stock_movements m
    where m.business_id = p_business and m.kind = 'cooked'
  ),
  moves as (
    select m.product_code,
           sum(m.quantity) filter (where m.kind = 'cooked')::integer as cooked,
           sum(m.quantity) filter (where m.kind = 'waste')::integer as wasted
    from public.food_stock_movements m
    where m.business_id = p_business and m.business_day = v_day
    group by m.product_code
  ),
  sold as (
    select si.product_code,
           sum(greatest(0, round((si.quantity - si.returned_quantity)
             * (case when si.quantity > 0 then si.stock_units_deducted::numeric / si.quantity else 1 end))))::integer as sold
    from public.sale_items si
    join public.sales s on s.id = si.sale_id
    where si.business_id = p_business
      and s.business_id = p_business
      and s.sale_date = v_day
      and s.sync_deleted_at is null
      and si.sync_deleted_at is null
      and si.product_code in (select product_code from food_items)
    group by si.product_code
  )
  select i.product_code, i.product_name,
         coalesce(mv.cooked, 0), coalesce(sd.sold, 0), coalesce(mv.wasted, 0), i.current_stock
  from food_items f
  join public.inventory i on i.business_id = p_business and i.product_code = f.product_code
  left join moves mv on mv.product_code = f.product_code
  left join sold sd on sd.product_code = f.product_code
  where coalesce(mv.cooked, 0) + coalesce(sd.sold, 0) + coalesce(mv.wasted, 0) > 0
  order by i.product_name;
end;
$$;

revoke all on function public.food_daily_summary(uuid, date) from public, anon;
grant execute on function public.food_daily_summary(uuid, date) to authenticated;

-- ── Business list carries the type ───────────────────────────────────────────────────────────
drop function if exists public.get_accessible_businesses();

create function public.get_accessible_businesses()
returns table (
  id uuid, owner_id uuid, business_name text, legal_name text, phone text, email text,
  address text, logo_url text, status text, archived_at timestamptz, created_at timestamptz,
  business_type text
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with actor as (
    select id, role, business_access
    from public.profiles
    where id = auth.uid()
      and coalesce(status, 'Active') = 'Active'
    limit 1
  ),
  actor_owner_scope as (
    select distinct b.owner_id
    from public.businesses b
    join public.business_users bu on bu.business_id = b.id
    join actor a on a.id = bu.user_id
    where b.status = 'active'
  )
  select
    b.id, b.owner_id, b.business_name, b.legal_name, b.phone, b.email,
    b.address, b.logo_url, b.status, b.archived_at, b.created_at, b.business_type
  from public.businesses b
  join actor a on true
  left join public.business_users bu
    on bu.business_id = b.id
    and bu.user_id = a.id
  where b.status in ('active', 'pending', 'inactive')
    and (
      (a.role = 'owner' and (b.owner_id = a.id or (b.status = 'active' and bu.role = 'owner')))
      or (
        a.role = 'manager'
        and b.status in ('active', 'inactive')
        and (
          (a.business_access = 'all' and b.owner_id in (select owner_id from actor_owner_scope))
          or bu.id is not null
        )
      )
      or (a.role = 'cashier' and b.status = 'active' and bu.id is not null)
    )
  order by
    case b.status when 'active' then 0 when 'pending' then 1 when 'inactive' then 2 else 3 end,
    b.business_name;
$function$;

grant execute on function public.get_accessible_businesses() to anon, authenticated, service_role;

commit;
