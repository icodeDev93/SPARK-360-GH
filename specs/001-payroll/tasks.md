---
description: "Task list for Payroll"
---

# Tasks: Payroll

**Input**: Design documents from `/specs/001-payroll/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Included. The plan (Technical Context, research R10) and [quickstart.md](./quickstart.md) call for calculator unit tests, static security checks and database rule tests.

**Organization**: Tasks are grouped by user story so each story can be built and checked on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US5 map to the user stories in spec.md
- **Paths**: relative to the repository root (single web-app repository; see the plan's Project Structure)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the shared types and the permission key that every later task uses.

- [x] T001 [P] Add the payroll types to src/types/erp.ts:
  - `PayType`, `PayRunStatus`, `PayrollSettings`, `PayrollEmployee`, `PayrollEmployeeItem`, `PayRun`, `PayRunLine`, `PayrollAdvance` and `PayrollAdvanceRepayment`;
  - one field per column in data-model.md, camelCased.
- [x] T002 [P] Add the `payroll` permission in src/hooks/useAuth.ts:
  - add it to `ADMIN_PERMISSIONS`, and to `ALL_PERMISSIONS` as `{ key: 'payroll', label: 'Payroll', icon: 'ri-money-dollar-box-line' }`;
  - do NOT add it to the manager or cashier defaults in `ROLE_PERMISSIONS` (data-model.md "Changes to existing tables → Permissions").
- [x] T003 [P] Add the `'payroll'` Activity Log category:
  - add it to `LogCategory` in src/lib/activityLog.ts;
  - add it to `CATEGORY_META` (label "Payroll", icon `ri-money-dollar-box-line`) and to `ALL_CATEGORIES` in src/pages/logs/page.tsx.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The database, the calculator, the data hook and navigation that every story depends on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Database migration (one file, built up across these tasks)

The migration is supabase/migrations/20261214120000_payroll.sql, written in `begin; … notify pgrst, 'reload schema'; commit;` style and idempotent (`if not exists`, `create or replace`).

- [x] T004 Start the migration with the access helpers `public.can_use_payroll(uuid)` and `public.is_payroll_owner(uuid)`:
  - define them exactly as in contracts/database.md "Helpers";
  - make them stable, security definer, with `search_path = public`;
  - grant execute to `authenticated` only.
- [x] T005 Add the `payroll_settings` table to the migration, with business_id as its primary key:
  - its columns are data-model.md `payroll_settings.pay_cycle`, `.payday`, `.ssnit_enabled`, `.ssnit_employee_rate`, `.ssnit_employer_rate`, `.ssnit_monthly_cap`, `.paye_enabled`, `.paye_bands` (default = the 2026 GRA monthly bands from research.md R8) and `.updated_by`;
  - add a check constraint so `payday` matches `pay_cycle`.
- [x] T006 Add the `payroll_employees` table to the migration:
  - its columns are data-model.md `payroll_employees.full_name`, `.phone`, `.job_title`, `.start_date`, `.active`, `.pay_type`, `.pay_amount`, `.payment_method`, `.momo_number`, `.bank_name`, `.bank_account_name`, `.bank_account_number`, `.ssnit_number`, `.ghana_card_number`, `.ssnit_covered`, `.paye_covered`, `.linked_user_id`, `.notes`, `.created_by` and `.created_by_name`;
  - add the unique index on (business_id, linked_user_id) where linked_user_id is not null;
  - add an index on (business_id, active).
- [x] T007 Add the `payroll_employee_items` table to the migration:
  - columns: data-model.md `payroll_employee_items.employee_id`, `.kind`, `.name`, `.amount` and `.active`;
  - index on (employee_id).
- [x] T008 Add the `payroll_runs` table to the migration:
  - columns: data-model.md `payroll_runs.label`, `.cycle`, `.period_start`, `.period_end`, `.status`, `.statutory_snapshot`, `.total_gross`, `.total_deductions`, `.total_net`, `.total_employer_cost`, `.employee_count`, `.notes`, and the approved, paid and cancelled audit columns;
  - index on (business_id, period_start desc).
- [x] T009 Add the `payroll_run_lines` table to the migration:
  - columns: data-model.md `payroll_run_lines.run_id`, `.employee_id`, `.employee_name`, `.job_title`, `.pay_type`, `.rate`, `.units`, `.base_pay`, `.earnings`, `.total_earnings`, `.gross_pay`, `.deductions`, `.ssnit_employee`, `.paye`, `.total_deductions`, `.net_pay`, `.ssnit_employer`, `.payment_status`, `.payment_method`, `.paid_on` and `.expense_id`;
  - constraints: the arithmetic checks `gross_pay = base_pay + total_earnings` and `net_pay = gross_pay − total_deductions`, and `net_pay >= 0`;
  - unique (run_id, employee_id); index on (business_id, employee_id).
- [x] T010 Add the `payroll_advances` and `payroll_advance_repayments` tables to the migration:
  - advances: data-model.md `payroll_advances.employee_id`, `.kind`, `.amount`, `.given_on`, `.plan`, `.instalment` (a check that it is required when plan = `per_run`), `.repaid`, `.status`, `.expense_id`, `.note` and `.created_by_name`;
  - repayments: data-model.md `payroll_advance_repayments.advance_id`, `.line_id`, `.amount` and `.counted`, with unique (advance_id, line_id).
- [x] T011 Add the changes to existing objects to the migration:
  - `expenses.payroll_run_id` and `expenses.payroll_advance_id` (data-model.md "Changes to existing tables");
  - `payroll_run_lines` and `payroll_advance_repayments` at 600 per minute in `public.rate_limit_business_write()` (research.md R9). Recreate the function from its current live definition, unchanged otherwise.
- [x] T012 Add the standard triggers to every payroll table in the migration: `billing_read_only`, `gs_notify_change('id')`, `rate_limit_business_write()` and `set_updated_at()`.
- [x] T013 Add forced row security and the policies to the migration, exactly as in the contracts/database.md "Row security" table.
- [x] T014 Add the guard triggers to the migration, as in contracts/database.md "Triggers":
  - `payroll_employees_guard`: owner-only changes to data-model.md `payroll_employees.pay_type` and `payroll_employees.pay_amount`; checks that `linked_user_id` is a member of the business; sets `created_by` / `created_by_name`;
  - same-business checks on items, lines, advances and repayments;
  - `payroll_runs_guard`;
  - `payroll_run_lines_guard`, including the period-overlap check;
  - `payroll_run_lines_totals`.
  - Every error should raise a `PAYROLL_*` code.
- [x] T015 Add the function `payroll_set_run_status(p_run, p_status, p_reason)` to the migration, following contracts/database.md, with the transitions in data-model.md "payroll_runs → State transitions".
- [x] T016 Add the function `payroll_pay_lines(p_run, p_lines, p_paid_on)` to the migration. It should:
  - be atomic and security definer;
  - create the Salaries category if it is missing;
  - insert the net-pay expense and the employer-SSNIT expense, with `payroll_run_id` set;
  - mark repayments counted and update advance `repaid` / `status`;
  - set the run to paid when no unpaid lines remain;
  - return the JSON described in contracts/database.md.
- [x] T017 Add the function `payroll_record_advance(...)` to the migration. It inserts the advance plus its Salaries expense "Advance: <name>" / "Loan: <name>" with `payroll_advance_id`, per contracts/database.md.
- [x] T018 Rehearse the migration on a throwaway copy of staging. Steps:
  1. createdb, restore staging into it, and grant create to gs_admin;
  2. apply the migration with `set role gs_admin`;
  3. run the role matrix and checks in quickstart.md §2 as the owner, a manager with and without `payroll`, and a cashier with a forced `payroll` override;
  4. drop the copy.
  Fix the migration until every check passes. Save the SQL used to specs/001-payroll/checklists/db-rule-tests.sql.

### Calculator

- [x] T019 [P] Write the failing tests first in tests/payroll-calc.test.mjs, using node:test and loading src/lib/payrollCalc.ts through `jiti`. Cover:
  - the quickstart.md §1 fixtures (₵3,000 monthly with SSNIT and PAYE gives SSNIT 165.00, PAYE 375.73, net 2,459.27 and employer 390.00);
  - daily ₵80 × 22;
  - a weekly run with bands scaled by 12/52;
  - every PAYE band edge;
  - the SSNIT cap;
  - an advance repayment capped at net pay;
  - an employee not covered by SSNIT or PAYE;
  - half-up rounding.
- [x] T020 [P] Implement the pure calculator in src/lib/payrollCalc.ts:
  - `calcLine(input, settingsSnapshot)` returns `base_pay`, `total_earnings`, `gross_pay`, `ssnit_employee`, `paye`, `deductions[]`, `total_deductions`, `net_pay` and `ssnit_employer` (data-model.md `payroll_run_lines`);
  - `planAdvanceRepayments(advances, netBeforeAdvances)`;
  - `suggestNextPeriod(settings, lastRun)`;
  - `DEFAULT_PAYE_BANDS_2026`.
  - SSNIT is worked out on base (basic) pay only and capped at `ssnit_monthly_cap`; PAYE is taxed on gross minus employee SSNIT (research.md R8).
  - Make T019 pass.
- [x] T021 Add a `"test:payroll": "node --test tests/payroll-calc.test.mjs"` script to package.json, and make `npm test` run both test files.

### Data access and navigation

- [x] T022 Create src/hooks/usePayroll.ts, modelled on src/hooks/useDeliveries.ts:
  - map database rows to the T001 types;
  - expose `employees`, `items`, `runs`, `linesByRun(runId)`, `advances`, `repayments`, `settings` (with defaults when no row exists) and `loading`;
  - subscribe to realtime for the payroll tables filtered by business;
  - send every error through `friendlyErrorMessage`.
- [x] T023 [P] Add the payroll tables to `WATCHED` in server/src/realtime.js (contracts/database.md "Realtime").
- [x] T024 [P] ~~Map the `PAYROLL_*` error codes in src/lib/appErrors.ts~~ Not needed: the app already shows plain-sentence database errors as they are (src/lib/api/errors.ts), so the database raises friendly sentences directly.
- [x] T025 Add the empty Payroll page shell and navigation:
  - src/pages/payroll/page.tsx, with the tabs Pay runs / Employees / Advances / Reports and a read-only banner;
  - the `/payroll` route in src/router/config.tsx;
  - a `PERMISSION_HOME` entry in src/components/feature/ProtectedRoute.tsx;
  - a Sidebar item after Expenses in src/components/feature/Sidebar.tsx, shown only to owners and managers with `payroll`;
  - the title in src/components/feature/Topbar.tsx and an entry in src/components/feature/GlobalSearch.tsx.
- [x] T026 [P] Stop `payroll` being granted to attendants:
  - in src/pages/settings/components/RolePermissionsSection.tsx, disable the cashier checkbox with "Not available for attendants";
  - in src/pages/users/page.tsx, hide `payroll` from cashier overrides.
- [x] T027 [P] Extend tests/security-boundaries.test.mjs so it asserts that, in 20261214120000_payroll.sql, every payroll table:
  - forces row security;
  - has policies using `can_use_payroll` or `is_payroll_owner`;
  - has the `billing_read_only` trigger.

**Checkpoint**: The migration is rehearsed and the calculator tests pass. The Payroll menu appears for the owner only, and shows empty tabs.

---

## Phase 3: User Story 1 – Keep a list of employees and their pay (Priority: P1) 🎯 MVP

**Goal**: The owner (and an authorised manager) can add, edit, search and deactivate employees, with their pay, payment details and recurring items.

**Independent Test**: Add three employees with different pay types, edit one, deactivate one, and check the list, search and inactive filter. As a manager, the pay fields on an existing employee are locked (spec US1 scenarios 1–4).

- [x] T028 [US1] Add employee and item actions to src/hooks/usePayroll.ts: `addEmployee`, `updateEmployee`, `setEmployeeActive`, `deleteEmployee` (owner only; refused once the employee has been used), `addItem`, `updateItem` and `removeItem`.
- [x] T029 [P] [US1] Create src/pages/payroll/components/EmployeeFormModal.tsx with:
  - the fields data-model.md `payroll_employees.full_name` (required), `.phone`, `.job_title`, `.start_date`, `.pay_type`, `.pay_amount`, `.payment_method`;
  - the method-specific `.momo_number` / `.bank_name` / `.bank_account_name` / `.bank_account_number`;
  - `.ssnit_number`, `.ghana_card_number`, `.ssnit_covered`, `.paye_covered` and `.notes`;
  - an optional staff-login picker for `.linked_user_id`;
  - a recurring allowances/deductions editor for data-model.md `payroll_employee_items.kind`, `.name`, `.amount`.
  - Narrowing: for a non-owner editing an existing employee, `pay_type` and `pay_amount` are disabled, with the note "Only the owner can change pay".
- [x] T030 [P] [US1] Create src/pages/payroll/components/EmployeesPanel.tsx:
  - a list showing name, job, pay type and pay, method, active badge and advance balance (0 until US4);
  - search, an active/inactive filter, edit, deactivate/reactivate, and delete (owner, unused employees only);
  - an employee detail drawer for pay history (filled by US2) and advances (filled by US4).
- [x] T031 [US1] Wire the Employees tab into src/pages/payroll/page.tsx, and log `create` / `edit` actions to the Activity Log under `payroll` (one entry for "pay changed" with old and new amounts).

**Checkpoint**: US1 works on its own. Deploy to staging and check the US1 Independent Test.

---

## Phase 4: User Story 2 – Run payroll for a period and pay people (Priority: P1)

**Goal**: Create a draft run pre-filled from employees, adjust, approve, send back or cancel, and mark it paid (all or selected lines). Paying records one Salaries expense per payment date.

**Independent Test**: Create a run for three employees, set 22 days for a daily worker, approve, mark all paid, and check the totals, the locking and the single Salaries expense equal to total net (spec US2 scenarios 1–6).

- [x] T032 [US2] Add run actions to src/hooks/usePayroll.ts:
  - `createRun(period)` builds the lines with `calcLine` for every active employee, plus their recurring items; it inserts the run, then the lines;
  - `updateLine`, `addLineForEmployee` and `removeLine`, which recalculate through `calcLine`;
  - `setRunStatus`, which calls `payroll_set_run_status`;
  - `payLines`, which calls `payroll_pay_lines`;
  - `findOverlappingRun(period, employeeIds)`, the FR-013 warning.
- [x] T033 [P] [US2] Create src/pages/payroll/components/PayRunsPanel.tsx:
  - summary cards and a list paginated at 20 with `@/components/ui/Paginator` (period, status chip, people, gross, net, created by);
  - a "New pay run" dialog with the suggested period from `suggestNextPeriod` and the overlap warning (contracts/ui.md "Pay runs").
- [x] T034 [US2] Create src/pages/payroll/components/PayRunEditor.tsx:
  - one row per line, with editable data-model.md `payroll_run_lines.units`;
  - an expandable earnings/deductions editor (`payroll_run_lines.earnings`, `.deductions`);
  - live gross, deductions and net per line, with totals pinned at the bottom;
  - add/remove employee;
  - Approve and Cancel (with a reason);
  - read-only when the run is approved, paid or cancelled, with "Send back to draft" when approved.
- [x] T035 [US2] Create src/pages/payroll/components/PayRunPayModal.tsx:
  - choose all unpaid lines or selected ones, a payment date, and a method per line (default `payroll_run_lines.payment_method` from the employee);
  - confirm calls `payLines` and shows the expense created.
- [x] T036 [US2] Wire the Pay runs tab and editor into src/pages/payroll/page.tsx. Log run created, approved, sent back, cancelled and paid (with amount and people) to the Activity Log. Fill the pay history in the US1 employee drawer.
- [ ] T037 [US2] Run the US2 Independent Test on a throwaway database copy and then on staging, including that a second run for the same period warns, and that Expenses shows exactly one Salaries entry linked to the run.

**Checkpoint**: The MVP (US1 + US2) is complete and deployable to staging.

---

## Phase 5: User Story 3 – Give each worker a payslip (Priority: P2)

**Goal**: A printable/PDF payslip per line, and CSV/PDF export of a run.

**Independent Test**: Open a paid run, print one payslip and export the run; the figures match. Change the employee's pay and the old payslip is unchanged (spec US3 scenarios 1–3).

- [x] T038 [P] [US3] Create src/pages/payroll/components/Payslip.tsx. It shows:
  - the business name and logo, employee, job and period;
  - each item of data-model.md `payroll_run_lines.earnings` and `.deductions`, with SSNIT and PAYE on separate lines;
  - gross, net, `payment_method` and `paid_on`;
  - Print and Save PDF, using the existing helpers in src/lib/exportRecords.ts.
  - It reads only the stored line values, never the current employee record.
  - Done as src/lib/payslip.ts (printable A4 page per person, built from the stored line values), not a React component.
- [x] T039 [US3] Add the run exports (CSV and PDF, every line plus totals) and a "Payslip" action per line to src/pages/payroll/components/PayRunEditor.tsx.

**Checkpoint**: US3 works with any existing run.

---

## Phase 6: User Story 4 – Record salary advances and loans (Priority: P2)

**Goal**: Record advances and loans, deduct repayments in new runs, track balances, and expense the advance once.

**Independent Test**: A ₵300 advance at ₵100 per run, over three runs, ends with a balance of 0. A repayment larger than net pay is capped (spec US4 scenarios 1–4).

- [x] T040 [US4] Add actions to src/hooks/usePayroll.ts:
  - `recordAdvance`, which calls `payroll_record_advance`;
  - `updateAdvance` (note and plan while open);
  - a derived `balance` = data-model.md `payroll_advances.amount` − `payroll_advances.repaid`.
  Extend `createRun` / `updateLine` to add `advance` deductions and `payroll_advance_repayments` rows using `planAdvanceRepayments`, capped so `payroll_run_lines.net_pay` ≥ 0.
- [x] T041 [P] [US4] Create src/pages/payroll/components/AdvancesPanel.tsx:
  - a list of employee, amount, repaid, balance, plan and status;
  - a "Record advance or loan" form with data-model.md `payroll_advances.kind`, `.amount`, `.given_on`, `.plan`, `.instalment`, `.note`, and the payment method used for its expense.
- [x] T042 [US4] Wire the Advances tab into src/pages/payroll/page.tsx. Show the balances in EmployeesPanel and the employee drawer. Let a draft line's advance deduction be changed for that run (the remainder carries over). Log advances recorded to the Activity Log.

**Checkpoint**: US4 works with US2's runs; balances reconcile (SC-005).

---

## Phase 7: User Story 5 – Optionally apply Ghana SSNIT and PAYE (Priority: P2)

**Goal**: The owner switches SSNIT and PAYE on separately, and edits the rates and bands. Runs apply them to covered staff, show the employer cost, and keep a snapshot.

**Independent Test**: SSNIT only, then both on: covered and not-covered employees get the right figures, matching quickstart.md §1, and past runs are unchanged after a band edit (spec US5 scenarios 1–5).

- [x] T043 [P] [US5] Create src/pages/settings/components/PayrollSettingsSection.tsx (owner only), with:
  - data-model.md `payroll_settings.pay_cycle` and `.payday`;
  - the switches `.ssnit_enabled` and `.paye_enabled`;
  - the rates `.ssnit_employee_rate`, `.ssnit_employer_rate` and `.ssnit_monthly_cap`;
  - a `.paye_bands` table editor with "Reset to 2026 GRA bands";
  - the save upserts the row and logs to the Activity Log.
  - Built as src/pages/payroll/components/PayrollSettingsPanel.tsx, a Settings tab inside Payroll. Managers with payroll access can view it; only the owner can edit. Includes a live take-home example.
- [x] T044 [US5] Add the owner-only "Payroll" tab to src/pages/settings/page.tsx.
  - Placed in the Payroll page's tabs instead of src/pages/settings, so payroll stays in one place.
- [x] T045 [US5] Make sure `createRun` in src/hooks/usePayroll.ts:
  - copies the current settings into data-model.md `payroll_runs.statutory_snapshot`;
  - always calculates lines from the run's snapshot, so later setting changes never alter existing runs;
  - shows the SSNIT/PAYE columns and the employer cost in PayRunEditor only when the snapshot has them on.
- [x] T046 [US5] Show employer SSNIT in PayRunPayModal's confirmation. Check that the second, employer-SSNIT Salaries expense is created on payment (FR-030).

**Checkpoint**: All five stories work.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T047 [P] Create src/pages/payroll/components/PayrollReports.tsx, with:
  - totals by period (gross, deductions, net, employer cost);
  - when the snapshot had them on, a monthly SSNIT (employee and employer) and PAYE summary;
  - a date range filter, and CSV/PDF export (FR-020).
  Wire it into the Reports tab.
  - Built as PayrollReportsPanel.tsx: by month and by employee for a chosen year, SSNIT/PAYE to remit, CSV/PDF export.
- [x] T048 [P] Add a "Payroll due" reminder card for owners near the payday from `payroll_settings.payday` on the dashboard (src/pages/home), shown only with the `payroll` permission.
- [ ] T049 Check mobile layouts for every payroll screen:
  - the buttons fit their text;
  - lists scroll properly;
  - modals stack their buttons on small screens (the same standard as the delivery form fix).
- [x] T050 Run `npm run type-check`, `npm run lint`, `npm test` and `npx vite build`, and fix every issue.
- [ ] T051 (web release 20261206-204432 deployed to staging, backup /root/backups/geostella-staging-20261206-204432; quickstart walk-through still to do) Deploy to staging, following the usual staging steps:
  1. back up the database and record the current web release;
  2. apply the migration as gs_admin;
  3. restart PostgREST, and restart the API because realtime.js changed;
  4. build with the staging API URL and switch the release.
  Then walk through quickstart.md §3 end to end.
- [ ] T052 Record the SSNIT rate and cap check: confirm the employer 13% / employee 5.5% and the ₵69,000 cap against an official SSNIT notice before production (research.md R8), and update the defaults in T005/T020 if they differ.
- [ ] T053 Production rollout. Do this ONLY after the user explicitly approves: back up, rehearse the migration on a production copy, deploy, and smoke test.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (T001–T003)**: no dependencies.
- **Foundational (T004–T027)**: after Setup. Blocks every story.
  - T004 → T005–T011 → T012–T014 → T015–T017 → T018 (all one migration file, in sequence).
  - T019 → T020 → T021.
  - T022 depends on T001 and the T018 schema; T025 depends on T002; T026 depends on T002.
- **US1 (T028–T031)**: after Foundational.
- **US2 (T032–T037)**: after Foundational; uses employees from US1 (US1 should be done first for real testing).
- **US3 (T038–T039)**: after US2 (needs runs).
- **US4 (T040–T042)**: after US2 (repayments live on run lines).
- **US5 (T043–T046)**: after US2; independent of US3 and US4.
- **Polish (T047–T053)**: after the stories it touches; T053 only with explicit approval.

### Story completion order

```text
Setup → Foundational → US1 → US2 ─┬─> US3
                                  ├─> US4
                                  └─> US5 → Polish → (approval) → Production
