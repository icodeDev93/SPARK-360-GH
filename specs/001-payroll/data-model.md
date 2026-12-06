# Data Model: Payroll

**Feature**: [spec.md](./spec.md) | **Research**: [research.md](./research.md) | **Date**: 2026-12-06

All money is `numeric(12,2)` and must be ≥ 0 unless stated. Every table has `id uuid` (primary key), `business_id uuid not null` (references `businesses`, on delete restrict), `created_at`, `updated_at`, and the standard triggers: `billing_read_only` (`billing.guard_business_write('business_id')`), `gs_notify_change('id')`, `rate_limit_business_write()` and `set_updated_at()`. Row security is forced on every table; see [contracts/database.md](./contracts/database.md) for policies.

## payroll_settings (one row per business)

| Field | Type | Rules |
|---|---|---|
| business_id | uuid | primary key |
| pay_cycle | text | `monthly` or `weekly`; default `monthly` |
| payday | int | 1–31 for monthly (day of month), 1–7 for weekly (weekday); default 28 |
| ssnit_enabled | boolean | default false |
| ssnit_employee_rate | numeric(5,2) | default 5.50 |
| ssnit_employer_rate | numeric(5,2) | default 13.00 |
| ssnit_monthly_cap | numeric(12,2) | default 69000.00 (maximum insurable earnings) |
| paye_enabled | boolean | default false |
| paye_bands | jsonb | ordered list of `{ "width": number or null, "rate": number }` (monthly); default = 2026 GRA bands; last band has `width: null` |
| updated_by | uuid | set by trigger |

Writes: owner only. Read: anyone with payroll access. A missing row means all defaults (the app creates it on first save).

## payroll_employees

| Field | Type | Rules |
|---|---|---|
| full_name | text | required, trimmed, not empty |
| phone | text | default '' |
| job_title | text | default '' |
| start_date | date | nullable |
| active | boolean | default true |
| pay_type | text | `monthly`, `daily` or `weekly` |
| pay_amount | numeric(12,2) | ≥ 0; per month / per day / per week |
| payment_method | text | `Cash`, `MoMo`, `Cheque`, `Bank Transfer` (same list as expenses) |
| momo_number | text | default '' |
| bank_name, bank_account_name, bank_account_number | text | default '' |
| ssnit_number | text | default '' |
| ghana_card_number | text | default '' |
| ssnit_covered | boolean | default true (only used when SSNIT is on) |
| paye_covered | boolean | default true (only used when PAYE is on) |
| linked_user_id | uuid | nullable; references `profiles(id)` on delete set null; must be a member of the same business (trigger) |
| notes | text | default '' |
| created_by, created_by_name | uuid, text | set by trigger |

Rules:
- Changing `pay_type` or `pay_amount` after insert is owner-only (trigger).
- Not deletable once referenced by any run line (foreign key restrict); otherwise owner can delete a mistake.
- Unique: one employee per `linked_user_id` per business.

## payroll_employee_items (recurring allowances and deductions)

| Field | Type | Rules |
|---|---|---|
| employee_id | uuid | references `payroll_employees` on delete cascade; same business (trigger) |
| kind | text | `allowance` or `deduction` |
| name | text | required |
| amount | numeric(12,2) | > 0, per run |
| active | boolean | default true |

## payroll_runs

| Field | Type | Rules |
|---|---|---|
| label | text | e.g. "November 2026" or "Week of 2 Nov 2026" |
| cycle | text | `monthly` or `weekly` |
| period_start, period_end | date | `period_end >= period_start` |
| status | text | `draft`, `approved`, `paid`, `cancelled`; default `draft` |
| statutory_snapshot | jsonb | copy of SSNIT/PAYE settings used for this run |
| total_gross, total_deductions, total_net, total_employer_cost | numeric(12,2) | recalculated by trigger from lines |
| employee_count | int | recalculated by trigger |
| notes | text | default '' |
| created_by / created_by_name, approved_by / approved_by_name / approved_at, paid_at, cancelled_by_name / cancelled_at / cancel_reason | | set by triggers and functions |

**State transitions** (trigger-enforced):

```text
draft ──approve──▶ approved ──pay all lines──▶ paid
  ▲                   │
  └────send back──────┘
draft / approved ──cancel──▶ cancelled   (only while no line is paid)
```

