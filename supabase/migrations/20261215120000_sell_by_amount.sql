-- Food sold by amount (Ghana chop bars, waakye and kenkey stands): the customer says how much they
-- want to spend ("waakye of 10 cedis") and the cashier enters that amount at the till.
--
-- Rules agreed with the product owner:
--   * A fourth item kind, 'amount', for restaurants only. Fixed-price food and drinks are unchanged.
--   * The owner sets the lowest amount per item. The POS refuses anything below it. Sales and their
--     lines are saved in two steps, so the database flags a line below the minimum instead of
--     rejecting it (a rejected line would leave a sale without its items).
--   * No stock is counted for these items (track_stock = false, like made-to-order food).
--   * Every line records who entered it, and owners and managers can review the amounts per cashier.

begin;

-- ── Item kind and the amount settings ─────────────────────────────────────────────────────────
alter table public.inventory drop constraint if exists inventory_item_kind_check;
alter table public.inventory
  add constraint inventory_item_kind_check check (item_kind in ('goods', 'batch', 'made', 'amount'));

alter table public.inventory
  add column if not exists min_amount numeric(12,2) not null default 0,
  add column if not exists quick_amounts jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inventory_min_amount_check') then
    alter table public.inventory
      add constraint inventory_min_amount_check
      check (min_amount >= 0 and min_amount <= 100000 and (item_kind <> 'amount' or min_amount > 0));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'inventory_quick_amounts_check') then
    alter table public.inventory
      add constraint inventory_quick_amounts_check
      check (jsonb_typeof(quick_amounts) = 'array' and jsonb_array_length(quick_amounts) <= 8);
  end if;
end $$;

-- item_kind decides track_stock: made-to-order and by-amount food are never counted.
create or replace function public.inventory_track_stock_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.businesses b where b.id = new.business_id and b.business_type = 'restaurant'
  ) then
    -- Shops only have ordinary stock-counted goods.
    new.track_stock := true;
    new.item_kind := 'goods';
    return new;
  end if;

  if tg_op = 'UPDATE' and new.item_kind is not distinct from old.item_kind then
    -- Only track_stock was changed (older app versions): follow it. By-amount food stays by
    -- amount until its kind itself is changed.
    if new.item_kind = 'amount' then
      null;
    elsif new.track_stock is distinct from true then
      new.item_kind := 'made';
    elsif new.item_kind = 'made' then
      new.item_kind := 'goods';
    end if;
  elsif tg_op = 'INSERT' and new.item_kind = 'goods' and new.track_stock is distinct from true then
    new.item_kind := 'made';
  end if;

  new.track_stock := new.item_kind not in ('made', 'amount');
  return new;
end;
$$;

-- ── Sale lines: by-amount flag, below-minimum flag, who entered it ─────────────────────────────
alter table public.sale_items
  add column if not exists sold_by_amount boolean not null default false,
  add column if not exists below_minimum boolean not null default false,
  add column if not exists entered_by uuid references auth.users(id) on delete set null;

create or replace function public.mark_sale_item_amount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_min numeric;
begin
  select i.item_kind, i.min_amount into v_kind, v_min
  from public.inventory i
  where i.business_id = new.business_id and i.product_code = new.product_code;

  -- Worked out here from the item, never taken from the app.
  new.sold_by_amount := coalesce(v_kind = 'amount', false);
  new.below_minimum := new.sold_by_amount and new.unit_price < coalesce(v_min, 0);
  new.entered_by := coalesce(auth.uid(), new.entered_by);
  return new;
end;
$$;

drop trigger if exists sale_items_mark_amount on public.sale_items;
create trigger sale_items_mark_amount
  before insert on public.sale_items
  for each row execute function public.mark_sale_item_amount();

create index if not exists idx_sale_items_amount
  on public.sale_items (business_id, sale_id) where sold_by_amount;

-- ── Review: amounts entered per cashier (owners and managers) ─────────────────────────────────
create or replace function public.amount_sales_review(p_business uuid, p_from date, p_to date)
returns table (
  cashier text,
  product_code text,
  product_name text,
  amount numeric,
  times_sold bigint,
  total numeric,
  below_minimum bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(public.business_role_for(p_business), '') not in ('owner', 'manager') then
    raise exception 'Only a manager or the owner can see this review.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'Choose a period of up to three months.';
  end if;

  return query
    select coalesce(nullif(btrim(s.cashier), ''), 'Unknown') as cashier,
           si.product_code,
           max(si.product_name) as product_name,
           si.unit_price as amount,
           sum(si.net_quantity)::bigint as times_sold,
           sum(si.unit_price * si.net_quantity) as total,
           sum(case when si.below_minimum then si.net_quantity else 0 end)::bigint as below_minimum
    from public.sale_items si
    join public.sales s on s.id = si.sale_id
    where si.business_id = p_business
      and si.sold_by_amount
      and si.sync_deleted_at is null
      and s.sync_deleted_at is null
      and s.sale_date between p_from and p_to
    group by 1, si.product_code, si.unit_price
    having sum(si.net_quantity) > 0
    order by 1, 3, si.unit_price;
end;
$$;

revoke all on function public.amount_sales_review(uuid, date, date) from public, anon;
grant execute on function public.amount_sales_review(uuid, date, date) to authenticated;

commit;