```

## Parallel Opportunities

- **Setup**: T001, T002 and T003 touch different files and can run together.
- **Foundational**: the calculator track (T019–T021) runs alongside the migration track (T004–T018). T023, T024, T026 and T027 can run in parallel once T002 is done.
- **US1**: T029 (form) and T030 (panel) in parallel, then T031.
- **US2**: T033 (runs list) in parallel with T034 (editor) once T032 exists.
- **After US2**: US3, US4 and US5 can proceed in parallel. They touch different components, except for small edits to usePayroll.ts and PayRunEditor.tsx, which should be done in sequence.

### Parallel example: User Story 1

```text
Task: "T029 [P] [US1] Create EmployeeFormModal.tsx"
Task: "T030 [P] [US1] Create EmployeesPanel.tsx"
```

### Parallel example: after US2

```text
Task: "T038 [P] [US3] Create Payslip.tsx"
Task: "T041 [P] [US4] Create AdvancesPanel.tsx"
Task: "T043 [P] [US5] Create PayrollSettingsSection.tsx"
```

## Implementation Strategy

### MVP first (US1 + US2)

1. Phase 1 Setup, then Phase 2 Foundational: the migration rehearsed and the calculator tested.
2. US1 Employees, deployed to staging for a look.
3. US2 Pay runs, deployed to staging. This is the usable MVP: real payroll with the Salaries expense.
4. **Stop and review with the user** before continuing.

### Incremental delivery

- Then US3 (payslips), US4 (advances) and US5 (SSNIT/PAYE switches), each deployed to staging after it passes its Independent Test.
- Polish, reports and the dashboard reminder come last.
- Production happens only after explicit approval (T053), and nothing is committed unless the user asks.

## Added after the plan

- [x] T054 [US3] Employee pay statements (requested 2026-12-06): a Statements tab in Payroll (src/pages/payroll/components/StatementsPanel.tsx, src/lib/payStatement.ts). Pick an employee and a period (presets or custom dates). It shows an opening balance, every paid pay-run line and advance in date order, totals, and the closing balance of advances owed, like a bank statement. It prints on A4 and exports to CSV. A "Statement" button in the employee details window opens it. Unpaid lines in the period are listed separately, not on the statement.
