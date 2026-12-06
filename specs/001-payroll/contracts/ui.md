# Contract: Screens and permissions

## Navigation

- Sidebar item **Payroll** (`ri-money-dollar-box-line`), placed after Expenses. Shown when `hasPermission('payroll')` and the role is owner or manager.
- Route `/payroll`, guarded by `ProtectedRoute` with the `payroll` permission.
- Also added to the Topbar title, GlobalSearch, and `PERMISSION_HOME`.
- **Settings**: a new owner-only tab, **Payroll**, holding pay cycle, payday, the SSNIT switch and rates, and the PAYE switch and bands (with "Reset to 2026 GRA bands").
- **Permissions**: `payroll` is added to `ALL_PERMISSIONS` as "Payroll". In Role Permissions (Settings) and on the Users page it cannot be ticked for cashiers (attendants); it shows "Not available for attendants".
- **Activity Log**: a new category, `payroll` (label "Payroll", icon `ri-money-dollar-box-line`).

## /payroll page

Tabs: **Pay runs** · **Employees** · **Advances** · **Reports**. Read-only businesses see every tab, with create/edit/pay controls disabled (lock icon), as on Deliveries.

### Pay runs
- **Summary cards**: last run's net total, people paid, the next suggested period, and the advances outstanding.
- **List**: period, status chip, people, gross, net, created by. Paginated at 20, as on Deliveries.
- **New pay run**: the suggested period from settings (editable), with a warning if it overlaps an existing run. It opens the run editor.
- **Run editor (draft)**: one row per employee, with:
  - units (days or weeks, for daily and weekly pay);
  - earnings and deductions, edited in an expandable row;
  - SSNIT, PAYE and net, live from `payrollCalc`;
  - add or remove employees, totals pinned at the bottom;
  - actions: **Approve**, **Cancel run**.
- **Approved run**: read-only lines, with:
  - **Send back to draft**;
  - **Mark paid**, either for all or for selected lines, with a date and a method per line.
- **Paid run**: read-only, with payslip and export actions.

### Employees
- Cards or table with name, job, pay type, pay, method, active status, and advance balance.
- **Add/Edit form**: the fields in the data model. The pay type and pay amount fields are disabled for managers on existing employees (they show "Only the owner can change pay").
- The employee detail shows pay history (their run lines) and advances.

### Advances
- **List**: employee, amount, repaid, balance, plan, status.
- **Record advance or loan**: calls `payroll_record_advance`.

### Reports
- Totals by period: gross, deductions, net and employer cost.
- When enabled, an SSNIT (employee and employer) and PAYE summary per month.
- CSV and PDF export.

## Payslip

A printable/PDF view built with the existing export helpers. It shows:
- the business name and logo;
- the employee, job and period;
- earnings, deductions (SSNIT and PAYE shown separately) and net pay;
- the payment method and date, and the run reference.

## Messages

- Every error goes through `friendlyErrorMessage`.
- Database error codes map to plain sentences, e.g. "This pay run has already been approved. Send it back to draft to change it."
