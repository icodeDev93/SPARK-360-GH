import { useState } from 'react';
import { PAY_TYPE_META, PAYMENT_METHODS } from '@/hooks/usePayroll';
import { isoDate, unitsLabel } from '@/lib/payrollCalc';
import { friendlyErrorMessage } from '@/lib/appErrors';
import { printPayslips, type PayslipBusiness } from '@/lib/payslip';
import { exportRowsCsv, exportRowsPdf, type ExportColumn } from '@/lib/exportRecords';
import { RunStatusBadge } from './PayRunsPanel';
import type { PayrollEmployee, PayrollPayItem, PayrollPaymentMethod, PayRun, PayRunLine } from '@/types/erp';

interface Props {
  run: PayRun;
  lines: PayRunLine[];
  /** Active employees not yet in this run (for "Add person"). */
  addable: PayrollEmployee[];
  money: (n: number) => string;
  employeeById: Map<string, PayrollEmployee>;
  business: PayslipBusiness;
  readOnly: boolean;
  onBack: () => void;
  onUpdateLine: (line: PayRunLine, changes: { units?: number; earnings?: PayrollPayItem[]; deductions?: PayrollPayItem[] }) => Promise<void>;
  onAddEmployee: (employee: PayrollEmployee) => Promise<void>;
  onRemoveLine: (line: PayRunLine) => Promise<void>;
  onSetStatus: (status: 'approved' | 'draft' | 'cancelled', reason?: string) => Promise<void>;
  onPay: (chosen: { lineId: string; paymentMethod: PayrollPaymentMethod }[], paidOn: string) => Promise<void>;
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const errorText = (err: unknown) => friendlyErrorMessage(err, 'That could not be saved. Please try again.');

export default function PayRunEditor({ run, lines, addable, money, employeeById, business, readOnly, onBack, onUpdateLine, onAddEmployee, onRemoveLine, onSetStatus, onPay }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<null | 'approve' | 'draft' | 'cancel'>(null);
  const [reason, setReason] = useState('');
  const [paying, setPaying] = useState(false);
  const [addId, setAddId] = useState('');

  const isDraft = run.status === 'draft';
  const canEdit = isDraft && !readOnly;
  const unpaid = lines.filter((l) => l.paymentStatus === 'unpaid');
  const paidTotal = lines.filter((l) => l.paymentStatus === 'paid').reduce((s, l) => s + l.netPay, 0);
  const showStatutory = run.statutory.ssnitEnabled || run.statutory.payeEnabled;

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try { await fn(); } catch (err) { setError(errorText(err)); } finally { setBusy(null); }
  };

