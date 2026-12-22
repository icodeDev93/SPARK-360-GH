-- Custom roles without a level to choose. The owner only ticks what the role can access; the
-- level underneath (which the database's manager/attendant rules use) follows from that:
--   only counter work ticked  -> attendant level: one shop, can't delete records
--   anything else ticked      -> manager level, so the ticked areas really work
-- Editing a role's access moves its holders up or down. It never moves down while a holder works
-- in more than one shop, because attendants work in one shop only.

create or replace function public.custom_role_level(p_permissions text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_permissions, '{}') <@ array['pos', 'deliveries', 'sales-history', 'customers', 'credit', 'dashboard']
      then 'cashier'
    else 'manager'
  end;
$$;

create or replace function public.business_custom_roles_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.permissions := array(select distinct unnest(new.permissions) order by 1);
  new.base_role := public.custom_role_level(new.permissions);
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    if new.business_id <> old.business_id then
      raise exception 'A role cannot be moved to another business.';
    end if;
    -- Stay at manager level while anyone holding the role works in more than one shop.
    if new.base_role = 'cashier' and old.base_role = 'manager' and exists (
      select 1
      from public.business_users bu
      where bu.custom_role_id = new.id
        and (select count(*) from public.business_users o join public.businesses b on b.id = o.business_id
              where o.user_id = bu.user_id and b.status <> 'archived') > 1
    ) then
      new.base_role := 'manager';
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

-- When the level changes, move everyone who holds the role with it.
create or replace function public.business_custom_roles_after_level_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.business_users
     set role = new.base_role
   where custom_role_id = new.id and role <> new.base_role;
  -- profiles.role mirrors the person's primary business.
  update public.profiles p
     set role = new.base_role
    from public.business_users bu
   where bu.custom_role_id = new.id
     and bu.user_id = p.id
     and p.primary_business_id = new.business_id
     and p.role in ('manager', 'cashier')
     and p.role <> new.base_role;
  return new;
end;
$$;

drop trigger if exists business_custom_roles_after_level_change on public.business_custom_roles;
create trigger business_custom_roles_after_level_change
  after update on public.business_custom_roles
  for each row when (new.base_role is distinct from old.base_role)
  execute function public.business_custom_roles_after_level_change();

-- Roles made before this change get the level their access calls for.
update public.business_custom_roles set permissions = permissions;
