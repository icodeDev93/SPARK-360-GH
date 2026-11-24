-- Scope profile visibility and management by the actor's role in each shared business.
create or replace function public.can_access_profile(target_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select target_profile_id = auth.uid()
  or exists (
    select 1
    from public.businesses b
    where public.business_role_for(b.id) in ('owner', 'manager')
      and (
        (b.owner_id = target_profile_id and public.business_role_for(b.id) = 'owner')
        or exists (
          select 1
          from public.business_users target_membership
          where target_membership.business_id = b.id
            and target_membership.user_id = target_profile_id
        )
      )
  )
$$;

create or replace function public.can_manage_profile(target_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select target_profile_id <> auth.uid()
  and exists (
    select 1
    from public.businesses b
    where public.business_role_for(b.id) in ('owner', 'manager')
      and (
        (b.owner_id = target_profile_id and public.business_role_for(b.id) = 'owner')
        or exists (
          select 1
          from public.business_users target_membership
          where target_membership.business_id = b.id
            and target_membership.user_id = target_profile_id
            and (
              public.business_role_for(b.id) = 'owner'
              or target_membership.role <> 'owner'
            )
        )
      )
  )
$$;

notify pgrst, 'reload schema';