  const sumItems = (items: PayrollPayItem[], pick: (i: PayrollPayItem) => boolean) =>
    items.filter(pick).reduce((s, i) => s + i.amount, 0);
  const exportColumns: ExportColumn<PayRunLine>[] = [
    { header: 'Name', value: (l) => l.employeeName },
    { header: 'Job', value: (l) => l.jobTitle },
    { header: 'Pay type', value: (l) => PAY_TYPE_META[l.payType].label },
    { header: 'Rate', value: (l) => l.rate.toFixed(2) },
    { header: 'Units', value: (l) => l.units },
    { header: 'Basic pay', value: (l) => l.basePay.toFixed(2) },
    { header: 'Other earnings', value: (l) => l.totalEarnings.toFixed(2) },
    { header: 'Gross', value: (l) => l.grossPay.toFixed(2) },
    ...(run.statutory.ssnitEnabled ? [{ header: 'SSNIT (5.5%)', value: (l: PayRunLine) => l.ssnitEmployee.toFixed(2) }] : []),
    ...(run.statutory.payeEnabled ? [{ header: 'PAYE', value: (l: PayRunLine) => l.paye.toFixed(2) }] : []),
    { header: 'Advances', value: (l) => sumItems(l.deductions, (i) => i.kind === 'advance').toFixed(2) },
    { header: 'Other deductions', value: (l) => sumItems(l.deductions, (i) => i.kind !== 'advance' && i.kind !== 'statutory').toFixed(2) },
    { header: 'Net pay', value: (l) => l.netPay.toFixed(2) },
    ...(run.statutory.ssnitEnabled ? [{ header: 'Employer SSNIT', value: (l: PayRunLine) => l.ssnitEmployer.toFixed(2) }] : []),
    { header: 'Status', value: (l) => (l.paymentStatus === 'paid' ? `Paid ${fmtDate(l.paidOn)}` : 'Not paid') },
    { header: 'Method', value: (l) => (l.paymentStatus === 'paid' ? l.paymentMethod : '') },
  ];
  const doExport = (kind: 'csv' | 'pdf') => {
    const opts = {
      title: `Pay run: ${run.label}`,
      filename: `pay-run-${run.label.replace(/\s+/g, '-').toLowerCase()}`,
      subtitle: `${fmtDate(run.periodStart)} – ${fmtDate(run.periodEnd)} · ${run.status}`,
      columns: exportColumns,
      rows: lines,
      totals: [
        { label: 'People', value: String(lines.length) },
        { label: 'Gross pay', value: money(run.totalGross) },
        { label: 'Deductions', value: money(run.totalDeductions) },
        { label: 'Net pay', value: money(run.totalNet) },
        ...(run.totalEmployerCost > 0 ? [{ label: 'Employer SSNIT', value: money(run.totalEmployerCost) }] : []),
      ],
    };
    if (kind === 'csv') exportRowsCsv(opts); else exportRowsPdf(opts);
  };
  const slips = (chosen: PayRunLine[]) => printPayslips(run, chosen, employeeById, money, business);

  const doConfirm = () => {
    if (!confirm) return;
    const status = confirm === 'approve' ? 'approved' : confirm === 'draft' ? 'draft' : 'cancelled';
    if (status === 'cancelled' && reason.trim() === '') { setError('Say why the pay run is being cancelled.'); return; }
    act('status', async () => { await onSetStatus(status, status === 'cancelled' ? reason.trim() : undefined); setConfirm(null); setReason(''); });
  };

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-indigo-600 mb-4 cursor-pointer">
        <i className="ri-arrow-left-line"></i>All pay runs
      </button>

