# Research: Payroll

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Date**: 2026-12-06

Each item: Decision, Rationale, Alternatives considered.

## R1. Where payroll lives in the existing system

- **Decision**: Same shape as Deliveries: new Postgres tables in the existing database (owned by `gs_admin`), read and written from the React app through PostgREST, a page at `/payroll`, a `usePayroll` hook, realtime through the existing `gs_notify_change` trigger and `server/src/realtime.js` WATCHED list.
- **Rationale**: Every other section works this way; reusing it means row security, the read-only guard, rate limits, realtime and the Activity Log all behave as users already expect, and the staging/production deploy steps stay the same.
- **Alternatives considered**: A separate Node API service for payroll (adds a second code path for permissions; rejected). Storing payroll inside the existing `expenses` table (cannot hold per-person lines, advances or statutory figures; rejected).

## R2. Keeping cashiers out completely

- **Finding**: `has_business_permission()` lets an owner grant any permission to any staff member through `permission_overrides.granted`, including cashiers. On its own it cannot guarantee "cashiers never get payroll".
- **Decision**: A new helper `public.can_use_payroll(business_id)` = `has_business_permission('payroll', business_id) and business_role_for(business_id) in ('owner','manager')`. Every payroll policy and function uses it. In the app, `payroll` is hidden from the cashier column in Role Permissions and from cashier overrides on the Users page.
- **Rationale**: The database is the real boundary; the UI change only avoids offering something that will not work.
- **Alternatives considered**: Rely on the UI only (bypassable; rejected). A separate `payroll_users` table (duplicates the permission system; rejected).

## R3. Owner-only actions (usual pay and settings)

- **Decision**: A trigger on `payroll_employees` refuses an UPDATE that changes `pay_type` or `pay_amount` unless `business_role_for(business_id) = 'owner'`. INSERT is allowed for managers (they may set starting pay, per clarification Q1). `payroll_settings` writes use an owner-only policy.
- **Rationale**: Matches clarification Q1 (managers can do everything except change usual pay and settings) and is enforced in the database, not just the form.
- **Alternatives considered**: Column-level grants (PostgREST updates send whole rows from the form, so column grants give confusing errors; rejected).

## R4. Where the pay calculation runs

- **Decision**: One pure TypeScript module, `src/lib/payrollCalc.ts`, computes every line (gross from pay type and units, allowances, deductions, SSNIT, PAYE, advance repayment cap, net). The app stores the results. The database enforces the invariants: amounts ≥ 0, `gross = base + allowances`, `net = gross − total deductions`, `net ≥ 0`, and run totals recalculated by trigger from the lines.
- **Rationale**: Payroll users are trusted (owner or authorised manager) and can type any one-off amount anyway, so a server-side calculator adds little security. A pure module is easy to unit test against hand calculations (SC-006) and keeps the form instant. The database checks stop inconsistent or negative figures being saved.
- **Alternatives considered**: PL/pgSQL calculator (harder to test and to show live in the form; rejected). Calculating in both places (two implementations that can drift; rejected).

## R5. Status changes and locking

- **Decision**: Run status Draft → Approved → Paid, Approved → Draft (send back), Draft/Approved → Cancelled. A trigger on `payroll_runs` refuses any other change. A trigger on `payroll_run_lines` refuses amount changes unless the run is Draft, and only allows the payment fields to change through the pay function.
- **Rationale**: FR-014 and the "paid runs are never edited" edge case, enforced where it cannot be bypassed.
- **Alternatives considered**: UI-only locking (rejected for the same reason as R2).

## R6. Paying a run and the Salaries expense

- **Finding**: `expenses` has `category` as text, `paid_by` limited to Cash / MoMo / Cheque / Bank Transfer, and is readable and writable by owners and managers (`business_role_effective in ('owner','manager')`), plus a delete policy requiring the `expenses` permission. Categories live in `expense_categories` (unique per business by lower(name)).
- **Decision**: A `security definer` function `payroll_pay_lines(run_id, line_ids, paid_on, payments jsonb)` does in one transaction: mark the chosen lines paid (method and date per line), insert one `expenses` row per payment date with category "Salaries" for the total net of those lines (description "Payroll: <run label> (<n> people)"), insert a second "Salaries" expense for employer SSNIT when SSNIT applies, create the "Salaries" category if the business does not have it, record advance repayments, and set the run to Paid when all lines are paid. The expense row stores the run id in a new nullable `expenses.payroll_run_id` column so the link is visible both ways.
- **Rationale**: Atomic (no half-paid run without an expense), works for a manager with Payroll access even if they lack the Expenses permission, and gives one total per payment date as agreed.
- **Accepted trade-off**: Managers without Payroll access can still see the Salaries **total** in Expenses (they already see all expenses). No per-person amount is exposed there. Recorded as a known trade-off.
- **Expense `paid_by`** for the total: the most common method among the paid lines; per-person methods stay on the lines.
- **Alternatives considered**: One expense per employee (leaks individual salaries into Expenses; rejected per agreed design). Writing expenses from the browser after updating lines (not atomic; rejected).

