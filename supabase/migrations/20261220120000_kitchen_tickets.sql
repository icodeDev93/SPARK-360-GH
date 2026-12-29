-- Kitchen tickets for restaurants (agreed 2026-12-26).
--
--   * Pay first: when a restaurant sale is saved at the till, its kitchen items become a ticket.
--     Tickets are made by the database from the saved sale, so a ticket can't exist without one.
--   * Items go to the kitchen when "Send to kitchen" is on (default: made-to-order food). Drinks and
--     other items are listed on the ticket as "from the counter" so the whole order is visible.
--   * Kitchen screen: new -> preparing -> ready; the counter marks it collected. A refunded or voided
--     sale cancels its ticket. Each ticket has a short number that starts again every day.
--   * New permission "kitchen": on for managers by default, off for attendants (the owner can give it,
--     e.g. through a "Kitchen" custom role). Restaurants only.

begin;

-- ── Which items go to the kitchen ────────────────────────────────────────────────────────────
alter table public.inventory
  add column if not exists send_to_kitchen boolean not null default false;

-- One-off setup, not a customer's edit: the read-only billing guard is paused for this statement only
-- (inside this transaction), so businesses whose subscription has lapsed are set up too.
alter table public.inventory disable trigger billing_read_only;
update public.inventory i
set send_to_kitchen = true
from public.businesses b
where b.id = i.business_id
  and b.business_type = 'restaurant'
  and i.item_kind = 'made'
  and i.send_to_kitchen = false;
alter table public.inventory enable trigger billing_read_only;

-- ── Tickets ──────────────────────────────────────────────────────────────────────────────────
create table if not exists public.kitchen_tickets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  sale_id uuid not null references public.sales(id) on delete cascade,
  invoice_number text not null,
  receipt_number text,
  order_date date not null,
  order_no integer not null check (order_no > 0),
  order_type text not null default 'takeaway' check (order_type in ('eat_in', 'takeaway', 'delivery')),
  status text not null default 'new' check (status in ('new', 'preparing', 'ready', 'collected', 'cancelled')),
  customer_name text not null default '',
  cashier_name text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ready_at timestamptz,
  collected_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text not null default '',
  updated_at timestamptz not null default now(),
  constraint kitchen_tickets_sale_key unique (sale_id),
  constraint kitchen_tickets_number_key unique (business_id, order_date, order_no)
);

create index if not exists kitchen_tickets_business_status_idx on public.kitchen_tickets (business_id, status, created_at desc);

