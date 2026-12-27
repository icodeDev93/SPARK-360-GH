-- Unpaid orders need a registered customer (agreed 2026-12-27).
--
-- A sale saved as unpaid (status 'credit': "Payment on Delivery" for restaurants, "Credit Sale" for
-- shops) must be linked to a customer registered in the same business. The till already hides
-- "Walk-in Customer" for these; this makes the database refuse it too.
--
-- Checked only when an unpaid sale is created or a sale is switched to unpaid, so later changes
-- (paying it off, refunds, deleting a customer, which clears customer_id) work as before.

begin;

create or replace function public.sales_credit_needs_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'credit'
     and (tg_op = 'INSERT' or old.status is distinct from 'credit')
     and not exists (
       select 1 from public.customers c
       where c.id = new.customer_id and c.business_id = new.business_id
     ) then
    raise exception 'Paying later needs a registered customer. Choose or register the customer first.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.sales_credit_needs_customer() from public, anon, authenticated;

drop trigger if exists sales_credit_needs_customer on public.sales;
create trigger sales_credit_needs_customer
  before insert or update of status on public.sales
  for each row execute function public.sales_credit_needs_customer();

commit;
