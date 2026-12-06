// Pay calculator tests. Expected figures are worked out by hand (see the comments) from the
// GRA 2026 monthly PAYE bands and SSNIT 5.5% / 13% (specs/001-payroll/research.md R8).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const calc = await jiti.import('../src/lib/payrollCalc.ts');
const { calcLine, payeFor, round2, planAdvanceRepayments, suggestNextPeriod, DEFAULT_STATUTORY } = calc;

const OFF = { ...DEFAULT_STATUTORY, ssnitEnabled: false, payeEnabled: false };
const ON = { ...DEFAULT_STATUTORY, ssnitEnabled: true, payeEnabled: true };
const base = { payType: 'monthly', rate: 0, units: 1, earnings: [], deductions: [], ssnitCovered: true, payeCovered: true, cycle: 'monthly' };

test('round2 rounds half-up at the pesewa', () => {
  assert.equal(round2(375.725), 375.73);
  assert.equal(round2(4 + 10 + 361.725), 375.73);
  assert.equal(round2(0.005), 0.01);
  assert.equal(round2(1.004), 1);
});

test('₵3,000 monthly with SSNIT and PAYE', () => {
  // SSNIT 5.5% of 3,000 = 165.00; taxable 2,835.00
  // PAYE = 0 + 5% of 80 (4.00) + 10% of 100 (10.00) + 17.5% of 2,067 (361.725) = 375.725 -> 375.73
  // Net = 3,000 - 165.00 - 375.73 = 2,459.27; employer SSNIT 13% = 390.00
  const r = calcLine({ ...base, rate: 3000 }, ON);
  assert.equal(r.basePay, 3000);
  assert.equal(r.grossPay, 3000);
  assert.equal(r.ssnitEmployee, 165);
  assert.equal(r.paye, 375.73);
  assert.equal(r.netPay, 2459.27);
  assert.equal(r.ssnitEmployer, 390);
  assert.equal(r.totalDeductions, 540.73);
  assert.deepEqual(r.deductions.filter((d) => d.kind === 'statutory').map((d) => d.code), ['ssnit', 'paye']);
});

test('daily ₵80 × 22 days, nothing statutory', () => {
  const r = calcLine({ ...base, payType: 'daily', rate: 80, units: 22 }, OFF);
  assert.equal(r.grossPay, 1760);
  assert.equal(r.netPay, 1760);
  assert.equal(r.deductions.length, 0);
});

test('allowances and bonus count towards gross, SSNIT only on basic pay', () => {
  // Basic 2,000 + transport 300 + bonus 200 = gross 2,500. SSNIT 5.5% of 2,000 = 110.00
  // Taxable 2,390: 0 + 4 + 10 + 17.5% of 1,622 (283.85) = 297.85
  const r = calcLine({
    ...base,
    rate: 2000,
    earnings: [{ name: 'Transport', amount: 300, kind: 'recurring' }, { name: 'Bonus', amount: 200, kind: 'bonus' }],
  }, ON);
  assert.equal(r.totalEarnings, 500);
  assert.equal(r.grossPay, 2500);
  assert.equal(r.ssnitEmployee, 110);
  assert.equal(r.paye, 297.85);
  assert.equal(r.netPay, 2092.15); // 2,500 - 110.00 - 297.85
});

test('PAYE band edges (monthly)', () => {
  const bands = DEFAULT_STATUTORY.payeBands;
  assert.equal(payeFor(588, bands), 0);
  assert.equal(payeFor(668, bands), 4);
  assert.equal(payeFor(768, bands), 14);
  assert.equal(payeFor(3668, bands), 521.5);
  assert.equal(payeFor(19668, bands), 4521.5);
  assert.equal(payeFor(50000, bands), 13621.1);
  // 50,100: 13,621.10 + 35% of 100 = 13,656.10
  assert.equal(payeFor(50100, bands), 13656.1);
  assert.equal(payeFor(0, bands), 0);
});

test('weekly runs scale the monthly bands by 12/52', () => {
  // Weekly ₵400, PAYE only. Scaled first band 588 × 12/52 = 135.69..., next 80 × 12/52 = 18.46..., next 100 × 12/52 = 23.07...
  // 400 sits in the 17.5% band: 5% × 18.4615 + 10% × 23.0769 + 17.5% × (400 - 177.2308) = 0.9231 + 2.3077 + 38.9846 = 42.2154 -> 42.22
  const r = calcLine({ ...base, payType: 'weekly', rate: 400, units: 1, cycle: 'weekly' }, { ...OFF, payeEnabled: true });
  assert.equal(r.paye, 42.22);
  assert.equal(r.netPay, 357.78);
});