- `paid` and `cancelled` are final.
- Moving to `paid` happens only inside `payroll_pay_lines`.

## payroll_run_lines (one employee in one run)

| Field | Type | Rules |
|---|---|---|
| run_id | uuid | references `payroll_runs` on delete cascade; same business |
| employee_id | uuid | references `payroll_employees` on delete restrict |
| employee_name, job_title | text | copied at creation |
| pay_type | text | copied |
| rate | numeric(12,2) | copied usual pay amount |
| units | numeric(6,2) | days or weeks worked; 1 for monthly; ≥ 0 |
| base_pay | numeric(12,2) | `rate × units` |
| earnings | jsonb | list of `{ name, amount }`: recurring allowances, bonus, overtime, one-offs |
| total_earnings | numeric(12,2) | sum of `earnings` |
| gross_pay | numeric(12,2) | `base_pay + total_earnings` |
| deductions | jsonb | list of `{ name, amount, kind }`, where kind is `recurring`, `one_off`, `advance` or `statutory` |
| ssnit_employee | numeric(12,2) | 0 when not applied |
| paye | numeric(12,2) | 0 when not applied |
| total_deductions | numeric(12,2) | sum of `deductions` (statutory items included) |
| net_pay | numeric(12,2) | `gross_pay − total_deductions`, must be ≥ 0 |
| ssnit_employer | numeric(12,2) | employer cost, not deducted |
| payment_status | text | `unpaid` or `paid` |
| payment_method | text | expenses list; defaults to the employee's method |
| paid_on | date | set when paid |
| expense_id | uuid | the Salaries expense this line was included in |

Rules:
- Unique `(run_id, employee_id)`.
- An employee may not be in two non-cancelled runs whose periods overlap (checked by trigger; the app warns first, per FR-013).
- Amount fields can change only while the run is `draft`. Payment fields change only through `payroll_pay_lines`.
- Totals are checked by constraints: `gross_pay = base_pay + total_earnings` and `net_pay = gross_pay − total_deductions`.

## payroll_advances

| Field | Type | Rules |
|---|---|---|
| employee_id | uuid | references `payroll_employees` on delete restrict |
| kind | text | `advance` or `loan` |
| amount | numeric(12,2) | > 0 |
| given_on | date | |
| plan | text | `next_run` or `per_run` |
| instalment | numeric(12,2) | required and > 0 when plan is `per_run` |
| repaid | numeric(12,2) | recalculated from paid repayments |
| status | text | `open` or `repaid` |
| expense_id | uuid | the Salaries expense recorded when it was given |
| note, created_by_name | text | |

Derived: `balance = amount − repaid`. Status becomes `repaid` automatically when the balance reaches 0.

## payroll_advance_repayments

| Field | Type | Rules |
|---|---|---|
| advance_id | uuid | references `payroll_advances` on delete cascade |
| line_id | uuid | references `payroll_run_lines` on delete cascade |
| amount | numeric(12,2) | > 0; ≤ advance balance at creation |
| counted | boolean | true once the line is paid (set by `payroll_pay_lines`) |

Unique `(advance_id, line_id)`. The line's `advance` deductions equal the sum of its repayments.

## Changes to existing tables

- **expenses**: add `payroll_run_id uuid null` (references `payroll_runs`, on delete set null) and `payroll_advance_id uuid null`. Existing rows are unaffected.
- **rate_limit_business_write()**: add `payroll_run_lines` and `payroll_advance_repayments` at 600 per minute.
- **Permissions**: `payroll` is added to the owner's permissions in the app (`ADMIN_PERMISSIONS`). It is **not** added to the manager or cashier defaults in `role_permissions`; the owner grants it to managers per business or per person.

## Relationships

```text
businesses 1─1 payroll_settings
businesses 1─* payroll_employees 1─* payroll_employee_items
payroll_employees *─0..1 profiles (linked login)
businesses 1─* payroll_runs 1─* payroll_run_lines *─1 payroll_employees
payroll_employees 1─* payroll_advances 1─* payroll_advance_repayments *─1 payroll_run_lines
payroll_runs 1─* expenses (Salaries, via payroll_run_id)
payroll_advances 1─0..1 expenses (via payroll_advance_id)
```
