-- Collected belongs to the counter (agreed 2026-12-27): the kitchen's last step is Ready. Everyone at
-- the till (pos permission) is told when an order is ready, checks it and marks it Collected; only
-- they can undo a Collected. Kitchen-only staff can no longer do either.

begin;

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
    when p_status = 'ready' then (can_kitchen and t.status in ('new', 'preparing')) or (can_counter and t.status = 'collected')
    when p_status = 'collected' then can_counter and t.status = 'ready'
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

commit;
