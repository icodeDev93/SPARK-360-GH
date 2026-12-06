-- Owner subscriptions and free trials.
--
-- The subscription belongs to the owner, not to a business. Staff work under their owner's
-- subscription, and a business shared with additional owners follows its main owner
-- (businesses.owner_id).
--
-- Free trial: starts when the owner's first business is approved. Its length comes from the
-- general default (set by platform admins), or from a per-owner override. The end date is fixed
-- when the trial starts, so changing the default only affects trials that start later.
--
-- Plans: defined by platform admins, each with a maximum number of businesses (null = no limit).
-- Active and pending businesses count; archived and inactive ones don't. Trials use the plan
-- admins pick as the trial plan.
--
-- Payments: made outside the app by Mobile Money or bank transfer (no cash), then sent from the
-- owner's Subscription page with the transaction ID. A transaction ID can only be used once.
-- Platform admins confirm or decline. Confirming adds the months after any time still ahead
-- (trial days left included). A plan change takes effect when the current paid period ends.
--
-- After the trial or the paid period: a grace period (days set by admins) with a "Payment due"
-- banner, then the owner's businesses are read-only (enforced here by triggers, so it can't be
-- bypassed through the API). If an owner has more active businesses than the plan allows, the
-- ones they chose to keep (or the oldest) stay writable and the rest are read-only.
--
-- Owners already using GeoStella get the general trial from the day this runs.
--
-- Tables live in the "billing" schema, which the REST API doesn't expose. Owners, staff and
-- platform admins use the public functions at the end of this file.

begin;

create schema if not exists billing;
revoke all on schema billing from public, anon, authenticated;

-------------------------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------------------------

create table billing.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 300),
  -- Null: a price agreed with each owner (the payment form takes any amount).
  monthly_price numeric(12, 2) check (monthly_price is null or (monthly_price > 0 and monthly_price <= 1000000)),
  -- Null: no limit.
  max_businesses integer check (max_businesses is null or max_businesses between 1 and 1000),
  -- Extra lines for the pricing page.
  highlights text[] not null default '{}' check (cardinality(highlights) <= 12),
  visible boolean not null default false,
  popular boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index plans_name_unique on billing.plans (lower(btrim(name)));
create unique index plans_one_popular on billing.plans (popular) where popular;

create table billing.settings (
  id boolean primary key default true check (id),
  default_trial_days integer not null default 14 check (default_trial_days between 1 and 365),
  grace_days integer not null default 7 check (grace_days between 0 and 60),
  annual_discount_percent numeric(5, 2) not null default 0 check (annual_discount_percent between 0 and 90),
  payment_instructions text not null default '' check (char_length(payment_instructions) <= 2000),
  trial_plan_id uuid not null references billing.plans (id) on delete restrict,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table billing.owner_subscriptions (
  owner_id uuid primary key references public.profiles (id) on delete cascade,
  -- Set by admins before the trial starts; otherwise the default is used.
  trial_days_override integer check (trial_days_override between 1 and 365),
  trial_starts_at timestamptz,
  trial_ends_at timestamptz,
  -- The plan paid for, from paid_from (which is after the trial when an owner pays early).
  plan_id uuid references billing.plans (id) on delete restrict,
  paid_from timestamptz,
  paid_until timestamptz,
  -- A plan change paid for while time was still ahead, in force from next_plan_from.
  next_plan_id uuid references billing.plans (id) on delete restrict,
  next_plan_from timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((trial_starts_at is null) = (trial_ends_at is null)),
  check ((plan_id is null) = (paid_until is null) and (paid_until is null) = (paid_from is null)),
  check ((next_plan_id is null) = (next_plan_from is null))
);

create table billing.payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  plan_id uuid not null references billing.plans (id) on delete restrict,
  plan_name text not null,
  months integer not null check (months in (1, 12)),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 100000000),
  -- What the plan cost for the period when the payment was sent; null for a price agreed per owner.
  expected_amount numeric(12, 2),
  currency text not null default 'GHS' check (currency ~ '^[A-Z]{3}$'),
  method text not null check (method in ('mobile_money', 'bank_transfer')),
  momo_network text check (momo_network in ('mtn', 'telecel', 'airteltigo')),
  payer_name text not null default '' check (char_length(payer_name) <= 100),
  payer_phone text check (payer_phone ~ '^\+?[0-9]{9,15}$'),
  transaction_id text not null check (char_length(transaction_id) between 4 and 60),
  -- The ID with spaces and punctuation removed, so the same ID can't be sent twice in another form.
  transaction_key text generated always as (upper(regexp_replace(transaction_id, '[^A-Za-z0-9]', '', 'g'))) stored,
  note text not null default '' check (char_length(note) <= 500),
  proof_path text check (char_length(proof_path) <= 300),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'declined', 'withdrawn')),
  decline_reason text check (char_length(decline_reason) <= 500),
  recorded_by_admin boolean not null default false,
  submitted_by uuid,
  submitted_by_name text,
  submitted_at timestamptz not null default now(),
  reviewed_by uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  period_start timestamptz,
  period_end timestamptz,
  check (method <> 'mobile_money' or (momo_network is not null and payer_phone is not null)),
  check (status <> 'declined' or decline_reason is not null)
);
create index payments_owner on billing.payments (owner_id, submitted_at desc);
create index payments_pending on billing.payments (submitted_at) where status = 'pending';
create unique index payments_one_pending on billing.payments (owner_id) where status = 'pending';
create unique index payments_transaction_once on billing.payments (method, transaction_key)
  where status in ('pending', 'confirmed');

-- Every trial change, payment and decision, newest first on screen. Never edited or deleted.
create table billing.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles (id) on delete cascade,
  actor_id uuid,
  actor_name text,
  action text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index events_owner on billing.events (owner_id, created_at desc);
create index events_recent on billing.events (created_at desc);

-- Emails for the API server to send (it reads this table and marks rows sent).
create table billing.email_outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  owner_id uuid references public.profiles (id) on delete cascade,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts integer not null default 0,
  last_error text
);
create index email_outbox_unsent on billing.email_outbox (created_at) where sent_at is null;

-- Reminders already sent, so each goes out once per trial or paid period.
create table billing.reminders_sent (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  period_end timestamptz not null,
  sent_at timestamptz not null default now(),
  primary key (owner_id, kind, period_end)
);

-- Which businesses an owner keeps active when they have more than their plan allows
-- (1 = keep first). Null: ordered by when the business was created.
alter table public.businesses add column if not exists plan_priority integer
  check (plan_priority is null or plan_priority between 1 and 1000);

