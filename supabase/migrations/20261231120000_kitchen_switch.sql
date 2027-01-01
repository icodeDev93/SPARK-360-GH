-- Kitchen screen becomes a switch each restaurant chooses (agreed 2027-01-01).
--   * businesses.uses_kitchen: off by default. Restaurants that have already sent orders to the
--     kitchen keep it on, so nothing changes for them.
--   * Only the owner switches it, in Settings > Kitchen (like "We offer delivery").
--   * While it's off, a sale makes no kitchen ticket; the app hides the Kitchen page, the order
--     number, Eat in / Takeaway, kitchen notes and the "ready" alerts. Each item keeps its
--     "Send to kitchen when sold" setting for when the switch goes back on.
--   * It can't be switched off while orders are still open in the kitchen (New, Preparing or
--     Ready), so no order is left hanging.

begin;

alter table public.businesses
  add column if not exists uses_kitchen boolean not null default false;

update public.businesses b
set uses_kitchen = true
where b.business_type = 'restaurant'
  and not b.uses_kitchen
  and exists (select 1 from public.kitchen_tickets t where t.business_id = b.id);

-- ── The switch ───────────────────────────────────────────────────────────────────────────────
create or replace function public.set_business_kitchen(p_business uuid, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open integer;
begin
  if not exists (
    select 1 from public.businesses b
    where b.id = p_business
      and (b.owner_id = auth.uid() or public.business_role_for(b.id) = 'owner')
  ) then
    raise exception 'Only the owner of this business can switch the kitchen screen on or off.';
  end if;

  if coalesce(p_enabled, false) and not exists (
    select 1 from public.businesses b where b.id = p_business and b.business_type = 'restaurant'
  ) then
    raise exception 'The kitchen screen is for restaurants.';
  end if;

  if not coalesce(p_enabled, false) then
    select count(*) into v_open from public.kitchen_tickets t
    where t.business_id = p_business and t.status in ('new', 'preparing', 'ready');
    if v_open > 0 then
      raise exception '% still open in the kitchen. Finish or cancel % first, then switch it off.',
        case when v_open = 1 then '1 order is' else v_open || ' orders are' end,
        case when v_open = 1 then 'it' else 'them' end;
    end if;
  end if;

  update public.businesses set uses_kitchen = coalesce(p_enabled, false) where id = p_business;
  return coalesce(p_enabled, false);
end;
$$;

revoke all on function public.set_business_kitchen(uuid, boolean) from public, anon;
grant execute on function public.set_business_kitchen(uuid, boolean) to authenticated;

-- Stop a direct table update from changing the switch without the function above. Runs as the
-- caller (not security definer), so current_user tells a direct app write from the function.
create or replace function public.guard_business_kitchen_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.uses_kitchen is distinct from old.uses_kitchen
     and not public.is_platform_admin()
     and current_user = 'authenticated' then
    raise exception 'Switch the kitchen screen on or off in Settings.';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_business_kitchen_change on public.businesses;
create trigger guard_business_kitchen_change
  before update of uses_kitchen on public.businesses
  for each row execute function public.guard_business_kitchen_change();

-- ── No ticket while the switch is off ────────────────────────────────────────────────────────
do $$
declare
  v_old text := pg_get_functiondef('public.create_kitchen_ticket(uuid,text,text,jsonb)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_old,
    'where b.id = p_business and b.business_type = ''restaurant'') then',
    'where b.id = p_business and b.business_type = ''restaurant'' and b.uses_kitchen) then');
  if v_new = v_old then
    if position('b.uses_kitchen' in v_old) > 0 then
      return; -- already applied
    end if;
    raise exception 'create_kitchen_ticket: restaurant check not found, migration needs updating';
  end if;
  execute v_new;
end;
$$;

-- ── Business list carries the switch ─────────────────────────────────────────────────────────
drop function if exists public.get_accessible_businesses();

create function public.get_accessible_businesses()
returns table (
  id uuid, owner_id uuid, business_name text, legal_name text, phone text, email text,
  address text, logo_url text, status text, archived_at timestamptz, created_at timestamptz,
  business_type text, offers_delivery boolean, uses_kitchen boolean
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
    b.address, b.logo_url, b.status, b.archived_at, b.created_at, b.business_type, b.offers_delivery,
    b.uses_kitchen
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
