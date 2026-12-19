import { useState, type ReactNode } from 'react';
import { PAYMENT_METHODS } from '@/hooks/usePayroll';
import { isoDate } from '@/lib/payrollCalc';
import { friendlyErrorMessage } from '@/lib/appErrors';
import Paginator from '@/components/ui/Paginator';
import type { PayrollAdvance, PayrollAdvanceRepayment, PayrollEmployee, PayrollPaymentMethod, PayRun, PayRunLine } from '@/types/erp';

type Plan = 'next_run' | 'per_run';

export interface AdvanceInput {
  employeeId: string;
  kind: 'advance' | 'loan';
  amount: number;
  givenOn: string;
  plan: Plan;
  instalment: number | null;
  paymentMethod: PayrollPaymentMethod;
  note: string;
}

interface Props {
  advances: PayrollAdvance[];
  repayments: PayrollAdvanceRepayment[];
  employees: PayrollEmployee[];
  employeeById: Map<string, PayrollEmployee>;
  runs: PayRun[];
  lines: PayRunLine[];
  money: (n: number) => string;
  currencySymbol: string;
  readOnly: boolean;
  onRecord: (input: AdvanceInput) => Promise<void>;
  onUpdate: (advance: PayrollAdvance, changes: { plan: Plan; instalment: number | null; note: string }) => Promise<void>;
}

const PAGE_SIZE = 20;

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const planText = (a: Pick<PayrollAdvance, 'plan' | 'instalment'>, money: (n: number) => string) =>
  a.plan === 'per_run' && a.instalment ? `${money(a.instalment)} each pay run` : 'All at the next pay run';