-------------------------------------------------------------------------------------------------
-- Starting plans. Prices are placeholders and every plan starts hidden: platform admins set the
-- prices and limits in the admin console, then show the plans on the pricing page.
-------------------------------------------------------------------------------------------------

insert into billing.plans (name, description, monthly_price, max_businesses, visible, popular, sort_order) values
  ('Starter',    'One shop, run properly.',                 100,  1,    false, false, 1),
  ('Growth',     'For owners running a few shops.',         250,  3,    false, true,  2),
  ('Business',   'For a growing group of businesses.',      500,  10,   false, false, 3),
  ('Enterprise', 'Many businesses, priced with you.',       null, null, false, false, 4);

insert into billing.settings (trial_plan_id)
select id from billing.plans where name = 'Business';

-------------------------------------------------------------------------------------------------
-- Helpers
-------------------------------------------------------------------------------------------------

create function billing.actor_name() returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select p.name from public.profiles p where p.id = auth.uid()),
    (select u.email from auth.users u where u.id = auth.uid()),
    'System');
$$;

create function billing.log(p_owner uuid, p_action text, p_details jsonb default '{}') returns void
language sql security definer set search_path = ''
as $$
  insert into billing.events (owner_id, actor_id, actor_name, action, details)
  values (p_owner, auth.uid(), billing.actor_name(), p_action, coalesce(p_details, '{}'));
$$;

create function billing.queue_email(p_kind text, p_owner uuid, p_payload jsonb default '{}') returns void
language sql security definer set search_path = ''
as $$
  insert into billing.email_outbox (kind, owner_id, payload) values (p_kind, p_owner, coalesce(p_payload, '{}'));
$$;

-- What a period costs: the monthly price per month; 12 months is 12 x the monthly price less the
-- annual discount. Must match subscriptionAmount in src/lib/subscription.ts.
create function billing.amount_for(p_monthly numeric, p_months integer) returns numeric
language sql stable security definer set search_path = ''
as $$
  select case
    when p_monthly is null then null
    when p_months = 12 then round(p_monthly * 12 * (100 - (select s.annual_discount_percent from billing.settings s)) / 100, 2)
    else round(p_monthly * p_months, 2)
  end;
$$;

-- Where an owner stands right now.
--   none       no business approved yet (no trial)
--   trial      in the free trial (a payment may already be queued after it)
--   subscribed in a paid period
--   due        the trial or paid period has ended; grace period, still usable
--   read_only  grace period over: records can be viewed, nothing can be changed
create function billing.owner_status(p_owner uuid)
returns table (
  state text, plan_id uuid, max_businesses integer,
  trial_starts_at timestamptz, trial_ends_at timestamptz,
  paid_from timestamptz, paid_until timestamptz,
  next_plan_id uuid, next_plan_from timestamptz,
  ends_at timestamptz, grace_ends_at timestamptz, writable boolean
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  s billing.owner_subscriptions;
  cfg billing.settings;
  v_state text;
  v_plan uuid;
  v_ends timestamptz;
begin
  select * into cfg from billing.settings x where x.id;
  select * into s from billing.owner_subscriptions o where o.owner_id = p_owner;

  if s.owner_id is null or (s.trial_ends_at is null and s.paid_until is null) then
    v_state := 'none';
    v_plan := cfg.trial_plan_id;
  else
    v_ends := greatest(coalesce(s.trial_ends_at, '-infinity'::timestamptz), coalesce(s.paid_until, '-infinity'::timestamptz));
    if s.paid_until is not null then
      v_plan := case when s.next_plan_from is not null and s.next_plan_from <= now() then s.next_plan_id else s.plan_id end;
    end if;
    if now() < v_ends then
      if s.paid_from is not null and now() >= s.paid_from then
        v_state := 'subscribed';
      else
        v_state := 'trial';
        v_plan := cfg.trial_plan_id;
      end if;
    else
      v_state := case when now() < v_ends + make_interval(days => cfg.grace_days) then 'due' else 'read_only' end;
      v_plan := coalesce(v_plan, cfg.trial_plan_id);
    end if;
  end if;

  return query select
    v_state, v_plan, (select p.max_businesses from billing.plans p where p.id = v_plan),
    s.trial_starts_at, s.trial_ends_at, s.paid_from, s.paid_until, s.next_plan_id, s.next_plan_from,
    v_ends,
    case when v_ends is null then null else v_ends + make_interval(days => cfg.grace_days) end,
    v_state in ('trial', 'subscribed', 'due');
end;
$$;

-- Whether a business's records can be changed: its main owner's subscription is usable and the
-- business is within the plan's limit. Businesses that aren't active (pending, inactive,
-- archived) aren't restricted here; access rules already keep them out of the app.
-- The answer is kept for the rest of the transaction, since a sale writes many rows.
create function billing.business_writable(p_business uuid) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare
  cache_key text := 'billing.w_' || replace(p_business::text, '-', '');
  cached text := current_setting(cache_key, true);
  v_owner uuid;
  v_status text;
  st record;
  v_rank bigint;
  result boolean;
begin
  if cached in ('t', 'f') then
    return cached = 't';
  end if;

  select b.owner_id, b.status into v_owner, v_status from public.businesses b where b.id = p_business;
  if v_owner is null or v_status <> 'active' then
    return true;
  end if;

  select * into st from billing.owner_status(v_owner);
  if not st.writable then
    result := false;
  elsif st.max_businesses is null then
    result := true;
  else
    select r.rn into v_rank from (
      select b.id, row_number() over (order by b.plan_priority nulls last, b.created_at, b.id) as rn
      from public.businesses b
      where b.owner_id = v_owner and b.status = 'active'
    ) r
    where r.id = p_business;
    result := coalesce(v_rank, 1) <= st.max_businesses;
  end if;

  perform set_config(cache_key, case when result then 't' else 'f' end, true);
  return result;
end;
$$;

-- The owner whose subscription covers the signed-in person: themselves for an owner, the owner
-- who created them for staff.
create function billing.covering_owner() returns uuid
language sql stable security definer set search_path = ''
as $$
  select case when p.role = 'owner' then p.id else p.account_owner_id end
  from public.profiles p
  where p.id = auth.uid();
$$;

create function billing.require_owner() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.status = 'Active'
  ) then
    raise exception 'Only the account owner can manage the subscription.' using hint = 'forbidden';
  end if;
  return auth.uid();
end;
$$;

create function billing.require_admin() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only.' using hint = 'forbidden';
  end if;
end;
$$;

