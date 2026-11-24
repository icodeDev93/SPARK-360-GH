-- Replace legacy global profile policies with membership-scoped policies.
drop policy if exists profiles_select_self_or_admin on public.profiles;
drop policy if exists profiles_select_self_or_owner_manager on public.profiles;
drop policy if exists profiles_select_business_scoped on public.profiles;
drop policy if exists profiles_select_platform_admin on public.profiles;
drop policy if exists profiles_insert_admin on public.profiles;
drop policy if exists profiles_update_admin on public.profiles;
drop policy if exists profiles_update_owner_manager on public.profiles;
drop policy if exists profiles_update_business_scoped on public.profiles;
drop policy if exists profiles_delete_admin on public.profiles;
drop policy if exists profiles_delete_owner_manager on public.profiles;
drop policy if exists profiles_delete_business_scoped on public.profiles;

create policy profiles_select_business_scoped
on public.profiles for select to authenticated
using (public.can_access_profile(id));

create policy profiles_select_platform_admin
on public.profiles for select to authenticated
using (public.is_platform_admin());

create policy profiles_update_business_scoped
on public.profiles for update to authenticated
using (public.can_manage_profile(id))
with check (public.can_manage_profile(id));

create policy profiles_delete_business_scoped
on public.profiles for delete to authenticated
using (public.can_manage_profile(id));

grant select on public.profiles to authenticated;
notify pgrst, 'reload schema';

