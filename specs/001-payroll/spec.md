# Feature Specification: Payroll

**Feature Branch**: `001-payroll`

**Created**: 2026-12-06

**Status**: Draft

**Input**: User description: "Payroll section for GeoStella: employees separate from logins, pay runs (draft → approved → paid), payslips, salary advances/loans, optional Ghana SSNIT/PAYE, 'payroll' permission (owner default, grantable to managers, never cashiers), Salaries expense written on payment, activity log, read-only guard."

## Clarifications

### Session 2026-12-06

- Q: Can managers with Payroll access approve and pay runs, or only prepare them? → A: Managers with Payroll access can do everything in payroll except change an employee's usual pay and change payroll settings, which stay owner-only.
- Q: Which pay types are needed in the first version? → A: Monthly salary, daily rate and weekly wage, all from the start.
- Q: Should SSNIT and PAYE be in the first release? → A: "SSNIT is optional": statutory deductions are in the first release as options each business switches on. SSNIT and PAYE are separate switches, both off by default, and each employee can be excluded.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Keep a list of employees and their pay (Priority: P1)

The owner of a shop or restaurant adds the people they pay: name, phone, job title, start date, how they are paid (monthly salary, daily rate or weekly wage), the usual amount, and how the money reaches them (cash, mobile money with the number, or bank with the account details). Many of these workers never log into GeoStella; an employee can optionally be linked to an existing staff login. Employees who leave are marked inactive instead of deleted, so their history stays.

**Why this priority**: Nothing else in payroll works without knowing who is paid and how much.

**Independent Test**: Add three employees with different pay types, edit one, mark one inactive, and confirm the list, search and inactive filter show the right people.

**Acceptance Scenarios**:

1. **Given** an owner on the Payroll page, **When** they add an employee with a name, pay type and pay amount, **Then** the employee appears in the Employees list as active.
2. **Given** an employee with a staff login, **When** the owner links them, **Then** the employee shows the linked login, and removing the login later leaves the employee and their pay history in place.
3. **Given** an active employee, **When** the owner marks them inactive, **Then** they are left out of new pay runs but still appear in past pay runs and reports.
4. **Given** an employee form missing a name or with a negative pay amount, **When** the owner saves, **Then** the save is refused with a clear message.

---

### User Story 2 - Run payroll for a period and pay people (Priority: P1)

At the end of the month (or week), the owner starts a pay run for that period. Every active employee is filled in from their usual pay and recurring allowances and deductions. The owner adjusts each person (days worked for daily-rate staff, bonus, overtime, a one-off deduction), reviews gross pay, deductions and net pay per person and in total, then approves the run. After paying, the owner marks the run paid (all at once or person by person) and records how each person was paid. Paying records the salaries as a business expense, so profit figures include them.

**Why this priority**: This is the core job of payroll and the reason the section exists.

**Independent Test**: With employees from Story 1, create a pay run, adjust one line, approve it, mark it paid, and confirm the totals, the locked state and the new Salaries expense.

**Acceptance Scenarios**:

1. **Given** three active employees, **When** the owner starts a pay run for November 2026, **Then** a draft run is created with one line per active employee, filled in from their usual pay.
2. **Given** a draft run, **When** the owner enters 22 days for a daily-rate employee on ₵80/day, **Then** that person's gross pay shows ₵1,760.00 and the run total updates.
3. **Given** a draft run, **When** the owner approves it, **Then** its amounts can no longer be edited unless the owner sends it back to draft first.
4. **Given** an approved run, **When** the owner marks it paid, **Then** each line records the payment method and date, the run shows Paid, and one Salaries expense equal to the total net pay is recorded for that date.
5. **Given** a pay run already exists for an employee and period, **When** the owner tries to start another run for the same period, **Then** they are warned and shown the existing run instead.
6. **Given** a draft or approved run that has not been paid, **When** the owner cancels it, **Then** it is kept as Cancelled with nothing recorded as an expense.

---

### User Story 3 - Give each worker a payslip (Priority: P2)

