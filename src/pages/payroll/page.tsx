import { useState } from 'react';
import AppLayout from '@/components/feature/AppLayout';
import { useAuth } from '@/hooks/useAuth';
import { useSettings } from '@/hooks/useSettings';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useBusiness } from '@/contexts/BusinessContext';
import { usePayroll, PAY_TYPE_META, type RecurringItemInput } from '@/hooks/usePayroll';
import { writeLog, type LogAction } from '@/lib/activityLog';
import { friendlyErrorMessage } from '@/lib/appErrors';
import type { PayrollEmployee, PayrollEmployeeInput, PayRun } from '@/types/erp';
import PayRunsPanel from './components/PayRunsPanel';
import PayRunEditor from './components/PayRunEditor';
import EmployeesPanel from './components/EmployeesPanel';
import EmployeeFormModal from './components/EmployeeFormModal';
import AdvancesPanel from './components/AdvancesPanel';
import PayrollSettingsPanel from './components/PayrollSettingsPanel';
import PayrollReportsPanel from './components/PayrollReportsPanel';
import StatementsPanel from './components/StatementsPanel';

type Tab = 'runs' | 'employees' | 'advances' | 'statements' | 'reports' | 'settings';

export default function PayrollPage() {
  const payroll = usePayroll();
  const { currentUser } = useAuth();
  const { settings: store } = useSettings();
  const { activeBusiness } = useBusiness();
  const { readOnly } = useSubscription();
  const { showFeedback } = useFeedbackModal();
  const cur = store.currencySymbol || '₵';
  const money = (n: number) => `${cur}${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const isOwner = currentUser?.role === 'owner';
  // Same source as sales receipts: the store settings, then the business record.
  const business = {
    name: store.storeName || activeBusiness?.businessName || '',
    logoUrl: store.storeLogo || activeBusiness?.logoUrl || '',
    address: store.storeAddress || activeBusiness?.address || '',
    phone: store.storePhone || activeBusiness?.phone || '',
    email: store.storeEmail || activeBusiness?.email || '',
    receiptTheme: store.receiptTheme,
  };

  const [tab, setTab] = useState<Tab>('runs');
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [statementEmployeeId, setStatementEmployeeId] = useState('');
  const [formTarget, setFormTarget] = useState<PayrollEmployee | 'new' | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PayrollEmployee | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const log = (action: LogAction, description: string) => {
    if (currentUser) writeLog(currentUser, { category: 'payroll', action, description });
  };
  const warn = (title: string, error: unknown, fallback: string) =>
    showFeedback({ title, message: friendlyErrorMessage(error, fallback), buttonLabel: 'OK', kind: 'warning' });

  const openRun = openRunId ? payroll.runs.find((r) => r.runId === openRunId) ?? null : null;
  const openLines = openRun ? payroll.linesByRun.get(openRun.runId) ?? [] : [];
  const advancesOwed = [...payroll.advanceBalanceByEmployee.values()].reduce((s, v) => s + v, 0);

  // ── Employees ─────────────────────────────────────────────────────────────
  const saveEmployee = async (input: PayrollEmployeeInput, recurring: RecurringItemInput[]) => {
    setFormSaving(true);
    setFormError('');
    try {
      if (formTarget === 'new') {
        const saved = await payroll.addEmployee(input, recurring);
        log('create', `Added employee ${saved.fullName} on ${money(saved.payAmount)} per ${PAY_TYPE_META[saved.payType].per}`);
      } else if (formTarget) {
        const before = formTarget;
        const saved = await payroll.updateEmployee(before.employeeId, input, recurring, isOwner);
        const payChanged = isOwner && (before.payAmount !== saved.payAmount || before.payType !== saved.payType);
        log('edit', payChanged
          ? `Changed ${saved.fullName}'s pay from ${money(before.payAmount)} per ${PAY_TYPE_META[before.payType].per} to ${money(saved.payAmount)} per ${PAY_TYPE_META[saved.payType].per}`
          : `Updated employee ${saved.fullName}`);
      }
      setFormTarget(null);
    } catch (error) {
      setFormError(friendlyErrorMessage(error, 'The employee could not be saved. Please try again.'));
    } finally {
      setFormSaving(false);
    }
  };

  const toggleActive = async (employee: PayrollEmployee) => {
    setBusyId(employee.employeeId);
    try {
      await payroll.setEmployeeActive(employee.employeeId, !employee.active);
      log('edit', `Marked ${employee.fullName} ${employee.active ? 'inactive' : 'active'}`);
    } catch (error) {
      warn('Not saved', error, 'The employee could not be updated.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setBusyId(target.employeeId);
    try {
      await payroll.deleteEmployee(target.employeeId);
      log('delete', `Removed employee ${target.fullName}`);
      setDeleteTarget(null);
    } catch (error) {
      warn('Not removed', error, 'The employee could not be removed. Mark them inactive instead.');
    } finally {
      setBusyId(null);
    }
  };

  // ── Runs ──────────────────────────────────────────────────────────────────
  const describe = (run: PayRun) => `${run.label} (${run.employeeCount} ${run.employeeCount === 1 ? 'person' : 'people'}, net ${money(run.totalNet)})`;

  return (
    <AppLayout>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 min-w-0">
        <div>
          <h2 className="text-slate-800 font-bold text-xl">Payroll</h2>
          <p className="text-slate-400 text-sm mt-0.5">Who you pay, how much, and when it was paid</p>
        </div>
      </div>

      {readOnly && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 rounded-xl px-4 py-3 mb-4 text-sm text-amber-800">
          <i className="ri-lock-line mt-0.5"></i>
          <span>This business is read-only, so payroll can be viewed but not changed.</span>
        </div>
      )}

      {!openRun && (
        <div className="flex gap-1 border-b border-slate-200 mb-6 overflow-x-auto">
          {([
            { key: 'runs', label: 'Pay runs', icon: 'ri-money-dollar-box-line' },
            { key: 'employees', label: 'Employees', icon: 'ri-team-line' },
            { key: 'advances', label: 'Advances & loans', icon: 'ri-hand-coin-line' },
            { key: 'statements', label: 'Statements', icon: 'ri-file-list-3-line' },
            { key: 'reports', label: 'Reports', icon: 'ri-bar-chart-box-line' },
            { key: 'settings', label: 'Settings', icon: 'ri-settings-3-line' },
          ] as const).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-2 px-4 py-3 text-sm font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                tab === t.key ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <i className={t.icon}></i>{t.label}
            </button>
          ))}
        </div>
      )}

      {payroll.loading && payroll.employees.length === 0 && payroll.runs.length === 0 ? (
        <div className="py-16 text-center text-slate-400 text-sm"><i className="ri-loader-4-line animate-spin mr-2"></i>Loading payroll...</div>
      ) : openRun ? (
        <PayRunEditor
          run={openRun}
          lines={openLines}
          addable={payroll.employees.filter((e) => e.active && !openLines.some((l) => l.employeeId === e.employeeId))}
          money={money}
          employeeById={payroll.employeeById}
          business={business}
          readOnly={readOnly}
          onBack={() => setOpenRunId(null)}
          onUpdateLine={async (line, changes) => {
            const saved = await payroll.updateLine(openRun, line, changes);
            log('edit', `Changed ${saved.employeeName}'s pay in ${openRun.label}: net ${money(line.netPay)} → ${money(saved.netPay)}`);
          }}
          onAddEmployee={async (employee) => {
            await payroll.addLineForEmployee(openRun, employee);
            log('edit', `Added ${employee.fullName} to ${openRun.label}`);
          }}
          onRemoveLine={async (line) => {
            await payroll.removeLine(line);
            log('edit', `Removed ${line.employeeName} from ${openRun.label}`);
          }}
          onSetStatus={async (status, reason) => {
            await payroll.setRunStatus(openRun.runId, status, reason);
            if (status === 'approved') log('complete', `Approved pay run ${describe(openRun)}`);
            if (status === 'draft') log('edit', `Sent pay run ${openRun.label} back to draft`);
            if (status === 'cancelled') log('delete', `Cancelled pay run ${openRun.label}: ${reason ?? ''}`);
          }}
          onPay={async (chosen, paidOn) => {
            const result = await payroll.payLines(openRun.runId, chosen, paidOn);
            log('complete', `Paid ${result.paidLines} ${result.paidLines === 1 ? 'person' : 'people'} in ${openRun.label}: ${money(result.totalNet)}, recorded under Salaries`);
            showFeedback({
              title: result.runStatus === 'paid' ? 'Pay run paid' : 'Payment recorded',
              message: `${money(result.totalNet)} for ${result.paidLines} ${result.paidLines === 1 ? 'person' : 'people'} is recorded under Salaries in Expenses.`,
              buttonLabel: 'OK',
              kind: 'success',
            });
          }}
        />
      ) : tab === 'runs' ? (
        <PayRunsPanel
          runs={payroll.runs}
          employees={payroll.employees}
          settings={payroll.settings}
          money={money}
          readOnly={readOnly}
          advancesOwed={advancesOwed}
          onOpen={(run) => setOpenRunId(run.runId)}
          buildLinePayload={payroll.buildLinePayload}
          currentStatutory={payroll.currentStatutory}
          findOverlappingRun={payroll.findOverlappingRun}
          onCreate={async (period, payloads) => {
            const runId = await payroll.createRun(period, payloads);
            log('create', `Started pay run ${period.label} for ${payloads.length} ${payloads.length === 1 ? 'person' : 'people'}`);
            setOpenRunId(runId);
          }}
          onGoToEmployees={() => setTab('employees')}
        />
      ) : tab === 'statements' ? (
        <StatementsPanel
          employees={payroll.employees}
          runs={payroll.runs}
          lines={payroll.lines}
          advances={payroll.advances}
          repayments={payroll.repayments}
          money={money}
          business={business}
          employeeId={statementEmployeeId}
          onEmployeeChange={setStatementEmployeeId}
        />
      ) : tab === 'reports' ? (
        <PayrollReportsPanel runs={payroll.runs} lines={payroll.lines} employeeById={payroll.employeeById} money={money} />
      ) : tab === 'settings' ? (
        <PayrollSettingsPanel
          // Starts again from the saved values whenever they change (first load, or another device).
          key={JSON.stringify(payroll.settings)}
          settings={payroll.settings}
          isOwner={isOwner}
          canEdit={isOwner && !readOnly}
          money={money}
          currencySymbol={cur}
          onSave={async (next) => {
            const before = payroll.settings;
            await payroll.saveSettings(next);
            const parts = [
              `SSNIT ${next.ssnitEnabled ? `on (${next.ssnitEmployeeRate}% / ${next.ssnitEmployerRate}%)` : 'off'}`,
              `PAYE ${next.payeEnabled ? 'on' : 'off'}`,
              `${next.payCycle} pay`,
            ];
            const statutoryChanged = before.ssnitEnabled !== next.ssnitEnabled || before.payeEnabled !== next.payeEnabled;
            log('edit', `${statutoryChanged ? 'Changed' : 'Saved'} payroll settings: ${parts.join(', ')}`);
          }}
        />
      ) : tab === 'advances' ? (
        <AdvancesPanel
          advances={payroll.advances}
          repayments={payroll.repayments}
          employees={payroll.employees}
          employeeById={payroll.employeeById}
          runs={payroll.runs}
          lines={payroll.lines}
          money={money}
          currencySymbol={cur}
          readOnly={readOnly}
          onRecord={async (input) => {
            await payroll.recordAdvance(input);
            const name = payroll.employeeById.get(input.employeeId)?.fullName ?? 'employee';
            log('create', `Gave ${name} a ${input.kind === 'loan' ? 'loan' : 'salary advance'} of ${money(input.amount)} (${input.paymentMethod}), recorded under Salaries`);
          }}
          onUpdate={async (advance, changes) => {
            await payroll.updateAdvance(advance.advanceId, changes);
            const name = payroll.employeeById.get(advance.employeeId)?.fullName ?? 'employee';
            log('edit', `Changed repayment for ${name}'s ${advance.kind}: ${changes.plan === 'per_run' ? `${money(changes.instalment ?? 0)} each pay run` : 'all at the next pay run'}`);
          }}
        />
      ) : (
        <EmployeesPanel
          employees={payroll.employees}
          runs={payroll.runs}
          lines={payroll.lines}
          advanceBalanceByEmployee={payroll.advanceBalanceByEmployee}
          money={money}
          readOnly={readOnly}
          isOwner={isOwner}
          busyId={busyId}
          onAdd={() => { setFormError(''); setFormTarget('new'); }}
          onEdit={(employee) => { setFormError(''); setFormTarget(employee); }}
          onToggleActive={toggleActive}
          onDelete={setDeleteTarget}
          onStatement={(employee) => { setStatementEmployeeId(employee.employeeId); setTab('statements'); }}
        />
      )}

      {formTarget && (
        <EmployeeFormModal
          employee={formTarget === 'new' ? null : formTarget}
          items={formTarget === 'new' ? [] : payroll.employeeItems.filter((i) => i.employeeId === formTarget.employeeId)}
          canChangePay={isOwner}
          currencySymbol={cur}
          saving={formSaving}
          error={formError}
          onSave={saveEmployee}
          onClose={() => { if (!formSaving) setFormTarget(null); }}
        />
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-xl">
            <div className="px-6 py-5">
              <h3 className="text-slate-800 font-bold text-base">Remove {deleteTarget.fullName}?</h3>
              <p className="text-slate-500 text-sm mt-1.5">They have never been in a pay run, so they can be removed completely. If they have left, you can mark them inactive instead.</p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
              <button onClick={() => setDeleteTarget(null)} disabled={busyId === deleteTarget.employeeId} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">Keep</button>
              <button onClick={confirmDelete} disabled={busyId === deleteTarget.employeeId} className="sm:flex-1 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
                {busyId === deleteTarget.employeeId && <i className="ri-loader-4-line animate-spin"></i>}Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
