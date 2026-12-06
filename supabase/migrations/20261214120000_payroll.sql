-- Payroll: employees (with or without a login), pay runs (draft → approved → paid), payslip data,
-- salary advances and loans, and optional Ghana SSNIT and PAYE.
--
--   * Access: the owner, and managers the owner gives the "payroll" permission. Attendants
--     (cashiers) can never use payroll, even if the permission is granted to them by mistake.
--   * Managers with access can do everything except change an employee's usual pay after the
--     employee is added, and change payroll settings. Those stay with the owner.
--   * Runs, advances and repayments are created only through the functions at the bottom, so a
--     run and its lines, or a payment and its Salaries expense, are always saved together.
--   * Each run line keeps its own copy of every amount, so later pay or setting changes never
--     alter past runs or payslips. Approved runs are locked; paid and cancelled runs are final.
--
-- Spec: specs/001-payroll/ (data-model.md and contracts/database.md describe this file).

begin;

-- ---------------------------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------------------------

create or replace function public.can_use_payroll(p_business uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.business_role_for(p_business) in ('owner', 'manager'), false)
     and coalesce(public.has_business_permission('payroll', p_business), false)
$$;

create or replace function public.is_payroll_owner(p_business uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.business_role_for(p_business) = 'owner', false)
     and coalesce(public.can_access_business(p_business), false)
$$;

-- Set (transaction-locally) by the payroll functions so the guards below let them change
-- statuses, payments and totals that people cannot change directly.
create or replace function public.payroll_internal()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('payroll.internal', true), '') = 'on'
$$;

revoke all on function public.can_use_payroll(uuid) from public;
revoke all on function public.is_payroll_owner(uuid) from public;
grant execute on function public.can_use_payroll(uuid) to authenticated;
grant execute on function public.is_payroll_owner(uuid) to authenticated;

-- Shared: business and created_at never change; updated_at is refreshed.
create or replace function public.payroll_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.business_id := old.business_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Validates a list of { name, amount, ... } items and returns their total.
create or replace function public.payroll_sum_items(p_items jsonb)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  item jsonb;
  total numeric := 0;
  amt numeric;
begin
  if p_items is null then
    return 0;
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'Pay items are not valid. Please try again.';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) <> 'object' or btrim(coalesce(item ->> 'name', '')) = '' then
      raise exception 'Every allowance and deduction needs a name.';
    end if;
    if jsonb_typeof(item -> 'amount') <> 'number' then
      raise exception 'Enter an amount for "%".', left(item ->> 'name', 60);
    end if;
    amt := (item ->> 'amount')::numeric;
    if amt < 0 then
      raise exception 'The amount for "%" can''t be negative.', left(item ->> 'name', 60);
    end if;
    total := total + round(amt, 2);
  end loop;
  return total;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table if not exists public.payroll_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  pay_cycle text not null default 'monthly' check (pay_cycle in ('monthly', 'weekly')),
  payday integer not null default 28,
  ssnit_enabled boolean not null default false,
  ssnit_employee_rate numeric(5,2) not null default 5.50 check (ssnit_employee_rate between 0 and 100),
  ssnit_employer_rate numeric(5,2) not null default 13.00 check (ssnit_employer_rate between 0 and 100),
  ssnit_monthly_cap numeric(12,2) not null default 69000.00 check (ssnit_monthly_cap >= 0),
  paye_enabled boolean not null default false,
  -- Monthly resident bands, Ghana Revenue Authority, effective 1 September 2026.
  paye_bands jsonb not null default '[
    {"width": 588, "rate": 0},
    {"width": 80, "rate": 5},
    {"width": 100, "rate": 10},
    {"width": 2900, "rate": 17.5},
    {"width": 16000, "rate": 25},
    {"width": 30332, "rate": 30},
    {"width": null, "rate": 35}
  ]'::jsonb check (jsonb_typeof(paye_bands) = 'array'),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_settings_payday check (
    (pay_cycle = 'monthly' and payday between 1 and 31)
    or (pay_cycle = 'weekly' and payday between 1 and 7)
  )
);

create table if not exists public.payroll_employees (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  full_name text not null,
  phone text not null default '',
  job_title text not null default '',
  start_date date,
  active boolean not null default true,
  pay_type text not null default 'monthly' check (pay_type in ('monthly', 'daily', 'weekly')),
  pay_amount numeric(12,2) not null default 0 check (pay_amount >= 0),
  payment_method text not null default 'Cash'
    check (payment_method in ('Cash', 'MoMo', 'Cheque', 'Bank Transfer')),
  momo_number text not null default '',
  bank_name text not null default '',
  bank_account_name text not null default '',
  bank_account_number text not null default '',
  ssnit_number text not null default '',
  ghana_card_number text not null default '',
  ssnit_covered boolean not null default true,
  paye_covered boolean not null default true,
  linked_user_id uuid references public.profiles(id) on delete set null,
  notes text not null default '',
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_employees_named check (btrim(full_name) <> '')
);

create unique index if not exists payroll_employees_linked_user_key
  on public.payroll_employees (business_id, linked_user_id) where linked_user_id is not null;
create index if not exists payroll_employees_business_idx
  on public.payroll_employees (business_id, active, full_name);

