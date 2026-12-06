-- Deliveries: a record of orders taken to customers, so a business knows who delivered what and
-- when. There is no live tracking and no link to outside delivery apps.
--
-- Rules agreed with the product owner (2026-12-06):
--   * A business switches deliveries on in Settings ("We offer delivery"). Only then does the
--     Deliveries page appear and the till offer to send a sale for delivery.
--   * The owner, managers and cashiers record deliveries (new permission key "deliveries", on for
--     managers and cashiers by default; the owner can turn it off per role as usual).
--   * A delivery is made by one of the business's own riders or by an outside service (Bolt,
--     Yango, a dispatch company...), entered by name. Nothing is sent to those services.
--   * Times are kept for each step: recorded, sent out, delivered (or failed / cancelled).
--   * Only the owner and managers can delete a delivery record.

begin;

-- ── Switch per business ──────────────────────────────────────────────────────────────────────
alter table public.businesses
  add column if not exists offers_delivery boolean not null default false;

-- Only the owner can switch it, through this function (the table's direct update is for details
-- that are locked while the business waits for approval; this switch isn't).
create or replace function public.set_business_delivery(p_business uuid, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.businesses b
    where b.id = p_business
      and (b.owner_id = auth.uid() or public.business_role_for(b.id) = 'owner')
  ) then
    raise exception 'Only the owner of this business can switch deliveries on or off.';
  end if;

  update public.businesses set offers_delivery = coalesce(p_enabled, false) where id = p_business;
  return coalesce(p_enabled, false);
end;
$$;

revoke all on function public.set_business_delivery(uuid, boolean) from public, anon;
grant execute on function public.set_business_delivery(uuid, boolean) to authenticated;

-- Stop a direct table update from changing the switch without the function above.
create or replace function public.guard_business_delivery_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.offers_delivery is distinct from old.offers_delivery
     and not public.is_platform_admin()
     and not (old.owner_id = auth.uid() or public.business_role_for(old.id) = 'owner') then
    raise exception 'Only the owner of this business can switch deliveries on or off.';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_business_delivery_change on public.businesses;
create trigger guard_business_delivery_change
  before update of offers_delivery on public.businesses
  for each row execute function public.guard_business_delivery_change();

-- ── Deliveries ───────────────────────────────────────────────────────────────────────────────
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  -- The sale being delivered, when it was rung up at the till. Filled in from the invoice number.
  sale_id uuid references public.sales(id) on delete set null,
  invoice_number text,
  receipt_number text,
  customer_id uuid,
  customer_name text not null check (btrim(customer_name) <> ''),
  customer_phone text not null default '',
  address text not null check (btrim(address) <> ''),
  -- What is being delivered, e.g. "2 × Jollof rice, 1 × Malt".
  items_summary text not null default '',
  order_amount numeric(12,2) not null default 0 check (order_amount >= 0),
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  -- Who takes it: one of the business's own riders, or an outside delivery service.
  rider_type text not null default 'own' check (rider_type in ('own', 'outside')),
  rider_name text not null default '',
  rider_phone text not null default '',
  delivery_service text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'on_the_way', 'delivered', 'failed', 'cancelled')),
  sent_at timestamptz,
  delivered_at timestamptz,
  closed_at timestamptz,
  notes text not null default '',
  created_by uuid default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Once it has left, it must say who took it.
  constraint deliveries_rider_named check (
    status in ('pending', 'cancelled')
    or btrim(rider_name) <> ''
    or btrim(delivery_service) <> ''
  )
);

create index if not exists deliveries_business_created_idx on public.deliveries (business_id, created_at desc);
create index if not exists deliveries_business_status_idx on public.deliveries (business_id, status);
create index if not exists deliveries_sale_idx on public.deliveries (sale_id);

