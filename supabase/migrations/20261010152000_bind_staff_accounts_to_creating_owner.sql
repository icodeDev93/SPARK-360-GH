-- Bind every staff account to the owner who originally created it.
alter table public.profiles
  add column if not exists account_owner_id uuid references public.profiles(id) on delete restrict;

update public.profiles p
set account_owner_id = b.owner_id
from public.businesses b
where p.role in ('manager', 'cashier')
  and p.account_owner_id is null
  and b.id = p.primary_business_id;

create index if not exists idx_profiles_account_owner
on public.profiles(account_owner_id)
where account_owner_id is not null;

create or replace function public.enforce_staff_account_owner()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role = 'owner' then
    new.account_owner_id := null;
  elsif new.role in ('manager', 'cashier') and new.account_owner_id is null then
    raise exception 'Staff accounts must be associated with their creating owner';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_staff_account_owner on public.profiles;
create trigger enforce_staff_account_owner
before insert or update of role, account_owner_id on public.profiles
for each row execute function public.enforce_staff_account_owner();

create or replace function public.enforce_staff_membership_owner()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  staff_owner uuid;
begin
  if new.role = 'owner' then return new; end if;

  select p.account_owner_id into staff_owner
  from public.profiles p
  where p.id = new.user_id;

  if staff_owner is null or not exists (
    select 1
    from public.businesses b
    left join public.business_users owner_link
      on owner_link.business_id = b.id
      and owner_link.user_id = staff_owner
      and owner_link.role = 'owner'
    where b.id = new.business_id
      and (b.owner_id = staff_owner or owner_link.id is not null)
  ) then
    raise exception 'This user belongs to a different owner';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_staff_membership_owner on public.business_users;
create trigger enforce_staff_membership_owner
before insert or update of business_id, user_id, role on public.business_users
for each row execute function public.enforce_staff_membership_owner();

notify pgrst, 'reload schema';

