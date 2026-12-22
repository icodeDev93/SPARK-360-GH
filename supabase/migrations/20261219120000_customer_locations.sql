-- Remembered delivery locations (agreed 2026-12-22): a customer's pin is kept so the next order
-- fills it in by itself.
--   * Registered customers: the pin and GhanaPost code of their latest located delivery are saved on
--     the customer (and the written address too, when the customer has none yet).
--   * Customers who aren't registered: the till looks up the last located delivery to the same phone
--     number in this business, and offers it (the cashier chooses to use it).
-- Free: nothing here uses an outside service.

begin;

alter table public.customers
  add column if not exists latitude numeric(9,6),
  add column if not exists longitude numeric(9,6),
  add column if not exists location_code text not null default '';

alter table public.customers drop constraint if exists customers_location_valid;
alter table public.customers add constraint customers_location_valid check (
  (latitude is null and longitude is null)
  or (latitude between -90 and 90 and longitude between -180 and 180)
);

alter table public.customers drop constraint if exists customers_location_code_length;
alter table public.customers add constraint customers_location_code_length check (char_length(location_code) <= 20);

-- Copies a delivery's location to its registered customer. Runs as the definer so a cashier who
-- may record deliveries but not edit customers still keeps the customer's location up to date.
create or replace function public.deliveries_remember_customer_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.customer_id is null or (new.latitude is null and btrim(new.location_code) = '') then
    return null;
  end if;

  update public.customers c
  set latitude = coalesce(new.latitude, c.latitude),
      longitude = case when new.latitude is null then c.longitude else new.longitude end,
      location_code = case when btrim(new.location_code) = '' then c.location_code else new.location_code end,
      address = case when btrim(coalesce(c.address, '')) = '' then new.address else c.address end
  where c.id = new.customer_id
    and c.business_id = new.business_id
    and (
      (new.latitude is not null and (c.latitude is distinct from new.latitude or c.longitude is distinct from new.longitude))
      or (btrim(new.location_code) <> '' and c.location_code is distinct from new.location_code)
      or btrim(coalesce(c.address, '')) = ''
    );
  return null;
end;
$$;

drop trigger if exists deliveries_remember_customer_location on public.deliveries;
create trigger deliveries_remember_customer_location
  after insert or update of latitude, longitude, location_code, customer_id on public.deliveries
  for each row execute function public.deliveries_remember_customer_location();

-- The last located delivery to this phone number in this business (matched on the last 9 digits,
-- so "024 123 4567" and "+233 24 123 4567" are the same). Row security applies: only people who
-- may see the business's deliveries get an answer.
create or replace function public.delivery_last_location(p_business uuid, p_phone text)
returns table (address text, latitude numeric, longitude numeric, location_code text, delivered_on timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select d.address, d.latitude, d.longitude, d.location_code, d.created_at
  from public.deliveries d
  where d.business_id = p_business
    and length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 9
    and right(regexp_replace(d.customer_phone, '\D', '', 'g'), 9) = right(regexp_replace(p_phone, '\D', '', 'g'), 9)
    and (d.latitude is not null or btrim(d.location_code) <> '')
    and d.status <> 'cancelled'
  order by d.created_at desc
  limit 1;
$$;

revoke all on function public.delivery_last_location(uuid, text) from public, anon;
grant execute on function public.delivery_last_location(uuid, text) to authenticated;

-- Existing deliveries: give registered customers the location of their latest located delivery.
update public.customers c
set latitude = d.latitude, longitude = d.longitude,
    location_code = case when btrim(d.location_code) = '' then c.location_code else d.location_code end
from (
  select distinct on (customer_id) customer_id, business_id, latitude, longitude, location_code
  from public.deliveries
  where customer_id is not null and latitude is not null
  order by customer_id, created_at desc
) d
where c.id = d.customer_id and c.business_id = d.business_id and c.latitude is null;

commit;