test('SSNIT is capped at the maximum insurable earnings', () => {
  // Basic 80,000 > cap 69,000: employee 5.5% × 69,000 = 3,795.00; employer 13% × 69,000 = 8,970.00
  const r = calcLine({ ...base, rate: 80000 }, { ...OFF, ssnitEnabled: true });
  assert.equal(r.ssnitEmployee, 3795);
  assert.equal(r.ssnitEmployer, 8970);
});

test('employees not covered get no SSNIT or PAYE', () => {
  const r = calcLine({ ...base, rate: 3000, ssnitCovered: false, payeCovered: false }, ON);
  assert.equal(r.ssnitEmployee, 0);
  assert.equal(r.paye, 0);
  assert.equal(r.ssnitEmployer, 0);
  assert.equal(r.netPay, 3000);
});

test('PAYE taxed on gross minus SSNIT; SSNIT-exempt staff are taxed on full gross', () => {
  const r = calcLine({ ...base, rate: 3000, ssnitCovered: false }, ON);
  assert.equal(r.paye, payeFor(3000, DEFAULT_STATUTORY.payeBands));
});

test('advance repayment is capped so net pay never goes below zero', () => {
  const r = calcLine({
    ...base,
    rate: 500,
    deductions: [
      { name: 'Uniform', amount: 100, kind: 'one_off' },
      { name: 'Advance repayment', amount: 900, kind: 'advance', advanceId: 'a1' },
    ],
  }, OFF);
  const advance = r.deductions.find((d) => d.kind === 'advance');
  assert.equal(advance.amount, 400);
  assert.equal(r.netPay, 0);
  assert.equal(r.problem, undefined);
});

test('other deductions larger than pay are reported as a problem', () => {
  const r = calcLine({ ...base, rate: 500, deductions: [{ name: 'Damage', amount: 800, kind: 'one_off' }] }, OFF);
  assert.ok(r.netPay < 0);
  assert.match(r.problem, /more than/);
});

test('planAdvanceRepayments: next run takes the balance, per run takes the instalment', () => {
  const items = planAdvanceRepayments([
    { advanceId: 'a', kind: 'advance', balance: 300, plan: 'per_run', instalment: 100 },
    { advanceId: 'b', kind: 'loan', balance: 50, plan: 'per_run', instalment: 100 },
    { advanceId: 'c', kind: 'advance', balance: 120, plan: 'next_run', instalment: null },
    { advanceId: 'd', kind: 'advance', balance: 0, plan: 'next_run', instalment: null },
  ]);
  assert.deepEqual(items.map((i) => [i.advanceId, i.amount]), [['a', 100], ['b', 50], ['c', 120]]);
  assert.ok(items.every((i) => i.kind === 'advance'));
});

test('three runs at ₵100 repay a ₵300 advance', () => {
  let balance = 300;
  for (let run = 0; run < 3; run += 1) {
    const [item] = planAdvanceRepayments([{ advanceId: 'a', kind: 'advance', balance, plan: 'per_run', instalment: 100 }]);
    const r = calcLine({ ...base, rate: 1000, deductions: [item] }, OFF);
    balance = round2(balance - r.deductions[0].amount);
  }
  assert.equal(balance, 0);
  assert.equal(planAdvanceRepayments([{ advanceId: 'a', kind: 'advance', balance, plan: 'per_run', instalment: 100 }]).length, 0);
});

test('suggestNextPeriod: month after the last run, or this month', () => {
  assert.deepEqual(suggestNextPeriod('monthly', '2026-11-30', new Date(2026, 11, 6)), { start: '2026-12-01', end: '2026-12-31', label: 'December 2026' });
  assert.deepEqual(suggestNextPeriod('monthly', null, new Date(2026, 1, 10)), { start: '2026-02-01', end: '2026-02-28', label: 'February 2026' });
  // Weekly: the day after the last run, for 7 days.
  assert.deepEqual(suggestNextPeriod('weekly', '2026-12-06', new Date(2026, 11, 6)), { start: '2026-12-07', end: '2026-12-13', label: 'Week of 7 Dec 2026' });
  // Weekly with no history: Monday of this week (6 Dec 2026 is a Sunday -> Monday 30 Nov).
  assert.deepEqual(suggestNextPeriod('weekly', null, new Date(2026, 11, 6)), { start: '2026-11-30', end: '2026-12-06', label: 'Week of 30 Nov 2026' });
});