-- Fills in the sale link, the person who recorded it and the time of each step.
create or replace function public.deliveries_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if btrim(coalesce(new.created_by_name, '')) = '' then
      select coalesce(p.name, '') into new.created_by_name from public.profiles p where p.id = new.created_by;
      new.created_by_name := coalesce(new.created_by_name, '');
    end if;
    new.created_at := now();
  else
    -- These never change after the record is made.
    new.business_id := old.business_id;
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    new.created_at := old.created_at;
  end if;

  if new.sale_id is null and nullif(btrim(coalesce(new.invoice_number, '')), '') is not null then
    select s.id into new.sale_id
    from public.sales s
    where s.business_id = new.business_id and s.invoice_number = new.invoice_number
    order by s.created_at desc
    limit 1;
  end if;

  if new.rider_type = 'own' then
    new.delivery_service := '';
  end if;

  if new.status in ('on_the_way', 'delivered', 'failed') and new.sent_at is null then
    new.sent_at := now();
  end if;
  if new.status = 'delivered' and new.delivered_at is null then
    new.delivered_at := now();
  end if;
  if new.status <> 'delivered' then
    new.delivered_at := null;
  end if;
  if new.status in ('delivered', 'failed', 'cancelled') then
    new.closed_at := coalesce(new.closed_at, now());
  else
    new.closed_at := null;
  end if;
  if new.status = 'pending' then
    new.sent_at := null;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists deliveries_before_write on public.deliveries;
create trigger deliveries_before_write
  before insert or update on public.deliveries
  for each row execute function public.deliveries_before_write();

alter table public.deliveries enable row level security;
alter table public.deliveries force row level security;

grant select, insert, update, delete on public.deliveries to authenticated;

drop policy if exists deliveries_select_business on public.deliveries;
create policy deliveries_select_business on public.deliveries for select to authenticated
  using (public.has_business_permission('deliveries', business_id));

drop policy if exists deliveries_insert_business on public.deliveries;
create policy deliveries_insert_business on public.deliveries for insert to authenticated
  with check (public.has_business_permission('deliveries', business_id));

drop policy if exists deliveries_update_business on public.deliveries;
create policy deliveries_update_business on public.deliveries for update to authenticated
  using (public.has_business_permission('deliveries', business_id))
  with check (public.has_business_permission('deliveries', business_id));

drop policy if exists deliveries_delete_backoffice on public.deliveries;
create policy deliveries_delete_backoffice on public.deliveries for delete to authenticated
  using (
    public.business_role_effective(business_id) in ('owner', 'manager')
    and public.has_business_permission('deliveries', business_id)
  );

-- Read-only when the subscription has ended, like every other business record.
drop trigger if exists billing_read_only on public.deliveries;
create trigger billing_read_only
  before insert or update or delete on public.deliveries
  for each row execute function billing.guard_business_write('business_id');

-- Live updates to every open screen of the business.
drop trigger if exists gs_notify_change on public.deliveries;
create trigger gs_notify_change
  after insert or update or delete on public.deliveries
  for each row execute function public.gs_notify_change('id');

-- ── Permission: on for managers and cashiers ─────────────────────────────────────────────────
-- A new key, so no business has made a choice about it yet.
update public.role_permissions
set permissions = array_append(permissions, 'deliveries')
where role in ('manager', 'cashier')
  and not ('deliveries' = any(permissions));

update public.business_role_permissions
set permissions = array_append(permissions, 'deliveries')
where role in ('manager', 'cashier')
  and not ('deliveries' = any(permissions));

-- ── Business list carries the switch ─────────────────────────────────────────────────────────
drop function if exists public.get_accessible_businesses();

create function public.get_accessible_businesses()
returns table (
  id uuid, owner_id uuid, business_name text, legal_name text, phone text, email text,
  address text, logo_url text, status text, archived_at timestamptz, created_at timestamptz,
  business_type text, offers_delivery boolean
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
    b.address, b.logo_url, b.status, b.archived_at, b.created_at, b.business_type, b.offers_delivery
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

notify pgrst, 'reload schema';

commit;
