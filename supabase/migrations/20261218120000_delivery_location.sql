-- Delivery locations and sending details to the rider on WhatsApp (agreed 2026-12-22).
--
--   * A delivery can carry a map position (picked on a map, or read from a Google Maps / WhatsApp
--     location link) and a GhanaPost GPS code. Both are optional; the written address stays required.
--   * The rider gets the details through WhatsApp, sent by the cashier with one tap. The app only
--     notes when that button was pressed; nothing is sent by the server.
--   * No live tracking and no delivery fee calculation.

begin;

alter table public.deliveries
  add column if not exists latitude numeric(9,6),
  add column if not exists longitude numeric(9,6),
  add column if not exists location_code text not null default '',
  add column if not exists whatsapp_sent_at timestamptz;

alter table public.deliveries drop constraint if exists deliveries_location_valid;
alter table public.deliveries add constraint deliveries_location_valid check (
  (latitude is null and longitude is null)
  or (latitude between -90 and 90 and longitude between -180 and 180)
);

alter table public.deliveries drop constraint if exists deliveries_location_code_length;
alter table public.deliveries add constraint deliveries_location_code_length check (char_length(location_code) <= 20);

-- Same as before, plus: the WhatsApp time is set by the server, and never cleared once set.
create or replace function public.deliveries_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if btrim(coalesce(new.created_by_name, '')) = '' then
      select coalesce(p.name, '') into new.created_by_name from public.profiles p where p.id = new.created_by;
      new.created_by_name := coalesce(new.created_by_name, '');
    end if;
    new.created_at := now();
    if new.whatsapp_sent_at is not null then
      new.whatsapp_sent_at := now();
    end if;
  else
    -- These never change after the record is made.
    new.business_id := old.business_id;
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    new.created_at := old.created_at;
    if new.whatsapp_sent_at is null then
      new.whatsapp_sent_at := old.whatsapp_sent_at;
    elsif new.whatsapp_sent_at is distinct from old.whatsapp_sent_at then
      new.whatsapp_sent_at := now();
    end if;
  end if;

  new.location_code := upper(btrim(coalesce(new.location_code, '')));
  if new.latitude is null or new.longitude is null then
    new.latitude := null;
    new.longitude := null;
  end if;

  if new.sale_id is null and nullif(btrim(coalesce(new.invoice_number, '')), '') is not null then
    select s.id into new.sale_id
    from public.sales s
    where s.business_id = new.business_id and s.invoice_number = new.invoice_number
    order by s.created_at desc
    limit 1;
  end if;

  if new.rider_type = 'own' then
    new.delivery_service := '';
  end if;

  if new.status in ('on_the_way', 'delivered', 'failed') and new.sent_at is null then
    new.sent_at := now();
  end if;
  if new.status = 'delivered' and new.delivered_at is null then
    new.delivered_at := now();
  end if;
  if new.status <> 'delivered' then
    new.delivered_at := null;
  end if;
  if new.status in ('delivered', 'failed', 'cancelled') then
    new.closed_at := coalesce(new.closed_at, now());
  else
    new.closed_at := null;
  end if;
  if new.status = 'pending' then
    new.sent_at := null;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

commit;
