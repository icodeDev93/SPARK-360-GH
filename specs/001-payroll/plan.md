# Implementation Plan: Payroll

**Branch**: `001-payroll` (spec folder; work continues on `development`) | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-payroll/spec.md`

## Summary

Add a Payroll section where an owner, or a manager they authorise, keeps a list of employees (with or without logins), runs payroll per period (Draft → Approved → Paid), prints payslips, tracks salary advances and loans, and optionally applies Ghana SSNIT and PAYE.

How it fits the existing app:
- **Data**: seven new tables in the existing Postgres database with forced row security.
- **Access**: a payroll helper that permanently excludes cashiers, plus database triggers for the owner-only rules and run locking.
- **Paying**: three database functions keep paying (with its Salaries expense) and recording advances atomic.
- **Calculation**: one pure TypeScript calculator used by the pay-run editor.
- **App**: a new `/payroll` page following the Deliveries pattern.

## Technical Context

- **Language/Version**: TypeScript 5.8 / React 19 (Vite 8, Tailwind 3) for the app; SQL / PL/pgSQL on PostgreSQL for the database; Node for the API and tests.
- **Primary Dependencies**:
  - Existing only: `@supabase/supabase-js` against PostgREST, remixicon (CDN), and the existing export helpers in `src/lib/exportRecords.ts`.
  - No new packages.
- **Storage**: PostgreSQL (`geostella_staging`, then production); objects owned by `gs_admin`; migrations in `supabase/migrations/`.
- **Testing**:
  - Node's built-in test runner (`npm test`), plus a new `tests/payroll-calc.test.mjs` that loads TypeScript through `jiti`;
  - SQL rule tests on a throwaway copy of staging;
  - type check, lint and build.
- **Target Platform**: Web app (desktop and mobile browsers), served from the VPS (staging first).
- **Project Type**: Web application (React front end, PostgREST and Node API back end, in one repository).
- **Performance Goals**: The run editor recalculates instantly (under 50 ms for 50 employees). Creating or paying a 50-person run completes in under 3 seconds on staging.
- **Constraints**:
  - Same row security, read-only guard and rate-limit conventions as existing tables.
  - No raw errors shown to users.
  - Past runs never change.
  - Money uses 2 decimals, rounded half-up per line figure.
- **Scale/Scope**: Typical business has 2–30 employees and 12–52 runs a year; seven tables, three functions, one page with four tabs, one settings tab.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

The project has no `.specify/memory/constitution.md` yet. These gates come from the project's standing rules:

| Gate | Status |
|---|---|
| Users never see raw errors (`friendlyErrorMessage`) | ✅ Planned: error codes mapped in [contracts/ui.md](./contracts/ui.md) |
| Every tenant table: forced row security scoped to the business, billing read-only trigger, realtime, rate limit | ✅ [contracts/database.md](./contracts/database.md) |
| Permissions enforced in the database, not only the UI | ✅ `can_use_payroll`, owner-only triggers (research R2, R3) |
| Staging first; production only with explicit approval, after a backup and rehearsal on a production copy | ✅ Delivery steps in [quickstart.md](./quickstart.md) |
| No changes to other projects on the VPS (Mansura etc.) | ✅ Only GeoStella paths touched |
| Activity Log for every business action | ✅ New `payroll` category |
| Commit only when the user asks | ✅ Plan creates no commits |

**Post-design re-check**: all gates still pass. One accepted trade-off is recorded in research R6: the Salaries **total** is visible in Expenses to managers who lack Payroll access, but no individual pay is visible there.

## Project Structure

### Documentation (this feature)

```text
specs/001-payroll/
├── spec.md              # Feature specification (with clarifications)
├── plan.md              # This file
├── research.md          # Phase 0: decisions, Ghana rates, trade-offs
├── data-model.md        # Phase 1: tables, fields, rules, state machine
├── quickstart.md        # Phase 1: how to validate
├── contracts/
│   ├── database.md      # Row security, functions, triggers, realtime
│   └── ui.md            # Screens, navigation, permissions in the app
├── checklists/
│   └── requirements.md  # Spec quality checklist (all passing)
└── tasks.md             # Phase 2 (/speckit-tasks; not created yet)
```

### Source Code (repository root)

```text
supabase/migrations/
└── 20261214120000_payroll.sql          # new: tables, helpers, triggers, functions, expenses columns

