-- Refunds and returns always go through approval for attendants.
-- An attendant asks, with a reason; a manager or the owner (anyone holding 'approve') approves or
-- declines. Attendants can no longer hold 'void-sales' (Refunds & returns) or 'approve', even if a
-- role or a personal grant lists them. Managers and owners still refund directly; the app asks
-- them for a reason too and keeps it in the Activity Log.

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
        'deliveries.delete', 'void-sales', 'approve'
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

-- Take the two keys out of every attendant-level list, so Settings shows what really applies.
alter table public.business_role_permissions disable trigger billing_read_only;
alter table public.business_custom_roles disable trigger billing_read_only;

update public.business_role_permissions
   set permissions = array_remove(array_remove(permissions, 'void-sales'), 'approve')
 where role = 'cashier' and permissions && array['void-sales', 'approve'];

update public.business_custom_roles
   set permissions = array_remove(array_remove(permissions, 'void-sales'), 'approve')
 where base_role = 'cashier' and permissions && array['void-sales', 'approve'];

alter table public.business_role_permissions enable trigger billing_read_only;
alter table public.business_custom_roles enable trigger billing_read_only;

update public.business_users bu
   set permission_overrides = jsonb_set(
         bu.permission_overrides, '{granted}',
         coalesce(bu.permission_overrides->'granted', '[]'::jsonb) - 'void-sales' - 'approve')
 where bu.role = 'cashier'
   and coalesce(bu.permission_overrides->'granted', '[]'::jsonb) ?| array['void-sales', 'approve'];

update public.role_permissions
   set permissions = array_remove(array_remove(permissions, 'void-sales'), 'approve')
 where role = 'cashier';

-- A custom role that can refund or approve is a role in charge, so it is manager level.
create or replace function public.custom_role_level(p_permissions text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_permissions, '{}') <@ array['pos', 'deliveries', 'deliveries.edit', 'sales-history', 'customers',
                                                 'customers.edit', 'credit', 'dashboard', 'kitchen', 'export']
      then 'cashier'
    else 'manager'
  end;
$$;