create table if not exists public.payroll_employee_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  employee_id uuid not null references public.payroll_employees(id) on delete cascade,
  kind text not null check (kind in ('allowance', 'deduction')),
  name text not null check (btrim(name) <> ''),
  amount numeric(12,2) not null check (amount > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payroll_employee_items_employee_idx on public.payroll_employee_items (employee_id);
create index if not exists payroll_employee_items_business_idx on public.payroll_employee_items (business_id);

create table if not exists public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  label text not null check (btrim(label) <> ''),
  cycle text not null default 'monthly' check (cycle in ('monthly', 'weekly')),
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'paid', 'cancelled')),
  statutory_snapshot jsonb not null default '{}'::jsonb,
  total_gross numeric(12,2) not null default 0,
  total_deductions numeric(12,2) not null default 0,
  total_net numeric(12,2) not null default 0,
  total_employer_cost numeric(12,2) not null default 0,
  employee_count integer not null default 0,
  notes text not null default '',
  created_by uuid,
  created_by_name text not null default '',
  approved_by uuid,
  approved_by_name text not null default '',
  approved_at timestamptz,
  paid_at timestamptz,
  paid_by_name text not null default '',
  cancelled_by_name text not null default '',
  cancelled_at timestamptz,
  cancel_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_runs_period check (period_end >= period_start)
);

create index if not exists payroll_runs_business_idx on public.payroll_runs (business_id, period_start desc);

create table if not exists public.payroll_run_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  run_id uuid not null references public.payroll_runs(id) on delete cascade,
  employee_id uuid not null references public.payroll_employees(id) on delete restrict,
  employee_name text not null default '',
  job_title text not null default '',
  pay_type text not null default 'monthly' check (pay_type in ('monthly', 'daily', 'weekly')),
  rate numeric(12,2) not null default 0 check (rate >= 0),
  units numeric(6,2) not null default 1 check (units >= 0),
  base_pay numeric(12,2) not null default 0 check (base_pay >= 0),
  -- [{ "name": "Transport", "amount": 100, "kind": "recurring" | "bonus" | "overtime" | "one_off" }]
  earnings jsonb not null default '[]'::jsonb,
  total_earnings numeric(12,2) not null default 0 check (total_earnings >= 0),
  gross_pay numeric(12,2) not null default 0 check (gross_pay >= 0),
  -- [{ "name": "SSNIT", "amount": 165, "kind": "statutory", "code": "ssnit" },
  --  { "name": "Advance", "amount": 100, "kind": "advance", "advanceId": "<uuid>" }, ...]
  deductions jsonb not null default '[]'::jsonb,
  ssnit_employee numeric(12,2) not null default 0 check (ssnit_employee >= 0),
  paye numeric(12,2) not null default 0 check (paye >= 0),
  total_deductions numeric(12,2) not null default 0 check (total_deductions >= 0),
  net_pay numeric(12,2) not null default 0 check (net_pay >= 0),
  ssnit_employer numeric(12,2) not null default 0 check (ssnit_employer >= 0),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid')),
  payment_method text not null default 'Cash'
    check (payment_method in ('Cash', 'MoMo', 'Cheque', 'Bank Transfer')),
  paid_on date,
  expense_id uuid references public.expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_run_lines_once unique (run_id, employee_id),
  constraint payroll_run_lines_gross check (gross_pay = base_pay + total_earnings),
  constraint payroll_run_lines_net check (net_pay = gross_pay - total_deductions)
);

create index if not exists payroll_run_lines_run_idx on public.payroll_run_lines (run_id);
create index if not exists payroll_run_lines_employee_idx on public.payroll_run_lines (business_id, employee_id);

create table if not exists public.payroll_advances (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  employee_id uuid not null references public.payroll_employees(id) on delete restrict,
  kind text not null default 'advance' check (kind in ('advance', 'loan')),
  amount numeric(12,2) not null check (amount > 0),
  given_on date not null default current_date,
  plan text not null default 'next_run' check (plan in ('next_run', 'per_run')),
  instalment numeric(12,2) check (instalment is null or instalment > 0),
  repaid numeric(12,2) not null default 0 check (repaid >= 0),
  status text not null default 'open' check (status in ('open', 'repaid')),
  expense_id uuid references public.expenses(id) on delete set null,
  note text not null default '',
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_advances_instalment check (plan <> 'per_run' or instalment is not null),
  constraint payroll_advances_not_over check (repaid <= amount)
);

create index if not exists payroll_advances_employee_idx on public.payroll_advances (business_id, employee_id, status);

-- One row per advance repaid through a paid run line.
create table if not exists public.payroll_advance_repayments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  advance_id uuid not null references public.payroll_advances(id) on delete cascade,
  line_id uuid not null references public.payroll_run_lines(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_advance_repayments_once unique (advance_id, line_id)
);

create index if not exists payroll_advance_repayments_advance_idx on public.payroll_advance_repayments (advance_id);

-- Links from the Salaries expenses back to payroll.
alter table public.expenses
  add column if not exists payroll_run_id uuid references public.payroll_runs(id) on delete set null,
  add column if not exists payroll_advance_id uuid references public.payroll_advances(id) on delete set null;