After a run, the owner prints or shares a payslip per person showing the business name, period, gross pay, each allowance and deduction, net pay, and how it was paid. The owner can also export the whole run as a spreadsheet or PDF.

**Why this priority**: Workers expect proof of what they were paid, and owners need records, but the run itself is usable without it.

**Independent Test**: Open a paid run, print one payslip and export the run, and check the figures match the run.

**Acceptance Scenarios**:

1. **Given** a paid run, **When** the owner opens an employee's payslip, **Then** it shows that person's figures exactly as recorded in the run.
2. **Given** an employee's pay amount changed after a run, **When** an old payslip is opened, **Then** it still shows the amounts from that run.
3. **Given** any run, **When** the owner exports it, **Then** they get a spreadsheet and a PDF listing every line and the totals.

---

### User Story 4 - Record salary advances and loans (Priority: P2)

A worker asks for part of their pay early, or borrows money from the business. The owner records the advance or loan against the employee, with how it should be repaid (all at the next pay run, or a fixed amount per pay run). Each new pay run deducts the repayment automatically, and the employee's page shows what they still owe.

**Why this priority**: Advances are very common in small businesses and are a frequent source of disputes, but basic payroll works without them.

**Independent Test**: Record a ₵300 advance to be repaid in three equal instalments, run three pay runs, and confirm ₵100 is deducted each time and the balance reaches zero.

**Acceptance Scenarios**:

1. **Given** an employee, **When** the owner records a ₵300 advance repaid at ₵100 per pay run, **Then** the next draft run shows a ₵100 advance deduction for that employee.
2. **Given** a deduction in a draft run, **When** the owner reduces it for that run, **Then** the remaining balance carries over to later runs.
3. **Given** an advance fully repaid, **When** the next run is created, **Then** no further deduction is added.
4. **Given** a repayment larger than the employee's pay for the period, **When** the run is created, **Then** the deduction is capped so net pay never goes below zero, and the rest carries over.

---

### User Story 5 - Optionally apply Ghana SSNIT and PAYE (Priority: P2)

A registered business can choose to switch on SSNIT, PAYE, or both in Settings; each is optional and off by default. Pay runs then work out each worker's SSNIT contribution and PAYE income tax, show the employer's SSNIT cost separately, and produce a monthly statutory summary for filing. Casual workers can be marked as not covered. Tax bands and rates are kept in Settings so they can be updated when the law changes.

**Why this priority**: It ships in the first release as an option. Many small businesses on GeoStella pay informally and leave it off, so it ranks below the core pay run.

**Independent Test**: Switch on SSNIT and PAYE, run payroll for one covered and one not-covered employee, and check SSNIT and PAYE against the published rates.

**Acceptance Scenarios**:

1. **Given** SSNIT and PAYE are both off (the default), **When** a run is created, **Then** no SSNIT or PAYE lines appear.
2. **Given** SSNIT is on and PAYE is off, **When** a run is created, **Then** only SSNIT is applied.
3. **Given** both are on, **When** a run is created, **Then** covered employees show the employee SSNIT share and PAYE as deductions, and the employer SSNIT share is shown as a business cost, not deducted from the worker.
4. **Given** an employee marked not covered by SSNIT (or PAYE), **When** a run is created, **Then** that deduction is not applied to them.
5. **Given** the owner updates the tax bands, **When** a new run is created, **Then** it uses the new bands, and past runs keep the amounts they were paid with.

---

### Edge Cases

- An employee starts or leaves part-way through a period: the owner can adjust that person's pay for the run; the system does not pro-rate automatically in the first version.
- An employee is made inactive while a draft run includes them: the line stays in that draft until the owner removes it.
- Two people edit the same draft run at the same time: the later save must not silently overwrite the other; the run refreshes with the latest figures.
- The business becomes read-only (subscription lapsed): payroll can be viewed and exported but nothing can be created, changed or marked paid.
- A paid run turns out to be wrong: it cannot be edited; the owner records a correction in the next run (an extra allowance or deduction) and the history shows both.
- A linked staff login is deleted: the employee and all pay history remain.
- Net pay would be negative because deductions exceed pay: the run refuses to approve until fixed, except for advance repayments, which are capped automatically (Story 4).
- An employee is paid in a different way from usual for one run (cash instead of MoMo): the payment method is recorded per line at payment time.