create function billing.plan_json(p billing.plans) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'description', p.description, 'monthly_price', p.monthly_price,
    'annual_price', billing.amount_for(p.monthly_price, 12), 'max_businesses', p.max_businesses,
    'highlights', to_jsonb(p.highlights), 'visible', p.visible, 'popular', p.popular, 'sort_order', p.sort_order,
    'is_trial_plan', p.id = (select s.trial_plan_id from billing.settings s));
$$;

create function billing.status_json(p_owner uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'state', st.state,
    'plan_id', st.plan_id,
    'plan_name', (select p.name from billing.plans p where p.id = st.plan_id),
    'max_businesses', st.max_businesses,
    'trial_starts_at', st.trial_starts_at,
    'trial_ends_at', st.trial_ends_at,
    'paid_from', st.paid_from,
    'paid_until', st.paid_until,
    'paid_plan_name', (select p.name from billing.plans p where p.id = (select o.plan_id from billing.owner_subscriptions o where o.owner_id = p_owner)),
    'next_plan_id', st.next_plan_id,
    'next_plan_name', (select p.name from billing.plans p where p.id = st.next_plan_id),
    'next_plan_from', st.next_plan_from,
    'ends_at', st.ends_at,
    'grace_ends_at', st.grace_ends_at,
    'writable', st.writable,
    'trial_days_override', (select o.trial_days_override from billing.owner_subscriptions o where o.owner_id = p_owner),
    'businesses_used', (select count(*) from public.businesses b where b.owner_id = p_owner and b.status in ('active', 'pending')),
    'pending_payment', exists (select 1 from billing.payments x where x.owner_id = p_owner and x.status = 'pending'))
  from billing.owner_status(p_owner) st;
$$;

create function billing.payment_json(x billing.payments) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select to_jsonb(x) - 'transaction_key' || jsonb_build_object(
    'owner_name', (select p.name from public.profiles p where p.id = x.owner_id),
    'owner_email', (select p.email from public.profiles p where p.id = x.owner_id));
$$;

-------------------------------------------------------------------------------------------------
-- Trial start, business limit, and read-only enforcement
-------------------------------------------------------------------------------------------------

create function billing.start_trial(p_owner uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_days integer;
  v_ends timestamptz;
begin
  insert into billing.owner_subscriptions (owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select coalesce(o.trial_days_override, (select s.default_trial_days from billing.settings s)) into v_days
  from billing.owner_subscriptions o where o.owner_id = p_owner;

  update billing.owner_subscriptions o
  set trial_starts_at = now(), trial_ends_at = now() + make_interval(days => v_days), updated_at = now()
  where o.owner_id = p_owner and o.trial_starts_at is null and o.paid_until is null
  returning o.trial_ends_at into v_ends;

  if v_ends is not null then
    perform billing.log(p_owner, 'trial.started', jsonb_build_object('days', v_days, 'trial_ends_at', v_ends));
    perform billing.queue_email('trial_started', p_owner, jsonb_build_object('days', v_days, 'trial_ends_at', v_ends));
  end if;
end;
$$;

-- The first approval of any of the owner's businesses starts their trial.
create function billing.on_business_activated() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    perform billing.start_trial(new.owner_id);
  end if;
  return null;
end;
$$;

create trigger billing_start_trial
after insert or update of status on public.businesses
for each row execute function billing.on_business_activated();

-- Owners can't add more businesses than their plan allows, or any while read-only.
create function billing.enforce_business_limit() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  st record;
  v_used bigint;
begin
  if public.is_platform_admin() then
    return new;
  end if;
  select * into st from billing.owner_status(new.owner_id);
  if st.state = 'read_only' then
    raise exception 'Your subscription has ended. Renew it to add a business.' using hint = 'subscription_read_only';
  end if;
  if st.max_businesses is not null then
    select count(*) into v_used from public.businesses b
    where b.owner_id = new.owner_id and b.status in ('active', 'pending');
    if v_used >= st.max_businesses then
      raise exception 'Your plan allows % %. Upgrade your plan to add another.',
        st.max_businesses, case when st.max_businesses = 1 then 'business' else 'businesses' end
        using hint = 'business_limit_reached';
    end if;
  end if;
  return new;
end;
$$;

create trigger billing_business_limit
before insert on public.businesses
for each row execute function billing.enforce_business_limit();

-- Refuses changes to a read-only business's records. tg_argv[0] names the business column.
create function billing.guard_business_write() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_business uuid := nullif(rec ->> tg_argv[0], '')::uuid;
begin
  if v_business is not null and not public.is_platform_admin() and not billing.business_writable(v_business) then
    raise exception 'This business is read-only until the subscription is renewed.' using hint = 'subscription_read_only';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('bank_deposits', 'business_id'), ('banks', 'business_id'), ('business_role_permissions', 'business_id'),
      ('credit_payments', 'business_id'), ('customers', 'business_id'), ('expense_categories', 'business_id'),
      ('expenses', 'business_id'), ('inventory', 'business_id'), ('inventory_categories', 'business_id'),
      ('purchase_items', 'business_id'), ('purchases', 'business_id'), ('receipts', 'business_id'),
      ('sale_items', 'business_id'), ('sales', 'business_id'), ('store_settings', 'business_id'),
      ('suppliers', 'business_id'), ('stock_transfers', 'source_business_id')
    ) as v(tbl, col)
  loop
    if to_regclass('public.' || t.tbl) is not null then
      execute format('drop trigger if exists billing_read_only on public.%I', t.tbl);
      execute format(
        'create trigger billing_read_only before insert or update or delete on public.%I for each row execute function billing.guard_business_write(%L)',
        t.tbl, t.col);
    end if;
  end loop;
end $$;

-- Confirms a payment: months go after any time still ahead (trial days left included). If a paid
-- period is still running and the plan is different, the new plan starts when that period ends.
create function billing.apply_payment(p_id uuid) returns billing.payments
language plpgsql security definer set search_path = ''
as $$
declare
  pay billing.payments;
  s billing.owner_subscriptions;
  v_starts timestamptz;
  v_ends timestamptz;
begin
  select * into pay from billing.payments x where x.id = p_id for update;
  insert into billing.owner_subscriptions (owner_id) values (pay.owner_id) on conflict (owner_id) do nothing;
  select * into s from billing.owner_subscriptions o where o.owner_id = pay.owner_id for update;

  -- A plan change whose start has passed becomes the plan.
  if s.next_plan_from is not null and s.next_plan_from <= now() then
    s.plan_id := s.next_plan_id;
    s.next_plan_id := null;
    s.next_plan_from := null;
  end if;

  if s.paid_until is not null and s.paid_until > now() then
    v_starts := s.paid_until;
    if pay.plan_id <> coalesce(s.next_plan_id, s.plan_id) then
      s.next_plan_id := pay.plan_id;
      s.next_plan_from := s.paid_until;
    end if;
    v_ends := s.paid_until + make_interval(months => pay.months);
  else
    v_starts := greatest(now(), coalesce(s.trial_ends_at, now()));
    v_ends := v_starts + make_interval(months => pay.months);
    s.plan_id := pay.plan_id;
    s.paid_from := v_starts;
    s.next_plan_id := null;
    s.next_plan_from := null;
  end if;

  update billing.owner_subscriptions o
  set plan_id = s.plan_id, paid_from = s.paid_from, paid_until = v_ends,
      next_plan_id = s.next_plan_id, next_plan_from = s.next_plan_from, updated_at = now()
  where o.owner_id = pay.owner_id;

  update billing.payments x
  set status = 'confirmed', decline_reason = null, reviewed_by = auth.uid(), reviewed_by_name = billing.actor_name(),
      reviewed_at = now(), period_start = v_starts, period_end = v_ends
  where x.id = p_id
  returning * into pay;

  perform billing.log(pay.owner_id, 'payment.confirmed', jsonb_build_object(
    'payment_id', pay.id, 'plan', pay.plan_name, 'months', pay.months, 'amount', pay.amount,
    'transaction_id', pay.transaction_id, 'paid_from', v_starts, 'paid_until', v_ends,
    'recorded_by_admin', pay.recorded_by_admin));
  perform billing.queue_email('payment_confirmed', pay.owner_id, jsonb_build_object(
    'plan', pay.plan_name, 'months', pay.months, 'amount', pay.amount, 'paid_from', v_starts, 'paid_until', v_ends));
  return pay;
end;
$$;

-------------------------------------------------------------------------------------------------
-- Public pricing (works signed out)
-------------------------------------------------------------------------------------------------

create function public.subscription_pricing() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'annual_discount_percent', s.annual_discount_percent,
    'default_trial_days', s.default_trial_days,
    'plans', coalesce((select jsonb_agg(billing.plan_json(p) order by p.sort_order, p.name)
                       from billing.plans p where p.visible), '[]'))
  from billing.settings s;
