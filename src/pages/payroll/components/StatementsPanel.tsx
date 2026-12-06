import { useState } from 'react';
import { isoDate } from '@/lib/payrollCalc';
import { buildStatement, printStatement, type StatementEntry } from '@/lib/payStatement';
import { exportRowsCsv } from '@/lib/exportRecords';
import type { PayslipBusiness } from '@/lib/payslip';
import type { PayrollAdvance, PayrollAdvanceRepayment, PayrollEmployee, PayRun, PayRunLine } from '@/types/erp';

interface Props {
  employees: PayrollEmployee[];
  runs: PayRun[];
  lines: PayRunLine[];
  advances: PayrollAdvance[];
  repayments: PayrollAdvanceRepayment[];
  money: (n: number) => string;
  business: PayslipBusiness;
  employeeId: string;
  onEmployeeChange: (id: string) => void;
}

type Preset = 'this_month' | 'last_month' | 'last_3' | 'last_6' | 'this_year' | 'last_year' | 'custom';

const PRESETS: { key: Preset; label: string }[] = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'last_3', label: 'Last 3 months' },
  { key: 'last_6', label: 'Last 6 months' },
  { key: 'this_year', label: 'This year' },
  { key: 'last_year', label: 'Last year' },
  { key: 'custom', label: 'Custom dates' },
];

function presetRange(preset: Preset, today = new Date()): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const end = isoDate(today);
  switch (preset) {
    case 'this_month': return { from: isoDate(new Date(y, m, 1)), to: end };
    case 'last_month': return { from: isoDate(new Date(y, m - 1, 1)), to: isoDate(new Date(y, m, 0)) };
    case 'last_3': return { from: isoDate(new Date(y, m - 2, 1)), to: end };
    case 'last_6': return { from: isoDate(new Date(y, m - 5, 1)), to: end };
    case 'last_year': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    default: return { from: `${y}-01-01`, to: end };
  }
}

const fmtDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const inputCls = 'border border-slate-200 bg-white rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400';

