-- GeoStella backend: login sessions, one-time email tokens, and change
-- notifications for live updates. Replaces the Supabase auth/realtime services.
-- Re-runnable.

begin;

create schema if not exists gs authorization gs_admin;

-- Long-lived refresh tokens (only a SHA-256 hash is stored)
create table if not exists gs.refresh_tokens (
  id          uuid primary key default extensions.gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  token_hash  text not null unique,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz
);
create index if not exists refresh_tokens_user_idx on gs.refresh_tokens(user_id);

-- One-time links sent by email: sign-up confirmation and staff invites
create table if not exists gs.email_tokens (
  token_hash  text primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('confirm', 'invite')),
  redirect_to text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index if not exists email_tokens_user_idx on gs.email_tokens(user_id, kind);

alter table gs.refresh_tokens owner to gs_admin;
alter table gs.email_tokens owner to gs_admin;
revoke all on schema gs from public, anon, authenticated;

-- Live updates: every change on a watched table sends a small notification
-- (table, operation, business, primary key). The API fetches the row itself and
-- only forwards it to users allowed to see that business.
create or replace function public.gs_notify_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  keys jsonb := '{}'::jsonb;
  col text;
begin
  foreach col in array tg_argv loop
    keys := keys || jsonb_build_object(col, rec -> col);
  end loop;
  perform pg_notify('gs_changes', json_build_object(
    't', tg_table_name,
    'op', tg_op,
    'b', rec ->> 'business_id',
    'k', keys
  )::text);
  return null;
end;
$$;
alter function public.gs_notify_change() owner to gs_admin;
revoke all on function public.gs_notify_change() from public, anon, authenticated;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('bank_deposits', array['id']), ('banks', array['id']),
      ('business_role_permissions', array['business_id', 'role']),
      ('credit_payments', array['id']), ('customers', array['id']),
      ('expense_categories', array['id']), ('expenses', array['id']),
      ('inventory', array['id']), ('inventory_categories', array['id']),
      ('profiles', array['id']), ('purchases', array['id']), ('receipts', array['id']),
      ('sale_items', array['id']), ('sales', array['id']), ('suppliers', array['id']),
      ('user_logs', array['id'])
    ) as v(tbl, pk)
  loop
    execute format('drop trigger if exists gs_notify_change on public.%I', t.tbl);
    execute format(
      'create trigger gs_notify_change after insert or update or delete on public.%I for each row execute function public.gs_notify_change(%s)',
      t.tbl, (select string_agg(quote_literal(c), ', ') from unnest(t.pk) c));
  end loop;
end $$;

commit;