$$;

-------------------------------------------------------------------------------------------------
-- Everyone in the app: where the covering owner stands, for banners and read-only screens
-------------------------------------------------------------------------------------------------

-- p_business: the business open in the app (null on the business list). No money is shown.
create function public.subscription_notice(p_business uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_status jsonb;
  v_business_writable boolean;
begin
  if auth.uid() is null then
    return null;
  end if;
  if p_business is not null then
    if not public.can_access_business(p_business) then
      return null;
    end if;
    select b.owner_id into v_owner from public.businesses b where b.id = p_business;
  else
    v_owner := billing.covering_owner();
  end if;
  if v_owner is null then
    return null;
  end if;

  v_status := billing.status_json(v_owner);
  v_business_writable := case when p_business is null then null else billing.business_writable(p_business) end;
  return jsonb_build_object(
    'state', v_status -> 'state',
    'plan_name', v_status -> 'plan_name',
    'max_businesses', v_status -> 'max_businesses',
    'trial_ends_at', v_status -> 'trial_ends_at',
    'paid_until', v_status -> 'paid_until',
    'ends_at', v_status -> 'ends_at',
    'grace_ends_at', v_status -> 'grace_ends_at',
    'writable', v_status -> 'writable',
    'businesses_used', v_status -> 'businesses_used',
    'pending_payment', v_status -> 'pending_payment',
    'business_writable', v_business_writable,
    'read_only_reason', case
      when p_business is null or v_business_writable then null
      when (v_status ->> 'writable')::boolean then 'over_limit'
      else 'subscription_ended' end,
    'is_owner', v_owner = auth.uid());
end;
$$;

-------------------------------------------------------------------------------------------------
-- Owner: Subscription page
-------------------------------------------------------------------------------------------------

create function public.subscription_overview() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_owner uuid := billing.require_owner();
begin
  return jsonb_build_object(
    'status', billing.status_json(v_owner),
    'settings', (select jsonb_build_object(
        'payment_instructions', s.payment_instructions, 'annual_discount_percent', s.annual_discount_percent,
        'grace_days', s.grace_days) from billing.settings s),
    'plans', coalesce((select jsonb_agg(billing.plan_json(p) order by p.sort_order, p.name) from billing.plans p where p.visible), '[]'),
    'businesses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.business_name, 'status', b.status, 'plan_priority', b.plan_priority,
        'writable', billing.business_writable(b.id)) order by b.plan_priority nulls last, b.created_at, b.id)
      from public.businesses b where b.owner_id = v_owner and b.status in ('active', 'pending')), '[]'),
    'payments', coalesce((select jsonb_agg(billing.payment_json(x) order by x.submitted_at desc)
      from (select * from billing.payments y where y.owner_id = v_owner order by y.submitted_at desc limit 24) x), '[]'));
end;
$$;

