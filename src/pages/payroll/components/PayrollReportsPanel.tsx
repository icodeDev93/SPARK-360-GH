import { useState } from 'react';
import { exportRowsCsv, exportRowsPdf, type ExportColumn } from '@/lib/exportRecords';
import type { PayrollEmployee, PayRun, PayRunLine } from '@/types/erp';

interface Props {
  runs: PayRun[];
  lines: PayRunLine[];
  employeeById: Map<string, PayrollEmployee>;
  money: (n: number) => string;
}

type Totals = { gross: number; ssnit: number; paye: number; advances: number; other: number; net: number; employer: number; people: Set<string> };
type MonthRow = Totals & { key: string; label: string };
type PersonRow = Totals & { employeeId: string; name: string; ssnitNumber: string; runs: number };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const blank = (): Totals => ({ gross: 0, ssnit: 0, paye: 0, advances: 0, other: 0, net: 0, employer: 0, people: new Set() });

const add = (t: Totals, l: PayRunLine) => {
  const advances = l.deductions.filter((d) => d.kind === 'advance').reduce((s, d) => s + d.amount, 0);
  t.gross += l.grossPay;
  t.ssnit += l.ssnitEmployee;
  t.paye += l.paye;
  t.advances += advances;
  t.other += l.totalDeductions - l.ssnitEmployee - l.paye - advances;
  t.net += l.netPay;
  t.employer += l.ssnitEmployer;
  t.people.add(l.employeeId);
};