-- ---------------------------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------------------------

create or replace function public.payroll_employees_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.full_name := btrim(coalesce(new.full_name, ''));
  if new.full_name = '' then
    raise exception 'Enter the employee''s name.';
  end if;

  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_by_name := coalesce((select p.name from public.profiles p where p.id = auth.uid()), '');
  else
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    if (new.pay_type, new.pay_amount) is distinct from (old.pay_type, old.pay_amount)
       and not public.payroll_internal()
       and not public.is_payroll_owner(old.business_id) then
      raise exception 'Only the owner can change an employee''s pay.';
    end if;
  end if;

  if new.linked_user_id is not null
     and (tg_op = 'INSERT' or new.linked_user_id is distinct from old.linked_user_id)
     and not exists (
       select 1 from public.business_users bu
       where bu.business_id = new.business_id and bu.user_id = new.linked_user_id
     )
     and not exists (
       select 1 from public.businesses b
       where b.id = new.business_id and b.owner_id = new.linked_user_id
     ) then
    raise exception 'That login is not a member of this business.';
  end if;
  return new;
end;
$$;

create or replace function public.payroll_employee_items_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.employee_id := old.employee_id;
  end if;
  if not exists (
    select 1 from public.payroll_employees e
    where e.id = new.employee_id and e.business_id = new.business_id
  ) then
    raise exception 'That employee could not be found in this business.';
  end if;
  new.name := btrim(new.name);
  return new;
end;
$$;

create or replace function public.payroll_runs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not public.payroll_internal() then
      raise exception 'Start pay runs from the Payroll page.';
    end if;
    new.status := 'draft';
    new.created_by := auth.uid();
    new.created_by_name := coalesce((select p.name from public.profiles p where p.id = auth.uid()), '');
    return new;
  end if;

  if old.status in ('paid', 'cancelled') and not public.payroll_internal() then
    raise exception 'This pay run is closed and can''t be changed.';
  end if;

  if not public.payroll_internal() then
    -- People may only edit the label and notes; everything else changes through the functions.
    if new.status is distinct from old.status then
      raise exception 'Use Approve, Send back or Cancel to change a pay run''s status.';
    end if;
    new.cycle := old.cycle;
    new.period_start := old.period_start;
    new.period_end := old.period_end;
    new.statutory_snapshot := old.statutory_snapshot;
    new.total_gross := old.total_gross;
    new.total_deductions := old.total_deductions;
    new.total_net := old.total_net;
    new.total_employer_cost := old.total_employer_cost;
    new.employee_count := old.employee_count;
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    new.approved_by := old.approved_by;
    new.approved_by_name := old.approved_by_name;
    new.approved_at := old.approved_at;
    new.paid_at := old.paid_at;
    new.paid_by_name := old.paid_by_name;
    new.cancelled_by_name := old.cancelled_by_name;
    new.cancelled_at := old.cancelled_at;
    new.cancel_reason := old.cancel_reason;
  end if;
  new.label := btrim(new.label);
  return new;
end;
$$;

create or replace function public.payroll_run_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.payroll_runs%rowtype;
  e public.payroll_employees%rowtype;
  clash record;
  internal boolean := public.payroll_internal();