create function public.subscription_submit_payment(
  p_plan_id uuid, p_months integer, p_amount numeric, p_method text, p_momo_network text,
  p_payer_name text, p_payer_phone text, p_transaction_id text, p_note text, p_proof_path text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := billing.require_owner();
  v_plan billing.plans;
  v_expected numeric;
  v_phone text := nullif(regexp_replace(coalesce(p_payer_phone, ''), '[\s-]', '', 'g'), '');
  v_txn text := btrim(coalesce(p_transaction_id, ''));
  v_proof text := nullif(btrim(coalesce(p_proof_path, '')), '');
  saved billing.payments;
begin
  if not exists (select 1 from billing.owner_subscriptions o
                 where o.owner_id = v_owner and (o.trial_starts_at is not null or o.paid_until is not null)) then
    raise exception 'You can subscribe once your first business has been approved.' using hint = 'not_approved';
  end if;
  select * into v_plan from billing.plans p where p.id = p_plan_id and p.visible;
  if not found then
    raise exception 'Choose one of the plans shown.' using hint = 'invalid_plan';
  end if;
  if p_months is null or p_months not in (1, 12) then
    raise exception 'Choose Monthly or Annual.' using hint = 'invalid_period';
  end if;
  v_expected := billing.amount_for(v_plan.monthly_price, p_months);
  if p_amount is null or p_amount <= 0 or p_amount > 100000000
     or (v_expected is not null and round(p_amount, 2) <> v_expected) then
    raise exception 'The amount doesn''t match the price of this plan. Refresh the page and try again.' using hint = 'amount_mismatch';
  end if;
  if p_method is null or p_method not in ('mobile_money', 'bank_transfer') then
    raise exception 'Choose Mobile Money or bank transfer.' using hint = 'invalid_method';
  end if;
  if p_method = 'mobile_money' then
    if p_momo_network is null or p_momo_network not in ('mtn', 'telecel', 'airteltigo') then
      raise exception 'Choose the Mobile Money network you paid from.' using hint = 'invalid_network';
    end if;
    if v_phone is null or v_phone !~ '^\+?[0-9]{9,15}$' then
      raise exception 'Enter the phone number you paid from.' using hint = 'invalid_phone';
    end if;
  elsif v_phone is not null and v_phone !~ '^\+?[0-9]{9,15}$' then
    raise exception 'Enter a valid phone number, or leave it empty.' using hint = 'invalid_phone';
  end if;
  if char_length(v_txn) not between 4 and 60 or v_txn !~ '^[A-Za-z0-9 ._/:#-]+$' then
    raise exception 'Enter the transaction ID exactly as it appears on your payment message.' using hint = 'invalid_transaction_id';
  end if;
  if char_length(btrim(coalesce(p_payer_name, ''))) > 100 or char_length(btrim(coalesce(p_note, ''))) > 500 then
    raise exception 'The name or note is too long.' using hint = 'invalid_payment';
  end if;
  -- A proof file must be in the owner's own folder.
  if v_proof is not null and (v_proof !~ '^[A-Za-z0-9._/-]+$' or v_proof not like v_owner::text || '/%' or v_proof like '%..%') then
    raise exception 'The proof file isn''t valid. Upload it again.' using hint = 'invalid_proof';
  end if;
  if exists (select 1 from billing.payments x where x.owner_id = v_owner and x.status = 'pending') then
    raise exception 'You already have a payment waiting to be confirmed.' using hint = 'payment_pending';
  end if;
  if exists (select 1 from billing.payments x
             where x.method = p_method and x.status in ('pending', 'confirmed')
               and x.transaction_key = upper(regexp_replace(v_txn, '[^A-Za-z0-9]', '', 'g'))) then
    raise exception 'This transaction ID has already been used.' using hint = 'transaction_id_used';
  end if;

  insert into billing.payments (owner_id, plan_id, plan_name, months, amount, expected_amount, method, momo_network,
    payer_name, payer_phone, transaction_id, note, proof_path, submitted_by, submitted_by_name)
  values (v_owner, v_plan.id, v_plan.name, p_months, round(p_amount, 2), v_expected, p_method,
    case when p_method = 'mobile_money' then p_momo_network end,
    btrim(coalesce(p_payer_name, '')), v_phone, v_txn, btrim(coalesce(p_note, '')), v_proof, auth.uid(), billing.actor_name())
  returning * into saved;

  perform billing.log(v_owner, 'payment.submitted', jsonb_build_object(
    'payment_id', saved.id, 'plan', saved.plan_name, 'months', saved.months, 'amount', saved.amount,
    'method', saved.method, 'transaction_id', saved.transaction_id));
  perform billing.queue_email('payment_submitted', v_owner, jsonb_build_object(
    'payment_id', saved.id, 'plan', saved.plan_name, 'months', saved.months, 'amount', saved.amount,
    'method', saved.method, 'momo_network', saved.momo_network, 'transaction_id', saved.transaction_id,
    'custom_price', v_expected is null));
  return billing.payment_json(saved);
exception
  when unique_violation then
    raise exception 'This transaction ID has already been used, or a payment is already waiting.' using hint = 'transaction_id_used';
end;
$$;

create function public.subscription_withdraw_payment(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := billing.require_owner();
begin
  update billing.payments x set status = 'withdrawn'
  where x.id = p_id and x.owner_id = v_owner and x.status = 'pending';
  if not found then
    raise exception 'This payment can no longer be withdrawn.' using hint = 'invalid_state';
  end if;
  perform billing.log(v_owner, 'payment.withdrawn', jsonb_build_object('payment_id', p_id));
end;
$$;

-- The owner's order of businesses to keep active, first = keep first. Businesses not listed go
-- after the listed ones.
create function public.subscription_set_business_priority(p_business_ids uuid[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := billing.require_owner();
begin
  if p_business_ids is null or cardinality(p_business_ids) > 1000 or exists (
    select 1 from unnest(p_business_ids) as u(bid)
    where not exists (select 1 from public.businesses b where b.id = u.bid and b.owner_id = v_owner)
  ) or cardinality(p_business_ids) <> (select count(distinct u.bid) from unnest(p_business_ids) as u(bid)) then
    raise exception 'Choose from your own businesses.' using hint = 'invalid_business';
  end if;
  update public.businesses b
  set plan_priority = (select u.i::integer from unnest(p_business_ids) with ordinality as u(bid, i) where u.bid = b.id)
  where b.owner_id = v_owner;
  perform billing.log(v_owner, 'businesses.priority_set', jsonb_build_object('business_ids', to_jsonb(p_business_ids)));
end;
$$;

-------------------------------------------------------------------------------------------------
-- Platform admins
-------------------------------------------------------------------------------------------------

create function public.admin_subscription_settings() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  return (select jsonb_build_object(
    'default_trial_days', s.default_trial_days, 'grace_days', s.grace_days,
    'annual_discount_percent', s.annual_discount_percent, 'payment_instructions', s.payment_instructions,
    'trial_plan_id', s.trial_plan_id, 'updated_at', s.updated_at) from billing.settings s);
end;
$$;

create function public.admin_update_subscription_settings(
  p_default_trial_days integer, p_grace_days integer, p_annual_discount_percent numeric,
  p_payment_instructions text, p_trial_plan_id uuid
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old billing.settings;
  changes jsonb := '{}';
begin
  perform billing.require_admin();
  if p_default_trial_days is null or p_default_trial_days not between 1 and 365 then
    raise exception 'The free trial must be between 1 and 365 days.' using hint = 'invalid_settings';
  end if;
  if p_grace_days is null or p_grace_days not between 0 and 60 then
    raise exception 'The grace period must be between 0 and 60 days.' using hint = 'invalid_settings';
  end if;
  if p_annual_discount_percent is null or p_annual_discount_percent not between 0 and 90
     or p_annual_discount_percent <> round(p_annual_discount_percent, 2) then
    raise exception 'The annual discount must be between 0 and 90%%, with at most 2 decimals.' using hint = 'invalid_settings';
  end if;
  if char_length(coalesce(p_payment_instructions, '')) > 2000 then
    raise exception 'The payment instructions are too long (2,000 characters at most).' using hint = 'invalid_settings';
  end if;
  if not exists (select 1 from billing.plans p where p.id = p_trial_plan_id) then
    raise exception 'Choose the plan free trials use.' using hint = 'invalid_settings';
  end if;

  select * into old from billing.settings s where s.id for update;
  if old.default_trial_days <> p_default_trial_days then
    changes := changes || jsonb_build_object('default_trial_days', jsonb_build_array(old.default_trial_days, p_default_trial_days)); end if;
  if old.grace_days <> p_grace_days then
    changes := changes || jsonb_build_object('grace_days', jsonb_build_array(old.grace_days, p_grace_days)); end if;
  if old.annual_discount_percent <> p_annual_discount_percent then
    changes := changes || jsonb_build_object('annual_discount_percent', jsonb_build_array(old.annual_discount_percent, p_annual_discount_percent)); end if;
  if old.payment_instructions <> btrim(coalesce(p_payment_instructions, '')) then
    changes := changes || jsonb_build_object('payment_instructions', 'changed'); end if;
  if old.trial_plan_id <> p_trial_plan_id then
    changes := changes || jsonb_build_object('trial_plan', jsonb_build_array(
      (select p.name from billing.plans p where p.id = old.trial_plan_id), (select p.name from billing.plans p where p.id = p_trial_plan_id))); end if;

  update billing.settings s
  set default_trial_days = p_default_trial_days, grace_days = p_grace_days,
      annual_discount_percent = trim_scale(p_annual_discount_percent),
      payment_instructions = btrim(coalesce(p_payment_instructions, '')), trial_plan_id = p_trial_plan_id,
      updated_at = now(), updated_by = auth.uid()
  where s.id;
  if changes <> '{}' then
    perform billing.log(null, 'settings.updated', changes);
  end if;
end;
$$;

create function public.admin_subscription_plans() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  return coalesce((select jsonb_agg(billing.plan_json(p) || jsonb_build_object(
      'subscribers', (select count(*) from billing.owner_subscriptions o
                      where o.paid_until > now() and coalesce(case when o.next_plan_from <= now() then o.next_plan_id end, o.plan_id) = p.id),
      'used', exists (select 1 from billing.payments x where x.plan_id = p.id)
              or exists (select 1 from billing.owner_subscriptions o where p.id in (o.plan_id, o.next_plan_id)))
    order by p.sort_order, p.name) from billing.plans p), '[]');
end;
$$;

-- p_id null creates a plan.
create function public.admin_save_subscription_plan(
  p_id uuid, p_name text, p_description text, p_monthly_price numeric, p_max_businesses integer,
  p_highlights text[], p_visible boolean, p_popular boolean, p_sort_order integer
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_highlights text[] := coalesce((select array_agg(btrim(h)) from unnest(coalesce(p_highlights, '{}')) h where btrim(h) <> ''), '{}');
  saved billing.plans;
  old billing.plans;
begin
  perform billing.require_admin();
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Give the plan a name (60 characters at most).' using hint = 'invalid_plan';
  end if;
  if char_length(coalesce(p_description, '')) > 300 then
    raise exception 'The description is too long (300 characters at most).' using hint = 'invalid_plan';
  end if;
  if p_monthly_price is not null and (p_monthly_price <= 0 or p_monthly_price > 1000000 or p_monthly_price <> round(p_monthly_price, 2)) then
    raise exception 'Enter a monthly price above 0 with at most 2 decimals, or leave it empty for a custom price.' using hint = 'invalid_plan';
  end if;
  if p_max_businesses is not null and p_max_businesses not between 1 and 1000 then
    raise exception 'The number of businesses must be between 1 and 1,000, or empty for no limit.' using hint = 'invalid_plan';
  end if;
  if cardinality(v_highlights) > 12 or exists (select 1 from unnest(v_highlights) h where char_length(h) > 120) then
    raise exception 'Use at most 12 extra lines of up to 120 characters.' using hint = 'invalid_plan';
  end if;
  if exists (select 1 from billing.plans p where lower(btrim(p.name)) = lower(btrim(p_name)) and p.id is distinct from p_id) then
    raise exception 'Another plan already has this name.' using hint = 'invalid_plan';
  end if;
  if coalesce(p_popular, false) then
    update billing.plans p set popular = false where p.popular and p.id is distinct from p_id;
  end if;

  if p_id is null then
    insert into billing.plans (name, description, monthly_price, max_businesses, highlights, visible, popular, sort_order)
    values (btrim(p_name), btrim(coalesce(p_description, '')), p_monthly_price, p_max_businesses, v_highlights,
      coalesce(p_visible, false), coalesce(p_popular, false), coalesce(p_sort_order, 0))
    returning * into saved;
    perform billing.log(null, 'plan.created', billing.plan_json(saved));
  else
    select * into old from billing.plans p where p.id = p_id for update;
    if not found then
      raise exception 'This plan no longer exists.' using hint = 'not_found';
    end if;
    update billing.plans p
    set name = btrim(p_name), description = btrim(coalesce(p_description, '')), monthly_price = p_monthly_price,
        max_businesses = p_max_businesses, highlights = v_highlights, visible = coalesce(p_visible, false),
        popular = coalesce(p_popular, false), sort_order = coalesce(p_sort_order, 0), updated_at = now()
    where p.id = p_id
    returning * into saved;
    perform billing.log(null, 'plan.updated', jsonb_build_object('before', billing.plan_json(old), 'after', billing.plan_json(saved)));
  end if;
  return billing.plan_json(saved);
end;
$$;

-- Only a plan nobody has used or paid for, and not the trial plan. Others can be hidden instead.
create function public.admin_delete_subscription_plan(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old billing.plans;
begin
  perform billing.require_admin();
  select * into old from billing.plans p where p.id = p_id for update;
  if not found then
    raise exception 'This plan no longer exists.' using hint = 'not_found';
  end if;
  if old.id = (select s.trial_plan_id from billing.settings s)
     or exists (select 1 from billing.payments x where x.plan_id = p_id)
     or exists (select 1 from billing.owner_subscriptions o where p_id in (o.plan_id, o.next_plan_id)) then
    raise exception 'This plan is in use. Hide it from the pricing page instead.' using hint = 'plan_in_use';
  end if;
  delete from billing.plans p where p.id = p_id;
  perform billing.log(null, 'plan.deleted', billing.plan_json(old));
end;
$$;

-- p_status: 'pending' (oldest first) or 'all' (newest first, latest 500).
create function public.admin_subscription_payments(p_status text default 'pending') returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  if p_status = 'pending' then
    return coalesce((select jsonb_agg(billing.payment_json(x) order by x.submitted_at)
      from billing.payments x where x.status = 'pending'), '[]');
  end if;
  return coalesce((select jsonb_agg(billing.payment_json(x) order by x.submitted_at desc)
    from (select * from billing.payments y order by y.submitted_at desc limit 500) x), '[]');
end;
$$;

create function public.admin_review_subscription_payment(p_id uuid, p_confirm boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  pay billing.payments;
begin
  perform billing.require_admin();
  select * into pay from billing.payments x where x.id = p_id for update;
  if not found then
    raise exception 'This payment no longer exists.' using hint = 'not_found';
  end if;
  if pay.status <> 'pending' then
    raise exception 'This payment has already been reviewed or withdrawn.' using hint = 'invalid_state';
  end if;
  if p_confirm then
    pay := billing.apply_payment(p_id);
  else
    if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
      raise exception 'Give a reason for declining (500 characters at most).' using hint = 'reason_required';
    end if;
    update billing.payments x
    set status = 'declined', decline_reason = btrim(p_reason), reviewed_by = auth.uid(),
        reviewed_by_name = billing.actor_name(), reviewed_at = now()
    where x.id = p_id
    returning * into pay;
    perform billing.log(pay.owner_id, 'payment.declined', jsonb_build_object(
      'payment_id', pay.id, 'transaction_id', pay.transaction_id, 'reason', pay.decline_reason));
    perform billing.queue_email('payment_declined', pay.owner_id, jsonb_build_object(
      'transaction_id', pay.transaction_id, 'reason', pay.decline_reason, 'amount', pay.amount, 'plan', pay.plan_name));
  end if;
  return billing.payment_json(pay);
end;
$$;

-- Money received with no details sent by the owner. Confirmed straight away.
create function public.admin_record_subscription_payment(
  p_owner uuid, p_plan_id uuid, p_months integer, p_amount numeric, p_method text, p_momo_network text,
  p_payer_phone text, p_transaction_id text, p_note text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan billing.plans;
  v_phone text := nullif(regexp_replace(coalesce(p_payer_phone, ''), '[\s-]', '', 'g'), '');
  v_txn text := btrim(coalesce(p_transaction_id, ''));
  saved billing.payments;
begin
  perform billing.require_admin();
  if not exists (select 1 from public.profiles p where p.id = p_owner and p.role = 'owner') then
    raise exception 'Choose an owner account.' using hint = 'invalid_owner';
  end if;
  select * into v_plan from billing.plans p where p.id = p_plan_id;
  if not found then
    raise exception 'Choose a plan.' using hint = 'invalid_plan';
  end if;
  if p_months is null or p_months not in (1, 12) then
    raise exception 'Choose Monthly or Annual.' using hint = 'invalid_period';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000 then
    raise exception 'Enter the amount received.' using hint = 'invalid_payment';
  end if;
  if p_method is null or p_method not in ('mobile_money', 'bank_transfer') then
    raise exception 'Choose Mobile Money or bank transfer.' using hint = 'invalid_method';
  end if;
  if p_method = 'mobile_money' and (p_momo_network is null or p_momo_network not in ('mtn', 'telecel', 'airteltigo')
      or v_phone is null or v_phone !~ '^\+?[0-9]{9,15}$') then
    raise exception 'For Mobile Money, choose the network and enter the phone number it came from.' using hint = 'invalid_payment';
  end if;
  if char_length(v_txn) not between 4 and 60 or v_txn !~ '^[A-Za-z0-9 ._/:#-]+$' then
    raise exception 'Enter the transaction ID or bank reference.' using hint = 'invalid_transaction_id';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    raise exception 'The note is too long (500 characters at most).' using hint = 'invalid_payment';
  end if;
  if exists (select 1 from billing.payments x where x.owner_id = p_owner and x.status = 'pending') then
    raise exception 'This owner has a payment waiting. Confirm or decline it first.' using hint = 'payment_pending';
  end if;
  if exists (select 1 from billing.payments x
             where x.method = p_method and x.status in ('pending', 'confirmed')
               and x.transaction_key = upper(regexp_replace(v_txn, '[^A-Za-z0-9]', '', 'g'))) then
    raise exception 'This transaction ID has already been used.' using hint = 'transaction_id_used';
  end if;

  insert into billing.payments (owner_id, plan_id, plan_name, months, amount, expected_amount, method, momo_network,
    payer_phone, transaction_id, note, recorded_by_admin, submitted_by, submitted_by_name)
  values (p_owner, v_plan.id, v_plan.name, p_months, round(p_amount, 2), billing.amount_for(v_plan.monthly_price, p_months),
    p_method, case when p_method = 'mobile_money' then p_momo_network end, v_phone, v_txn, btrim(coalesce(p_note, '')),
    true, auth.uid(), billing.actor_name())
  returning * into saved;
  saved := billing.apply_payment(saved.id);
  return billing.payment_json(saved);
end;
$$;

-- All owners with where they stand, for the admin console.
create function public.admin_owner_subscriptions() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'owner_id', p.id, 'name', p.name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
      || billing.status_json(p.id)
    order by p.created_at desc)
    from public.profiles p where p.role = 'owner'), '[]');
end;
$$;

create function public.admin_owner_subscription(p_owner uuid) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  if not exists (select 1 from public.profiles p where p.id = p_owner and p.role = 'owner') then
    raise exception 'This owner no longer exists.' using hint = 'not_found';
  end if;
  return jsonb_build_object(
    'owner', (select jsonb_build_object('id', p.id, 'name', p.name, 'email', p.email, 'phone', p.phone, 'status', p.status)
              from public.profiles p where p.id = p_owner),
    'status', billing.status_json(p_owner),
    'default_trial_days', (select s.default_trial_days from billing.settings s),
    'businesses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.business_name, 'status', b.status, 'plan_priority', b.plan_priority,
        'writable', billing.business_writable(b.id)) order by b.plan_priority nulls last, b.created_at, b.id)
      from public.businesses b where b.owner_id = p_owner and b.status <> 'archived'), '[]'),
    'payments', coalesce((select jsonb_agg(billing.payment_json(x) order by x.submitted_at desc)
      from billing.payments x where x.owner_id = p_owner), '[]'),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc)
      from (select * from billing.events y where y.owner_id = p_owner order by y.created_at desc limit 200) e), '[]'));
