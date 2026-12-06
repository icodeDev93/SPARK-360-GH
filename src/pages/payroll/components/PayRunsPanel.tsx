import { useState, type FormEvent } from 'react';
import Paginator from '@/components/ui/Paginator';
import { friendlyErrorMessage } from '@/lib/appErrors';
import { PAY_TYPE_META, RUN_STATUS_META, type LinePayload } from '@/hooks/usePayroll';
import { defaultUnits, periodLabel, suggestNextPeriod, unitsLabel, type StatutorySettings } from '@/lib/payrollCalc';
import type { PayrollCycle, PayrollEmployee, PayrollSettings, PayRun } from '@/types/erp';

const PAGE_SIZE = 20;

interface Props {
  runs: PayRun[];
  employees: PayrollEmployee[];
  settings: PayrollSettings;
  money: (n: number) => string;
  readOnly: boolean;
  advancesOwed: number;
  onOpen: (run: PayRun) => void;
  buildLinePayload: (employee: PayrollEmployee, cycle: PayrollCycle, statutory: StatutorySettings, units?: number) => LinePayload;
  currentStatutory: () => StatutorySettings;
  findOverlappingRun: (start: string, end: string, employeeIds: string[]) => PayRun | null;
  onCreate: (period: { label: string; cycle: PayrollCycle; start: string; end: string }, payloads: LinePayload[]) => Promise<void>;
  onGoToEmployees: () => void;
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export function RunStatusBadge({ status }: { status: PayRun['status'] }) {
  const meta = RUN_STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap ${meta.bg} ${meta.color}`}>
      <i className={meta.icon}></i>{meta.label}
    </span>
  );
}

export default function PayRunsPanel({
  runs, employees, settings, money, readOnly, advancesOwed, onOpen, buildLinePayload, currentStatutory, findOverlappingRun, onCreate, onGoToEmployees,
}: Props) {
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const activeEmployees = employees.filter((e) => e.active);
  const lastPaid = runs.find((r) => r.status === 'paid') ?? null;
  const openRuns = runs.filter((r) => r.status === 'draft' || r.status === 'approved');
  const totalPages = Math.max(1, Math.ceil(runs.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = runs.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const cards = [
    { label: 'Last pay run', value: lastPaid ? money(lastPaid.totalNet) : '—', sub: lastPaid ? lastPaid.label : 'None paid yet', icon: 'ri-money-dollar-box-line', tone: 'bg-teal-50 text-teal-600' },
    { label: 'People on payroll', value: String(activeEmployees.length), sub: 'Active employees', icon: 'ri-team-line', tone: 'bg-indigo-50 text-indigo-600' },
    { label: 'Waiting', value: String(openRuns.length), sub: openRuns.length === 1 ? 'Run not yet paid' : 'Runs not yet paid', icon: 'ri-time-line', tone: 'bg-amber-50 text-amber-600' },
    { label: 'Advances owed', value: money(advancesOwed), sub: 'Still to be repaid', icon: 'ri-hand-coin-line', tone: 'bg-rose-50 text-rose-600' },
  ];

  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
        {cards.map((card) => (
          <div key={card.label} className="bg-white rounded-xl p-4 sm:p-5 border border-slate-100 min-w-0">
            <div className="flex items-center gap-3 mb-2">
              <div className={`w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-xl ${card.tone}`}>
                <i className={`${card.icon} text-lg`}></i>
              </div>
              <p className="text-slate-500 text-xs font-semibold uppercase tracking-wide truncate">{card.label}</p>
            </div>
            <p className="text-slate-900 text-xl sm:text-2xl font-bold font-mono truncate">{card.value}</p>
            <p className="text-slate-400 text-xs truncate mt-0.5">{card.sub}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 className="text-slate-700 font-bold text-sm">Pay runs</h3>
        <button
          onClick={() => setCreating(true)}
          disabled={readOnly}
          className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
        >
          <i className={readOnly ? 'ri-lock-line' : 'ri-add-line'}></i>New pay run
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
        {runs.length === 0 ? (
          <div className="py-16 text-center px-4">
            <i className="ri-money-dollar-box-line text-4xl text-slate-200"></i>
            <p className="text-slate-500 text-sm mt-2">No pay runs yet.</p>
            <p className="text-slate-400 text-xs mt-1">
              {activeEmployees.length === 0
                ? <>First <button onClick={onGoToEmployees} className="text-indigo-600 font-semibold hover:underline cursor-pointer">add your employees</button>, then start a pay run.</>
                : 'Press "New pay run" to pay your staff for a month or week.'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-400 uppercase text-xs font-bold">
                  <tr>
                    <th className="text-left px-4 py-3">Period</th>
                    <th className="text-left px-4 py-3">Status</th>
                    <th className="text-right px-4 py-3">People</th>
                    <th className="text-right px-4 py-3">Gross</th>
                    <th className="text-right px-4 py-3">Net pay</th>
                    <th className="text-right px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((run) => (
                    <tr key={run.runId} className="hover:bg-slate-50/60 cursor-pointer" onClick={() => onOpen(run)}>
                      <td className="px-4 py-3 min-w-[200px]">
                        <p className="font-semibold text-slate-800">{run.label}</p>
                        <p className="text-slate-400 text-xs">{fmtDate(run.periodStart)} – {fmtDate(run.periodEnd)} · by {run.createdByName || 'someone'}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <RunStatusBadge status={run.status} />
                        {run.status === 'paid' && run.paidAt && <p className="text-slate-400 text-xs mt-1">{fmtDate(run.paidAt)}</p>}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{run.employeeCount}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600 whitespace-nowrap">{money(run.totalGross)}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-800 whitespace-nowrap">{money(run.totalNet)}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 whitespace-nowrap">Open<i className="ri-arrow-right-s-line"></i></span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Paginator
              page={currentPage}
              totalItems={runs.length}
              pageSize={PAGE_SIZE}
              onPrev={() => setPage(Math.max(1, currentPage - 1))}
              onNext={() => setPage(Math.min(totalPages, currentPage + 1))}
            />
          </>
        )}
      </div>

      {creating && (
        <NewRunModal
          runs={runs}
          employees={activeEmployees}
          settings={settings}
          money={money}
          buildLinePayload={buildLinePayload}
          currentStatutory={currentStatutory}
          findOverlappingRun={findOverlappingRun}
          onCreate={onCreate}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}

function NewRunModal({
  runs, employees, settings, money, buildLinePayload, currentStatutory, findOverlappingRun, onCreate, onClose,
}: {
  runs: PayRun[];
  employees: PayrollEmployee[];
  settings: PayrollSettings;
  money: (n: number) => string;
  buildLinePayload: Props['buildLinePayload'];
  currentStatutory: Props['currentStatutory'];
  findOverlappingRun: Props['findOverlappingRun'];
  onCreate: Props['onCreate'];
  onClose: () => void;
}) {
  const initialCycle = settings.payCycle;
  const lastOf = (cycle: PayrollCycle) => runs.find((r) => r.status !== 'cancelled' && r.cycle === cycle)?.periodEnd ?? null;
  const first = suggestNextPeriod(initialCycle, lastOf(initialCycle));
  const [cycle, setCycle] = useState<PayrollCycle>(initialCycle);
  const [start, setStart] = useState(first.start);
  const [end, setEnd] = useState(first.end);
  const [label, setLabel] = useState(first.label);
  const [labelTouched, setLabelTouched] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(employees.map((e) => e.employeeId)));
  const [units, setUnits] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const changeCycle = (next: PayrollCycle) => {
    setCycle(next);
    const s = suggestNextPeriod(next, lastOf(next));
    setStart(s.start); setEnd(s.end);
    if (!labelTouched) setLabel(s.label);
    setUnits({});
  };
  const changeDates = (s: string, e: string) => {
    setStart(s); setEnd(e);
    if (!labelTouched && s && e && e >= s) setLabel(periodLabel(s, e));
  };

  const statutory = currentStatutory();
  const preview = employees
    .filter((e) => selected.has(e.employeeId))
    .map((e) => ({ employee: e, payload: buildLinePayload(e, cycle, statutory, units[e.employeeId]) }));
  const overlap = start && end ? findOverlappingRun(start, end, [...selected]) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    if (!start || !end || end < start) { setError('Choose a pay period whose end is on or after its start.'); return; }
    if (label.trim() === '') { setError('Give the pay run a name, for example the month.'); return; }
    if (preview.length === 0) { setError('Choose at least one employee.'); return; }
    if (overlap) { setError(`Some of these people are already in "${overlap.label}" for an overlapping period.`); return; }
    setSaving(true);
    try {
      await onCreate({ label, cycle, start, end }, preview.map((p) => p.payload));
      onClose();
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The pay run could not be created. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-400 bg-white';
  const labelCls = 'block text-xs font-semibold text-slate-500 mb-1.5';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <form onSubmit={submit} className="bg-white rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-xl">
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100">
          <div className="min-w-0">
            <h3 className="text-slate-800 font-bold text-base">New pay run</h3>
            <p className="text-slate-400 text-xs">Everyone is filled in from their usual pay. You can adjust each person next.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer" aria-label="Close">
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5 space-y-5">
          <div className="flex gap-2">
            {(['monthly', 'weekly'] as const).map((c) => (
              <button key={c} type="button" onClick={() => changeCycle(c)} className={`flex-1 sm:flex-none rounded-lg border px-4 py-2 text-sm font-semibold cursor-pointer whitespace-nowrap ${cycle === c ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'}`}>
                {c === 'monthly' ? 'Monthly' : 'Weekly'}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>From</label>
              <input type="date" value={start} onChange={(e) => changeDates(e.target.value, end)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>To</label>
              <input type="date" value={end} onChange={(e) => changeDates(start, e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Name</label>
              <input value={label} onChange={(e) => { setLabel(e.target.value); setLabelTouched(true); }} className={inputCls} maxLength={80} />
            </div>
          </div>

          {overlap && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2.5 text-sm text-amber-800">
              <i className="ri-alert-line mt-0.5"></i>
              <span>Some of these people are already in <strong>{overlap.label}</strong>, which covers part of this period. Change the dates or untick them.</span>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-3 mb-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400">Who to pay ({preview.length})</h4>
              <button type="button" onClick={() => setSelected(selected.size === employees.length ? new Set() : new Set(employees.map((e) => e.employeeId)))} className="text-xs font-bold text-indigo-600 hover:underline cursor-pointer whitespace-nowrap">
                {selected.size === employees.length ? 'Untick all' : 'Tick all'}
              </button>
            </div>
            {employees.length === 0 ? (
              <p className="text-sm text-slate-400 bg-slate-50 rounded-lg px-3 py-3">There are no active employees. Add them in the Employees tab first.</p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                {employees.map((e) => {
                  const on = selected.has(e.employeeId);
                  const row = preview.find((p) => p.employee.employeeId === e.employeeId);
                  const showUnits = e.payType !== 'monthly';
                  const u = units[e.employeeId] ?? defaultUnits(e.payType, cycle);
                  return (
                    <div key={e.employeeId} className={`flex items-center gap-3 px-3 py-2.5 ${on ? '' : 'opacity-60'}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(e.employeeId)) next.delete(e.employeeId); else next.add(e.employeeId);
                          return next;
                        })}
                        className="w-4 h-4 accent-indigo-600 flex-shrink-0"
                        aria-label={`Pay ${e.fullName}`}
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-800 truncate">{e.fullName}</p>
                        <p className="text-xs text-slate-400 truncate">{money(e.payAmount)}/{PAY_TYPE_META[e.payType].per}{e.jobTitle ? ` · ${e.jobTitle}` : ''}</p>
                      </div>
                      {showUnits && on && (
                        <label className="flex items-center gap-1.5 text-xs text-slate-500 flex-shrink-0">
                          <input
                            type="number"
                            min={0}
                            step="0.5"
                            value={u}
                            onChange={(ev) => setUnits((prev) => ({ ...prev, [e.employeeId]: Math.max(0, Number(ev.target.value) || 0) }))}
                            className="w-16 border border-slate-200 rounded-md px-2 py-1 text-sm font-mono text-right outline-none focus:border-indigo-400"
                          />
                          {unitsLabel(e.payType)}
                        </label>
                      )}
                      <span className="w-24 text-right font-mono text-sm font-bold text-slate-700 flex-shrink-0">
                        {on && row ? money(Math.max(0, estimateNet(row.payload, e))) : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-xs text-slate-400 mt-2">
              Amounts shown are net pay estimates, after any {statutory.ssnitEnabled || statutory.payeEnabled ? 'SSNIT/PAYE, ' : ''}regular deductions and advance repayments.
            </p>
          </div>

          {error && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5 text-sm text-red-600">
              <i className="ri-error-warning-line mt-0.5"></i><span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={saving} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap">Cancel</button>
          <button type="submit" disabled={saving || employees.length === 0} className="sm:flex-1 min-w-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
            {saving ? <i className="ri-loader-4-line animate-spin text-base leading-none"></i> : <i className="ri-arrow-right-line text-base leading-none"></i>}
            <span className="truncate">Create draft for {preview.length} {preview.length === 1 ? 'person' : 'people'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

/** Net pay of a line payload, for the preview (the database recalculates when it is saved). */
function estimateNet(payload: LinePayload, employee: PayrollEmployee) {
  const base = employee.payAmount * payload.units;
  const earn = payload.earnings.reduce((s, i) => s + i.amount, 0);
  const ded = payload.deductions.reduce((s, i) => s + i.amount, 0);
  return Math.round((base + earn - ded) * 100) / 100;
}