begin
  select * into r from public.payroll_runs where id = case when tg_op = 'DELETE' then old.run_id else new.run_id end;
  if not found then
    raise exception 'That pay run could not be found.';
  end if;

  if tg_op = 'DELETE' then
    if r.status <> 'draft' then
      raise exception 'This pay run has been approved. Send it back to draft to change it.';
    end if;
    return old;
  end if;

  if new.business_id is distinct from r.business_id then
    raise exception 'That pay run could not be found in this business.';
  end if;

  if tg_op = 'INSERT' then
    if r.status <> 'draft' then
      raise exception 'This pay run has been approved. Send it back to draft to change it.';
    end if;
    select * into e from public.payroll_employees where id = new.employee_id and business_id = r.business_id;
    if not found then
      raise exception 'That employee could not be found in this business.';
    end if;
    -- The usual pay is always taken from the employee record, never from the browser.
    new.employee_name := e.full_name;
    new.job_title := e.job_title;
    new.pay_type := e.pay_type;
    new.rate := e.pay_amount;
    if e.pay_type = 'monthly' and new.units is null then
      new.units := 1;
    end if;
    new.payment_status := 'unpaid';
    new.paid_on := null;
    new.expense_id := null;

    select r2.label into clash
    from public.payroll_run_lines l2
    join public.payroll_runs r2 on r2.id = l2.run_id
    where l2.employee_id = new.employee_id
      and r2.id <> r.id
      and r2.status <> 'cancelled'
      and daterange(r2.period_start, r2.period_end, '[]') && daterange(r.period_start, r.period_end, '[]')
    limit 1;
    if found then
      raise exception '% is already in the pay run "%" for an overlapping period.', e.full_name, clash.label;
    end if;
  else
    new.run_id := old.run_id;
    new.employee_id := old.employee_id;
    new.employee_name := old.employee_name;
    new.job_title := old.job_title;
    new.pay_type := old.pay_type;
    new.created_at := old.created_at;
    if not internal then
      -- Payment details change only when the run is paid through payroll_pay_lines.
      new.payment_status := old.payment_status;
      new.paid_on := old.paid_on;
      new.expense_id := old.expense_id;
      if old.payment_status = 'paid' then
        raise exception 'This person has already been paid in this run.';
      end if;
      if new.rate is distinct from old.rate and not public.is_payroll_owner(r.business_id) then
        raise exception 'Only the owner can change an employee''s pay.';
      end if;
      if r.status <> 'draft' and (
        new.rate, new.units, new.earnings, new.deductions, new.ssnit_employer
      ) is distinct from (
        old.rate, old.units, old.earnings, old.deductions, old.ssnit_employer
      ) then
        raise exception 'This pay run has been approved. Send it back to draft to change it.';
      end if;
      if r.status not in ('draft', 'approved') then
        raise exception 'This pay run is closed and can''t be changed.';
      end if;
    end if;
  end if;

  -- Work out the totals here so they always add up.
  new.base_pay := round(new.rate * new.units, 2);
  new.total_earnings := public.payroll_sum_items(new.earnings);
  new.gross_pay := new.base_pay + new.total_earnings;
  new.total_deductions := public.payroll_sum_items(new.deductions);
  new.ssnit_employee := coalesce((
    select sum(round((d ->> 'amount')::numeric, 2)) from jsonb_array_elements(new.deductions) d where d ->> 'code' = 'ssnit'
  ), 0);
  new.paye := coalesce((
    select sum(round((d ->> 'amount')::numeric, 2)) from jsonb_array_elements(new.deductions) d where d ->> 'code' = 'paye'
  ), 0);
  new.net_pay := new.gross_pay - new.total_deductions;
  new.ssnit_employer := round(coalesce(new.ssnit_employer, 0), 2);
  if new.net_pay < 0 then
    raise exception 'Deductions for % are more than their pay. Reduce them and try again.', new.employee_name;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Keeps the run's totals in step with its lines (skipped while a run is being created in bulk).
create or replace function public.payroll_refresh_run_totals(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous text := coalesce(current_setting('payroll.internal', true), '');
begin
  perform set_config('payroll.internal', 'on', true);
  update public.payroll_runs r set
    total_gross = coalesce(t.gross, 0),
    total_deductions = coalesce(t.deductions, 0),
    total_net = coalesce(t.net, 0),
    total_employer_cost = coalesce(t.employer, 0),
    employee_count = coalesce(t.people, 0)
  from (
    select sum(gross_pay) as gross, sum(total_deductions) as deductions, sum(net_pay) as net,
           sum(ssnit_employer) as employer, count(*) as people
    from public.payroll_run_lines where run_id = p_run
  ) t
  where r.id = p_run
    and (r.total_gross, r.total_deductions, r.total_net, r.total_employer_cost, r.employee_count)
        is distinct from (coalesce(t.gross, 0), coalesce(t.deductions, 0), coalesce(t.net, 0), coalesce(t.employer, 0), coalesce(t.people, 0)::integer);
  perform set_config('payroll.internal', previous, true);
end;
$$;

revoke all on function public.payroll_refresh_run_totals(uuid) from public;

create or replace function public.payroll_run_lines_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('payroll.bulk', true), '') = 'on' then
    return null;
  end if;
  perform public.payroll_refresh_run_totals(case when tg_op = 'DELETE' then old.run_id else new.run_id end);
  return null;
end;
$$;

create or replace function public.payroll_advances_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not public.payroll_internal() then
      raise exception 'Record advances from the Payroll page.';
    end if;
    return new;
  end if;
  new.employee_id := old.employee_id;
  if not public.payroll_internal() then
    if old.status <> 'open' then
      raise exception 'This advance has been fully repaid and can''t be changed.';
    end if;
    -- Only the note and the repayment plan can be changed by people.
    new.kind := old.kind;
    new.amount := old.amount;
    new.given_on := old.given_on;
    new.repaid := old.repaid;
    new.status := old.status;
    new.expense_id := old.expense_id;
    new.created_by_name := old.created_by_name;
  end if;
  if new.plan = 'next_run' then
    new.instalment := null;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'payroll_settings', 'payroll_employees', 'payroll_employee_items', 'payroll_runs',
    'payroll_run_lines', 'payroll_advances', 'payroll_advance_repayments'
  ] loop
    execute format('drop trigger if exists payroll_stamp on public.%I', t);
    execute format('create trigger payroll_stamp before insert or update on public.%I for each row execute function public.payroll_stamp()', t);
    execute format('drop trigger if exists billing_read_only on public.%I', t);
    execute format('create trigger billing_read_only before insert or update or delete on public.%I for each row execute function billing.guard_business_write(''business_id'')', t);
    execute format('drop trigger if exists gs_notify_change on public.%I', t);
    execute format('create trigger gs_notify_change after insert or update or delete on public.%I for each row execute function public.gs_notify_change(%L)', t, case when t = 'payroll_settings' then 'business_id' else 'id' end);
    execute format('drop trigger if exists rate_limit_%s_write on public.%I', t, t);
    execute format('create trigger rate_limit_%s_write before insert or update or delete on public.%I for each row execute function public.rate_limit_business_write()', t, t);
  end loop;
