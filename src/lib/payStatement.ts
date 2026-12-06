import { escapePrintHtml as esc, printHtml } from '@/lib/printDocument';
import { round2 } from '@/lib/payrollCalc';
import type { PayslipBusiness } from '@/lib/payslip';
import type { PayrollAdvance, PayrollAdvanceRepayment, PayrollEmployee, PayRun, PayRunLine } from '@/types/erp';

// An employee pay statement works like a bank statement: an opening balance, every payment to
// the employee in date order, and a closing balance. The running balance is what the employee
// owes the business in advances and loans: an advance raises it and a repayment taken from
// pay lowers it. Only money actually paid is listed (paid pay-run lines and advances given).

export interface StatementEntry {
  key: string;
  date: string;
  kind: 'pay' | 'advance';
  description: string;
  detail: string;
  /** The pay period, for pay entries. */
  period: { start: string; end: string } | null;
  gross: number;
  ssnit: number;
  paye: number;
  repaid: number;
  otherDeductions: number;
  /** Money handed to the employee: net pay, or the advance amount. */
  paidOut: number;
  advanceGiven: number;
  /** Advances still owed after this entry. */
  balance: number;
  method: string;
}

export interface Statement {
  employee: PayrollEmployee;
  from: string;
  to: string;
  openingBalance: number;
  closingBalance: number;
  entries: StatementEntry[];
  totals: { gross: number; ssnit: number; paye: number; repaid: number; otherDeductions: number; net: number; advanceGiven: number; paidOut: number; payments: number };
  /** Lines in the period that are approved or in a draft but not paid yet (not part of the statement). */
  pending: { label: string; net: number }[];
}

export function buildStatement(input: {
  employee: PayrollEmployee;
  from: string;
  to: string;
  runs: PayRun[];
  lines: PayRunLine[];
  advances: PayrollAdvance[];
  repayments: PayrollAdvanceRepayment[];
}): Statement {
  const { employee, from, to } = input;
  const runById = new Map(input.runs.map((r) => [r.runId, r]));
  const myLines = input.lines.filter((l) => l.employeeId === employee.employeeId);
  const lineById = new Map(myLines.map((l) => [l.lineId, l]));
  const myAdvances = input.advances.filter((a) => a.employeeId === employee.employeeId);
  const myAdvanceIds = new Set(myAdvances.map((a) => a.advanceId));
  const myRepayments = input.repayments.filter((r) => myAdvanceIds.has(r.advanceId));
  const repaymentDate = (r: PayrollAdvanceRepayment) => lineById.get(r.lineId)?.paidOn ?? r.createdAt.slice(0, 10);

  const repaidByLine = new Map<string, number>();
  for (const r of myRepayments) repaidByLine.set(r.lineId, (repaidByLine.get(r.lineId) ?? 0) + r.amount);

  const openingBalance = round2(
    myAdvances.filter((a) => a.givenOn < from).reduce((s, a) => s + a.amount, 0)
    - myRepayments.filter((r) => repaymentDate(r) < from).reduce((s, r) => s + r.amount, 0),
  );

  type Raw = Omit<StatementEntry, 'balance'> & { order: number };
  const raw: Raw[] = [];
  for (const a of myAdvances) {
    if (a.givenOn < from || a.givenOn > to) continue;
    raw.push({
      key: `a:${a.advanceId}`,
      order: 0,
      date: a.givenOn,
      kind: 'advance',
      description: a.kind === 'loan' ? 'Loan given' : 'Salary advance given',
      detail: [a.plan === 'per_run' && a.instalment ? `Repay ${a.instalment.toFixed(2)} per pay run` : 'Repay from next pay run', a.note].filter(Boolean).join(' · '),
      period: null,
      gross: 0, ssnit: 0, paye: 0, repaid: 0, otherDeductions: 0,
      paidOut: a.amount,
      advanceGiven: a.amount,
      method: '',
    });
  }
  for (const l of myLines) {
    if (l.paymentStatus !== 'paid' || !l.paidOn || l.paidOn < from || l.paidOn > to) continue;
    const run = runById.get(l.runId);
    const repaid = round2(repaidByLine.get(l.lineId) ?? l.deductions.filter((d) => d.kind === 'advance').reduce((s, d) => s + d.amount, 0));
    raw.push({
      key: `l:${l.lineId}`,
      order: 1,
      date: l.paidOn,
      kind: 'pay',
      description: `Pay: ${run?.label ?? 'Pay run'}`,
      detail: '',
      period: run ? { start: run.periodStart, end: run.periodEnd } : null,
      gross: l.grossPay,
      ssnit: l.ssnitEmployee,
      paye: l.paye,
      repaid,
      otherDeductions: round2(l.totalDeductions - l.ssnitEmployee - l.paye - repaid),
      paidOut: l.netPay,
      advanceGiven: 0,
      method: l.paymentMethod,
    });
  }
  raw.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  let balance = openingBalance;
  const entries: StatementEntry[] = raw.map((r) => {
    const { order, ...e } = r;
    void order;
    balance = round2(balance + e.advanceGiven - e.repaid);
    return { ...e, balance };
  });

  const sum = (pick: (e: StatementEntry) => number) => round2(entries.reduce((s, e) => s + pick(e), 0));
  const pays = entries.filter((e) => e.kind === 'pay');
  const pending = myLines
    .filter((l) => l.paymentStatus === 'unpaid')
    .map((l) => ({ line: l, run: runById.get(l.runId) }))
    .filter(({ run }) => run && run.status !== 'cancelled' && run.periodEnd >= from && run.periodStart <= to)
    .map(({ line, run }) => ({ label: `${run!.label} (${run!.status === 'draft' ? 'draft' : 'approved, not paid'})`, net: line.netPay }));

  return {
    employee,
    from,
    to,
    openingBalance,
    closingBalance: balance,
    entries,
    totals: {
      gross: sum((e) => e.gross),
      ssnit: sum((e) => e.ssnit),
      paye: sum((e) => e.paye),
      repaid: sum((e) => e.repaid),
      otherDeductions: sum((e) => e.otherDeductions),
      net: round2(pays.reduce((s, e) => s + e.paidOut, 0)),
      advanceGiven: sum((e) => e.advanceGiven),
      paidOut: sum((e) => e.paidOut),
      payments: pays.length,
    },
    pending,
  };
}

const fmtDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const absoluteUrl = (src: string) => {
  if (!src || src.startsWith('data:')) return src;
  try { return new URL(src, window.location.href).href; } catch { return src; }
};

/** Prints the statement on A4, laid out like a bank statement. */
export function printStatement(st: Statement, business: PayslipBusiness, money: (n: number) => string) {
  const theme = business.receiptTheme;
  const accent = theme === 'classic' ? '#1e293b' : theme === 'minimal' ? '#475569' : '#2656de';
  const name = business.name.trim() || 'Business';
  const e = st.employee;
  const logo = business.logoUrl
    ? `<img src="${esc(absoluteUrl(business.logoUrl))}" alt="${esc(name)} logo" />`
    : `<span>${esc(name.charAt(0).toUpperCase())}</span>`;
  const contact = [business.address, business.phone, business.email].map((v) => v.trim()).filter(Boolean).map(esc).join('<br/>');
  const account = e.paymentMethod === 'MoMo' ? `MoMo${e.momoNumber ? ` ${e.momoNumber}` : ''}`
    : e.paymentMethod === 'Bank Transfer' ? [e.bankName, e.bankAccountNumber].filter(Boolean).join(' ') || 'Bank transfer'
    : e.paymentMethod;
  const neg = (n: number) => (n > 0 ? `-${money(n)}` : '');
  const showSsnit = st.totals.ssnit > 0;
  const showPaye = st.totals.paye > 0;

  const rows = st.entries.map((x) => `
    <tr>
      <td class="date">${esc(fmtDate(x.date))}</td>
      <td><b>${esc(x.description)}</b>${x.period ? `<div class="sub">${esc(fmtDate(x.period.start))} - ${esc(fmtDate(x.period.end))}</div>` : ''}${x.detail ? `<div class="sub">${esc(x.detail)}</div>` : ''}${x.method ? `<div class="sub">${esc(x.method)}</div>` : ''}</td>
      <td class="num">${x.gross ? esc(money(x.gross)) : ''}</td>
      ${showSsnit ? `<td class="num">${esc(neg(x.ssnit))}</td>` : ''}
      ${showPaye ? `<td class="num">${esc(neg(x.paye))}</td>` : ''}
      <td class="num">${esc(neg(x.repaid))}</td>
      <td class="num">${esc(neg(x.otherDeductions))}</td>
      <td class="num strong">${esc(money(x.paidOut))}</td>
      <td class="num">${esc(money(x.balance))}</td>
    </tr>`).join('');
  const cols = 7 + (showSsnit ? 1 : 0) + (showPaye ? 1 : 0);

  printHtml(`<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Pay statement ${esc(e.fullName)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 10.5px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 12px; border-bottom: 3px solid ${accent}; }
  .biz { display: flex; gap: 12px; align-items: center; }
  .mark { width: 56px; height: 56px; border: 1px solid #e2e8f0; border-radius: 10px; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 800; color: ${accent}; padding: 4px; overflow: hidden; flex-shrink: 0; }
  .mark img { width: 100%; height: 100%; object-fit: contain; }
  .bizname { font-size: 18px; font-weight: 800; }
  .muted { color: #64748b; line-height: 1.5; }
  .title { text-align: right; }
  .title h1 { font-size: 18px; letter-spacing: .06em; color: ${accent}; }
  .boxes { display: grid; grid-template-columns: 1.3fr 1fr; gap: 12px; margin: 14px 0; }
  .box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
  .box h3 { font-size: 9px; text-transform: uppercase; letter-spacing: .06em; color: #94a3b8; margin-bottom: 6px; }
  .kv { display: flex; justify-content: space-between; gap: 10px; padding: 2px 0; }
  .kv span:first-child { color: #64748b; }
  .kv span:last-child { font-weight: 600; text-align: right; }
  .kv.big span:last-child { font-size: 13px; font-weight: 800; color: ${accent}; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #f1f5f9; color: #475569; font-size: 9px; text-transform: uppercase; letter-spacing: .04em; text-align: left; padding: 7px 6px; border-bottom: 1px solid #cbd5e1; }
  th.num { text-align: right; }
  td { padding: 7px 6px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  tr { page-break-inside: avoid; }
  .num { text-align: right; white-space: nowrap; font-family: 'Courier New', monospace; }
  .strong { font-weight: 700; }
  .date { white-space: nowrap; }
  .sub { color: #94a3b8; font-size: 9.5px; margin-top: 1px; }
  .bal td { background: #f8fafc; font-weight: 700; }
  tfoot td { border-top: 2px solid #cbd5e1; font-weight: 800; background: #f8fafc; }
  .note { margin-top: 12px; color: #64748b; font-size: 9.5px; line-height: 1.5; }
  .foot { margin-top: 18px; text-align: center; color: #94a3b8; font-size: 9px; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head><body>
  <div class="top">
    <div class="biz"><div class="mark">${logo}</div><div><div class="bizname">${esc(name)}</div>${contact ? `<div class="muted">${contact}</div>` : ''}</div></div>
    <div class="title"><h1>PAY STATEMENT</h1><div class="muted">${esc(fmtDate(st.from))} - ${esc(fmtDate(st.to))}</div><div class="muted">Printed ${esc(fmtDate(new Date().toISOString()))}</div></div>
  </div>
  <div class="boxes">
    <div class="box">
      <h3>Employee</h3>
      <div class="kv"><span>Name</span><span>${esc(e.fullName)}</span></div>
      ${e.jobTitle ? `<div class="kv"><span>Job</span><span>${esc(e.jobTitle)}</span></div>` : ''}
      ${e.phone ? `<div class="kv"><span>Phone</span><span>${esc(e.phone)}</span></div>` : ''}
      ${e.ssnitNumber ? `<div class="kv"><span>SSNIT no.</span><span>${esc(e.ssnitNumber)}</span></div>` : ''}
      ${e.ghanaCardNumber ? `<div class="kv"><span>Ghana Card</span><span>${esc(e.ghanaCardNumber)}</span></div>` : ''}
      <div class="kv"><span>Paid by</span><span>${esc(account)}</span></div>
    </div>
    <div class="box">
      <h3>Summary</h3>
      <div class="kv"><span>Payments</span><span>${st.totals.payments}</span></div>
      <div class="kv"><span>Gross pay</span><span>${esc(money(st.totals.gross))}</span></div>
      ${showSsnit ? `<div class="kv"><span>SSNIT</span><span>-${esc(money(st.totals.ssnit))}</span></div>` : ''}
      ${showPaye ? `<div class="kv"><span>PAYE</span><span>-${esc(money(st.totals.paye))}</span></div>` : ''}
      ${st.totals.repaid ? `<div class="kv"><span>Advances repaid</span><span>-${esc(money(st.totals.repaid))}</span></div>` : ''}
      ${st.totals.otherDeductions ? `<div class="kv"><span>Other deductions</span><span>-${esc(money(st.totals.otherDeductions))}</span></div>` : ''}
      <div class="kv big"><span>Net pay received</span><span>${esc(money(st.totals.net))}</span></div>
      ${st.totals.advanceGiven ? `<div class="kv"><span>Advances / loans received</span><span>${esc(money(st.totals.advanceGiven))}</span></div>` : ''}
      <div class="kv"><span>Advances owed: opening</span><span>${esc(money(st.openingBalance))}</span></div>
      <div class="kv"><span>Advances owed: closing</span><span>${esc(money(st.closingBalance))}</span></div>
    </div>
  </div>
  <table>
    <thead><tr>
      <th>Date</th><th>Description</th><th class="num">Gross</th>
      ${showSsnit ? '<th class="num">SSNIT</th>' : ''}${showPaye ? '<th class="num">PAYE</th>' : ''}
      <th class="num">Advance repaid</th><th class="num">Other ded.</th><th class="num">Paid to employee</th><th class="num">Advance owed</th>
    </tr></thead>
    <tbody>
      <tr class="bal"><td class="date">${esc(fmtDate(st.from))}</td><td colspan="${cols - 2}">Opening balance (advances owed)</td><td class="num">${esc(money(st.openingBalance))}</td></tr>
      ${rows || `<tr><td colspan="${cols}" style="text-align:center;color:#94a3b8;padding:18px;">No payments in this period.</td></tr>`}
    </tbody>
    <tfoot><tr>
      <td colspan="2">Totals / closing balance</td>
      <td class="num">${esc(money(st.totals.gross))}</td>
      ${showSsnit ? `<td class="num">${esc(neg(st.totals.ssnit))}</td>` : ''}${showPaye ? `<td class="num">${esc(neg(st.totals.paye))}</td>` : ''}
      <td class="num">${esc(neg(st.totals.repaid))}</td><td class="num">${esc(neg(st.totals.otherDeductions))}</td>
      <td class="num">${esc(money(st.totals.paidOut))}</td><td class="num">${esc(money(st.closingBalance))}</td>
    </tr></tfoot>
  </table>
  ${st.pending.length ? `<p class="note"><b>Not yet paid (not included above):</b> ${st.pending.map((p) => `${esc(p.label)} ${esc(money(p.net))}`).join('; ')}</p>` : ''}
  <p class="note">"Paid to employee" is net pay, plus any advance or loan handed over. "Advance owed" is the running balance of advances and loans still to be repaid from pay.</p>
  <div class="foot">Confidential · ${esc(name)} · ${esc(e.fullName)}</div>
</body></html>`, {
    title: `pay-statement-${e.fullName.replace(/\s+/g, '-').toLowerCase()}`,
    windowFeatures: 'width=900,height=1000',
    activity: `Printed pay statement for ${e.fullName} (${fmtDate(st.from)} - ${fmtDate(st.to)})`,
  });
}
