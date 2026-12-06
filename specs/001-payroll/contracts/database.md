# Contract: Database access (PostgREST)

The app talks to payroll through PostgREST tables and three functions. Entities and fields are in [data-model.md](../data-model.md).

## Helpers

| Helper | Returns true when |
|---|---|
| `can_use_payroll(b uuid)` | `has_business_permission('payroll', b)` **and** `business_role_for(b) in ('owner','manager')` |
| `is_payroll_owner(b uuid)` | `business_role_for(b) = 'owner'` and `can_access_business(b)` |

Both are `stable security definer`, `search_path = public`, and executable by `authenticated` only.

## Row security

| Table | select | insert | update | delete |
|---|---|---|---|---|
| payroll_settings | can_use_payroll | is_payroll_owner | is_payroll_owner | none |
| payroll_employees | can_use_payroll | can_use_payroll | can_use_payroll (+ trigger: pay changes owner-only) | is_payroll_owner (blocked by FK once used) |
| payroll_employee_items | can_use_payroll | can_use_payroll | can_use_payroll | can_use_payroll |
| payroll_runs | can_use_payroll | can_use_payroll | can_use_payroll (+ status trigger) | none (cancel instead) |
| payroll_run_lines | can_use_payroll | can_use_payroll (run must be draft) | can_use_payroll (run must be draft) | can_use_payroll (run must be draft) |
| payroll_advances | can_use_payroll | via `payroll_record_advance` only | can_use_payroll (note and plan only, while open) | none |
| payroll_advance_repayments | can_use_payroll | can_use_payroll (line's run must be draft) | can_use_payroll (draft) | can_use_payroll (draft) |

All tables also carry the billing read-only trigger, so a read-only business can only select.

## Functions (RPC)

### `payroll_pay_lines(p_run uuid, p_lines jsonb, p_paid_on date) returns jsonb`

- `p_lines` is a list of `{ "line_id": uuid, "payment_method": "Cash" | "MoMo" | "Cheque" | "Bank Transfer" }`. An empty list means every unpaid line, using each line's own method.
- **Requires**: `can_use_payroll`, run status `approved` (or `paid` with unpaid lines left), and the lines belong to the run and are unpaid.
- **Effects, in one transaction**:
  1. Mark the lines paid with method and date.
  2. Create the "Salaries" expense category if missing.
  3. Insert one Salaries expense for the sum of their `net_pay`, plus one for the sum of `ssnit_employer` when greater than 0. The expense's `paid_by` is the most used method, and `payroll_run_id` is set.
  4. Set `expense_id` on the lines, and mark their advance repayments `counted`, updating each advance's `repaid` and `status`.
  5. Set the run `paid` and `paid_at` when no unpaid lines remain.
- **Returns**: `{ "paid_lines": n, "expense_ids": [...], "run_status": "approved" | "paid" }`.
- **Errors**: these surface through `friendlyErrorMessage`. `PAYROLL_RUN_NOT_APPROVED`, `PAYROLL_LINE_ALREADY_PAID`, `PAYROLL_NO_ACCESS`.

### `payroll_record_advance(p_business uuid, p_employee uuid, p_kind text, p_amount numeric, p_given_on date, p_plan text, p_instalment numeric, p_method text, p_note text) returns uuid`

- **Requires**: `can_use_payroll`, an active employee of the same business, and valid amount and plan.
- **Effects**: inserts the advance, plus one Salaries expense "Advance: <name>" (or "Loan: <name>") with `payroll_advance_id`.
- **Returns**: the advance id.

### `payroll_set_run_status(p_run uuid, p_status text, p_reason text default null) returns void`

- **Allowed transitions**: `draft→approved`, `approved→draft`, `draft|approved→cancelled` (no paid lines; reason required).
- **Approve checks**: at least one line, every `net_pay ≥ 0`, and no employee overlaps another open run.
- **Records**: `approved_by/at` or `cancelled_by/at/reason`.

## Triggers (summary)

- **`payroll_employees_guard`**: refuses changes to `pay_type` or `pay_amount` by non-owners; checks `linked_user_id` is a member of the business; sets `created_by` / `created_by_name`.
- **`payroll_runs_guard`**: refuses status changes made outside the allowed transitions; refuses edits to a `paid` or `cancelled` run; snapshots settings on insert.
- **`payroll_run_lines_guard`**: refuses amount changes unless the run is `draft`, and payment field changes outside `payroll_pay_lines`; checks the totals add up; refuses period overlaps for the same employee.
- **`payroll_run_lines_totals`**: after any change, recalculates the run's totals and `employee_count`.

## Realtime

Add `payroll_settings`, `payroll_employees`, `payroll_employee_items`, `payroll_runs`, `payroll_run_lines`, `payroll_advances` and `payroll_advance_repayments` to `WATCHED` in `server/src/realtime.js`. Clients filter by `business_id`, as Deliveries does.