create table if not exists public.kitchen_ticket_items (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.kitchen_tickets(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_code text not null,
  product_name text not null,
  quantity integer not null check (quantity > 0),
  note text not null default '' check (char_length(note) <= 200),
  to_kitchen boolean not null default true,
  done boolean not null default false,
  position integer not null default 0
);

create index if not exists kitchen_ticket_items_ticket_idx on public.kitchen_ticket_items (ticket_id);
create index if not exists kitchen_ticket_items_business_idx on public.kitchen_ticket_items (business_id);

-- Read through the app; every change goes through the functions below.
alter table public.kitchen_tickets enable row level security;
alter table public.kitchen_tickets force row level security;
alter table public.kitchen_ticket_items enable row level security;
alter table public.kitchen_ticket_items force row level security;

revoke all on public.kitchen_tickets from anon, authenticated;
revoke all on public.kitchen_ticket_items from anon, authenticated;
grant select on public.kitchen_tickets to authenticated;
grant select on public.kitchen_ticket_items to authenticated;

drop policy if exists kitchen_tickets_select on public.kitchen_tickets;
create policy kitchen_tickets_select on public.kitchen_tickets for select to authenticated
  using (public.has_business_permission('kitchen', business_id) or public.has_business_permission('pos', business_id));

drop policy if exists kitchen_ticket_items_select on public.kitchen_ticket_items;
create policy kitchen_ticket_items_select on public.kitchen_ticket_items for select to authenticated
  using (public.has_business_permission('kitchen', business_id) or public.has_business_permission('pos', business_id));

drop trigger if exists billing_read_only on public.kitchen_tickets;
create trigger billing_read_only
  before insert or update or delete on public.kitchen_tickets
  for each row execute function billing.guard_business_write('business_id');

drop trigger if exists billing_read_only on public.kitchen_ticket_items;
create trigger billing_read_only
  before insert or update or delete on public.kitchen_ticket_items
  for each row execute function billing.guard_business_write('business_id');

drop trigger if exists gs_notify_change on public.kitchen_tickets;
create trigger gs_notify_change
  after insert or update or delete on public.kitchen_tickets
  for each row execute function public.gs_notify_change('id');

drop trigger if exists gs_notify_change on public.kitchen_ticket_items;
create trigger gs_notify_change
  after insert or update or delete on public.kitchen_ticket_items
  for each row execute function public.gs_notify_change('id');

-- ── Making a ticket from a saved sale ────────────────────────────────────────────────────────
-- p_notes: {"<product code>": "no pepper", ...}. Returns nothing when no item goes to the kitchen.
-- Calling it again for the same sale returns the ticket already made.
create or replace function public.create_kitchen_ticket(
  p_business uuid, p_invoice text, p_order_type text, p_notes jsonb default '{}'::jsonb
)
returns table (ticket_id uuid, order_no integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_ticket public.kitchen_tickets%rowtype;
  v_type text := case when p_order_type in ('eat_in', 'takeaway', 'delivery') then p_order_type else 'takeaway' end;
  v_day date := (now() at time zone 'Africa/Accra')::date;
  v_no integer;
  v_cashier text;
begin
  if not public.has_business_permission('pos', p_business) then
    raise exception 'You are not allowed to send orders to the kitchen.';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business and b.business_type = 'restaurant') then
    return;
  end if;

  select * into v_sale from public.sales s
  where s.business_id = p_business and s.invoice_number = p_invoice
  limit 1;
  if not found then
    raise exception 'That sale could not be found.';
  end if;

  select * into v_ticket from public.kitchen_tickets t where t.sale_id = v_sale.id;
  if found then
    ticket_id := v_ticket.id; order_no := v_ticket.order_no;
    return next; return;
  end if;
  if v_sale.status in ('refunded', 'voided') then
    return;
  end if;

  -- Nothing for the kitchen to make: no ticket (a drinks-only order is handed over at once).
  if not exists (
    select 1 from public.sale_items si
    join public.inventory i on i.business_id = si.business_id
      and (i.id = si.inventory_id or (si.inventory_id is null and i.product_code = si.product_code))
    where si.sale_id = v_sale.id and si.net_quantity > 0 and i.send_to_kitchen
  ) then
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('kitchen_ticket:' || p_business::text));
  select coalesce(max(t.order_no), 0) + 1 into v_no
  from public.kitchen_tickets t where t.business_id = p_business and t.order_date = v_day;

  select coalesce(nullif(btrim(p.name), ''), v_sale.cashier, '') into v_cashier
  from public.profiles p where p.id = auth.uid();

  insert into public.kitchen_tickets (business_id, sale_id, invoice_number, receipt_number, order_date, order_no,
    order_type, customer_name, cashier_name, created_by)
  values (p_business, v_sale.id, v_sale.invoice_number, v_sale.receipt_number, v_day, v_no,
    v_type, coalesce(v_sale.customer_name, ''), coalesce(v_cashier, v_sale.cashier, ''), auth.uid())
  returning * into v_ticket;

  insert into public.kitchen_ticket_items (ticket_id, business_id, product_code, product_name, quantity, note, to_kitchen, position)
  select v_ticket.id, p_business, x.product_code, x.product_name, x.qty,
         left(btrim(regexp_replace(coalesce(p_notes ->> x.product_code, ''), '[[:cntrl:]]+', ' ', 'g')), 200),
         x.to_kitchen,
         row_number() over (order by x.to_kitchen desc, x.first_at, x.product_name)
  from (
    select si.product_code, min(si.product_name) as product_name, sum(si.net_quantity)::integer as qty,
           bool_or(coalesce(i.send_to_kitchen, false)) as to_kitchen, min(si.created_at) as first_at
    from public.sale_items si
    left join public.inventory i on i.business_id = si.business_id
      and (i.id = si.inventory_id or (si.inventory_id is null and i.product_code = si.product_code))
    where si.sale_id = v_sale.id and si.net_quantity > 0
    group by si.product_code
  ) x;

  ticket_id := v_ticket.id; order_no := v_ticket.order_no;
  return next;
end;
$$;

revoke all on function public.create_kitchen_ticket(uuid, text, text, jsonb) from public, anon;
grant execute on function public.create_kitchen_ticket(uuid, text, text, jsonb) to authenticated;

-- ── Moving a ticket along ────────────────────────────────────────────────────────────────────
-- Kitchen: new -> preparing -> ready (and back one step if tapped by mistake).
-- Counter (or kitchen): ready -> collected, and back to ready. Either can cancel with a reason.
create or replace function public.set_kitchen_ticket_status(p_ticket uuid, p_status text, p_reason text default '')
returns public.kitchen_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.kitchen_tickets%rowtype;
  can_kitchen boolean;
  can_counter boolean;
  allowed boolean;
