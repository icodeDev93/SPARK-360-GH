# Quickstart: Validating Payroll

How to prove payroll works, end to end. Details of the tables and functions are in [data-model.md](./data-model.md) and [contracts/](./contracts/).

## 1. Automated checks (local)

```bash
npm run type-check
npm run lint
npm test                          # security-boundaries + payroll checks
node --test tests/payroll-calc.test.mjs
```

Expected: all pass. The calculator tests include:
- Monthly ₵3,000 basic, SSNIT and PAYE on:
  - SSNIT employee 5.5% = ₵165.00; taxable = ₵2,835.00.
  - PAYE = 0 (first 588) + 4.00 (5% of 80) + 10.00 (10% of 100) + 361.725 (17.5% of 2,067) = 375.725, which rounds half-up to **₵375.73**.
  - Net = 3,000 − 165.00 − 375.73 = **₵2,459.27**. Employer SSNIT 13% = **₵390.00**.
  - Rounding rule: calculate at full precision, round each line figure to 2 decimals half-up.
- Daily ₵80 × 22 days, nothing statutory: gross ₵1,760.00 = net.
- A ₵300 advance at ₵100 per run over three runs reaches a balance of 0. A repayment larger than net pay is capped so net is ₵0.00.
- Band edges at ₵588, ₵668, ₵768, ₵3,668, ₵19,668 and ₵50,000.

## 2. Database rules (throwaway copy of staging)

Create a copy, apply the payroll migration, and run SQL as the test owner, a manager (with and without `payroll`), and a cashier with `payroll` force-granted in overrides. Expected:

| Check | Owner | Manager + payroll | Manager without | Cashier + override |
|---|---|---|---|---|
| See employees / runs | ✅ | ✅ | ❌ (0 rows) | ❌ (0 rows) |
| Add employee with pay | ✅ | ✅ | ❌ | ❌ |
| Change an employee's pay | ✅ | ❌ error | ❌ | ❌ |
| Change payroll settings | ✅ | ❌ | ❌ | ❌ |
| Approve / pay a run | ✅ | ✅ | ❌ | ❌ |
| Edit a line in an approved or paid run | ❌ | ❌ | ❌ | ❌ |
| Another business's payroll | ❌ | ❌ | ❌ | ❌ |

Also check:
- paying a run creates one Salaries expense equal to total net, plus an employer SSNIT expense when SSNIT is on;
- a read-only (billing-locked) business refuses every write;
- the copy is dropped afterwards.

## 3. Staging walk-through (after deploy)

1. As owner, give a manager the Payroll permission in Settings → Role Permissions. Confirm it cannot be ticked for attendants.
2. **Employees**: add a monthly ₵2,500 cook (MoMo), a daily ₵80 cleaner (Cash), and a weekly ₵400 rider.
3. **Run**: start "December 2026". Enter 22 days for the cleaner, add a ₵200 bonus for the cook, approve, then mark all paid by MoMo/Cash.
   - Expected: the run shows Paid, and Expenses shows one Salaries entry equal to total net.
   - Expected: the Activity Log shows created, approved and paid.
4. **Payslip**: open the cook's payslip, then change the cook's pay to ₵2,800. Reopen the payslip: it still shows ₵2,500.
5. **Advance**: record a ₵300 advance for the rider at ₵100 per run. The next draft run shows a ₵100 deduction.
6. **Settings**: switch on SSNIT and PAYE, and start a new run. Covered staff show SSNIT and PAYE, and the employer SSNIT appears as a cost.
7. **Manager**: log in as the manager. They can run payroll, but the pay field is locked on existing employees and the Payroll settings tab is hidden.
8. **Attendant**: log in as an attendant. No Payroll menu, and `/payroll` redirects away.
