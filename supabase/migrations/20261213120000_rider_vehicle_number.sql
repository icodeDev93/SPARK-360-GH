-- Vehicle number (number plate) for riders, copied onto each delivery so the record shows which
-- vehicle carried the order even if the rider's details change later.

begin;

alter table public.delivery_riders
  add column if not exists vehicle_number text not null default '';

alter table public.deliveries
  add column if not exists rider_vehicle text not null default '';

notify pgrst, 'reload schema';

commit;