begin
  select * into t from public.kitchen_tickets where id = p_ticket for update;
  if not found then
    raise exception 'That order could not be found.';
  end if;
  can_kitchen := public.has_business_permission('kitchen', t.business_id);
  can_counter := public.has_business_permission('pos', t.business_id);
  if not (can_kitchen or can_counter) then
    raise exception 'You are not allowed to update kitchen orders.';
  end if;
  if t.status = p_status then
    return t;
  end if;
  if t.status = 'cancelled' then
    raise exception 'This order was cancelled.';
  end if;

  allowed := case
    when p_status = 'cancelled' then true
    when p_status = 'preparing' then can_kitchen and t.status in ('new', 'ready')
    when p_status = 'new' then can_kitchen and t.status = 'preparing'
    when p_status = 'ready' then (can_kitchen and t.status in ('new', 'preparing')) or t.status = 'collected'
    when p_status = 'collected' then t.status = 'ready'
    else false
  end;
  if not allowed then
    raise exception 'That step is not possible for this order right now.';
  end if;

  update public.kitchen_tickets k
  set status = p_status,
      started_at = case when p_status = 'preparing' then coalesce(k.started_at, now())
                        when p_status = 'new' then null else k.started_at end,
      ready_at = case when p_status = 'ready' then coalesce(k.ready_at, now())
                      when p_status in ('new', 'preparing') then null else k.ready_at end,
      collected_at = case when p_status = 'collected' then now() when p_status = 'ready' then null else k.collected_at end,
      cancelled_at = case when p_status = 'cancelled' then now() else null end,
      cancel_reason = case when p_status = 'cancelled' then left(btrim(coalesce(p_reason, '')), 200) else '' end,
      updated_at = now()
  where k.id = p_ticket
  returning * into t;
  return t;
end;
$$;

revoke all on function public.set_kitchen_ticket_status(uuid, text, text) from public, anon;
grant execute on function public.set_kitchen_ticket_status(uuid, text, text) to authenticated;

-- Ticking off one item. Starting on an item moves a new ticket to "preparing".
create or replace function public.set_kitchen_item_done(p_item uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.kitchen_tickets%rowtype;
begin
  select t.* into v_ticket
  from public.kitchen_ticket_items i join public.kitchen_tickets t on t.id = i.ticket_id
  where i.id = p_item;
  if not found then
    raise exception 'That item could not be found.';
  end if;
  if not public.has_business_permission('kitchen', v_ticket.business_id) then
    raise exception 'You are not allowed to update kitchen orders.';
  end if;
  if v_ticket.status in ('collected', 'cancelled') then
    raise exception 'This order is already closed.';
  end if;

  update public.kitchen_ticket_items set done = coalesce(p_done, false) where id = p_item;
  if coalesce(p_done, false) and v_ticket.status = 'new' then
    update public.kitchen_tickets
    set status = 'preparing', started_at = coalesce(started_at, now()), updated_at = now()
    where id = v_ticket.id;
  end if;
end;
$$;

revoke all on function public.set_kitchen_item_done(uuid, boolean) from public, anon;
grant execute on function public.set_kitchen_item_done(uuid, boolean) to authenticated;

-- ── A refunded or voided sale cancels its ticket ─────────────────────────────────────────────
create or replace function public.sales_cancel_kitchen_ticket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('refunded', 'voided') and old.status is distinct from new.status then
    update public.kitchen_tickets
    set status = 'cancelled', cancelled_at = now(),
        cancel_reason = case when new.status = 'refunded' then 'Sale refunded' else 'Sale voided' end,
        updated_at = now()
    where sale_id = new.id and status not in ('collected', 'cancelled');
  end if;
  return null;
end;
$$;

drop trigger if exists sales_cancel_kitchen_ticket on public.sales;
create trigger sales_cancel_kitchen_ticket
  after update of status on public.sales
  for each row execute function public.sales_cancel_kitchen_ticket();

-- ── Permission: on for managers ──────────────────────────────────────────────────────────────
update public.role_permissions
set permissions = array_append(permissions, 'kitchen')
where role = 'manager' and not ('kitchen' = any(permissions));

-- One-off default for every business, read-only ones included (guard paused for this statement only).
alter table public.business_role_permissions disable trigger billing_read_only;
update public.business_role_permissions
set permissions = array_append(permissions, 'kitchen')
where role = 'manager' and not ('kitchen' = any(permissions));
alter table public.business_role_permissions enable trigger billing_read_only;

-- Kitchen work is counter-level: a role with only kitchen (and counter) access stays at attendant level.
create or replace function public.custom_role_level(p_permissions text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_permissions, '{}') <@ array['pos', 'deliveries', 'sales-history', 'customers', 'credit', 'dashboard', 'kitchen']
      then 'cashier'
    else 'manager'
  end;
$$;

commit;
