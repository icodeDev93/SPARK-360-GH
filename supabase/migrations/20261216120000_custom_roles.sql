-- Custom roles: an owner names a set of permissions ("Storekeeper", "Supervisor") for one business
-- and gives it to staff. Each custom role sits on one of the two staff levels, so every existing
-- rule that checks 'manager' or 'cashier' (which shops someone sees, one shop per attendant,
-- never payroll for attendants) keeps working:
--   base_role 'manager'  -> treated as a manager everywhere, with this role's permissions
--   base_role 'cashier'  -> treated as an attendant everywhere, with this role's permissions
-- The person's own overrides (Edit User) still apply on top. Owners only create and change them.

create table if not exists public.business_custom_roles (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null,
  base_role   text not null,
  permissions text[] not null default '{}',
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  constraint business_custom_roles_base_role_check check (base_role in ('manager', 'cashier')),
  constraint business_custom_roles_name_check check (char_length(btrim(name)) between 1 and 40),
  -- Attendants never get payroll, whatever their role is called.
  constraint business_custom_roles_cashier_check check (base_role <> 'cashier' or not ('payroll' = any(permissions)))
);

create unique index if not exists business_custom_roles_name_key
  on public.business_custom_roles (business_id, lower(btrim(name)));

alter table public.business_custom_roles enable row level security;
grant select, insert, update, delete on public.business_custom_roles to authenticated;

drop policy if exists business_custom_roles_select on public.business_custom_roles;
create policy business_custom_roles_select on public.business_custom_roles for select to authenticated
  using (public.can_access_business(business_id));

drop policy if exists business_custom_roles_insert on public.business_custom_roles;
create policy business_custom_roles_insert on public.business_custom_roles for insert to authenticated
  with check (public.business_role_for(business_id) = 'owner' and public.can_access_business(business_id));

drop policy if exists business_custom_roles_update on public.business_custom_roles;
create policy business_custom_roles_update on public.business_custom_roles for update to authenticated
  using (public.business_role_for(business_id) = 'owner' and public.can_access_business(business_id))
  with check (public.business_role_for(business_id) = 'owner' and public.can_access_business(business_id));

drop policy if exists business_custom_roles_delete on public.business_custom_roles;
create policy business_custom_roles_delete on public.business_custom_roles for delete to authenticated
  using (public.business_role_for(business_id) = 'owner' and public.can_access_business(business_id));

-- Tidy the name, stamp who changed it, and keep the level fixed once people may hold the role.
create or replace function public.business_custom_roles_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.permissions := array(select distinct unnest(new.permissions) order by 1);
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    if new.business_id <> old.business_id then
      raise exception 'A role cannot be moved to another business.';
    end if;
    if new.base_role <> old.base_role then
      raise exception 'A role''s level (Manager or Attendant) cannot be changed. Create a new role instead.';
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

drop trigger if exists business_custom_roles_before_write on public.business_custom_roles;
create trigger business_custom_roles_before_write
  before insert or update on public.business_custom_roles
  for each row execute function public.business_custom_roles_before_write();

-- Read-only when the subscription has ended, like every other business record.
drop trigger if exists billing_read_only on public.business_custom_roles;
create trigger billing_read_only
  before insert or update or delete on public.business_custom_roles
  for each row execute function billing.guard_business_write('business_id');

-- Live updates, so a changed role reaches people who are signed in.
drop trigger if exists gs_notify_change on public.business_custom_roles;
create trigger gs_notify_change
  after insert or update or delete on public.business_custom_roles
  for each row execute function public.gs_notify_change('id');

-- ── Who holds a custom role ──────────────────────────────────────────────────────────────────
alter table public.business_users
  add column if not exists custom_role_id uuid references public.business_custom_roles(id) on delete set null;

create index if not exists idx_business_users_custom_role on public.business_users (custom_role_id)
  where custom_role_id is not null;

-- The role must belong to the same business and sit on the same level as the membership.
-- A role change to another level (or to owner) drops the custom role instead of failing.
create or replace function public.business_users_check_custom_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.business_custom_roles;
begin
  if new.custom_role_id is null then
    return new;
  end if;
  select * into r from public.business_custom_roles c where c.id = new.custom_role_id;
  if r.id is null or r.business_id <> new.business_id then
    raise exception 'That role belongs to another business. Pick one of this business''s roles.';
  end if;
  if new.role <> r.base_role then
    if tg_op = 'UPDATE' and new.custom_role_id is not distinct from old.custom_role_id then
      new.custom_role_id := null;
    else
      raise exception 'The % role is for %s. Pick that level, or another role.',
        r.name, case r.base_role when 'manager' then 'manager' else 'attendant' end;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists business_users_check_custom_role on public.business_users;
create trigger business_users_check_custom_role
  before insert or update of custom_role_id, role, business_id on public.business_users
  for each row execute function public.business_users_check_custom_role();

-- ── Permission check: a custom role replaces its level's permissions ────────────────────────
create or replace function public.has_business_permission(permission_key text, target_business_id uuid)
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
      when (select role from actor) = 'cashier' and permission_key = 'payroll' then false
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
