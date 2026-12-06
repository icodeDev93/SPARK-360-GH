import { useMemo, useState } from 'react';
import { PAY_TYPE_META, RUN_STATUS_META } from '@/hooks/usePayroll';
import type { PayrollEmployee, PayRun, PayRunLine } from '@/types/erp';

interface Props {
  employees: PayrollEmployee[];
  runs: PayRun[];
  lines: PayRunLine[];
  advanceBalanceByEmployee: Map<string, number>;
  money: (n: number) => string;
  readOnly: boolean;
  isOwner: boolean;
  busyId: string | null;
  onAdd: () => void;
  onEdit: (employee: PayrollEmployee) => void;
  onToggleActive: (employee: PayrollEmployee) => void;
  onDelete: (employee: PayrollEmployee) => void;
  onStatement: (employee: PayrollEmployee) => void;
}

const methodLabel = (e: PayrollEmployee) => {
  if (e.paymentMethod === 'MoMo') return e.momoNumber ? `MoMo · ${e.momoNumber}` : 'MoMo';
  if (e.paymentMethod === 'Bank Transfer') return e.bankName ? `Bank · ${e.bankName}` : 'Bank';
  return e.paymentMethod;
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export default function EmployeesPanel({
  employees, runs, lines, advanceBalanceByEmployee, money, readOnly, isOwner, busyId, onAdd, onEdit, onToggleActive, onDelete, onStatement,
}: Props) {
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'active' | 'inactive'>('active');
  const [viewId, setViewId] = useState<string | null>(null);

  const runById = useMemo(() => new Map(runs.map((r) => [r.runId, r])), [runs]);
  const usedIds = useMemo(() => new Set(lines.map((l) => l.employeeId)), [lines]);

  const activeCount = employees.filter((e) => e.active).length;
  const filtered = employees.filter((e) => {
    if (show === 'active' ? !e.active : e.active) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [e.fullName, e.jobTitle, e.phone, e.momoNumber].some((v) => v.toLowerCase().includes(q));
  });

  const viewing = viewId ? employees.find((e) => e.employeeId === viewId) ?? null : null;
  const history = viewing
    ? lines
        .filter((l) => l.employeeId === viewing.employeeId)
        .map((l) => ({ line: l, run: runById.get(l.runId) }))
        .filter((x): x is { line: PayRunLine; run: PayRun } => !!x.run && x.run.status !== 'cancelled')
        .sort((a, b) => b.run.periodStart.localeCompare(a.run.periodStart))
    : [];

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4 min-w-0">
        <div className="flex gap-2">
          {(['active', 'inactive'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setShow(k)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border transition-all cursor-pointer whitespace-nowrap ${show === k ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'}`}
            >
              {k === 'active' ? 'Active' : 'Inactive'}
              <span className={`rounded-full px-1.5 ${show === k ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>{k === 'active' ? activeCount : employees.length - activeCount}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-0 sm:max-w-sm">
          <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"></i>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, job, phone..." className="w-full border border-slate-200 bg-white rounded-lg pl-9 pr-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400" />
        </div>
        <button
          onClick={onAdd}
          disabled={readOnly}
          className="sm:ml-auto flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
        >
          <i className={readOnly ? 'ri-lock-line' : 'ri-user-add-line'}></i>Add employee
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-100 py-16 text-center">
          <i className="ri-team-line text-4xl text-slate-200"></i>
          <p className="text-slate-500 text-sm mt-2">
            {employees.length === 0 ? 'No employees yet.' : search ? 'No employees match your search.' : show === 'active' ? 'No active employees.' : 'No inactive employees.'}
          </p>
          {employees.length === 0 && <p className="text-slate-400 text-xs mt-1">Add the people the business pays. They don't need a GeoStella login.</p>}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((e) => {
            const owed = advanceBalanceByEmployee.get(e.employeeId) ?? 0;
            const busy = busyId === e.employeeId;
            return (
              <div key={e.employeeId} className={`bg-white rounded-xl border border-slate-100 p-4 flex flex-col min-w-0 ${e.active ? '' : 'opacity-75'}`}>
                <button type="button" onClick={() => setViewId(e.employeeId)} className="flex items-start gap-3 text-left cursor-pointer min-w-0">
                  <span className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-xl bg-teal-50 text-teal-700 font-bold text-sm">
                    {e.fullName.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-800 truncate">{e.fullName}</span>
                    <span className="block text-xs text-slate-500 truncate">{e.jobTitle || 'No job title'}{e.phone ? ` · ${e.phone}` : ''}</span>
                  </span>
                  {!e.active && <span className="text-[10px] font-bold uppercase bg-slate-100 text-slate-500 rounded-full px-2 py-0.5 flex-shrink-0">Inactive</span>}
                </button>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-50 rounded-lg px-3 py-2 min-w-0">
                    <p className="text-slate-400">{PAY_TYPE_META[e.payType].label}</p>
                    <p className="font-bold text-slate-800 font-mono truncate">{money(e.payAmount)}<span className="text-slate-400 font-sans font-normal">/{PAY_TYPE_META[e.payType].per}</span></p>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2 min-w-0">
                    <p className="text-slate-400">Paid by</p>
                    <p className="font-semibold text-slate-700 truncate">{methodLabel(e)}</p>
                  </div>
                </div>
                {owed > 0 && (
                  <p className="mt-2 text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-1.5"><i className="ri-hand-coin-line mr-1"></i>Owes {money(owed)} in advances</p>
                )}
                <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                  <button onClick={() => onEdit(e)} disabled={readOnly || busy} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                    <i className="ri-edit-line"></i>Edit
                  </button>
                  <button onClick={() => onToggleActive(e)} disabled={readOnly || busy} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                    {busy ? <i className="ri-loader-4-line animate-spin"></i> : <i className={e.active ? 'ri-pause-circle-line' : 'ri-play-circle-line'}></i>}
                    {e.active ? 'Mark inactive' : 'Make active'}
                  </button>
                  {isOwner && !usedIds.has(e.employeeId) && (
                    <button onClick={() => onDelete(e)} disabled={readOnly || busy} className="ml-auto flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                      <i className="ri-delete-bin-line"></i>Remove
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={() => setViewId(null)}>
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-xl" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="text-slate-800 font-bold text-base truncate">{viewing.fullName}</h3>
                <p className="text-slate-400 text-xs truncate">
                  {viewing.jobTitle || 'No job title'} · {money(viewing.payAmount)}/{PAY_TYPE_META[viewing.payType].per}
                  {viewing.startDate ? ` · since ${fmtDate(viewing.startDate)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
              <button type="button" onClick={() => { const e = viewing; setViewId(null); onStatement(e); }} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                <i className="ri-file-list-3-line"></i>Statement
              </button>
              <button type="button" onClick={() => setViewId(null)} className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer" aria-label="Close">
                <i className="ri-close-line text-lg"></i>
              </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-4 space-y-4">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <Detail label="Phone" value={viewing.phone} />
                <Detail label="Paid by" value={methodLabel(viewing)} />
                <Detail label="SSNIT number" value={viewing.ssnitNumber} />
                <Detail label="Ghana Card" value={viewing.ghanaCardNumber} />
                {viewing.paymentMethod === 'Bank Transfer' && <Detail label="Account" value={[viewing.bankAccountName, viewing.bankAccountNumber].filter(Boolean).join(' · ')} />}
                <Detail label="Advances owed" value={money(advanceBalanceByEmployee.get(viewing.employeeId) ?? 0)} />
              </div>
              {viewing.notes && <p className="text-sm text-slate-600 bg-slate-50 rounded-lg px-3 py-2 whitespace-pre-line">{viewing.notes}</p>}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Pay history</h4>
                {history.length === 0 ? (
                  <p className="text-xs text-slate-400">Not in any pay run yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                    {history.map(({ line, run }) => (
                      <div key={line.lineId} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-700 truncate">{run.label}</p>
                          <p className="text-xs text-slate-400">
                            Gross {money(line.grossPay)}
                            {line.paymentStatus === 'paid' && line.paidOn ? ` · paid ${fmtDate(line.paidOn)} (${line.paymentMethod})` : ''}
                          </p>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="font-bold font-mono text-slate-800">{money(line.netPay)}</p>
                          <span className={`text-[10px] font-bold rounded-full px-2 py-0.5 ${line.paymentStatus === 'paid' ? 'bg-emerald-100 text-emerald-700' : `${RUN_STATUS_META[run.status].bg} ${RUN_STATUS_META[run.status].color}`}`}>
                            {line.paymentStatus === 'paid' ? 'Paid' : RUN_STATUS_META[run.status].label}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 rounded-lg px-3 py-2 min-w-0">
      <p className="text-slate-400">{label}</p>
      <p className="font-semibold text-slate-700 truncate">{value || '—'}</p>
    </div>
  );
}
