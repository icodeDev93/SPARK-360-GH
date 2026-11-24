-- Restore owner access to policies that rely on the legacy role helper functions.
create or replace function public.is_owner_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select public.current_app_role() = 'owner' $$;

create or replace function public.is_admin_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select public.current_app_role() = 'owner' $$;

create or replace function public.is_backoffice_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select public.current_app_role() in ('owner', 'manager') $$;

create or replace function public.is_active_app_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select public.current_app_role() in ('owner', 'manager', 'cashier') $$;

revoke all on function public.is_owner_user() from public, anon;
revoke all on function public.is_admin_user() from public, anon;
revoke all on function public.is_backoffice_user() from public, anon;
revoke all on function public.is_active_app_user() from public, anon;

grant execute on function public.is_owner_user() to authenticated;
grant execute on function public.is_admin_user() to authenticated;
grant execute on function public.is_backoffice_user() to authenticated;
grant execute on function public.is_active_app_user() to authenticated;

notify pgrst, 'reload schema';