end;
$$;

drop trigger if exists payroll_employees_guard on public.payroll_employees;
create trigger payroll_employees_guard before insert or update on public.payroll_employees
  for each row execute function public.payroll_employees_guard();

drop trigger if exists payroll_employee_items_guard on public.payroll_employee_items;
create trigger payroll_employee_items_guard before insert or update on public.payroll_employee_items
  for each row execute function public.payroll_employee_items_guard();

drop trigger if exists payroll_runs_guard on public.payroll_runs;
create trigger payroll_runs_guard before insert or update on public.payroll_runs
  for each row execute function public.payroll_runs_guard();

drop trigger if exists payroll_run_lines_guard on public.payroll_run_lines;
create trigger payroll_run_lines_guard before insert or update or delete on public.payroll_run_lines
  for each row execute function public.payroll_run_lines_guard();

drop trigger if exists payroll_run_lines_totals on public.payroll_run_lines;
create trigger payroll_run_lines_totals after insert or update or delete on public.payroll_run_lines
  for each row execute function public.payroll_run_lines_totals();

drop trigger if exists payroll_advances_guard on public.payroll_advances;
create trigger payroll_advances_guard before insert or update on public.payroll_advances
  for each row execute function public.payroll_advances_guard();

-- Creating a run writes one line per employee at once.
create or replace function public.rate_limit_business_write()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  row_business_id uuid;
  action text := tg_table_name || ':' || lower(tg_op);
  max_requests integer := 60;
  window_seconds integer := 60;
begin
  case tg_table_name
    when 'businesses' then
      row_business_id := case when tg_op = 'DELETE' then old.id else new.id end;
      max_requests := 20;
      window_seconds := 300;
    when 'business_users' then
      row_business_id := case when tg_op = 'DELETE' then old.business_id else new.business_id end;
      max_requests := 60;
    when 'sales' then max_requests := case when tg_op = 'INSERT' then 40 else 80 end;
    when 'sale_items' then max_requests := 600;
    when 'receipts' then max_requests := 120;
    when 'credit_payments' then max_requests := 30;
    when 'stock_transfers' then max_requests := 30;
    when 'inventory' then max_requests := 120;
    when 'inventory_categories' then max_requests := 60;
    when 'expense_categories' then max_requests := 60;
    when 'expenses' then max_requests := 60;
    when 'bank_deposits' then max_requests := 60;
    when 'banks' then max_requests := 60;
    when 'customers' then max_requests := 80;
    when 'suppliers' then max_requests := 80;
    when 'purchases' then max_requests := 80;
    when 'payroll_run_lines' then max_requests := 600;
    when 'payroll_advance_repayments' then max_requests := 600;
    when 'payroll_runs' then max_requests := 300;
    when 'payroll_employee_items' then max_requests := 300;
    else max_requests := 60;
  end case;

  if row_business_id is null then
    row_business_id := case when tg_op = 'DELETE' then old.business_id else new.business_id end;
  end if;

  perform public.check_rate_limit(action, max_requests, window_seconds, row_business_id);
  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

-- ---------------------------------------------------------------------------------------------
-- Row security
-- ---------------------------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'payroll_settings', 'payroll_employees', 'payroll_employee_items', 'payroll_runs',
    'payroll_run_lines', 'payroll_advances', 'payroll_advance_repayments'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end;
$$;

grant select, insert, update on public.payroll_settings to authenticated;
grant select, insert, update, delete on public.payroll_employees to authenticated;
grant select, insert, update, delete on public.payroll_employee_items to authenticated;
grant select, update on public.payroll_runs to authenticated;
grant select, insert, update, delete on public.payroll_run_lines to authenticated;
grant select, update on public.payroll_advances to authenticated;
grant select on public.payroll_advance_repayments to authenticated;

drop policy if exists payroll_settings_select on public.payroll_settings;
create policy payroll_settings_select on public.payroll_settings for select to authenticated
  using (public.can_use_payroll(business_id));
drop policy if exists payroll_settings_insert on public.payroll_settings;
create policy payroll_settings_insert on public.payroll_settings for insert to authenticated
  with check (public.is_payroll_owner(business_id));
drop policy if exists payroll_settings_update on public.payroll_settings;
create policy payroll_settings_update on public.payroll_settings for update to authenticated
  using (public.is_payroll_owner(business_id))
  with check (public.is_payroll_owner(business_id));

drop policy if exists payroll_employees_select on public.payroll_employees;
create policy payroll_employees_select on public.payroll_employees for select to authenticated
  using (public.can_use_payroll(business_id));
drop policy if exists payroll_employees_insert on public.payroll_employees;
create policy payroll_employees_insert on public.payroll_employees for insert to authenticated
  with check (public.can_use_payroll(business_id));
drop policy if exists payroll_employees_update on public.payroll_employees;
create policy payroll_employees_update on public.payroll_employees for update to authenticated
  using (public.can_use_payroll(business_id))
  with check (public.can_use_payroll(business_id));
drop policy if exists payroll_employees_delete on public.payroll_employees;
create policy payroll_employees_delete on public.payroll_employees for delete to authenticated
  using (public.can_use_payroll(business_id) and public.is_payroll_owner(business_id));