export default function StatementsPanel({ employees, runs, lines, advances, repayments, money, business, employeeId, onEmployeeChange }: Props) {
  const [preset, setPreset] = useState<Preset>('this_year');
  const [custom, setCustom] = useState(() => presetRange('this_year'));
  const range = preset === 'custom' ? custom : presetRange(preset);
  const validRange = range.from !== '' && range.to !== '' && range.from <= range.to;

  const sorted = [...employees].sort((a, b) => Number(b.active) - Number(a.active) || a.fullName.localeCompare(b.fullName));
  const employee = employees.find((e) => e.employeeId === employeeId) ?? null;
  const st = employee && validRange ? buildStatement({ employee, from: range.from, to: range.to, runs, lines, advances, repayments }) : null;
  const showSsnit = !!st && st.totals.ssnit > 0;
  const showPaye = !!st && st.totals.paye > 0;

  const exportCsv = () => {
    if (!st) return;
    const f2 = (n: number) => n.toFixed(2);
    exportRowsCsv<StatementEntry>({
      title: `Pay statement: ${st.employee.fullName}`,
      filename: `pay-statement-${st.employee.fullName.replace(/\s+/g, '-').toLowerCase()}-${st.from}-to-${st.to}`,
      subtitle: `${fmtDate(st.from)} - ${fmtDate(st.to)} · Opening advances owed ${f2(st.openingBalance)}`,
      rows: st.entries,
      columns: [
        { header: 'Date', value: (e) => e.date },
        { header: 'Description', value: (e) => e.description },
        { header: 'Period', value: (e) => (e.period ? `${e.period.start} to ${e.period.end}` : e.detail) },
        { header: 'Method', value: (e) => e.method },
        { header: 'Gross', value: (e) => f2(e.gross) },
        { header: 'SSNIT', value: (e) => f2(e.ssnit) },
        { header: 'PAYE', value: (e) => f2(e.paye) },
        { header: 'Advance repaid', value: (e) => f2(e.repaid) },
        { header: 'Other deductions', value: (e) => f2(e.otherDeductions) },
        { header: 'Paid to employee', value: (e) => f2(e.paidOut) },
        { header: 'Advance owed', value: (e) => f2(e.balance) },
      ],
      totals: [
        { label: 'Net pay received', value: money(st.totals.net) },
        { label: 'Advances received', value: money(st.totals.advanceGiven) },
        { label: 'Closing advances owed', value: money(st.closingBalance) },
      ],
    });
  };

  return (
    <div>
      <div className="bg-white rounded-xl border border-slate-100 p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-[1.4fr_1fr] gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Employee</label>
            <select value={employeeId} onChange={(e) => onEmployeeChange(e.target.value)} className={`${inputCls} w-full`}>
              <option value="">Choose an employee…</option>
              {sorted.map((e) => <option key={e.employeeId} value={e.employeeId}>{e.fullName}{e.active ? '' : ' (inactive)'}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Period</label>
            <select value={preset} onChange={(e) => { const p = e.target.value as Preset; if (p === 'custom') setCustom(range); setPreset(p); }} className={`${inputCls} w-full`}>
              {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </div>
        </div>
        {preset === 'custom' && (
          <div className="grid grid-cols-2 gap-3 mt-3 md:max-w-md">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">From</label>
              <input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className={`${inputCls} w-full`} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">To</label>
              <input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className={`${inputCls} w-full`} />
            </div>
          </div>
        )}
        {!validRange && <p className="text-xs text-red-500 mt-2">The start date must be on or before the end date.</p>}
      </div>

      {!employee ? (
        <div className="bg-white rounded-xl border border-slate-100 py-14 text-center">
          <i className="ri-file-list-3-line text-3xl text-slate-300"></i>
          <p className="text-sm text-slate-500 mt-2">Choose an employee to see their pay statement.</p>
          <p className="text-xs text-slate-400 mt-1">Like a bank statement: every payment and advance in the period, with the balance of advances owed.</p>
        </div>
      ) : st && (
        <>
          <div className="bg-white rounded-xl border border-slate-100 p-4 sm:p-5 mb-4">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-slate-800 font-bold text-lg truncate">{employee.fullName}</h3>
                <p className="text-xs text-slate-400 mt-0.5">{employee.jobTitle ? `${employee.jobTitle} · ` : ''}{fmtDate(st.from)} – {fmtDate(st.to)}</p>
              </div>
              <div className="flex gap-2">
                <button onClick={exportCsv} className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"><i className="ri-file-excel-2-line"></i>CSV</button>
                <button onClick={() => printStatement(st, business, money)} className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-4 py-2 text-sm font-bold text-white cursor-pointer whitespace-nowrap"><i className="ri-printer-line"></i>Print statement</button>
              </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-4">
              <Tile label="Net pay received" value={money(st.totals.net)} sub={`${st.totals.payments} ${st.totals.payments === 1 ? 'payment' : 'payments'}`} strong />
              <Tile label="Gross pay" value={money(st.totals.gross)} />
              <Tile label="Deductions" value={money(st.totals.ssnit + st.totals.paye + st.totals.repaid + st.totals.otherDeductions)} sub={[showSsnit && `SSNIT ${money(st.totals.ssnit)}`, showPaye && `PAYE ${money(st.totals.paye)}`].filter(Boolean).join(' · ') || undefined} />
              <Tile label="Advances owed" value={money(st.closingBalance)} sub={`Opening ${money(st.openingBalance)}`} />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-100 overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead>
                <tr className="text-left text-xs text-slate-400 border-b border-slate-100 bg-slate-50/60">
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Description</th>
                  <th className="px-4 py-3 font-semibold text-right">Gross</th>
                  <th className="px-4 py-3 font-semibold text-right">Deductions</th>
                  <th className="px-4 py-3 font-semibold text-right">Paid to employee</th>
                  <th className="px-4 py-3 font-semibold text-right">Advance owed</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-100 bg-slate-50/40">
                  <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{fmtDate(st.from)}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-600" colSpan={4}>Opening balance</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-700">{money(st.openingBalance)}</td>
                </tr>
                {st.entries.map((e) => {
                  const ded = e.ssnit + e.paye + e.repaid + e.otherDeductions;
                  const parts = [
                    e.ssnit > 0 && `SSNIT ${money(e.ssnit)}`,
                    e.paye > 0 && `PAYE ${money(e.paye)}`,
                    e.repaid > 0 && `Advance ${money(e.repaid)}`,
                    e.otherDeductions > 0 && `Other ${money(e.otherDeductions)}`,
                  ].filter(Boolean).join(' · ');
                  return (
                    <tr key={e.key} className="border-b border-slate-50 last:border-0 align-top">
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{fmtDate(e.date)}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                          <i className={e.kind === 'pay' ? 'ri-money-dollar-circle-line text-emerald-600' : 'ri-hand-coin-line text-amber-600'}></i>{e.description}
                        </p>
                        <p className="text-xs text-slate-400">
                          {e.period ? `${fmtDate(e.period.start)} – ${fmtDate(e.period.end)}` : e.detail}{e.method ? ` · ${e.method}` : ''}
                        </p>
                        {parts && <p className="text-xs text-slate-400">{parts}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">{e.gross ? money(e.gross) : '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-500">{ded > 0 ? `−${money(ded)}` : '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-800">{money(e.paidOut)}</td>
                      <td className={`px-4 py-2.5 text-right font-mono ${e.kind === 'advance' ? 'text-amber-700' : 'text-slate-600'}`}>{money(e.balance)}</td>
                    </tr>
                  );
                })}
                {st.entries.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No payments or advances in this period.</td></tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-100 font-bold bg-slate-50/60">
                  <td className="px-4 py-3 text-slate-800" colSpan={2}>Totals and closing balance</td>
                  <td className="px-4 py-3 text-right font-mono">{money(st.totals.gross)}</td>
                  <td className="px-4 py-3 text-right font-mono text-red-500">−{money(st.totals.ssnit + st.totals.paye + st.totals.repaid + st.totals.otherDeductions)}</td>
                  <td className="px-4 py-3 text-right font-mono">{money(st.totals.paidOut)}</td>
                  <td className="px-4 py-3 text-right font-mono">{money(st.closingBalance)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {st.pending.length > 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mt-3">
              <i className="ri-time-line mr-1"></i>Not paid yet, so not on the statement: {st.pending.map((p) => `${p.label} ${money(p.net)}`).join('; ')}
            </p>
          )}
          <p className="text-xs text-slate-400 mt-3 px-1"><i className="ri-information-line mr-1"></i>Payments are dated by the day they were paid. "Paid to employee" includes advances and loans handed over; "Advance owed" is what is still to be repaid from pay.</p>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg px-3 py-2 min-w-0 ${strong ? 'bg-indigo-50' : 'bg-slate-50'}`}>
      <p className={`text-xs ${strong ? 'text-indigo-500' : 'text-slate-400'}`}>{label}</p>
      <p className={`font-bold font-mono truncate ${strong ? 'text-indigo-700 text-lg' : 'text-slate-800'}`}>{value}</p>
      {sub && <p className="text-[11px] text-slate-400 truncate">{sub}</p>}
    </div>
  );
}