end;
$$;

-- Changes one owner's free trial. A reason is required.
--   length    before the trial: use p_days instead of the default; during it: p_days from its start
--   add_days  add p_days (a trial that has ended is extended from today)
--   end_date  during or after the trial: end it at p_end_date (must be in the future)
-- Not possible once the owner has paid.
create function public.admin_set_owner_trial(
  p_owner uuid, p_mode text, p_days integer default null, p_end_date timestamptz default null, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s billing.owner_subscriptions;
  v_default integer := (select x.default_trial_days from billing.settings x);
  v_new_end timestamptz;
begin
  perform billing.require_admin();
  if not exists (select 1 from public.profiles p where p.id = p_owner and p.role = 'owner') then
    raise exception 'This owner no longer exists.' using hint = 'not_found';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'Give a reason (500 characters at most).' using hint = 'reason_required';
  end if;
  if p_mode not in ('length', 'add_days', 'end_date') then
    raise exception 'Unknown trial change.' using hint = 'invalid_mode';
  end if;
  if p_mode in ('length', 'add_days') and (p_days is null or p_days not between 1 and 365) then
    raise exception 'Enter between 1 and 365 days.' using hint = 'invalid_days';
  end if;

  insert into billing.owner_subscriptions (owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select * into s from billing.owner_subscriptions o where o.owner_id = p_owner for update;
  if s.paid_until is not null then
    raise exception 'This owner has already paid, so the trial can''t be changed. Record a payment instead.' using hint = 'already_subscribed';
  end if;

  if s.trial_starts_at is null then
    if p_mode = 'end_date' then
      raise exception 'The trial hasn''t started yet. Set its length instead.' using hint = 'trial_not_started';
    end if;
    update billing.owner_subscriptions o
    set trial_days_override = case when p_mode = 'length' then p_days else least(365, coalesce(o.trial_days_override, v_default) + p_days) end,
        updated_at = now()
    where o.owner_id = p_owner;
  else
    v_new_end := case p_mode
      when 'length' then s.trial_starts_at + make_interval(days => p_days)
      when 'add_days' then greatest(s.trial_ends_at, now()) + make_interval(days => p_days)
      else p_end_date end;
    if v_new_end is null or (p_mode = 'end_date' and v_new_end <= now()) then
      raise exception 'Choose an end date in the future.' using hint = 'invalid_date';
    end if;
    if v_new_end > now() + interval '2 years' then
      raise exception 'A trial can''t run for more than 2 years from today.' using hint = 'invalid_date';
    end if;
    update billing.owner_subscriptions o set trial_ends_at = v_new_end, updated_at = now() where o.owner_id = p_owner;
  end if;

  perform billing.log(p_owner, 'trial.changed', jsonb_build_object(
    'mode', p_mode, 'days', p_days, 'end_date', p_end_date, 'reason', btrim(p_reason),
    'previous_trial_ends_at', s.trial_ends_at, 'trial_ends_at', v_new_end,
    'previous_override', s.trial_days_override));
  if v_new_end is not null and v_new_end is distinct from s.trial_ends_at then
    perform billing.queue_email('trial_changed', p_owner, jsonb_build_object('trial_ends_at', v_new_end));
  end if;
  return billing.status_json(p_owner);
end;
$$;

-- Platform-wide changes (settings and plans), newest first.
create function public.admin_subscription_events(p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object(
      'owner_name', (select p.name from public.profiles p where p.id = e.owner_id)) order by e.created_at desc)
    from (select * from billing.events y order by y.created_at desc limit least(greatest(coalesce(p_limit, 200), 1), 1000)) e), '[]');