      <div className="bg-white rounded-xl border border-slate-100 p-4 sm:p-5 mb-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-slate-800 font-bold text-lg truncate">{run.label}</h2>
              <RunStatusBadge status={run.status} />
            </div>
            <p className="text-slate-400 text-xs mt-1">
              {fmtDate(run.periodStart)} – {fmtDate(run.periodEnd)} · {run.cycle === 'weekly' ? 'Weekly' : 'Monthly'} · started by {run.createdByName || 'someone'}
              {run.approvedAt ? ` · approved by ${run.approvedByName} on ${fmtDate(run.approvedAt)}` : ''}
              {run.paidAt ? ` · paid ${fmtDate(run.paidAt)}${run.paidByName ? ` by ${run.paidByName}` : ''}` : ''}
            </p>
            {run.status === 'cancelled' && (
              <p className="text-xs text-slate-500 mt-1">Cancelled by {run.cancelledByName || 'someone'} on {fmtDate(run.cancelledAt)}: {run.cancelReason}</p>
            )}
            {showStatutory && (
              <p className="text-xs text-indigo-600 mt-1"><i className="ri-government-line mr-1"></i>{[run.statutory.ssnitEnabled && 'SSNIT', run.statutory.payeEnabled && 'PAYE'].filter(Boolean).join(' and ')} applied in this run</p>
            )}
          </div>
          {!readOnly && (
            <div className="flex flex-wrap gap-2 lg:justify-end">
              {isDraft && (
                <>
                  <button onClick={() => setConfirm('cancel')} disabled={!!busy} className="rounded-lg px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-50 cursor-pointer whitespace-nowrap">Cancel run</button>
                  <button onClick={() => setConfirm('approve')} disabled={!!busy || lines.length === 0} className="flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-4 py-2 text-sm font-bold text-white cursor-pointer whitespace-nowrap">
                    <i className="ri-shield-check-line"></i>Approve
                  </button>
                </>
              )}
              {run.status === 'approved' && (
                <>
                  {unpaid.length === lines.length && (
                    <>
                      <button onClick={() => setConfirm('cancel')} disabled={!!busy} className="rounded-lg px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-50 cursor-pointer whitespace-nowrap">Cancel run</button>
                      <button onClick={() => setConfirm('draft')} disabled={!!busy} className="flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                        <i className="ri-arrow-go-back-line"></i>Send back to draft
                      </button>
                    </>
                  )}
                  <button onClick={() => setPaying(true)} disabled={!!busy || unpaid.length === 0} className="flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2 text-sm font-bold text-white cursor-pointer whitespace-nowrap">
                    <i className="ri-hand-coin-line"></i>Mark paid
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
          <Total label="People" value={String(lines.length)} />
          <Total label="Gross pay" value={money(run.totalGross)} />
          <Total label="Deductions" value={money(run.totalDeductions)} />
          <Total label="Net pay" value={money(run.totalNet)} strong />
        </div>
        {(run.totalEmployerCost > 0 || (run.status === 'approved' && paidTotal > 0)) && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-3 text-xs text-slate-500">
            {run.totalEmployerCost > 0 && <span>Employer SSNIT (business cost): <strong className="font-mono text-slate-700">{money(run.totalEmployerCost)}</strong></span>}
            {run.status === 'approved' && paidTotal > 0 && <span>Paid so far: <strong className="font-mono text-emerald-700">{money(paidTotal)}</strong> · {unpaid.length} still to pay</span>}
          </div>
        )}
        {lines.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={() => slips(lines)} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
              <i className="ri-file-user-line"></i>{isDraft ? 'Preview payslips' : 'Print all payslips'}
            </button>
            <button onClick={() => doExport('csv')} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
              <i className="ri-file-excel-2-line"></i>CSV
            </button>
            <button onClick={() => doExport('pdf')} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
              <i className="ri-file-pdf-2-line"></i>PDF
            </button>
          </div>
        )}
        {isDraft && (
          <p className="text-xs text-slate-400 mt-3"><i className="ri-information-line mr-1"></i>Adjust days, bonuses and deductions below, then approve. Approving locks the amounts.</p>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5 text-sm text-red-600 mb-4">
          <i className="ri-error-warning-line mt-0.5"></i><span>{error}</span>
        </div>
      )}

      <div className="space-y-2">
        {lines.map((line) => (
          <LineCard
            // Re-created when the saved figures change, so the edit fields start from them.
            key={`${line.lineId}:${line.units}:${line.totalEarnings}:${line.totalDeductions}:${line.paymentStatus}`}
            line={line}
            money={money}
            open={openId === line.lineId}
            canEdit={canEdit}
            busy={busy === line.lineId}
            onToggle={() => setOpenId(openId === line.lineId ? null : line.lineId)}
            onSave={(changes) => act(line.lineId, async () => { await onUpdateLine(line, changes); })}
            onRemove={() => act(line.lineId, async () => { await onRemoveLine(line); })}
            onPayslip={() => slips([line])}
          />
        ))}
        {lines.length === 0 && (
          <div className="bg-white rounded-xl border border-slate-100 py-10 text-center text-sm text-slate-400">No one is in this pay run.</div>
        )}
      </div>

      {canEdit && addable.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-2 mt-3">
          <select value={addId} onChange={(e) => setAddId(e.target.value)} className="flex-1 sm:flex-none sm:w-72 border border-slate-200 bg-white rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400">
            <option value="">Add someone to this run…</option>
            {addable.map((e) => <option key={e.employeeId} value={e.employeeId}>{e.fullName}</option>)}
          </select>
          <button
            onClick={() => {
              const emp = addable.find((e) => e.employeeId === addId);
              if (emp) act('add', async () => { await onAddEmployee(emp); setAddId(''); });
            }}
            disabled={!addId || busy === 'add'}
            className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {busy === 'add' ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-user-add-line"></i>}Add
          </button>
        </div>
      )}

      {confirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-xl">
            <div className="px-6 py-5">
              <h3 className="text-slate-800 font-bold text-base">
                {confirm === 'approve' ? 'Approve this pay run?' : confirm === 'draft' ? 'Send back to draft?' : 'Cancel this pay run?'}
              </h3>
              <p className="text-slate-500 text-sm mt-1.5">
                {confirm === 'approve' && `${lines.length} ${lines.length === 1 ? 'person' : 'people'}, net pay ${money(run.totalNet)}. The amounts will be locked until it is paid or sent back.`}
                {confirm === 'draft' && 'The amounts can be changed again, and the run must be approved again before paying.'}
                {confirm === 'cancel' && 'Nothing is paid or recorded as an expense. The run is kept as Cancelled.'}
              </p>
              {confirm === 'cancel' && (
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Why is it being cancelled?" className="mt-3 w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-400 resize-none" maxLength={300} autoFocus />
              )}
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
              <button onClick={() => { setConfirm(null); setReason(''); }} disabled={busy === 'status'} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">Go back</button>
              <button onClick={doConfirm} disabled={busy === 'status'} className={`sm:flex-1 rounded-lg px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-60 ${confirm === 'cancel' ? 'bg-red-600 hover:bg-red-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
                {busy === 'status' && <i className="ri-loader-4-line animate-spin"></i>}
                {confirm === 'approve' ? 'Approve' : confirm === 'draft' ? 'Send back' : 'Cancel run'}
              </button>
            </div>
          </div>
        </div>
      )}

      {paying && (
        <PayModal
          lines={unpaid}
          money={money}
          onClose={() => setPaying(false)}
          onPay={async (chosen, paidOn) => { await onPay(chosen, paidOn); setPaying(false); }}
        />
      )}
    </div>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg px-3 py-2 min-w-0 ${strong ? 'bg-indigo-50' : 'bg-slate-50'}`}>
      <p className={`text-xs ${strong ? 'text-indigo-500' : 'text-slate-400'}`}>{label}</p>
      <p className={`font-bold font-mono truncate ${strong ? 'text-indigo-700 text-lg' : 'text-slate-800'}`}>{value}</p>
    </div>
  );
}

function LineCard({ line, money, open, canEdit, busy, onToggle, onSave, onRemove, onPayslip }: {
  line: PayRunLine;
  money: (n: number) => string;
  open: boolean;
  canEdit: boolean;
  busy: boolean;
  onToggle: () => void;
  onSave: (changes: { units?: number; earnings?: PayrollPayItem[]; deductions?: PayrollPayItem[] }) => void;
  onRemove: () => void;
  onPayslip: () => void;
}) {
  const [units, setUnits] = useState(line.units);
  const [earnings, setEarnings] = useState<PayrollPayItem[]>(line.earnings);
  const [deductions, setDeductions] = useState<PayrollPayItem[]>(line.deductions.filter((d) => d.kind !== 'statutory'));
  const statutory = line.deductions.filter((d) => d.kind === 'statutory');
  const dirty = units !== line.units
    || JSON.stringify(earnings) !== JSON.stringify(line.earnings)
    || JSON.stringify(deductions) !== JSON.stringify(line.deductions.filter((d) => d.kind !== 'statutory'));

  const reset = () => {
    setUnits(line.units);
    setEarnings(line.earnings);
    setDeductions(line.deductions.filter((d) => d.kind !== 'statutory'));
  };

  const unitText = line.payType === 'monthly'
    ? (line.units === 1 ? 'Full month' : `${line.units} of a month`)
    : `${line.units} ${unitsLabel(line.payType)}`;

  return (
    <div className={`bg-white rounded-xl border ${open ? 'border-indigo-200' : 'border-slate-100'}`}>
      <button type="button" onClick={onToggle} className="w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer">
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-slate-800 truncate">{line.employeeName}</p>
          <p className="text-xs text-slate-400 truncate">
            {money(line.rate)}/{PAY_TYPE_META[line.payType].per} · {unitText}{line.jobTitle ? ` · ${line.jobTitle}` : ''}
          </p>
        </div>
        <div className="hidden sm:block text-right w-28 flex-shrink-0">
          <p className="text-[11px] text-slate-400">Gross</p>
          <p className="font-mono text-sm text-slate-600">{money(line.grossPay)}</p>
        </div>
        <div className="hidden sm:block text-right w-28 flex-shrink-0">
          <p className="text-[11px] text-slate-400">Deductions</p>
          <p className="font-mono text-sm text-red-500">{line.totalDeductions > 0 ? `−${money(line.totalDeductions)}` : money(0)}</p>
        </div>
        <div className="text-right w-28 flex-shrink-0">
          <p className="text-[11px] text-slate-400">Net pay</p>
          <p className="font-mono text-sm font-bold text-slate-800">{money(line.netPay)}</p>
        </div>
        <div className="w-16 flex-shrink-0 flex justify-end">
          {line.paymentStatus === 'paid'
            ? <span className="text-[10px] font-bold rounded-full px-2 py-0.5 bg-emerald-100 text-emerald-700 whitespace-nowrap">Paid</span>
            : <i className={`ri-arrow-${open ? 'up' : 'down'}-s-line text-slate-400 text-lg`}></i>}
        </div>
      </button>

      {open && (
        <div className="border-t border-slate-100 px-4 py-4 space-y-4">
          <div className="grid grid-cols-3 gap-2 sm:hidden text-xs">
            <MiniTotal label="Gross" value={money(line.grossPay)} />
            <MiniTotal label="Deductions" value={money(line.totalDeductions)} />
            <MiniTotal label="Net" value={money(line.netPay)} />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-slate-500">{line.payType === 'monthly' ? 'Part of month' : `${unitsLabel(line.payType)[0].toUpperCase()}${unitsLabel(line.payType).slice(1)} worked`}</span>
            {canEdit ? (
              <input type="number" min={0} step={line.payType === 'monthly' ? 0.01 : 0.5} value={units} onChange={(e) => setUnits(Math.max(0, Number(e.target.value) || 0))} className="w-24 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-mono text-right outline-none focus:border-indigo-400" />
            ) : (
              <span className="text-sm font-mono text-slate-700">{line.units}</span>
            )}
            <span className="text-xs text-slate-400">Basic pay {money(line.basePay)}</span>
          </div>

          <ItemsEditor title="Earnings" tone="earn" items={earnings} canEdit={canEdit} onChange={setEarnings} money={money} placeholder="e.g. Bonus, Overtime" />

          <div>
            <ItemsEditor title="Deductions" tone="deduct" items={deductions} canEdit={canEdit} onChange={setDeductions} money={money} placeholder="e.g. Shortage, Uniform" />
            {statutory.length > 0 && (
              <div className="mt-2 space-y-1">
                {statutory.map((d) => (
                  <div key={d.code} className="flex items-center justify-between text-sm bg-indigo-50/60 rounded-lg px-3 py-1.5">
                    <span className="text-indigo-700"><i className="ri-government-line mr-1.5"></i>{d.name}</span>
                    <span className="font-mono text-indigo-700">−{money(d.amount)}</span>
                  </div>
                ))}
                {line.ssnitEmployer > 0 && <p className="text-xs text-slate-400 px-1">Employer SSNIT {money(line.ssnitEmployer)} is paid by the business, not deducted.</p>}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {line.paymentStatus === 'paid' && (
              <p className="flex-1 text-xs text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2"><i className="ri-checkbox-circle-line mr-1"></i>Paid {fmtDate(line.paidOn)} by {line.paymentMethod}</p>
            )}
            {!dirty && (
              <button type="button" onClick={onPayslip} className="ml-auto flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                <i className="ri-printer-line"></i>Payslip
              </button>
            )}
          </div>

          {canEdit && (
            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 pt-1">
              <button type="button" onClick={onRemove} disabled={busy} className="sm:mr-auto rounded-lg px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-50 cursor-pointer whitespace-nowrap">Remove from run</button>
              {dirty && <button type="button" onClick={reset} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">Undo changes</button>}
              <button type="button" onClick={() => onSave({ units, earnings, deductions })} disabled={!dirty || busy} className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2 text-sm font-bold text-white cursor-pointer whitespace-nowrap">
                {busy ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-check-line"></i>}Save
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MiniTotal({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 rounded-lg px-2 py-1.5 min-w-0">
      <p className="text-slate-400">{label}</p>
      <p className="font-mono font-semibold text-slate-700 truncate">{value}</p>
    </div>
  );
}

function ItemsEditor({ title, tone, items, canEdit, onChange, money, placeholder }: {
  title: string;
  tone: 'earn' | 'deduct';
  items: PayrollPayItem[];
  canEdit: boolean;
  onChange: (items: PayrollPayItem[]) => void;
  money: (n: number) => string;
  placeholder: string;
}) {
  const update = (index: number, patch: Partial<PayrollPayItem>) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const label = (item: PayrollPayItem) =>
    item.kind === 'advance' ? 'Repays an advance' : item.kind === 'recurring' ? 'Every pay run' : '';

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-1.5">
        <h5 className="text-xs font-bold uppercase tracking-wide text-slate-400">{title}</h5>
        {canEdit && (
          <button type="button" onClick={() => onChange([...items, { name: '', amount: 0, kind: 'one_off' }])} className={`flex items-center gap-1 text-xs font-bold cursor-pointer whitespace-nowrap ${tone === 'earn' ? 'text-emerald-700' : 'text-red-600'}`}>
            <i className="ri-add-line"></i>Add
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-slate-400">None</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((item, index) => (
            canEdit ? (
              <div key={index} className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <input value={item.name} onChange={(e) => update(index, { name: e.target.value })} placeholder={placeholder} disabled={item.kind === 'advance'} className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-indigo-400 disabled:bg-slate-50" maxLength={60} />
                  {label(item) && <p className="text-[11px] text-slate-400 mt-0.5 px-1">{label(item)}</p>}
                </div>
                <input type="number" min={0} step="0.01" value={item.amount || ''} onChange={(e) => update(index, { amount: Math.max(0, Number(e.target.value) || 0) })} placeholder="0.00" className="w-28 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-mono text-right outline-none focus:border-indigo-400 self-start" />
                <button type="button" onClick={() => onChange(items.filter((_, i) => i !== index))} className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 cursor-pointer self-start" aria-label="Remove">
                  <i className="ri-close-line"></i>
                </button>
              </div>
            ) : (
              <div key={index} className="flex items-center justify-between text-sm bg-slate-50 rounded-lg px-3 py-1.5">
                <span className="text-slate-600 truncate">{item.name}{label(item) && <span className="text-slate-400 text-xs"> · {label(item)}</span>}</span>
                <span className={`font-mono flex-shrink-0 ${tone === 'earn' ? 'text-slate-700' : 'text-red-500'}`}>{tone === 'earn' ? '+' : '−'}{money(item.amount)}</span>
              </div>
            )
          ))}
        </div>
      )}
    </div>
  );
}

function PayModal({ lines, money, onClose, onPay }: {
  lines: PayRunLine[];
  money: (n: number) => string;
  onClose: () => void;
  onPay: (chosen: { lineId: string; paymentMethod: PayrollPaymentMethod }[], paidOn: string) => Promise<void>;
}) {
  const [paidOn, setPaidOn] = useState(isoDate(new Date()));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(lines.map((l) => l.lineId)));
  const [methods, setMethods] = useState<Record<string, PayrollPaymentMethod>>(() => Object.fromEntries(lines.map((l) => [l.lineId, l.paymentMethod])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const chosen = lines.filter((l) => selected.has(l.lineId));
  const total = chosen.reduce((s, l) => s + l.netPay, 0);
  const employer = chosen.reduce((s, l) => s + l.ssnitEmployer, 0);

  const submit = async () => {
    if (saving) return;
    if (!paidOn) { setError('Choose the date the pay was given.'); return; }
    if (chosen.length === 0) { setError('Tick at least one person.'); return; }
    setSaving(true);
    setError('');
    try {
      await onPay(chosen.map((l) => ({ lineId: l.lineId, paymentMethod: methods[l.lineId] ?? l.paymentMethod })), paidOn);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-xl">
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100">
          <div className="min-w-0">
            <h3 className="text-slate-800 font-bold text-base">Mark paid</h3>
            <p className="text-slate-400 text-xs">Tick who has been paid and how. This is recorded under Salaries in Expenses.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer" aria-label="Close">
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-4 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Date paid</label>
            <input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className="w-full sm:w-48 border border-slate-200 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-400" />
          </div>
          <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
            {lines.map((l) => {
              const on = selected.has(l.lineId);
              return (
                <div key={l.lineId} className={`flex items-center gap-3 px-3 py-2.5 ${on ? '' : 'opacity-60'}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => setSelected((prev) => { const n = new Set(prev); if (n.has(l.lineId)) n.delete(l.lineId); else n.add(l.lineId); return n; })}
                    className="w-4 h-4 accent-emerald-600 flex-shrink-0"
                    aria-label={`Paid ${l.employeeName}`}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">{l.employeeName}</p>
                    <p className="text-xs font-mono text-slate-500">{money(l.netPay)}</p>
                  </div>
                  <select
                    value={methods[l.lineId] ?? l.paymentMethod}
                    onChange={(e) => setMethods((prev) => ({ ...prev, [l.lineId]: e.target.value as PayrollPaymentMethod }))}
                    disabled={!on}
                    className="w-28 sm:w-32 border border-slate-200 rounded-lg px-2 py-1.5 text-sm outline-none focus:border-indigo-400 disabled:bg-slate-50 flex-shrink-0"
                  >
                    {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m === 'Bank Transfer' ? 'Bank' : m}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
          <div className="bg-emerald-50 rounded-lg px-4 py-3 text-sm">
            <div className="flex justify-between"><span className="text-emerald-700">Net pay for {chosen.length} {chosen.length === 1 ? 'person' : 'people'}</span><span className="font-mono font-bold text-emerald-800">{money(total)}</span></div>
            {employer > 0 && <div className="flex justify-between mt-1 text-xs"><span className="text-emerald-700">Employer SSNIT (also recorded)</span><span className="font-mono text-emerald-800">{money(employer)}</span></div>}
          </div>
          {error && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5 text-sm text-red-600">
              <i className="ri-error-warning-line mt-0.5"></i><span>{error}</span>
            </div>
          )}
        </div>
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
          <button onClick={onClose} disabled={saving} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">Cancel</button>
          <button onClick={submit} disabled={saving || chosen.length === 0} className="sm:flex-1 min-w-0 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
            {saving ? <i className="ri-loader-4-line animate-spin text-base leading-none"></i> : <i className="ri-check-double-line text-base leading-none"></i>}
            <span className="truncate">Confirm payment of {money(total)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
