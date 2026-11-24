-- Make each business membership the source of truth for a user's role and overrides.
alter table public.business_users
  add column if not exists permission_overrides jsonb not null
  default '{"granted":[],"revoked":[]}'::jsonb;

update public.business_users bu
set permission_overrides = coalesce(p.permission_overrides, '{"granted":[],"revoked":[]}'::jsonb)
from public.profiles p
where p.id = bu.user_id
  and p.primary_business_id = bu.business_id
  and bu.permission_overrides = '{"granted":[],"revoked":[]}'::jsonb;

create or replace function public.business_role_for(target_business_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p.role = 'owner' and (
      b.owner_id = p.id
      or exists (
        select 1 from public.business_users owner_link
        where owner_link.business_id = target_business_id
          and owner_link.user_id = p.id
          and owner_link.role = 'owner'
      )
    ) then 'owner'
    else (
      select bu.role
      from public.business_users bu
      where bu.business_id = target_business_id
        and bu.user_id = p.id
      limit 1
    )
  end
  from public.profiles p
  join public.businesses b on b.id = target_business_id
  where p.id = auth.uid()
    and coalesce(p.status, 'Active') = 'Active'
  limit 1
$$;

revoke all on function public.business_role_for(uuid) from public;
grant execute on function public.business_role_for(uuid) to authenticated;
grant execute on function public.business_role_for(uuid) to service_role;

create or replace function public.has_business_permission(permission_key text, target_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with actor as (
    select
      public.business_role_for(target_business_id) as role,
      case
        when p.role = 'owner' then p.permission_overrides
        else coalesce(bu.permission_overrides, '{"granted":[],"revoked":[]}'::jsonb)
      end as permission_overrides
    from public.profiles p
    left join public.business_users bu
      on bu.user_id = p.id and bu.business_id = target_business_id
    where p.id = auth.uid()
      and coalesce(p.status, 'Active') = 'Active'
    limit 1
  )
  select
    public.can_access_business(target_business_id)
    and case
      when coalesce((select role from actor), '') = '' then false
      when (select role from actor) = 'owner' then true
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
$$;

revoke all on function public.has_business_permission(text, uuid) from public;
grant execute on function public.has_business_permission(text, uuid) to authenticated;

do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('sales', 'pos'), ('sale_items', 'pos'), ('customers', 'customers'),
      ('credit_invoices', 'credit'), ('credit_payments', 'credit'),
      ('suppliers', 'purchases'), ('purchases', 'purchases'), ('purchase_items', 'purchases'),
      ('inventory', 'inventory'), ('categories', 'inventory'),
      ('expenses', 'expenses'), ('expense_categories', 'expenses'),
      ('banks', 'bank-deposit'), ('bank_deposits', 'bank-deposit'),
      ('store_settings', 'settings')
    ) as mapped(table_name, permission_key)
  loop
    if to_regclass(format('public.%I', item.table_name)) is not null then
      execute format('drop policy if exists %I on public.%I', item.table_name || '_permission_delete', item.table_name);
      execute format(
        'create policy %I on public.%I for delete to authenticated using (business_id is not null and public.business_role_for(business_id) in (''owner'', ''manager'') and public.has_business_permission(%L, business_id))',
        item.table_name || '_permission_delete', item.table_name, item.permission_key
      );
    end if;
  end loop;
end $$;

drop policy if exists business_role_permissions_owner_insert on public.business_role_permissions;
create policy business_role_permissions_owner_insert
on public.business_role_permissions for insert to authenticated
with check (
  public.business_role_for(business_id) = 'owner'
  and public.can_access_business(business_id)
  and updated_by = auth.uid()
);

drop policy if exists business_role_permissions_owner_update on public.business_role_permissions;
create policy business_role_permissions_owner_update
on public.business_role_permissions for update to authenticated
using (public.business_role_for(business_id) = 'owner' and public.can_access_business(business_id))
with check (
  public.business_role_for(business_id) = 'owner'
  and public.can_access_business(business_id)
  and updated_by = auth.uid()
);

drop policy if exists business_role_permissions_owner_delete on public.business_role_permissions;
create policy business_role_permissions_owner_delete
on public.business_role_permissions for delete to authenticated
using (public.business_role_for(business_id) = 'owner' and public.can_access_business(business_id));

drop policy if exists business_users_manage_owner on public.business_users;
create policy business_users_manage_owner
on public.business_users for all to authenticated
using (
  public.business_role_for(business_id) = 'owner'
  and public.can_access_business(business_id)
)
with check (
  public.business_role_for(business_id) = 'owner'
  and public.can_access_business(business_id)
  and role in ('manager', 'cashier')
);

drop policy if exists user_logs_business_select on public.user_logs;
create policy user_logs_business_select
on public.user_logs for select to authenticated
using (
  business_id is not null
  and public.has_business_permission('logs', business_id)
);

drop policy if exists user_logs_owner_delete on public.user_logs;
create policy user_logs_owner_delete
on public.user_logs for delete to authenticated
using (
  business_id is not null
  and public.business_role_for(business_id) = 'owner'
  and public.can_manage_business_records(business_id)
);

create index if not exists idx_business_users_user_business_role
on public.business_users(user_id, business_id, role);