end;
$$;

-------------------------------------------------------------------------------------------------
-- Owners already using GeoStella: the general trial from today
-------------------------------------------------------------------------------------------------

insert into billing.owner_subscriptions (owner_id, trial_starts_at, trial_ends_at)
select p.id, now(), now() + make_interval(days => (select s.default_trial_days from billing.settings s))
from public.profiles p
where p.role = 'owner'
  and exists (select 1 from public.businesses b where b.owner_id = p.id and b.status = 'active')
on conflict (owner_id) do nothing;

insert into billing.events (owner_id, actor_name, action, details)
select o.owner_id, 'System', 'trial.started', jsonb_build_object('launch', true, 'trial_ends_at', o.trial_ends_at)
from billing.owner_subscriptions o;

-------------------------------------------------------------------------------------------------
-- Access
-------------------------------------------------------------------------------------------------

revoke all on all tables in schema billing from public, anon, authenticated;
revoke all on all functions in schema billing from public, anon, authenticated;

revoke all on function
  public.subscription_pricing(), public.subscription_notice(uuid), public.subscription_overview(),
  public.subscription_submit_payment(uuid, integer, numeric, text, text, text, text, text, text, text),
  public.subscription_withdraw_payment(uuid), public.subscription_set_business_priority(uuid[]),
  public.admin_subscription_settings(), public.admin_update_subscription_settings(integer, integer, numeric, text, uuid),
  public.admin_subscription_plans(),
  public.admin_save_subscription_plan(uuid, text, text, numeric, integer, text[], boolean, boolean, integer),
  public.admin_delete_subscription_plan(uuid), public.admin_subscription_payments(text),
  public.admin_review_subscription_payment(uuid, boolean, text),
  public.admin_record_subscription_payment(uuid, uuid, integer, numeric, text, text, text, text, text),
  public.admin_owner_subscriptions(), public.admin_owner_subscription(uuid),
  public.admin_set_owner_trial(uuid, text, integer, timestamptz, text), public.admin_subscription_events(integer)
