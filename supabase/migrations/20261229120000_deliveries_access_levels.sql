-- Access levels for Deliveries (same four levels as Inventory, Customers, Expenses, Purchases):
--   View only  -> 'deliveries'                    can look, can't record or update anything
--   Add & edit -> + 'deliveries.edit'             record deliveries, send out, mark delivered, riders
--   Full       -> + 'deliveries.delete'           also delete deliveries and remove riders
-- Attendants go up to Add & edit (they could never delete). Nobody gains or loses anything today:
-- every list holding 'deliveries' gets 'deliveries.edit', and manager-level lists also get
-- 'deliveries.delete'.

create or replace function public.has_business_permission_key(permission_key text, target_business_id uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with actor as (
    select
      public.business_role_for(target_business_id) as role,
      case
        when p.role = 'owner' then p.permission_overrides
        else coalesce(bu.permission_overrides, '{"granted":[],"revoked":[]}'::jsonb)
      end as permission_overrides,
      bu.custom_role_id
    from public.profiles p
    left join public.business_users bu
      on bu.user_id = p.id and bu.business_id = target_business_id
    where p.id = auth.uid()
      and coalesce(p.status, 'Active') = 'Active'
    limit 1
  ),
  custom as (
    select cr.permissions
    from public.business_custom_roles cr
    join actor a on a.custom_role_id = cr.id
    where cr.business_id = target_business_id
      and cr.base_role = a.role
  )
  select
    public.can_access_business(target_business_id)
    and case
      when coalesce((select role from actor), '') = '' then false
      when (select role from actor) = 'owner' then true
      when (select role from actor) = 'cashier' and permission_key = any(array[
        'payroll', 'inventory.edit', 'inventory.delete', 'customers.delete',
        'expenses.edit', 'expenses.delete', 'purchases.edit', 'purchases.delete',
        'deliveries.delete'
      ]) then false
      when exists (
        select 1
        from jsonb_array_elements_text(coalesce((select permission_overrides from actor)->'revoked', '[]'::jsonb)) p(value)
        where p.value = permission_key
      ) then false
      when exists (
        select 1
        from jsonb_array_elements_text(coalesce((select permission_overrides from actor)->'granted', '[]'::jsonb)) p(value)
        where p.value = permission_key
      ) then true
      when exists (select 1 from custom) then (select permission_key = any(c.permissions) from custom c)
      else coalesce(
        (
          select permission_key = any(brp.permissions)
          from public.business_role_permissions brp
          where brp.business_id = target_business_id
            and brp.role = (select role from actor)
        ),
        (
          select permission_key = any(rp.permissions)
          from public.role_permissions rp
          where rp.role = (select role from actor)
        ),
        false
      )
    end
$function$;

revoke all on function public.has_business_permission_key(text, uuid) from public, anon;

-- Custom role level: recording deliveries is counter work; deleting them is manager work.
create or replace function public.custom_role_level(p_permissions text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_permissions, '{}') <@ array['pos', 'deliveries', 'deliveries.edit', 'sales-history', 'customers',
                                                 'customers.edit', 'credit', 'dashboard', 'kitchen', 'export',
                                                 'void-sales', 'approve']
      then 'cashier'
    else 'manager'
  end;
$$;

-- ── Backfill ────────────────────────────────────────────────────────────────────────────────
create or replace function pg_temp.delivery_keys(p_permissions text[], p_level text)
returns text[]
language sql
immutable
as $$
  select array(
    select distinct k from unnest(
      coalesce(p_permissions, '{}')
      || case when 'deliveries' = any(coalesce(p_permissions, '{}')) then
           case when p_level = 'manager' then array['deliveries.edit', 'deliveries.delete']
                else array['deliveries.edit'] end
         else '{}'::text[] end
    ) k
    order by 1
  );
$$;

alter table public.business_role_permissions disable trigger billing_read_only;
alter table public.business_custom_roles disable trigger billing_read_only;

update public.business_role_permissions
   set permissions = pg_temp.delivery_keys(permissions, role)
 where 'deliveries' = any(permissions);

update public.business_custom_roles
   set permissions = pg_temp.delivery_keys(permissions, base_role)
 where 'deliveries' = any(permissions);

alter table public.business_role_permissions enable trigger billing_read_only;
alter table public.business_custom_roles enable trigger billing_read_only;

-- Personal grants from Edit User.
update public.business_users bu
   set permission_overrides = jsonb_set(
         coalesce(bu.permission_overrides, '{"granted":[],"revoked":[]}'::jsonb),
         '{granted}',
         to_jsonb(pg_temp.delivery_keys(
           array(select jsonb_array_elements_text(coalesce(bu.permission_overrides->'granted', '[]'::jsonb))),
           bu.role)))
 where bu.role in ('manager', 'cashier')
   and coalesce(bu.permission_overrides->'granted', '[]'::jsonb) ? 'deliveries';

-- Defaults for new businesses.
update public.role_permissions
   set permissions = pg_temp.delivery_keys(permissions, role)
 where role in ('manager', 'cashier') and 'deliveries' = any(permissions);

-- ── Enforce on direct changes from the app ──────────────────────────────────────────────────
-- Database functions (kitchen tickets, the till's sale flow) run as the function owner and are
-- not checked here.
create or replace function public.guard_access_level()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_page text := tg_argv[0];
  v_free text[] := coalesce(tg_argv[1:], '{}'::text[]) || array['updated_at', 'updated_by', 'sync_version', 'sync_device_id'];
  v_business uuid;
  v_label text;
begin
  if current_user <> 'authenticated' or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_business := case when tg_op = 'DELETE' then old.business_id else new.business_id end;
  if v_business is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_label := case v_page
    when 'inventory' then 'Inventory'
    when 'customers' then 'Customers'
    when 'expenses'  then 'Expenses'
    when 'purchases' then 'Purchases & Supplies'
    when 'deliveries' then 'Deliveries'
    else v_page
  end;

  if tg_op = 'DELETE' then
    if not public.has_business_permission(v_page || '.delete', v_business) then
      raise exception 'Your role can''t delete in %. Ask the owner if you need to.', v_label;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and (to_jsonb(old) - v_free) = (to_jsonb(new) - v_free) then
    return new;
  end if;

  if not public.has_business_permission(v_page || '.edit', v_business) then
    raise exception 'Your role can only view %. Ask the owner if you need to make changes.', v_label;
  end if;
  return new;
end;
$$;

drop trigger if exists access_level_guard on public.deliveries;
create trigger access_level_guard
  before insert or update or delete on public.deliveries
  for each row execute function public.guard_access_level('deliveries');

drop trigger if exists access_level_guard on public.delivery_riders;
create trigger access_level_guard
  before insert or update or delete on public.delivery_riders
  for each row execute function public.guard_access_level('deliveries');
