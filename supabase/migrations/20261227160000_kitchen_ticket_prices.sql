-- Kitchen orders show what they sold for (agreed 2026-12-27): each item's amount and the order total,
-- on the kitchen screen, its Finished tab and the till's "order ready" alert. Selling prices only, no
-- cost prices.
--
--   * Copied from the saved sale when the kitchen order is made (like the item names), so the kitchen
--     order keeps reading right even if menu prices change later.
--   * line_amount: what that item came to on the sale (quantity x price, less any returned units).
--   * order_total: the sale's total, after discount and tax, so it matches the receipt.

begin;

alter table public.kitchen_ticket_items
  add column if not exists line_amount numeric(12,2) not null default 0;

alter table public.kitchen_tickets
  add column if not exists order_total numeric(12,2) not null default 0;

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
    order_type, customer_name, cashier_name, created_by, order_total)
  values (p_business, v_sale.id, v_sale.invoice_number, v_sale.receipt_number, v_day, v_no,
    v_type, coalesce(v_sale.customer_name, ''), coalesce(v_cashier, v_sale.cashier, ''), auth.uid(),
    coalesce(v_sale.total_amount, 0))
  returning * into v_ticket;

  insert into public.kitchen_ticket_items (ticket_id, business_id, product_code, product_name, quantity, note, to_kitchen, position, line_amount)
  select v_ticket.id, p_business, x.product_code, x.product_name, x.qty,
         left(btrim(regexp_replace(coalesce(p_notes ->> x.product_code, ''), '[[:cntrl:]]+', ' ', 'g')), 200),
         x.to_kitchen,
         row_number() over (order by x.to_kitchen desc, x.first_at, x.product_name),
         x.amount
  from (
    select si.product_code, min(si.product_name) as product_name, sum(si.net_quantity)::integer as qty,
           bool_or(coalesce(i.send_to_kitchen, false)) as to_kitchen, min(si.created_at) as first_at,
           round(sum(case when si.quantity > 0 then si.line_total * si.net_quantity / si.quantity else 0 end), 2) as amount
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

-- Fill in the orders made before this change, from their sales. The read-only billing guard stays on,
-- so businesses that are read-only are skipped (their old orders just show no prices).
update public.kitchen_tickets k
set order_total = coalesce(s.total_amount, 0)
from public.sales s
where s.id = k.sale_id and k.order_total = 0 and billing.business_writable(k.business_id);

update public.kitchen_ticket_items ki
set line_amount = x.amount
from public.kitchen_tickets k
join lateral (
  select si.product_code,
         round(sum(case when si.quantity > 0 then si.line_total * si.net_quantity / si.quantity else 0 end), 2) as amount
  from public.sale_items si
  where si.sale_id = k.sale_id
  group by si.product_code
) x on true
where ki.ticket_id = k.id and x.product_code = ki.product_code and ki.line_amount = 0
  and billing.business_writable(k.business_id);

commit;