src/
├── types/erp.ts                         # + Payroll types
├── lib/
│   ├── payrollCalc.ts                   # new: pure pay calculator (gross, SSNIT, PAYE, advances, net)
│   ├── activityLog.ts                   # + 'payroll' category
│   └── appErrors.ts                     # + payroll error messages
├── hooks/
│   ├── usePayroll.ts                    # new: employees, items, runs, lines, advances, settings + realtime
│   └── useAuth.ts                       # + 'payroll' permission (owner default)
├── pages/payroll/
│   ├── page.tsx                         # new: tabs Pay runs / Employees / Advances / Reports
│   └── components/
│       ├── PayRunsPanel.tsx
│       ├── PayRunEditor.tsx
│       ├── PayRunPayModal.tsx
│       ├── EmployeesPanel.tsx
│       ├── EmployeeFormModal.tsx
│       ├── AdvancesPanel.tsx
│       ├── PayrollReports.tsx
│       └── Payslip.tsx
├── pages/settings/
│   ├── page.tsx                         # + owner-only Payroll tab
│   └── components/
│       ├── PayrollSettingsSection.tsx   # new
│       └── RolePermissionsSection.tsx   # payroll not tickable for attendants
├── pages/users/page.tsx                 # payroll not grantable to attendants
├── pages/logs/page.tsx                  # + Payroll category
├── components/feature/
│   ├── Sidebar.tsx, Topbar.tsx, GlobalSearch.tsx, ProtectedRoute.tsx   # + Payroll entry
└── router/config.tsx                    # + /payroll

server/src/realtime.js                   # + payroll tables in WATCHED

tests/
├── payroll-calc.test.mjs                # new
└── security-boundaries.test.mjs         # + payroll table checks
```

**Structure Decision**: This is the existing single-repository web app. Payroll follows the Deliveries feature layout exactly: one migration, one hook, one page folder with components, a Settings section, and small additions to navigation, permissions, logs and realtime.

## Delivery in steps (each deployable to staging on its own)

1. **Foundation**: migration (all tables, helpers, triggers, functions), types, calculator with tests, `usePayroll`, permission, navigation and Activity Log category.
2. **P1 stories**: Employees tab (Story 1) and Pay runs tab with editor, approve and pay (Story 2), including the Salaries expense.
3. **P2 stories**: payslips and exports (Story 3), advances and loans (Story 4), the Payroll settings tab with the SSNIT and PAYE switches (Story 5).
4. **Reports tab**, a polish pass, the full quickstart walk-through on staging, then production after your approval.

## Complexity Tracking

No gate violations. Two design points add some complexity, both needed:

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Three database functions (pay, record advance, set status) | Paying must update lines, advances and expenses atomically, and must work for managers without the Expenses permission | Writing from the browser in several steps could leave a half-paid run with no expense |
| Separate cashier exclusion helper | Owners can grant any permission to anyone through overrides | Relying on the permission alone would let a cashier be given payroll by mistake |

## Implementation notes (2026-12-06, milestone 1)

Changes from the design above, made while building and testing:

- **Errors**: the database raises plain sentences (e.g. "Only the owner can change an employee's pay."), which the app already shows as they are. No error-code mapping was needed (T024).
- **Creating a run**: a fourth function, `payroll_create_run`, saves the run and all its lines in one step, and snapshots the SSNIT/PAYE settings. People have no direct insert rights on runs, advances or repayments; only the functions create them.
- **Usual pay on a line** is always copied from the employee record by the database, never taken from the browser. Line totals (gross, deductions, net) are recalculated by the database on every save.
- **Advance repayments** sit in the line's deductions while the run is a draft, and are recorded against the advance only when the line is paid. So `payroll_advance_repayments` has no `counted` column, and every row in it is a real repayment.
- **Business deletion**: payroll tables use `on delete cascade` to the business, as Deliveries does, so deleting a business is not blocked.
- **Rate limits**: run lines and repayments 600 per minute, runs and recurring items 300, everything else 60.
- **Tests**: `specs/001-payroll/checklists/db-rule-tests.sql`, 58 checks, all passing on a throwaway copy of staging; the read-only check also passed. `tests/payroll-calc.test.mjs` has 14 calculator checks, all passing.
