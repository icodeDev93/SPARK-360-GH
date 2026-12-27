-- Kitchen history (agreed 2026-12-27): the kitchen screen gets a "Finished" tab listing collected and
-- cancelled orders, so each order keeps who moved it along at every step.
--
--   * Names are stored as text (like cashier_name), so the history still reads right after someone
--     leaves the business or changes their name.
--   * Going back a step clears that step's time and name, same as before.

begin;

alter table public.kitchen_tickets
  add column if not exists started_by_name text not null default '',
  add column if not exists ready_by_name text not null default '',
  add column if not exists collected_by_name text not null default '',
  add column if not exists cancelled_by_name text not null default '';

create index if not exists kitchen_tickets_business_collected_idx on public.kitchen_tickets (business_id, collected_at desc)
  where collected_at is not null;
create index if not exists kitchen_tickets_business_cancelled_idx on public.kitchen_tickets (business_id, cancelled_at desc)
  where cancelled_at is not null;

-- The signed-in person's name, or '' (e.g. when a database job makes the change).
create or replace function public.kitchen_actor_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select nullif(btrim(p.name), '') from public.profiles p where p.id = auth.uid()), '');
$$;

revoke all on function public.kitchen_actor_name() from public, anon, authenticated;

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
  who text := public.kitchen_actor_name();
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
      started_by_name = case when p_status = 'preparing' and k.started_at is null then who
                             when p_status = 'new' then '' else k.started_by_name end,
      ready_at = case when p_status = 'ready' then coalesce(k.ready_at, now())
                      when p_status in ('new', 'preparing') then null else k.ready_at end,
      ready_by_name = case when p_status = 'ready' and k.ready_at is null then who
                           when p_status in ('new', 'preparing') then '' else k.ready_by_name end,
      collected_at = case when p_status = 'collected' then now() when p_status = 'ready' then null else k.collected_at end,
      collected_by_name = case when p_status = 'collected' then who when p_status = 'ready' then '' else k.collected_by_name end,
      cancelled_at = case when p_status = 'cancelled' then now() else null end,
      cancelled_by_name = case when p_status = 'cancelled' then who else '' end,
      cancel_reason = case when p_status = 'cancelled' then left(btrim(coalesce(p_reason, '')), 200) else '' end,
      updated_at = now()
  where k.id = p_ticket
  returning * into t;
  return t;
end;
$$;

revoke all on function public.set_kitchen_ticket_status(uuid, text, text) from public, anon;
grant execute on function public.set_kitchen_ticket_status(uuid, text, text) to authenticated;

-- Ticking off the first item starts the order: record who.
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
    set status = 'preparing',
        started_by_name = case when started_at is null then public.kitchen_actor_name() else started_by_name end,
        started_at = coalesce(started_at, now()),
        updated_at = now()
    where id = v_ticket.id;
  end if;
end;
$$;

revoke all on function public.set_kitchen_item_done(uuid, boolean) from public, anon;
grant execute on function public.set_kitchen_item_done(uuid, boolean) to authenticated;

-- A refund or void cancels the ticket: record who did it.
create or replace function public.sales_cancel_kitchen_ticket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('refunded', 'voided') and old.status is distinct from new.status then
    update public.kitchen_tickets
    set status = 'cancelled', cancelled_at = now(), cancelled_by_name = public.kitchen_actor_name(),
        cancel_reason = case when new.status = 'refunded' then 'Sale refunded' else 'Sale voided' end,
        updated_at = now()
    where sale_id = new.id and status not in ('collected', 'cancelled');
  end if;
  return null;
end;
$$;

commit;