drop policy if exists payroll_employee_items_all on public.payroll_employee_items;
create policy payroll_employee_items_all on public.payroll_employee_items for all to authenticated
  using (public.can_use_payroll(business_id))
  with check (public.can_use_payroll(business_id));

drop policy if exists payroll_runs_select on public.payroll_runs;
create policy payroll_runs_select on public.payroll_runs for select to authenticated
  using (public.can_use_payroll(business_id));
drop policy if exists payroll_runs_update on public.payroll_runs;
create policy payroll_runs_update on public.payroll_runs for update to authenticated
  using (public.can_use_payroll(business_id))
  with check (public.can_use_payroll(business_id));

drop policy if exists payroll_run_lines_all on public.payroll_run_lines;
create policy payroll_run_lines_all on public.payroll_run_lines for all to authenticated
  using (public.can_use_payroll(business_id))
  with check (public.can_use_payroll(business_id));

drop policy if exists payroll_advances_select on public.payroll_advances;
create policy payroll_advances_select on public.payroll_advances for select to authenticated
  using (public.can_use_payroll(business_id));
drop policy if exists payroll_advances_update on public.payroll_advances;
create policy payroll_advances_update on public.payroll_advances for update to authenticated
  using (public.can_use_payroll(business_id))
  with check (public.can_use_payroll(business_id));

drop policy if exists payroll_advance_repayments_select on public.payroll_advance_repayments;
create policy payroll_advance_repayments_select on public.payroll_advance_repayments for select to authenticated
  using (public.can_use_payroll(business_id));

-- ---------------------------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------------------------

-- Makes sure the business has a "Salaries" expense category.
create or replace function public.payroll_ensure_salaries_category(p_business uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.expense_categories c
    where c.business_id = p_business and lower(c.name) = 'salaries'
  ) then
    insert into public.expense_categories (business_id, name) values (p_business, 'Salaries');
  end if;
end;
$$;

revoke all on function public.payroll_ensure_salaries_category(uuid) from public;