export default function AdvancesPanel({ advances, repayments, employees, employeeById, runs, lines, money, currencySymbol, readOnly, onRecord, onUpdate }: Props) {
  const [filter, setFilter] = useState<'open' | 'repaid' | 'all'>('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [filterKey, setFilterKey] = useState('open|');
  const [recording, setRecording] = useState(false);
  const [editing, setEditing] = useState<PayrollAdvance | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const key = `${filter}|${search}`;
  if (key !== filterKey) { setFilterKey(key); setPage(1); }

  const nameOf = (id: string) => employeeById.get(id)?.fullName ?? 'Former employee';
  const q = search.trim().toLowerCase();
  const filtered = advances
    .filter((a) => filter === 'all' || a.status === filter)
    .filter((a) => q === '' || nameOf(a.employeeId).toLowerCase().includes(q) || a.note.toLowerCase().includes(q))
    .sort((a, b) => (b.givenOn.localeCompare(a.givenOn)) || b.createdAt.localeCompare(a.createdAt));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const open = advances.filter((a) => a.status === 'open');
  const owed = open.reduce((s, a) => s + a.balance, 0);
  const people = new Set(open.map((a) => a.employeeId)).size;
  const lineById = new Map(lines.map((l) => [l.lineId, l]));
  const runById = new Map(runs.map((r) => [r.runId, r]));

  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <Card label="Still owed to the business" value={money(owed)} icon="ri-hand-coin-line" tone="amber" />
        <Card label="Open advances & loans" value={String(open.length)} icon="ri-file-list-3-line" tone="slate" />
        <Card label="People owing" value={String(people)} icon="ri-team-line" tone="slate" />
      </div>

      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <div className="relative flex-1">
          <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"></i>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or note" className="w-full border border-slate-200 bg-white rounded-lg pl-9 pr-3 py-2.5 text-sm outline-none focus:border-indigo-400" />
        </div>
        <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
          {(['open', 'repaid', 'all'] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`flex-1 sm:flex-none px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer whitespace-nowrap ${filter === f ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}>
              {f === 'open' ? 'Owing' : f === 'repaid' ? 'Repaid' : 'All'}
            </button>
          ))}
        </div>
        {!readOnly && (
          <button onClick={() => setRecording(true)} disabled={employees.every((e) => !e.active)} className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2.5 text-sm font-bold text-white cursor-pointer whitespace-nowrap">
            <i className="ri-add-line"></i>Give advance or loan
          </button>
        )}
      </div>

      <div className="space-y-2">
        {paginated.map((a) => {
          const paid = repayments.filter((r) => r.advanceId === a.advanceId).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
          const isOpen = openId === a.advanceId;
          const pct = a.amount > 0 ? Math.min(100, (a.repaid / a.amount) * 100) : 0;
          return (
            <div key={a.advanceId} className={`bg-white rounded-xl border ${isOpen ? 'border-indigo-200' : 'border-slate-100'}`}>
              <button type="button" onClick={() => setOpenId(isOpen ? null : a.advanceId)} className="w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${a.kind === 'loan' ? 'bg-violet-50 text-violet-600' : 'bg-amber-50 text-amber-600'}`}>
                  <i className={a.kind === 'loan' ? 'ri-bank-line' : 'ri-hand-coin-line'}></i>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-slate-800 truncate">{nameOf(a.employeeId)}</p>
                  <p className="text-xs text-slate-400 truncate">{a.kind === 'loan' ? 'Loan' : 'Advance'} of {money(a.amount)} · {fmtDate(a.givenOn)} · {planText(a, money)}</p>
                  <div className="h-1 bg-slate-100 rounded-full mt-1.5 max-w-xs"><div className="h-1 bg-emerald-500 rounded-full" style={{ width: `${pct}%` }}></div></div>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-[11px] text-slate-400">{a.status === 'open' ? 'Owing' : 'Repaid'}</p>
                  <p className={`font-mono text-sm font-bold ${a.status === 'open' ? 'text-amber-700' : 'text-emerald-700'}`}>{a.status === 'open' ? money(a.balance) : money(a.amount)}</p>
                </div>
                <i className={`ri-arrow-${isOpen ? 'up' : 'down'}-s-line text-slate-400 text-lg`}></i>
              </button>
              {isOpen && (
                <div className="border-t border-slate-100 px-4 py-4 space-y-3 text-sm">
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <Mini label="Given" value={money(a.amount)} />
                    <Mini label="Paid back" value={money(a.repaid)} />
                    <Mini label="Owing" value={money(a.balance)} />
                  </div>
                  {a.note && <p className="text-slate-600"><i className="ri-sticky-note-line mr-1 text-slate-400"></i>{a.note}</p>}
                  <p className="text-xs text-slate-400">Recorded by {a.createdByName || 'someone'} on {fmtDate(a.createdAt)}, and written under Salaries in Expenses.</p>
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1">Repayments</p>
                    {paid.length === 0 ? (
                      <p className="text-xs text-slate-400">Nothing taken back yet. It will be taken from {nameOf(a.employeeId)}'s next pay run.</p>
                    ) : (
                      <div className="space-y-1">
                        {paid.map((r) => {
                          const line = lineById.get(r.lineId);
                          const run = line ? runById.get(line.runId) : undefined;
                          return (
                            <div key={r.repaymentId} className="flex justify-between bg-slate-50 rounded-lg px-3 py-1.5 text-xs">
                              <span className="text-slate-600 truncate">{run?.label ?? 'Pay run'} · {fmtDate(line?.paidOn ?? r.createdAt)}</span>
                              <span className="font-mono text-emerald-700">−{money(r.amount)}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {!readOnly && a.status === 'open' && (
                    <div className="flex justify-end">
                      <button onClick={() => setEditing(a)} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                        <i className="ri-edit-line"></i>Change repayment
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="bg-white rounded-xl border border-slate-100 py-12 text-center">
            <i className="ri-hand-coin-line text-3xl text-slate-300"></i>
            <p className="text-sm text-slate-500 mt-2">{advances.length === 0 ? 'No advances or loans yet.' : 'Nothing matches.'}</p>
            {advances.length === 0 && <p className="text-xs text-slate-400 mt-1">When someone takes money before payday, record it here. It is taken back from their next pay run.</p>}
          </div>
        )}
      </div>

      {filtered.length > 0 && (
        <div className="mt-4">
          <Paginator page={currentPage} totalItems={filtered.length} pageSize={PAGE_SIZE} onPrev={() => setPage(Math.max(1, currentPage - 1))} onNext={() => setPage(Math.min(pages, currentPage + 1))} />
        </div>
      )}

      {recording && (
        <AdvanceModal
          employees={employees.filter((e) => e.active)}
          currencySymbol={currencySymbol}
          money={money}
          onClose={() => setRecording(false)}
          onSave={async (input) => { await onRecord(input); setRecording(false); }}
        />
      )}
      {editing && (
        <PlanModal
          advance={editing}
          name={nameOf(editing.employeeId)}
          currencySymbol={currencySymbol}
          money={money}
          onClose={() => setEditing(null)}
          onSave={async (changes) => { await onUpdate(editing, changes); setEditing(null); }}
        />
      )}
    </div>
  );
}

function Card({ label, value, icon, tone }: { label: string; value: string; icon: string; tone: 'amber' | 'slate' }) {
  return (
    <div className="bg-white rounded-xl border border-slate-100 p-4 flex items-center gap-3 min-w-0">
      <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${tone === 'amber' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'}`}><i className={`${icon} text-lg`}></i></div>
      <div className="min-w-0">
        <p className="text-xs text-slate-400">{label}</p>
        <p className="font-bold font-mono text-slate-800 truncate">{value}</p>
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 rounded-lg px-2 py-1.5 min-w-0">
      <p className="text-slate-400">{label}</p>
      <p className="font-mono font-semibold text-slate-700 truncate">{value}</p>
    </div>
  );
}

const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-400';

function PlanFields({ plan, instalment, currencySymbol, onPlan, onInstalment }: {
  plan: Plan; instalment: string; currencySymbol: string; onPlan: (p: Plan) => void; onInstalment: (v: string) => void;
}) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 mb-1.5">How it is paid back</label>
      <div className="grid grid-cols-2 gap-2">
        {([['next_run', 'All at the next pay run'], ['per_run', 'A fixed amount each pay run']] as const).map(([value, text]) => (
          <button key={value} type="button" onClick={() => onPlan(value)} className={`rounded-lg border px-3 py-2 text-xs font-bold text-left cursor-pointer ${plan === value ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{text}</button>
        ))}
      </div>
      {plan === 'per_run' && (
        <div className="mt-2">
          <label className="block text-xs font-semibold text-slate-500 mb-1.5">Amount each pay run ({currencySymbol})</label>
          <input type="number" min={0} step="0.01" value={instalment} onChange={(e) => onInstalment(e.target.value)} className={`${inputCls} font-mono`} />
        </div>
      )}
    </div>
  );
}

function ModalShell({ title, children, saving, error, saveLabel, onClose, onSave }: {
  title: string; children: ReactNode; saving: boolean; error: string; saveLabel: string; onClose: () => void; onSave: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-xl max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-slate-800 font-bold text-base">{title}</h3>
          <button aria-label="Close" onClick={onClose} disabled={saving} className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer"><i className="ri-close-line text-lg"></i></button>
        </div>
        <div className="px-6 py-4 space-y-4 overflow-y-auto">
          {children}
          {error && <div className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5 text-sm text-red-600"><i className="ri-error-warning-line mt-0.5"></i><span>{error}</span></div>}
        </div>
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
          <button onClick={onClose} disabled={saving} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">Cancel</button>
          <button onClick={onSave} disabled={saving} className="sm:flex-1 min-w-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
            {saving && <i className="ri-loader-4-line animate-spin"></i>}<span className="truncate">{saveLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function AdvanceModal({ employees, currencySymbol, money, onClose, onSave }: {
  employees: PayrollEmployee[]; currencySymbol: string; money: (n: number) => string; onClose: () => void; onSave: (input: AdvanceInput) => Promise<void>;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [kind, setKind] = useState<'advance' | 'loan'>('advance');
  const [amount, setAmount] = useState('');
  const [givenOn, setGivenOn] = useState(isoDate(new Date()));
  const [plan, setPlan] = useState<Plan>('next_run');
  const [instalment, setInstalment] = useState('');
  const [method, setMethod] = useState<PayrollPaymentMethod>('Cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const value = Number(amount) || 0;
  const save = async () => {
    if (!employeeId) { setError('Choose who is getting the money.'); return; }
    if (value <= 0) { setError('Enter an amount greater than zero.'); return; }
    if (plan === 'per_run' && !(Number(instalment) > 0)) { setError('Enter how much to take back from each pay run.'); return; }
    setSaving(true);
    setError('');
    try {
      await onSave({ employeeId, kind, amount: value, givenOn, plan, instalment: plan === 'per_run' ? Number(instalment) : null, paymentMethod: method, note });
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The advance could not be saved. Please try again.'));
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Give an advance or loan" saving={saving} error={error} saveLabel={value > 0 ? `Record ${money(value)}` : 'Record'} onClose={onClose} onSave={save}>
      <div>
        <label className="block text-xs font-semibold text-slate-500 mb-1.5">Employee</label>
        <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={`${inputCls} bg-white`}>
          <option value="">Choose…</option>
          {employees.map((e) => <option key={e.employeeId} value={e.employeeId}>{e.fullName}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(['advance', 'loan'] as const).map((k) => (
          <button key={k} type="button" onClick={() => { setKind(k); if (k === 'loan') setPlan('per_run'); }} className={`rounded-lg border px-3 py-2 text-sm font-bold cursor-pointer ${kind === k ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {k === 'advance' ? 'Salary advance' : 'Loan'}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-500 mb-1.5">Amount ({currencySymbol})</label>
          <input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} font-mono`} autoFocus />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-500 mb-1.5">Date given</label>
          <input type="date" value={givenOn} max={isoDate(new Date())} onChange={(e) => setGivenOn(e.target.value)} className={inputCls} />
        </div>
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-500 mb-1.5">Paid out by</label>
        <select value={method} onChange={(e) => setMethod(e.target.value as PayrollPaymentMethod)} className={`${inputCls} bg-white`}>
          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>
      <PlanFields plan={plan} instalment={instalment} currencySymbol={currencySymbol} onPlan={setPlan} onInstalment={setInstalment} />
      <div>
        <label className="block text-xs font-semibold text-slate-500 mb-1.5">Note (optional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} className={`${inputCls} resize-none`} placeholder="e.g. School fees" />
      </div>
      <p className="text-xs text-slate-400"><i className="ri-information-line mr-1"></i>The money is recorded under Salaries in Expenses today, and taken back automatically in the next pay run you start.</p>
    </ModalShell>
  );
}

function PlanModal({ advance, name, currencySymbol, money, onClose, onSave }: {
  advance: PayrollAdvance; name: string; currencySymbol: string; money: (n: number) => string;
  onClose: () => void; onSave: (changes: { plan: Plan; instalment: number | null; note: string }) => Promise<void>;
}) {
  const [plan, setPlan] = useState<Plan>(advance.plan);
  const [instalment, setInstalment] = useState(advance.instalment ? String(advance.instalment) : '');
  const [note, setNote] = useState(advance.note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (plan === 'per_run' && !(Number(instalment) > 0)) { setError('Enter how much to take back from each pay run.'); return; }
    setSaving(true);
    setError('');
    try {
      await onSave({ plan, instalment: plan === 'per_run' ? Number(instalment) : null, note });
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The change could not be saved. Please try again.'));
      setSaving(false);
    }
  };

  return (
    <ModalShell title={`${name}: ${advance.kind === 'loan' ? 'loan' : 'advance'}`} saving={saving} error={error} saveLabel="Save" onClose={onClose} onSave={save}>
      <p className="text-sm text-slate-500">{money(advance.balance)} still owing of {money(advance.amount)}. The new plan applies to pay runs started from now on.</p>
      <PlanFields plan={plan} instalment={instalment} currencySymbol={currencySymbol} onPlan={setPlan} onInstalment={setInstalment} />
      <div>
        <label className="block text-xs font-semibold text-slate-500 mb-1.5">Note</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} className={`${inputCls} resize-none`} />
      </div>
    </ModalShell>
  );
}