## Requirements _(mandatory)_

### Functional Requirements

**Access and safety**

- **FR-001**: Payroll MUST be visible only to people with the Payroll permission. The owner has it by default; it can be granted to managers; cashiers (attendants) MUST never be able to receive it.
- **FR-002**: Managers with the Payroll permission MUST be able to do everything in payroll (add employees, prepare, approve, send back, cancel and mark runs paid, record advances) except change an employee's usual pay amount or pay type and change payroll settings, which MUST be limited to the owner. A manager adding a new employee MAY set their starting pay; changing it afterwards is owner-only. One-off amounts in a run (days worked, bonus, overtime, deductions) MAY be changed by managers.
- **FR-003**: Each business's payroll MUST be fully separate from every other business's, including for owners with several businesses.
- **FR-004**: When a business is read-only, payroll MUST allow viewing and exporting only.
- **FR-005**: Every payroll action (employee added or changed, pay changed, run created, approved, sent back, cancelled, paid, advance recorded, settings changed) MUST be written to the Activity Log under a Payroll category, with who did it and when.

**Employees**

- **FR-006**: Users MUST be able to add, edit, search and mark inactive employees, with: name (required), phone, job title, start date, pay type, usual pay amount, payment method and its details, and optionally SSNIT number and Ghana Card number.
- **FR-007**: The system MUST support these pay types from the first version: monthly salary (fixed amount per month), daily rate (amount × days worked in the run) and weekly wage (amount × weeks in the run, adjustable).
- **FR-008**: An employee MAY be linked to one staff login of the same business; payroll MUST NOT require a login.
- **FR-009**: Users MUST be able to give an employee recurring allowances and recurring deductions with a name and an amount, applied to every new run until removed.
- **FR-010**: Employees MUST NOT be deletable once they appear in any pay run; they can only be made inactive.

**Pay runs**

- **FR-011**: Users MUST be able to start a pay run for a chosen period; it MUST start as Draft with one line per active employee, filled in from their usual pay, recurring items and outstanding advance repayments.
- **FR-012**: In a draft run, users MUST be able to change each line's days or units worked, add bonus, overtime, other allowances and one-off deductions, add or remove employees, and see gross pay, total deductions and net pay per line and for the whole run.
- **FR-013**: The system MUST warn before creating a second run that covers the same period for the same employee.
- **FR-014**: A run MUST move through Draft → Approved → Paid, and MAY be Cancelled before it is paid. Approved runs MUST NOT be editable unless sent back to Draft. Paid runs MUST NOT be editable or cancellable.
- **FR-015**: Users MUST be able to mark a run paid as a whole or line by line, recording the payment method and date for each line; the run is Paid when every line is paid.
- **FR-016**: When pay is marked paid, the system MUST record it as a single business expense in a "Salaries" category for the run total actually paid on that date, linked back to the run, so it appears in Expenses and profit reports.
- **FR-017**: Each run line MUST keep its own copy of every amount, so later changes to an employee's pay or to settings never change past runs or payslips.

**Payslips and exports**

- **FR-018**: Users MUST be able to view, print and save as PDF a payslip for any line of a run, showing business name, employee, period, each earning and deduction, net pay, and payment method and date when paid.
- **FR-019**: Users MUST be able to export a run as a spreadsheet (CSV) and PDF with all lines and totals.
- **FR-020**: Users MUST be able to see a payroll summary by period: total gross, total deductions, total net, and (when SSNIT or PAYE is on) total employee and employer SSNIT and total PAYE.

**Advances and loans**