-- Starts a draft run with its lines. p_lines: [{ employee_id, units, earnings, deductions,
-- ssnit_employer, payment_method }]. Usual pay, names and totals are filled in by the guard.
create or replace function public.payroll_create_run(
  p_business uuid,
  p_label text,
  p_cycle text,
  p_start date,
  p_end date,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_snapshot jsonb;
  line jsonb;
begin
  if not public.can_use_payroll(p_business) then
    raise exception 'You don''t have access to payroll in this business.';
  end if;
  if btrim(coalesce(p_label, '')) = '' then
    raise exception 'Give the pay run a name, for example the month.';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'Choose a pay period whose end is on or after its start.';
  end if;
  if p_cycle not in ('monthly', 'weekly') then
    raise exception 'Choose a monthly or weekly pay run.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one employee to the pay run.';
  end if;

  perform set_config('payroll.internal', 'on', true);

  insert into public.payroll_settings (business_id) values (p_business) on conflict (business_id) do nothing;
  select jsonb_build_object(
    'ssnit_enabled', s.ssnit_enabled,
    'ssnit_employee_rate', s.ssnit_employee_rate,
    'ssnit_employer_rate', s.ssnit_employer_rate,
    'ssnit_monthly_cap', s.ssnit_monthly_cap,
    'paye_enabled', s.paye_enabled,
    'paye_bands', s.paye_bands
  ) into v_snapshot
  from public.payroll_settings s where s.business_id = p_business;

  insert into public.payroll_runs (business_id, label, cycle, period_start, period_end, statutory_snapshot)
  values (p_business, btrim(p_label), p_cycle, p_start, p_end, coalesce(v_snapshot, '{}'::jsonb))
  returning id into v_run;

  perform set_config('payroll.bulk', 'on', true);
  for line in select value from jsonb_array_elements(p_lines) loop
    insert into public.payroll_run_lines (
      business_id, run_id, employee_id, units, earnings, deductions, ssnit_employer, payment_method
    ) values (
      p_business,
      v_run,
      (line ->> 'employee_id')::uuid,
      coalesce((line ->> 'units')::numeric, 1),
      coalesce(line -> 'earnings', '[]'::jsonb),
      coalesce(line -> 'deductions', '[]'::jsonb),
      coalesce((line ->> 'ssnit_employer')::numeric, 0),
      coalesce(nullif(line ->> 'payment_method', ''), 'Cash')
    );
  end loop;
  perform set_config('payroll.bulk', '', true);
  perform public.payroll_refresh_run_totals(v_run);
  perform set_config('payroll.internal', '', true);
  return v_run;
end;
$$;

-- Approve (draft → approved), send back (approved → draft) or cancel (draft/approved → cancelled).
create or replace function public.payroll_set_run_status(p_run uuid, p_status text, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.payroll_runs%rowtype;
  v_name text := coalesce((select p.name from public.profiles p where p.id = auth.uid()), '');
begin
  select * into r from public.payroll_runs where id = p_run for update;
  if not found or not public.can_use_payroll(r.business_id) then
    raise exception 'That pay run could not be found.';
  end if;

  perform set_config('payroll.internal', 'on', true);

  if p_status = 'approved' then
    if r.status <> 'draft' then
      raise exception 'Only a draft pay run can be approved.';
    end if;
    if not exists (select 1 from public.payroll_run_lines where run_id = r.id) then
      raise exception 'Add at least one employee before approving.';
    end if;
    update public.payroll_runs
      set status = 'approved', approved_by = auth.uid(), approved_by_name = v_name, approved_at = now()
      where id = r.id;
  elsif p_status = 'draft' then
    if r.status <> 'approved' then
      raise exception 'Only an approved pay run can be sent back to draft.';
    end if;
    if exists (select 1 from public.payroll_run_lines where run_id = r.id and payment_status = 'paid') then
      raise exception 'Some people in this run have already been paid, so it can''t go back to draft.';
    end if;
    update public.payroll_runs
      set status = 'draft', approved_by = null, approved_by_name = '', approved_at = null
      where id = r.id;
  elsif p_status = 'cancelled' then
    if r.status not in ('draft', 'approved') then
      raise exception 'This pay run is closed and can''t be cancelled.';
    end if;
    if exists (select 1 from public.payroll_run_lines where run_id = r.id and payment_status = 'paid') then
      raise exception 'Some people in this run have already been paid, so it can''t be cancelled.';
    end if;
    if btrim(coalesce(p_reason, '')) = '' then
      raise exception 'Say why the pay run is being cancelled.';
    end if;
    update public.payroll_runs
      set status = 'cancelled', cancelled_by_name = v_name, cancelled_at = now(), cancel_reason = btrim(p_reason)
      where id = r.id;
  else
    raise exception 'That is not a valid pay run status.';
  end if;

  perform set_config('payroll.internal', '', true);
end;
$$;

-- Marks lines of an approved run as paid and records the Salaries expense(s).
-- p_lines: [{ line_id, payment_method }]; an empty list pays every unpaid line by its own method.
create or replace function public.payroll_pay_lines(p_run uuid, p_lines jsonb, p_paid_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.payroll_runs%rowtype;
  v_ids uuid[];
  v_count integer;
  v_net numeric;
  v_employer numeric;
  v_method text;
  v_expense uuid;
  v_employer_expense uuid;
  v_expenses uuid[] := '{}';
  v_status text;
  item jsonb;
  ln record;
  d jsonb;
  adv public.payroll_advances%rowtype;
  amt numeric;
begin
  select * into r from public.payroll_runs where id = p_run for update;
  if not found or not public.can_use_payroll(r.business_id) then
    raise exception 'That pay run could not be found.';
  end if;
  if r.status <> 'approved' then
    raise exception 'Approve the pay run before marking it paid.';
  end if;
  if p_paid_on is null then
    raise exception 'Choose the date the pay was given.';
  end if;

  perform set_config('payroll.internal', 'on', true);

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    select array_agg(id) into v_ids from public.payroll_run_lines where run_id = r.id and payment_status = 'unpaid';
  else
    v_ids := '{}';
    for item in select value from jsonb_array_elements(p_lines) loop
      if coalesce(item ->> 'payment_method', '') <> ''
         and item ->> 'payment_method' not in ('Cash', 'MoMo', 'Cheque', 'Bank Transfer') then
        raise exception 'Choose how each person was paid.';
      end if;
      update public.payroll_run_lines
        set payment_method = coalesce(nullif(item ->> 'payment_method', ''), payment_method)
        where id = (item ->> 'line_id')::uuid and run_id = r.id and payment_status = 'unpaid';
      if not found then
        raise exception 'Someone in this list has already been paid or is not in this run.';
      end if;
      v_ids := v_ids || (item ->> 'line_id')::uuid;
    end loop;
  end if;

  if v_ids is null or cardinality(v_ids) = 0 then
    raise exception 'Everyone in this pay run has already been paid.';
  end if;

  select count(*), coalesce(sum(net_pay), 0), coalesce(sum(ssnit_employer), 0),
         mode() within group (order by payment_method)
    into v_count, v_net, v_employer, v_method
  from public.payroll_run_lines where id = any(v_ids);

  perform public.payroll_ensure_salaries_category(r.business_id);

  if v_net > 0 then
    insert into public.expenses (business_id, expense_date, category, description, amount, paid_by, notes, payroll_run_id)
    values (
      r.business_id, p_paid_on, 'Salaries',
      format('Payroll: %s (%s %s)', r.label, v_count, case when v_count = 1 then 'person' else 'people' end),
      v_net, coalesce(v_method, 'Cash'), 'Recorded from Payroll', r.id
    )
    returning id into v_expense;
    v_expenses := v_expenses || v_expense;
  end if;

  if v_employer > 0 then
    insert into public.expenses (business_id, expense_date, category, description, amount, paid_by, notes, payroll_run_id)
    values (
      r.business_id, p_paid_on, 'Salaries', format('Employer SSNIT: %s', r.label),
      v_employer, coalesce(v_method, 'Cash'), 'Recorded from Payroll', r.id
    )
    returning id into v_employer_expense;
    v_expenses := v_expenses || v_employer_expense;
  end if;

  update public.payroll_run_lines
    set payment_status = 'paid', paid_on = p_paid_on, expense_id = v_expense
    where id = any(v_ids);

  -- Advance and loan repayments count once the line is paid.
  for ln in select id, employee_id, employee_name, deductions from public.payroll_run_lines where id = any(v_ids) loop
    for d in select value from jsonb_array_elements(ln.deductions) loop
      continue when d ->> 'kind' <> 'advance' or coalesce(d ->> 'advanceId', '') = '';
      amt := round((d ->> 'amount')::numeric, 2);
      continue when amt <= 0;
      select * into adv from public.payroll_advances
        where id = (d ->> 'advanceId')::uuid and business_id = r.business_id and employee_id = ln.employee_id
        for update;
      if not found then
        raise exception 'An advance deducted from % could not be found.', ln.employee_name;
      end if;
      if amt > adv.amount - adv.repaid then
        raise exception 'The advance repayment for % is more than they still owe. Send the run back to draft and change it.', ln.employee_name;
      end if;
      insert into public.payroll_advance_repayments (business_id, advance_id, line_id, amount)
        values (r.business_id, adv.id, ln.id, amt);
      update public.payroll_advances
        set repaid = repaid + amt,
            status = case when repaid + amt >= amount then 'repaid' else 'open' end
        where id = adv.id;
    end loop;
  end loop;

  if not exists (select 1 from public.payroll_run_lines where run_id = r.id and payment_status = 'unpaid') then
    update public.payroll_runs
      set status = 'paid', paid_at = now(),
          paid_by_name = coalesce((select p.name from public.profiles p where p.id = auth.uid()), '')
      where id = r.id;
    v_status := 'paid';
  else
    v_status := 'approved';
  end if;

  perform set_config('payroll.internal', '', true);
  return jsonb_build_object('paid_lines', v_count, 'total_net', v_net, 'expense_ids', to_jsonb(v_expenses), 'run_status', v_status);
end;
$$;

-- Records an advance or loan and the Salaries expense for the money given.
create or replace function public.payroll_record_advance(
  p_business uuid,
  p_employee uuid,
  p_kind text,
  p_amount numeric,
  p_given_on date,
  p_plan text,
  p_instalment numeric,
  p_method text,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.payroll_employees%rowtype;
  v_expense uuid;
  v_advance uuid;
begin
  if not public.can_use_payroll(p_business) then
    raise exception 'You don''t have access to payroll in this business.';
  end if;
  select * into e from public.payroll_employees where id = p_employee and business_id = p_business;
  if not found then
    raise exception 'That employee could not be found in this business.';
  end if;
  if not e.active then
    raise exception '% is marked inactive. Make them active first.', e.full_name;
  end if;
  if p_kind not in ('advance', 'loan') then
    raise exception 'Choose advance or loan.';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'Enter the amount given.';
  end if;
  if p_plan not in ('next_run', 'per_run') then
    raise exception 'Choose how it will be repaid.';
  end if;
  if p_plan = 'per_run' and coalesce(p_instalment, 0) <= 0 then
    raise exception 'Enter how much to take back from each pay run.';
  end if;
  if coalesce(p_method, 'Cash') not in ('Cash', 'MoMo', 'Cheque', 'Bank Transfer') then
    raise exception 'Choose how the money was given.';
  end if;

  perform set_config('payroll.internal', 'on', true);
  perform public.payroll_ensure_salaries_category(p_business);

  insert into public.payroll_advances (business_id, employee_id, kind, amount, given_on, plan, instalment, note, created_by_name)
  values (
    p_business, p_employee, p_kind, round(p_amount, 2), coalesce(p_given_on, current_date), p_plan,
    case when p_plan = 'per_run' then round(p_instalment, 2) end, btrim(coalesce(p_note, '')),
    coalesce((select p.name from public.profiles p where p.id = auth.uid()), '')
  )
  returning id into v_advance;

  insert into public.expenses (business_id, expense_date, category, description, amount, paid_by, notes, payroll_advance_id)
  values (
    p_business, coalesce(p_given_on, current_date), 'Salaries',
    format('%s: %s', case when p_kind = 'loan' then 'Loan' else 'Advance' end, e.full_name),
    round(p_amount, 2), coalesce(p_method, 'Cash'), 'Recorded from Payroll', v_advance
  )
  returning id into v_expense;

  update public.payroll_advances set expense_id = v_expense where id = v_advance;
  perform set_config('payroll.internal', '', true);
  return v_advance;
end;
$$;

revoke all on function public.payroll_create_run(uuid, text, text, date, date, jsonb) from public;
revoke all on function public.payroll_set_run_status(uuid, text, text) from public;
revoke all on function public.payroll_pay_lines(uuid, jsonb, date) from public;
revoke all on function public.payroll_record_advance(uuid, uuid, text, numeric, date, text, numeric, text, text) from public;
grant execute on function public.payroll_create_run(uuid, text, text, date, date, jsonb) to authenticated;
grant execute on function public.payroll_set_run_status(uuid, text, text) to authenticated;
grant execute on function public.payroll_pay_lines(uuid, jsonb, date) to authenticated;
grant execute on function public.payroll_record_advance(uuid, uuid, text, numeric, date, text, numeric, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