## R7. Advances and loans

- **Decision**: `payroll_advances` holds the amount, date, plan (`next_run` or `per_run` with an instalment) and status. `payroll_advance_repayments` links an advance to a run line with the amount deducted. A repayment counts towards the balance only when its line is paid. Recording an advance uses `payroll_record_advance(...)`, which inserts the advance and a "Salaries" expense ("Advance: <name>") together. Repayments through payroll are not expensed again (the run's Salaries expense is the **net** paid, which already excludes them).
- **Rationale**: Money leaves the business once, when the advance is given; FR-025 avoids double counting. Linking repayments to lines keeps a clear history per employee (FR-024).
- **Alternatives considered**: A running balance column only (no audit trail; rejected).

## R8. Ghana statutory figures (first release, both optional)

Source checked 2026-12-06: GRA PAYE page ([gra.gov.gh/domestic-tax/tax-types/paye](https://gra.gov.gh/domestic-tax/tax-types/paye/)), "These rates took effect September 1st, 2026", Income Tax (Amendment) Act, 2026 (Act 1178).

- **PAYE, monthly resident bands (2026)**: first ₵588.00 at 0%; next ₵80.00 at 5%; next ₵100.00 at 10%; next ₵2,900.00 at 17.5%; next ₵16,000.00 at 25%; next ₵30,332.00 at 30%; above ₵50,000.00 at 35%. (Annual: 7,056 / 960 / 1,200 / 34,800 / 192,000 / 363,984 / above 600,000.)
- **PAYE base**: GRA states SSNIT (5.5% of basic salary) is deducted before PAYE is calculated. Taxable pay = gross − employee SSNIT (when SSNIT is on for that person).
- **SSNIT**: employee 5.5% and employer 13% of **basic salary** (total 18.5%). The employer remits the Tier 1 and Tier 2 split; the app only needs the employee and employer totals. 2026 maximum insurable earnings ₵69,000 per month (per SSNIT notices reported by EY and Sage, effective 1 January 2026); the cap is stored as a setting.
- **Weekly and daily staff**: PAYE bands are monthly. For weekly runs the monthly bands are scaled by 12/52, and daily-rate staff in a monthly run use the monthly bands on their monthly total.
- **Decision**: All of these values are **settings**, filled in with the figures above at release and editable by the owner (FR-028). Each run copies the settings it used into `statutory_snapshot` so past runs never change (FR-017).
- **Not in scope**: Personal reliefs (marriage, children, old age, disability), non-resident flat 25%, overtime and bonus special tax rates. The owner can enter these as manual deductions. Listed for a later version.
- **Verify before release**: confirm the employer 13% / employee 5.5% rates and the ₵69,000 cap against an official SSNIT notice, because secondary sources disagree on how the 13% splits between tiers. The split does not change the app's figures.

## R9. Rate limits

- **Finding**: `rate_limit_business_write()` defaults to 60 writes per minute per table per business.
- **Decision**: Add `payroll_run_lines` (600 per minute, like `sale_items`) and `payroll_advance_repayments` (600) to the function's case list; other payroll tables keep the default.
- **Rationale**: Creating a run inserts one line per employee at once.

## R10. Testing approach

- **Decision**:
  1. Unit tests for `payrollCalc.ts` with Node's built-in test runner (as `tests/security-boundaries.test.mjs` does), loading the TypeScript module through `jiti` (already a dev dependency). Cases from hand calculations, including every PAYE band edge.
  2. Static checks added to `tests/security-boundaries.test.mjs`: every payroll table has row security, uses `can_use_payroll`, and has the billing read-only trigger.
  3. Database rule tests on a throwaway copy of staging (create the database, restore staging, apply the migration, run SQL as owner, manager and cashier test users, drop the copy), as done for Deliveries.
  4. Type check, lint and build, then staging deploy and the [quickstart](./quickstart.md) walk-through.
- **Rationale**: Matches how the project is tested today, with no new tools.
