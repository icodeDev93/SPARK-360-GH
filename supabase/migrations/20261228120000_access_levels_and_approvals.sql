-- Access levels, export, refunds and approval requests.
--
-- 1. Access levels on four pages. A role's permission list keeps the page key, and the level is
--    written as extra keys next to it:
--      No access   -> (nothing)
--      View only   -> 'inventory'
--      Add & edit  -> 'inventory', 'inventory.edit'
--      Full        -> 'inventory', 'inventory.edit', 'inventory.delete'
--    Pages with levels: inventory, customers, expenses, purchases. A dotted key only counts while
--    its page key is also held.
-- 2. 'export'     Export & download (CSV, PDF, printed reports). Checked by the app.
-- 3. 'void-sales' Refunds, returns and deleting sales. Without it, staff ask for approval.
-- 4. 'approve'    Answers those requests (approving one also needs 'void-sales', since it carries
--                 the refund out).
--
-- Nobody gains or loses anything today: every existing role and personal grant gets the keys that
-- match what it could already do. New businesses start attendants without export and refunds.

-- ── Permission check: a dotted key also needs its page ──────────────────────────────────────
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
        'expenses.edit', 'expenses.delete', 'purchases.edit', 'purchases.delete'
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

create or replace function public.has_business_permission(permission_key text, target_business_id uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select public.has_business_permission_key(permission_key, target_business_id)
    and (strpos(permission_key, '.') = 0
         or public.has_business_permission_key(split_part(permission_key, '.', 1), target_business_id));
$function$;

-- ── Which keys a list gets so it keeps what it can do today ─────────────────────────────────
-- Managers could add, edit and delete on every page they had. Attendants could only add and edit
-- customers (the database never let them change stock, expenses or purchases, or delete).
create or replace function public.access_keys_backfill(p_permissions text[], p_level text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array(
    select distinct k from unnest(
      coalesce(p_permissions, '{}')
      || case when p_level = 'manager' then
           array(select page || suffix
                   from unnest(array['inventory', 'customers', 'expenses', 'purchases']) page,
                        unnest(array['.edit', '.delete']) suffix
                  where page = any(coalesce(p_permissions, '{}')))
         else
           case when 'customers' = any(coalesce(p_permissions, '{}')) then array['customers.edit'] else '{}'::text[] end
         end
      || case when cardinality(coalesce(p_permissions, '{}')) > 0 then array['export'] else '{}'::text[] end
      || case when 'sales-history' = any(coalesce(p_permissions, '{}')) then array['void-sales'] else '{}'::text[] end
      || case when p_level = 'manager' and 'sales-history' = any(coalesce(p_permissions, '{}')) then array['approve'] else '{}'::text[] end
    ) k
    order by 1
  );
$$;

alter table public.business_role_permissions disable trigger billing_read_only;
alter table public.business_custom_roles disable trigger billing_read_only;

-- Businesses still on the shared defaults get their own copy first, so changing the defaults for
-- new businesses below doesn't change theirs.
insert into public.business_role_permissions (business_id, role, permissions)
select b.id, rp.role, rp.permissions
from public.businesses b
cross join public.role_permissions rp
where rp.role in ('manager', 'cashier')
on conflict (business_id, role) do nothing;

update public.business_role_permissions
   set permissions = public.access_keys_backfill(permissions, role);

-- Custom roles keep their level: an attendant-level role only gets attendant keys.
update public.business_custom_roles
   set permissions = public.access_keys_backfill(permissions, base_role);

alter table public.business_role_permissions enable trigger billing_read_only;
alter table public.business_custom_roles enable trigger billing_read_only;

-- Personal grants from Edit User: a granted page gets the keys its level could use.
update public.business_users bu
   set permission_overrides = jsonb_set(
         coalesce(bu.permission_overrides, '{"granted":[],"revoked":[]}'::jsonb),
         '{granted}',
         -- Export comes from the role itself, not from a personal grant.
         to_jsonb(array(
           select k from unnest(public.access_keys_backfill(
             array(select jsonb_array_elements_text(coalesce(bu.permission_overrides->'granted', '[]'::jsonb))),
             bu.role)) k
           where k <> 'export'
         )))
 where bu.role in ('manager', 'cashier')
   and jsonb_array_length(coalesce(bu.permission_overrides->'granted', '[]'::jsonb)) > 0;

-- Defaults for businesses created from now on.
update public.role_permissions
   set permissions = public.access_keys_backfill(permissions, 'manager')
 where role = 'manager';
update public.role_permissions
   set permissions = array(select distinct k from unnest(permissions || array['customers.edit']) k order by 1)
 where role = 'cashier';

-- Custom role level: export, refunds, approvals and adding customers are counter work too.
create or replace function public.custom_role_level(p_permissions text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_permissions, '{}') <@ array['pos', 'deliveries', 'sales-history', 'customers', 'customers.edit',
                                                 'credit', 'dashboard', 'kitchen', 'export', 'void-sales', 'approve']
      then 'cashier'
    else 'manager'
  end;
$$;

-- ── Enforce the levels on direct changes from the app ──────────────────────────────────────
-- Changes made inside the database's own functions (selling deducts stock, deliveries remember a
-- customer's location, payroll writes a Salaries expense) run as the function owner and are not
-- checked here; those functions check their own permissions.
-- Arguments: page key, then columns anyone working with the page may change (for example a
-- credit sale raising a customer's balance).
create or replace function public.guard_access_level()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_page text := tg_argv[0];
  v_free text[] := coalesce(tg_argv[1:], '{}'::text[]) || array['updated_at', 'updated_by', 'sync_version', 'sync_device_id'];
  v_business uuid;
  v_label text;
begin
  if current_user <> 'authenticated' or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_business := case when tg_op = 'DELETE' then old.business_id else new.business_id end;
  if v_business is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_label := case v_page
    when 'inventory' then 'Inventory'
    when 'customers' then 'Customers'
    when 'expenses'  then 'Expenses'
    when 'purchases' then 'Purchases & Supplies'
    else v_page
  end;

  if tg_op = 'DELETE' then
    if not public.has_business_permission(v_page || '.delete', v_business) then
      raise exception 'Your role can''t delete in %. Ask the owner if you need to.', v_label;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and (to_jsonb(old) - v_free) = (to_jsonb(new) - v_free) then
    return new;
  end if;

  if not public.has_business_permission(v_page || '.edit', v_business) then
    raise exception 'Your role can only view %. Ask the owner if you need to make changes.', v_label;
  end if;
  return new;
end;
$$;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('inventory',            'inventory', '{}'::text[]),
      ('inventory_categories', 'inventory', '{}'::text[]),
      ('customers',            'customers', array['outstanding_balance', 'latitude', 'longitude', 'location_code']),
      ('expenses',             'expenses',  '{}'::text[]),
      ('expense_categories',   'expenses',  '{}'::text[]),
      ('purchases',            'purchases', '{}'::text[]),
      ('purchase_items',       'purchases', '{}'::text[]),
      ('suppliers',            'purchases', '{}'::text[])
    ) v(tbl, page, free)
  loop
    execute format('drop trigger if exists access_level_guard on public.%I', t.tbl);
    execute format(
      'create trigger access_level_guard before insert or update or delete on public.%I
         for each row execute function public.guard_access_level(%s)',
      t.tbl,
      array_to_string(array(select quote_literal(x) from unnest(array[t.page] || t.free) x), ', '));
  end loop;
end;
$$;

-- ── Refunds, returns and deleting sales need 'void-sales' ───────────────────────────────────
create or replace function public.guard_sale_void()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_business uuid;
  v_needs boolean := false;
begin
  if current_user <> 'authenticated' or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_business := case when tg_op = 'DELETE' then old.business_id else new.business_id end;

  if tg_op = 'DELETE' then
    v_needs := true;
  elsif tg_table_name = 'sales' then
    v_needs := (new.status = 'refunded' and old.status is distinct from 'refunded')
            or coalesce(new.total_amount, 0) < coalesce(old.total_amount, 0);
  else
    v_needs := coalesce(new.returned_quantity, 0) > coalesce(old.returned_quantity, 0);
  end if;

  if v_needs and v_business is not null and not public.has_business_permission('void-sales', v_business) then
    raise exception 'Refunds, returns and deleting sales need approval. In Sales History, use "Ask for a refund" or "Ask to return items".';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists sale_void_guard on public.sales;
create trigger sale_void_guard
  before update or delete on public.sales
  for each row execute function public.guard_sale_void();

drop trigger if exists sale_void_guard on public.sale_items;
create trigger sale_void_guard
  before update or delete on public.sale_items
  for each row execute function public.guard_sale_void();

-- Attendants allowed to refund can also record returns (before, the returned quantities of an
-- attendant's return were silently refused while the sale total still changed).
drop policy if exists sale_items_update_void_sales on public.sale_items;
create policy sale_items_update_void_sales on public.sale_items for update to authenticated
  using (business_id is not null and public.has_business_permission('void-sales', business_id))
  with check (business_id is not null and public.has_business_permission('void-sales', business_id));

-- ── Approval requests ───────────────────────────────────────────────────────────────────────
create table if not exists public.approval_requests (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references public.businesses(id) on delete cascade,
  kind              text not null,
  sale_id           uuid references public.sales(id) on delete cascade,
  invoice_number    text not null,
  amount            numeric(14, 2) not null default 0,
  details           jsonb not null default '[]'::jsonb,
  reason            text not null,
  status            text not null default 'pending',
  requested_by      uuid references auth.users(id) on delete set null,
  requested_by_name text not null default '',
  requested_at      timestamptz not null default now(),
  decided_by        uuid references auth.users(id) on delete set null,
  decided_by_name   text,
  decided_at        timestamptz,
  decision_note     text,
  constraint approval_requests_kind_check check (kind in ('refund', 'return')),
  constraint approval_requests_status_check check (status in ('pending', 'approved', 'declined', 'cancelled')),
  constraint approval_requests_reason_check check (char_length(btrim(reason)) between 1 and 300)
);

create index if not exists idx_approval_requests_business_status
  on public.approval_requests (business_id, status, requested_at desc);
create unique index if not exists approval_requests_one_pending
  on public.approval_requests (sale_id, kind) where status = 'pending';

alter table public.approval_requests enable row level security;
alter table public.approval_requests force row level security;
grant select on public.approval_requests to authenticated;

-- People who answer requests see them all; everyone else sees their own.
drop policy if exists approval_requests_select on public.approval_requests;
create policy approval_requests_select on public.approval_requests for select to authenticated
  using (public.can_access_business(business_id)
         and (requested_by = auth.uid() or public.has_business_permission('approve', business_id)));

drop trigger if exists billing_read_only on public.approval_requests;
create trigger billing_read_only
  before insert or update or delete on public.approval_requests
  for each row execute function billing.guard_business_write('business_id');

drop trigger if exists gs_notify_change on public.approval_requests;
create trigger gs_notify_change
  after insert or update or delete on public.approval_requests
  for each row execute function public.gs_notify_change('id');

-- Ask for a refund (the whole sale) or a return (some items). p_details for a return:
-- [{"product_code": "...", "qty": 2}, ...]
create or replace function public.request_sale_approval(
  p_business uuid, p_invoice text, p_kind text, p_reason text, p_details jsonb default '[]'::jsonb)
returns public.approval_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.sales%rowtype;
  r public.approval_requests%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_lines jsonb := '[]'::jsonb;
  v_amount numeric := 0;
  line record;
begin
  select * into s from public.sales
   where business_id = p_business and invoice_number = btrim(coalesce(p_invoice, ''))
   order by created_at desc limit 1;
  if s.id is null or not public.can_access_business(s.business_id) then
    raise exception 'That sale could not be found.';
  end if;
  if not public.has_business_permission('sales-history', s.business_id) then
    raise exception 'Your role can''t open Sales History.';
  end if;
  if public.has_business_permission('void-sales', s.business_id) then
    raise exception 'You can do this yourself. No approval is needed.';
  end if;
  if v_reason = '' then
    raise exception 'Say why, so the person approving knows what happened.';
  end if;
  if char_length(v_reason) > 300 then
    raise exception 'Keep the reason under 300 characters.';
  end if;

  if p_kind = 'refund' then
    if s.status <> 'completed' then
      raise exception 'Only a completed, paid sale can be refunded.';
    end if;
    v_amount := coalesce(s.total_amount, 0);
  elsif p_kind = 'return' then
    if s.status not in ('completed', 'credit') then
      raise exception 'Items can only be returned from a completed or unpaid sale.';
    end if;
    for line in
      select si.product_code, si.product_name, si.unit_price,
             si.quantity - coalesce(si.returned_quantity, 0) as available,
             (d->>'qty')::int as qty
      from jsonb_array_elements(coalesce(p_details, '[]'::jsonb)) d
      join public.sale_items si on si.sale_id = s.id and si.product_code = d->>'product_code'
      where coalesce((d->>'qty')::int, 0) > 0
    loop
      if line.qty > line.available then
        raise exception 'Only % of % can still be returned.', line.available, line.product_name;
      end if;
      v_lines := v_lines || jsonb_build_object('product_code', line.product_code, 'product_name', line.product_name, 'qty', line.qty);
      v_amount := v_amount + line.unit_price * line.qty;
    end loop;
    if jsonb_array_length(v_lines) = 0 then
      raise exception 'Choose at least one item to return.';
    end if;
  else
    raise exception 'Unknown request.';
  end if;

  if exists (select 1 from public.approval_requests a where a.sale_id = s.id and a.kind = p_kind and a.status = 'pending') then
    raise exception 'This sale already has a request waiting for approval.';
  end if;

  insert into public.approval_requests
    (business_id, kind, sale_id, invoice_number, amount, details, reason, requested_by, requested_by_name)
  values
    (s.business_id, p_kind, s.id, s.invoice_number, round(v_amount, 2),
     v_lines, v_reason, auth.uid(), public.kitchen_actor_name())
  returning * into r;
  return r;
end;
$$;

-- Answer a request. Approving claims it first (so two managers can't both carry it out); the app
-- then records the refund or return with the approver's own access.
create or replace function public.decide_approval_request(p_request uuid, p_approve boolean, p_note text default '')
returns public.approval_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.approval_requests%rowtype;
begin
  select * into r from public.approval_requests where id = p_request for update;
  if r.id is null or not public.can_access_business(r.business_id) then
    raise exception 'That request could not be found.';
  end if;
  if not public.has_business_permission('approve', r.business_id) then
    raise exception 'Your role can''t answer approval requests.';
  end if;
  if p_approve and not public.has_business_permission('void-sales', r.business_id) then
    raise exception 'Approving carries out the refund, so your role also needs "Refunds & returns".';
  end if;
  if r.status <> 'pending' then
    raise exception 'This request was already %.', r.status;
  end if;

  update public.approval_requests
     set status = case when p_approve then 'approved' else 'declined' end,
         decided_by = auth.uid(),
         decided_by_name = public.kitchen_actor_name(),
         decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = r.id
  returning * into r;
  return r;
end;
$$;

-- The person who asked can take it back while it waits.
create or replace function public.cancel_approval_request(p_request uuid)
returns public.approval_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.approval_requests%rowtype;
begin
  select * into r from public.approval_requests where id = p_request for update;
  if r.id is null or r.requested_by is distinct from auth.uid() then
    raise exception 'That request could not be found.';
  end if;
  if r.status <> 'pending' then
    raise exception 'This request was already %.', r.status;
  end if;
  update public.approval_requests set status = 'cancelled', decided_at = now() where id = r.id returning * into r;
  return r;
end;
$$;

-- If carrying out an approved request fails, the approver can put it back to waiting.
create or replace function public.reopen_approval_request(p_request uuid)
returns public.approval_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.approval_requests%rowtype;
begin
  select * into r from public.approval_requests where id = p_request for update;
  if r.id is null or r.decided_by is distinct from auth.uid() or r.status <> 'approved'
     or r.decided_at < now() - interval '10 minutes' then
    raise exception 'That request could not be reopened.';
  end if;
  update public.approval_requests
     set status = 'pending', decided_by = null, decided_by_name = null, decided_at = null, decision_note = null
   where id = r.id returning * into r;
  return r;
end;
$$;

revoke all on function public.request_sale_approval(uuid, text, text, text, jsonb) from public, anon;
revoke all on function public.decide_approval_request(uuid, boolean, text) from public, anon;
revoke all on function public.cancel_approval_request(uuid) from public, anon;
revoke all on function public.reopen_approval_request(uuid) from public, anon;
grant execute on function public.request_sale_approval(uuid, text, text, text, jsonb) to authenticated;
grant execute on function public.decide_approval_request(uuid, boolean, text) to authenticated;
grant execute on function public.cancel_approval_request(uuid) to authenticated;
grant execute on function public.reopen_approval_request(uuid) to authenticated;