from public, anon;

grant execute on function public.subscription_pricing() to anon, authenticated;
grant execute on function
  public.subscription_notice(uuid), public.subscription_overview(),
  public.subscription_submit_payment(uuid, integer, numeric, text, text, text, text, text, text, text),
  public.subscription_withdraw_payment(uuid), public.subscription_set_business_priority(uuid[]),
  public.admin_subscription_settings(), public.admin_update_subscription_settings(integer, integer, numeric, text, uuid),
  public.admin_subscription_plans(),
  public.admin_save_subscription_plan(uuid, text, text, numeric, integer, text[], boolean, boolean, integer),
  public.admin_delete_subscription_plan(uuid), public.admin_subscription_payments(text),
  public.admin_review_subscription_payment(uuid, boolean, text),
  public.admin_record_subscription_payment(uuid, uuid, integer, numeric, text, text, text, text, text),
  public.admin_owner_subscriptions(), public.admin_owner_subscription(uuid),
  public.admin_set_owner_trial(uuid, text, integer, timestamptz, text), public.admin_subscription_events(integer)
to authenticated;

-- The API server (gs_admin) sends the queued emails and reminders.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'gs_admin') then
    grant usage on schema billing to gs_admin;
    grant select on all tables in schema billing to gs_admin;
    grant update (sent_at, attempts, last_error) on billing.email_outbox to gs_admin;
    grant insert on billing.reminders_sent to gs_admin;
    grant execute on function billing.owner_status(uuid) to gs_admin;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