- **FR-021**: Users MUST be able to record an advance or loan for an employee with an amount, date, note and a repayment plan: all at the next run, or a fixed amount per run.
- **FR-022**: New runs MUST add the planned repayment as a deduction, which users can change for that run; the remaining balance MUST carry forward.
- **FR-023**: An advance repayment MUST be capped so that it never makes net pay negative.
- **FR-024**: Each employee MUST show their outstanding advance balance and repayment history.
- **FR-025**: Recording an advance MUST be treated as money paid out by the business, recorded as an expense in the "Salaries" category, and its later repayment through payroll MUST NOT be counted as a second expense.

**Statutory deductions (Ghana)**

- **FR-026**: The owner MUST be able to switch SSNIT and PAYE on or off separately for the business, in the first release; both are off by default.
- **FR-027**: When SSNIT is on, runs MUST calculate the employee SSNIT share as a deduction and the employer SSNIT share as a separate business cost, for every covered employee. When PAYE is on, runs MUST calculate PAYE from the tax bands, after the employee SSNIT share is taken off where SSNIT is on.
- **FR-028**: SSNIT rates and PAYE bands MUST be editable by the owner in Settings, filled in with the current Ghana values at release.
- **FR-029**: Each employee MUST be markable as not covered by SSNIT and/or PAYE.
- **FR-030**: When SSNIT is on, paying a run MUST also record the employer SSNIT cost as a business expense.

**Settings**

- **FR-031**: The owner MUST be able to set the usual pay cycle (monthly or weekly) and payday, used to suggest the next run's period.

### Key Entities

- **Employee**: a person the business pays. Name, contact, job title, start date, active status, pay type, usual pay amount, payment method and details, optional SSNIT and Ghana Card numbers, statutory coverage, optional link to a staff login. Belongs to one business.
- **Recurring pay item**: an allowance or deduction attached to an employee, with a name and an amount, added to every new run.
- **Pay run**: one payroll for one period in one business. Period start and end, status (Draft, Approved, Paid, Cancelled), totals, who created, approved and paid it, and when.
- **Pay run line**: one employee's pay in one run. Days or units worked, each earning and deduction as copied at the time, gross, total deductions, net, employer costs, and payment method, date and status.
- **Advance / loan**: money given to an employee ahead of pay. Amount, date, note, repayment plan, amount repaid and outstanding balance, linked to the run lines that repaid it.
- **Payroll settings**: per business. Pay cycle, payday, SSNIT on or off, PAYE on or off, SSNIT rates and PAYE bands.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: An owner with 10 employees can create, review, approve and mark paid a monthly pay run in under 10 minutes the first time, and under 5 minutes in later months.
- **SC-002**: 100% of paid pay runs appear in Expenses and profit reports for the date they were paid, with no manual expense entry.
- **SC-003**: A payslip opened at any later date always shows exactly the amounts paid in that run (0 differences in spot checks of old runs after pay changes).
- **SC-004**: Cashiers cannot see any payroll figure anywhere in the app (0 payroll screens, totals or exports reachable from a cashier account).
- **SC-005**: Outstanding advance balances always equal the amount given minus repayments recorded (checked across 3 consecutive runs with partial repayments).
- **SC-006**: When SSNIT and PAYE are on, SSNIT and PAYE per employee match a hand calculation from the published rates to the pesewa.
- **SC-007**: Every payroll change can be traced in the Activity Log to the person and time it was made.

## Assumptions

- Users are the business owner, and managers where the owner grants Payroll access (with full payroll rights except usual pay and settings); workers do not log in to see their own payslips in this version.
- Amounts are in the business's currency, with two decimal places, as elsewhere in GeoStella.
- Paying a run records one total "Salaries" expense per payment date, not one per employee.
- Payroll records payments made outside GeoStella (cash, MoMo, bank); it does not send money.
- No automatic attendance or clock-in; days worked are typed in by the person running payroll.
- No automatic pro-rating for mid-period starters or leavers in the first version; the owner adjusts the line.
- Corrections to a paid run are made in a later run, not by editing the paid run.
- Payroll is available to every business type (Shop and Restaurant) and follows the same subscription read-only rules as the rest of the app.
- Payroll records follow the same retention as other business records (kept until the business is deleted).
