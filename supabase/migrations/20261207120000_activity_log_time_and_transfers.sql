-- Activity log: trustworthy times, and stock transfers recorded in both businesses.
--
-- 1. When. created_at used to be whatever the device sent, so a wrong (or changed) device clock gave
--    a wrong time. Now the server always stamps created_at with its own clock. The device's time is
--    kept in occurred_at: it differs only for entries made offline and sent later (or a device with
--    a wrong clock), and the Activity Log then shows both. It can never be later than the server time.
-- 2. Stock transfers. Only the sending business got an entry, written by the app, without the
--    transfer number. Now the database records each transfer, and each reversal, in both businesses.
--    Logging never stops a transfer: a failure to log is ignored.

alter table public.user_logs add column if not exists occurred_at timestamptz;

create or replace function public.user_logs_server_time() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.occurred_at := least(coalesce(new.occurred_at, new.created_at, now()), now());
  -- Older than 30 days can't be a genuine offline entry: treat it as a wrong device clock.
  if new.occurred_at < now() - interval '30 days' then
    new.occurred_at := now();
  end if;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists a_user_logs_server_time on public.user_logs;
create trigger a_user_logs_server_time before insert on public.user_logs
for each row execute function public.user_logs_server_time();

-- One activity entry written by the database itself, for the person making the change.
create or replace function public.log_business_activity(p_business uuid, p_category text, p_action text, p_description text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_business is null then
    return;
  end if;
  insert into public.user_logs (business_id, user_id, user_name, user_role, category, action, description)
  values (
    p_business,
    auth.uid(),
    coalesce((select nullif(p.name, '') from public.profiles p where p.id = auth.uid()), 'System'),
    coalesce(public.business_role_for(p_business), (select p.role from public.profiles p where p.id = auth.uid()), 'system'),
    p_category,
    p_action,
    left(p_description, 2000));
exception when others then
  -- Logging must never block the change being logged.
  null;
end;
$$;

create or replace function public.log_stock_transfer() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source text := coalesce((select b.business_name from public.businesses b where b.id = new.source_business_id), 'another business');
  v_target text := coalesce((select b.business_name from public.businesses b where b.id = new.target_business_id), 'another business');
  v_item text := new.quantity || ' x ' || coalesce(nullif(new.product_name, ''), new.product_code)
    || ' (' || new.product_code || ')';
  v_ref text := 'transfer ' || coalesce(new.transfer_number, left(new.id::text, 8));
  v_note text := case when coalesce(btrim(new.notes), '') <> '' then '. Note: ' || btrim(new.notes) else '' end;
begin
  if tg_op = 'INSERT' then
    perform public.log_business_activity(new.source_business_id, 'inventory', 'edit',
      'Sent ' || v_item || ' to ' || v_target || ', ' || v_ref || v_note);
    perform public.log_business_activity(new.target_business_id, 'inventory', 'edit',
      'Received ' || v_item || ' from ' || v_source || ', ' || v_ref || v_note);
  elsif new.status = 'reversed' and old.status is distinct from 'reversed' then
    perform public.log_business_activity(new.source_business_id, 'inventory', 'edit',
      'Reversed ' || v_ref || ': ' || v_item || ' returned from ' || v_target);
    perform public.log_business_activity(new.target_business_id, 'inventory', 'edit',
      'Reversed ' || v_ref || ': ' || v_item || ' sent back to ' || v_source);
  end if;
  return null;
end;
$$;

drop trigger if exists log_stock_transfer on public.stock_transfers;
create trigger log_stock_transfer after insert or update of status on public.stock_transfers
for each row execute function public.log_stock_transfer();

revoke all on function public.user_logs_server_time() from public, anon, authenticated;
revoke all on function public.log_business_activity(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.log_stock_transfer() from public, anon, authenticated;
