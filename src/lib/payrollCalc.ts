// Pure pay calculator for Payroll. No imports, so tests can load it directly.
//
//   gross     = rate × units (basic pay) + earnings (allowances, bonus, overtime…)
//   SSNIT     = employee % of basic pay, capped at the maximum insurable earnings (when on)
//   PAYE      = graduated bands on (gross − employee SSNIT) (when on)
//   net       = gross − SSNIT − PAYE − other deductions − advance repayments
//
// Advance repayments are capped so net pay never drops below zero. Each line figure is rounded to
// the pesewa, half-up. Bands are monthly; weekly runs scale them (and the SSNIT cap) by 12/52.
// Rates: specs/001-payroll/research.md R8 (GRA, effective 1 September 2026).

export type PayType = 'monthly' | 'daily' | 'weekly';
export type PayCycle = 'monthly' | 'weekly';

export interface PayItem {
  name: string;
  amount: number;
  /** earnings: recurring | bonus | overtime | one_off; deductions: recurring | one_off | advance | statutory */
  kind?: string;
  code?: 'ssnit' | 'paye';
  advanceId?: string;
}

export interface PayeBand {
  /** Width of the band in cedis per month; null for the last (open-ended) band. */
  width: number | null;
  /** Percent, e.g. 17.5 */
  rate: number;
}

export interface StatutorySettings {
  ssnitEnabled: boolean;
  ssnitEmployeeRate: number;
  ssnitEmployerRate: number;
  ssnitMonthlyCap: number;
  payeEnabled: boolean;
  payeBands: PayeBand[];
}

export const DEFAULT_PAYE_BANDS_2026: PayeBand[] = [
  { width: 588, rate: 0 },
  { width: 80, rate: 5 },
  { width: 100, rate: 10 },
  { width: 2900, rate: 17.5 },
  { width: 16000, rate: 25 },
  { width: 30332, rate: 30 },
  { width: null, rate: 35 },
];

export const DEFAULT_STATUTORY: StatutorySettings = {
  ssnitEnabled: false,
  ssnitEmployeeRate: 5.5,
  ssnitEmployerRate: 13,
  ssnitMonthlyCap: 69000,
  payeEnabled: false,
  payeBands: DEFAULT_PAYE_BANDS_2026,
};

const WEEKLY_SCALE = 12 / 52;

/** Rounds to 2 decimals, half-up, ignoring floating-point noise (375.725 → 375.73). */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clean = Number(value.toFixed(6));
  const sign = clean < 0 ? -1 : 1;
  return sign * Number(`${Math.round(Number(`${Math.abs(clean)}e2`))}e-2`);
}

const money = (value: unknown) => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
};

const sum = (items: PayItem[]) => round2(items.reduce((total, item) => total + money(item.amount), 0));

/** PAYE on a chargeable amount for one period, using bands already scaled to that period. */
export function payeFor(taxable: number, bands: PayeBand[], scale = 1): number {
  let remaining = Math.max(0, taxable);
  let tax = 0;
  for (const band of bands) {
    if (remaining <= 0) break;
    const width = band.width === null || band.width === undefined ? Infinity : Math.max(0, band.width) * scale;
    const portion = Math.min(remaining, width);
    tax += (portion * Math.max(0, band.rate)) / 100;
    remaining -= portion;
  }
  return round2(tax);
}

export interface LineInput {
  payType: PayType;
  /** Usual pay per month / day / week. */
  rate: number;
  /** 1 for a monthly salary (or a part, e.g. 0.5); days or weeks worked otherwise. */
  units: number;
  earnings: PayItem[];
  /** Recurring, one-off and advance deductions. Statutory items are ignored and recalculated. */
  deductions: PayItem[];
  ssnitCovered: boolean;
  payeCovered: boolean;
  cycle: PayCycle;
}

export interface LineResult {
  basePay: number;
  earnings: PayItem[];
  totalEarnings: number;
  grossPay: number;
  ssnitEmployee: number;
  paye: number;
  ssnitEmployer: number;
  /** Statutory items first, then the others, with advance repayments capped. */
  deductions: PayItem[];
  totalDeductions: number;
  netPay: number;
  /** Set when deductions other than advances are more than the pay. */
  problem?: string;
}