export default function PayrollReportsPanel({ runs, lines, employeeById, money }: Props) {
  // Only approved and paid runs count: drafts can still change and cancelled runs never happened.
  const counted = runs.filter((r) => r.status === 'approved' || r.status === 'paid');
  const years = [...new Set(counted.map((r) => r.periodEnd.slice(0, 4)))].sort().reverse();
  const [pickedYear, setYear] = useState(String(new Date().getFullYear()));
  const year = years.includes(pickedYear) ? pickedYear : (years[0] ?? pickedYear);
  const [view, setView] = useState<'months' | 'people'>('months');

  const runById = new Map(counted.map((r) => [r.runId, r]));
  const yearLines = lines.filter((l) => runById.get(l.runId)?.periodEnd.startsWith(year));

  const months = new Map<string, MonthRow>();
  const people = new Map<string, PersonRow>();
  const total = blank();
  for (const l of yearLines) {
    const run = runById.get(l.runId)!;
    const key = run.periodEnd.slice(0, 7);
    if (!months.has(key)) months.set(key, { ...blank(), key, label: `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` });
    add(months.get(key)!, l);
    if (!people.has(l.employeeId)) {
      const emp = employeeById.get(l.employeeId);
      people.set(l.employeeId, { ...blank(), employeeId: l.employeeId, name: emp?.fullName ?? l.employeeName, ssnitNumber: emp?.ssnitNumber ?? '', runs: 0 });
    }
    const p = people.get(l.employeeId)!;
    add(p, l);
    p.runs += 1;
    add(total, l);
  }
  const monthRows = [...months.values()].sort((a, b) => a.key.localeCompare(b.key));
  const personRows = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  const showSsnit = total.ssnit > 0 || total.employer > 0;
  const showPaye = total.paye > 0;
  const f2 = (n: number) => n.toFixed(2);

  const figureCols = <T extends Totals>(): ExportColumn<T>[] => [
    { header: 'Gross pay', value: (r) => f2(r.gross) },
    ...(showSsnit ? [{ header: 'SSNIT (employee)', value: (r: T) => f2(r.ssnit) }] : []),
    ...(showPaye ? [{ header: 'PAYE', value: (r: T) => f2(r.paye) }] : []),
    { header: 'Advances repaid', value: (r) => f2(r.advances) },
    { header: 'Other deductions', value: (r) => f2(r.other) },
    { header: 'Net pay', value: (r) => f2(r.net) },
    ...(showSsnit ? [
      { header: 'SSNIT (employer)', value: (r: T) => f2(r.employer) },
      { header: 'SSNIT total to remit', value: (r: T) => f2(r.ssnit + r.employer) },
    ] : []),
  ];

  const doExport = (kind: 'csv' | 'pdf') => {
    const totals = [
      { label: 'Gross pay', value: money(total.gross) },
      ...(showSsnit ? [{ label: 'SSNIT to remit', value: money(total.ssnit + total.employer) }] : []),
      ...(showPaye ? [{ label: 'PAYE', value: money(total.paye) }] : []),
      { label: 'Net pay', value: money(total.net) },
    ];
    const base = { subtitle: `Approved and paid pay runs, ${year}`, totals };
    const run = kind === 'csv' ? exportRowsCsv : exportRowsPdf;
    if (view === 'months') {
      run<MonthRow>({
        ...base,
        title: `Payroll by month ${year}`,
        filename: `payroll-by-month-${year}`,
        rows: monthRows,
        columns: [{ header: 'Month', value: (r) => r.label }, { header: 'People', value: (r) => r.people.size }, ...figureCols<MonthRow>()],
      });
    } else {
      run<PersonRow>({
        ...base,
        title: `Payroll by employee ${year}`,
        filename: `payroll-by-employee-${year}`,
        rows: personRows,
        columns: [
          { header: 'Name', value: (r) => r.name },
          ...(showSsnit ? [{ header: 'SSNIT no.', value: (r: PersonRow) => r.ssnitNumber }] : []),
          { header: 'Pay runs', value: (r) => r.runs },
          ...figureCols<PersonRow>(),
        ],
      });
    }
  };

  if (counted.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-slate-100 py-14 text-center">
        <i className="ri-bar-chart-box-line text-3xl text-slate-300"></i>
        <p className="text-sm text-slate-500 mt-2">No approved pay runs yet.</p>
        <p className="text-xs text-slate-400 mt-1">Totals for each month and each person show here once a pay run is approved.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <select value={year} onChange={(e) => setYear(e.target.value)} className="border border-slate-200 bg-white rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
          {(['months', 'people'] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`flex-1 sm:flex-none px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer whitespace-nowrap ${view === v ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}>
              {v === 'months' ? 'By month' : 'By employee'}
            </button>
          ))}
        </div>
        <div className="flex gap-2 sm:ml-auto">
          <button onClick={() => doExport('csv')} className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"><i className="ri-file-excel-2-line"></i>CSV</button>
          <button onClick={() => doExport('pdf')} className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"><i className="ri-file-pdf-2-line"></i>PDF</button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Card label={`Gross pay ${year}`} value={money(total.gross)} />
        <Card label="Net pay" value={money(total.net)} strong />
        {showSsnit && <Card label="SSNIT to remit (both shares)" value={money(total.ssnit + total.employer)} />}
        {showPaye && <Card label="PAYE to remit" value={money(total.paye)} />}
        {!showSsnit && <Card label="People paid" value={String(total.people.size)} />}
        {!showPaye && <Card label="Advances repaid" value={money(total.advances)} />}
      </div>

      <div className="bg-white rounded-xl border border-slate-100 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead>
            <tr className="text-left text-xs text-slate-400 border-b border-slate-100">
              <th className="px-4 py-3 font-semibold">{view === 'months' ? 'Month' : 'Employee'}</th>
              <th className="px-4 py-3 font-semibold text-right">Gross</th>
              {showSsnit && <th className="px-4 py-3 font-semibold text-right">SSNIT</th>}
              {showPaye && <th className="px-4 py-3 font-semibold text-right">PAYE</th>}
              <th className="px-4 py-3 font-semibold text-right">Other deductions</th>
              <th className="px-4 py-3 font-semibold text-right">Net</th>
              {showSsnit && <th className="px-4 py-3 font-semibold text-right">Employer SSNIT</th>}
            </tr>
          </thead>
          <tbody>
            {(view === 'months' ? monthRows : personRows).map((r) => (
              <tr key={'key' in r ? r.key : r.employeeId} className="border-b border-slate-50 last:border-0">
                <td className="px-4 py-2.5">
                  <p className="font-semibold text-slate-800">{'key' in r ? r.label : r.name}</p>
                  <p className="text-xs text-slate-400">{'key' in r ? `${r.people.size} ${r.people.size === 1 ? 'person' : 'people'}` : `${r.runs} pay ${r.runs === 1 ? 'run' : 'runs'}${r.ssnitNumber ? ` · SSNIT ${r.ssnitNumber}` : ''}`}</p>
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-slate-600">{money(r.gross)}</td>
                {showSsnit && <td className="px-4 py-2.5 text-right font-mono text-slate-600">{money(r.ssnit)}</td>}
                {showPaye && <td className="px-4 py-2.5 text-right font-mono text-slate-600">{money(r.paye)}</td>}
                <td className="px-4 py-2.5 text-right font-mono text-slate-600">{money(r.advances + r.other)}</td>
                <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-800">{money(r.net)}</td>
                {showSsnit && <td className="px-4 py-2.5 text-right font-mono text-slate-600">{money(r.employer)}</td>}
              </tr>
            ))}
            {yearLines.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No approved pay runs in {year}.</td></tr>
            )}
          </tbody>
          {yearLines.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-slate-100 font-bold">
                <td className="px-4 py-3 text-slate-800">Total</td>
                <td className="px-4 py-3 text-right font-mono">{money(total.gross)}</td>
                {showSsnit && <td className="px-4 py-3 text-right font-mono">{money(total.ssnit)}</td>}
                {showPaye && <td className="px-4 py-3 text-right font-mono">{money(total.paye)}</td>}
                <td className="px-4 py-3 text-right font-mono">{money(total.advances + total.other)}</td>
                <td className="px-4 py-3 text-right font-mono">{money(total.net)}</td>
                {showSsnit && <td className="px-4 py-3 text-right font-mono">{money(total.employer)}</td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-slate-400 mt-3 px-1"><i className="ri-information-line mr-1"></i>Counts approved and paid pay runs, grouped by the month each pay period ends. Drafts and cancelled runs are left out.</p>
    </div>
  );
}

function Card({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-xl border p-4 min-w-0 ${strong ? 'bg-indigo-50 border-indigo-100' : 'bg-white border-slate-100'}`}>
      <p className={`text-xs ${strong ? 'text-indigo-500' : 'text-slate-400'}`}>{label}</p>
      <p className={`font-bold font-mono truncate mt-0.5 ${strong ? 'text-indigo-700 text-lg' : 'text-slate-800'}`}>{value}</p>
    </div>
  );
}
