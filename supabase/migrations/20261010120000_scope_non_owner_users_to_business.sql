-- Managers and attendants must be attached to explicit businesses.
-- Existing managers created by the previous all-business flow keep their memberships,
-- but switch to membership-based access and receive a primary business.

update public.profiles p
set
  primary_business_id = coalesce(
    p.primary_business_id,
    (
      select bu.business_id
      from public.business_users bu
      where bu.user_id = p.id
      order by bu.created_at, bu.id
      limit 1
    )
  ),
  business_access = 'assigned'
where p.role in ('manager', 'cashier')
  and (p.primary_business_id is null or p.business_access is distinct from 'assigned')
  and exists (select 1 from public.business_users bu where bu.user_id = p.id);

create or replace function public.enforce_non_owner_business_assignment()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role in ('manager', 'cashier') then
    if new.primary_business_id is null then
      raise exception 'Managers and attendants must be assigned to a business';
    end if;
    new.business_access := 'assigned';
  elsif new.role = 'owner' then
    new.business_access := 'all';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_non_owner_business_assignment on public.profiles;
create trigger enforce_non_owner_business_assignment
before insert or update of role, primary_business_id, business_access on public.profiles
for each row execute function public.enforce_non_owner_business_assignment();

create index if not exists idx_business_users_business_role
on public.business_users(business_id, role, user_id);