export function calcLine(input: LineInput, settings: StatutorySettings): LineResult {
  const scale = input.cycle === 'weekly' ? WEEKLY_SCALE : 1;
  const basePay = round2(money(input.rate) * Math.max(0, Number(input.units) || 0));
  const earnings = input.earnings
    .filter((item) => item.name.trim() !== '')
    .map((item) => ({ ...item, name: item.name.trim(), amount: money(item.amount) }));
  const totalEarnings = sum(earnings);
  const grossPay = round2(basePay + totalEarnings);

  const ssnitOn = settings.ssnitEnabled && input.ssnitCovered;
  const ssnitBase = Math.min(basePay, Math.max(0, settings.ssnitMonthlyCap) * scale);
  const ssnitEmployee = ssnitOn ? round2((ssnitBase * settings.ssnitEmployeeRate) / 100) : 0;
  const ssnitEmployer = ssnitOn ? round2((ssnitBase * settings.ssnitEmployerRate) / 100) : 0;

  const payeOn = settings.payeEnabled && input.payeCovered;
  const paye = payeOn ? payeFor(grossPay - ssnitEmployee, settings.payeBands, scale) : 0;

  const statutory: PayItem[] = [];
  if (ssnitEmployee > 0) statutory.push({ name: 'SSNIT (employee)', amount: ssnitEmployee, kind: 'statutory', code: 'ssnit' });
  if (paye > 0) statutory.push({ name: 'PAYE income tax', amount: paye, kind: 'statutory', code: 'paye' });

  const cleaned = input.deductions
    .filter((item) => item.kind !== 'statutory' && item.name.trim() !== '')
    .map((item) => ({ ...item, name: item.name.trim(), amount: money(item.amount) }));
  const others = cleaned.filter((item) => item.kind !== 'advance');
  let available = round2(grossPay - sum(statutory) - sum(others));
  const advances = cleaned
    .filter((item) => item.kind === 'advance')
    .map((item) => {
      const amount = round2(Math.max(0, Math.min(item.amount, available)));
      available = round2(available - amount);
      return { ...item, amount };
    })
    .filter((item) => item.amount > 0);

  const deductions = [...statutory, ...others, ...advances];
  const totalDeductions = sum(deductions);
  const netPay = round2(grossPay - totalDeductions);
  return {
    basePay,
    earnings,
    totalEarnings,
    grossPay,
    ssnitEmployee,
    paye,
    ssnitEmployer,
    deductions,
    totalDeductions,
    netPay,
    problem: netPay < 0 ? 'Deductions are more than the pay for this period.' : undefined,
  };
}

export interface OpenAdvance {
  advanceId: string;
  kind: 'advance' | 'loan';
  /** What is still owed. */
  balance: number;
  plan: 'next_run' | 'per_run';
  instalment: number | null;
}

/** The repayment deductions to add to a new run line for an employee's open advances. */
export function planAdvanceRepayments(advances: OpenAdvance[]): PayItem[] {
  return advances
    .map((adv) => {
      const balance = money(adv.balance);
      const due = adv.plan === 'per_run' ? Math.min(money(adv.instalment ?? 0), balance) : balance;
      return {
        name: adv.kind === 'loan' ? 'Loan repayment' : 'Advance repayment',
        amount: round2(due),
        kind: 'advance',
        advanceId: adv.advanceId,
      };
    })
    .filter((item) => item.amount > 0);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n: number) => String(n).padStart(2, '0');
/** Local date → "YYYY-MM-DD". */
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = (value: string) => {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** A label for any period: "December 2026" for a whole month, otherwise "Week of 7 Dec 2026" or a range. */
export function periodLabel(start: string, end: string): string {
  const s = parseIso(start);
  const e = parseIso(end);
  const lastOfMonth = new Date(s.getFullYear(), s.getMonth() + 1, 0).getDate();
  if (s.getDate() === 1 && e.getFullYear() === s.getFullYear() && e.getMonth() === s.getMonth() && e.getDate() === lastOfMonth) {
    return `${MONTHS[s.getMonth()]} ${s.getFullYear()}`;
  }
  const days = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  if (days === 7) return `Week of ${s.getDate()} ${SHORT_MONTHS[s.getMonth()]} ${s.getFullYear()}`;
  return `${s.getDate()} ${SHORT_MONTHS[s.getMonth()]} – ${e.getDate()} ${SHORT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
}

/** The next pay period: the one after the last run, or the current month / week. */
export function suggestNextPeriod(cycle: PayCycle, lastRunEnd: string | null, today: Date = new Date()) {
  let start: Date;
  let end: Date;
  if (cycle === 'monthly') {
    const from = lastRunEnd ? parseIso(lastRunEnd) : null;
    const anchor = from ? new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1) : today;
    start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  } else {
    if (lastRunEnd) {
      const from = parseIso(lastRunEnd);
      start = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1);
    } else {
      const offset = (today.getDay() + 6) % 7; // days since Monday
      start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    }
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  }
  const s = isoDate(start);
  const e = isoDate(end);
  return { start: s, end: e, label: periodLabel(s, e) };
}

/** Units shown and edited for each pay type. */
export function unitsLabel(payType: PayType): string {
  if (payType === 'daily') return 'days';
  if (payType === 'weekly') return 'weeks';
  return 'month';
}

/** A sensible starting number of units for a pay type in a period. */
export function defaultUnits(payType: PayType, cycle: PayCycle): number {
  if (payType === 'daily') return cycle === 'weekly' ? 6 : 26;
  if (payType === 'weekly') return cycle === 'weekly' ? 1 : 4;
  return cycle === 'weekly' ? round2(12 / 52) : 1;
}
