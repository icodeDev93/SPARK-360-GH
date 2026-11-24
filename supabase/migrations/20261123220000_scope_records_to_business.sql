-- Scope business records to the businesses a user can actually access.
--
-- Before this migration several tables only checked that the caller was *an*
-- active user (is_active_app_user / is_backoffice_user / is_admin_user), so any
-- signed-in user could read - and on most tables edit or delete - other
-- businesses' rows through the API. Policies are permissive (OR-ed), so every
-- unscoped policy is replaced here; the existing *_permission_delete policies
-- were already scoped and stay as they are.
--
--   in_business : public.can_access_business(business_id)
--   role here   : the caller's role in *that* business (falls back to their
--                 app role for managers with all-branches access)

begin;

-- ---------------------------------------------------------------- helpers
create or replace function public.business_role_effective(target_business_id uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when public.can_access_business(target_business_id)
      then coalesce(public.business_role_for(target_business_id), public.current_app_role())
  end
$$;

revoke all on function public.business_role_effective(uuid) from public, anon;
grant execute on function public.business_role_effective(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- customers
drop policy if exists customers_delete_backoffice on public.customers;
drop policy if exists customers_insert_active_users on public.customers;
drop policy if exists customers_select_active_users on public.customers;
drop policy if exists customers_update_active_users on public.customers;

create policy customers_select_business on public.customers for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy customers_insert_business on public.customers for insert to authenticated
  with check (business_id is not null and public.can_access_business(business_id));
create policy customers_update_business on public.customers for update to authenticated
  using (business_id is not null and public.can_access_business(business_id))
  with check (business_id is not null and public.can_access_business(business_id));
create policy customers_delete_business_backoffice on public.customers for delete to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

-- ---------------------------------------------------------------- expenses (back office only)
drop policy if exists expenses_manage_backoffice on public.expenses;
drop policy if exists expenses_select_backoffice on public.expenses;

create policy expenses_manage_business_backoffice on public.expenses for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

-- ---------------------------------------------------------------- inventory
drop policy if exists inventory_manage_backoffice on public.inventory;
drop policy if exists inventory_select_active_users on public.inventory;

create policy inventory_select_business on public.inventory for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy inventory_manage_business_backoffice on public.inventory for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

-- ---------------------------------------------------------------- inventory categories
drop policy if exists inventory_categories_manage_backoffice on public.inventory_categories;
drop policy if exists inventory_categories_select_active_users on public.inventory_categories;

create policy inventory_categories_select_business on public.inventory_categories for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy inventory_categories_manage_business_backoffice on public.inventory_categories for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

-- ---------------------------------------------------------------- purchases / purchase items / suppliers (back office only)
drop policy if exists purchases_manage_backoffice on public.purchases;
drop policy if exists purchases_select_backoffice on public.purchases;
create policy purchases_manage_business_backoffice on public.purchases for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

drop policy if exists purchase_items_manage_backoffice on public.purchase_items;
drop policy if exists purchase_items_select_backoffice on public.purchase_items;
create policy purchase_items_manage_business_backoffice on public.purchase_items for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

drop policy if exists suppliers_manage_backoffice on public.suppliers;
drop policy if exists suppliers_select_backoffice on public.suppliers;
create policy suppliers_manage_business_backoffice on public.suppliers for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));

-- ---------------------------------------------------------------- sales
drop policy if exists sales_delete_admin on public.sales;
drop policy if exists sales_insert_active_users on public.sales;
drop policy if exists sales_select_active_users on public.sales;
drop policy if exists sales_update_active_users on public.sales;

create policy sales_select_business on public.sales for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy sales_insert_business on public.sales for insert to authenticated
  with check (business_id is not null and public.can_access_business(business_id));
create policy sales_update_business on public.sales for update to authenticated
  using (business_id is not null and public.can_access_business(business_id))
  with check (business_id is not null and public.can_access_business(business_id));
create policy sales_delete_business_owner on public.sales for delete to authenticated
  using (business_id is not null and public.business_role_effective(business_id) = 'owner');

-- ---------------------------------------------------------------- sale items
drop policy if exists sale_items_delete_admin on public.sale_items;
drop policy if exists sale_items_insert_active_users on public.sale_items;
drop policy if exists sale_items_select_active_users on public.sale_items;
drop policy if exists sale_items_update_backoffice on public.sale_items;

create policy sale_items_select_business on public.sale_items for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy sale_items_insert_business on public.sale_items for insert to authenticated
  with check (business_id is not null and public.can_access_business(business_id));
create policy sale_items_update_business_backoffice on public.sale_items for update to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));
create policy sale_items_delete_business_owner on public.sale_items for delete to authenticated
  using (business_id is not null and public.business_role_effective(business_id) = 'owner');

-- ---------------------------------------------------------------- receipts
drop policy if exists receipts_delete_admin on public.receipts;
drop policy if exists receipts_insert_active_users on public.receipts;
drop policy if exists receipts_select_active_users on public.receipts;
drop policy if exists receipts_update_backoffice on public.receipts;

create policy receipts_select_business on public.receipts for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy receipts_insert_business on public.receipts for insert to authenticated
  with check (business_id is not null and public.can_access_business(business_id));
create policy receipts_update_business_backoffice on public.receipts for update to authenticated
  using (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'))
  with check (business_id is not null and public.business_role_effective(business_id) in ('owner', 'manager'));
create policy receipts_delete_business_owner on public.receipts for delete to authenticated
  using (business_id is not null and public.business_role_effective(business_id) = 'owner');

-- ---------------------------------------------------------------- store settings
drop policy if exists store_settings_manage_admin on public.store_settings;
drop policy if exists store_settings_select_active_users on public.store_settings;

create policy store_settings_select_business on public.store_settings for select to authenticated
  using (business_id is not null and public.can_access_business(business_id));
create policy store_settings_manage_business_owner on public.store_settings for all to authenticated
  using (business_id is not null and public.business_role_effective(business_id) = 'owner')
  with check (business_id is not null and public.business_role_effective(business_id) = 'owner');

commit;

notify pgrst, 'reload schema';
