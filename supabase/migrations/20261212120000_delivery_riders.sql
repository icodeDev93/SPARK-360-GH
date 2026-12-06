-- Riders list for deliveries: the business's own riders and the outside services it uses, so
-- staff pick one from a list at the till instead of typing it each time.
--
--   * Anyone who can record deliveries can add and edit riders; only the owner and managers can
--     remove one. A rider who no longer works can be marked inactive and stays in old records.
--   * Each delivery keeps the rider's name, phone and service as they were at the time, so removing
--     or renaming a rider never changes past deliveries.

begin;

create table if not exists public.delivery_riders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  rider_type text not null default 'own' check (rider_type in ('own', 'outside')),
  name text not null default '',
  phone text not null default '',
  -- For outside services: Bolt, Yango, a dispatch company...
  service_name text not null default '',
  active boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint delivery_riders_named check (btrim(name) <> '' or btrim(service_name) <> '')
);

create index if not exists delivery_riders_business_idx on public.delivery_riders (business_id, active, name);

create or replace function public.delivery_riders_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.business_id := old.business_id;
    new.created_at := old.created_at;
  end if;
  if new.rider_type = 'own' then
    new.service_name := '';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists delivery_riders_before_write on public.delivery_riders;
create trigger delivery_riders_before_write
  before insert or update on public.delivery_riders
  for each row execute function public.delivery_riders_before_write();

alter table public.delivery_riders enable row level security;
alter table public.delivery_riders force row level security;

grant select, insert, update, delete on public.delivery_riders to authenticated;

drop policy if exists delivery_riders_select on public.delivery_riders;
create policy delivery_riders_select on public.delivery_riders for select to authenticated
  using (public.has_business_permission('deliveries', business_id));

drop policy if exists delivery_riders_insert on public.delivery_riders;
create policy delivery_riders_insert on public.delivery_riders for insert to authenticated
  with check (public.has_business_permission('deliveries', business_id));

drop policy if exists delivery_riders_update on public.delivery_riders;
create policy delivery_riders_update on public.delivery_riders for update to authenticated
  using (public.has_business_permission('deliveries', business_id))
  with check (public.has_business_permission('deliveries', business_id));

drop policy if exists delivery_riders_delete on public.delivery_riders;
create policy delivery_riders_delete on public.delivery_riders for delete to authenticated
  using (
    public.business_role_effective(business_id) in ('owner', 'manager')
    and public.has_business_permission('deliveries', business_id)
  );

drop trigger if exists billing_read_only on public.delivery_riders;
create trigger billing_read_only
  before insert or update or delete on public.delivery_riders
  for each row execute function billing.guard_business_write('business_id');

drop trigger if exists gs_notify_change on public.delivery_riders;
create trigger gs_notify_change
  after insert or update or delete on public.delivery_riders
  for each row execute function public.gs_notify_change('id');

-- Which listed rider took a delivery (the name, phone and service are still copied onto it).
alter table public.deliveries
  add column if not exists rider_id uuid references public.delivery_riders(id) on delete set null;

-- A rider from another business can't be attached.
create or replace function public.deliveries_rider_same_business()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.rider_id is not null and not exists (
    select 1 from public.delivery_riders r where r.id = new.rider_id and r.business_id = new.business_id
  ) then
    new.rider_id := null;
  end if;
  return new;
end;
$$;

drop trigger if exists deliveries_rider_same_business on public.deliveries;
create trigger deliveries_rider_same_business
  before insert or update of rider_id on public.deliveries
  for each row execute function public.deliveries_rider_same_business();

notify pgrst, 'reload schema';

commit;
