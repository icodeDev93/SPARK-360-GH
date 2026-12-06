import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { reportAppError } from '@/lib/appErrors';
import { sanitizeMultiline, sanitizeText } from '@/lib/sanitize';
import {
  calcLine,
  defaultUnits,
  DEFAULT_STATUTORY,
  planAdvanceRepayments,
  round2,
  type StatutorySettings,
} from '@/lib/payrollCalc';
import type {
  PayrollAdvance,
  PayrollAdvanceRepayment,
  PayrollCycle,
  PayrollEmployee,
  PayrollEmployeeInput,
  PayrollEmployeeItem,
  PayrollPayItem,
  PayrollPaymentMethod,
  PayrollPayType,
  PayrollSettings,
  PayRun,
  PayRunLine,
  PayRunStatus,
} from '@/types/erp';

// Data access for Payroll. Rules live in the database (specs/001-payroll/contracts/database.md);
// this hook maps rows, builds run lines with the calculator, and refreshes on realtime changes.

type Row = Record<string, unknown>;

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const items = (v: unknown): PayrollPayItem[] =>
  Array.isArray(v)
    ? v
        .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
        .map((i) => ({
          name: str(i.name),
          amount: num(i.amount),
          ...(i.kind ? { kind: str(i.kind) } : {}),
          ...(i.code === 'ssnit' || i.code === 'paye' ? { code: i.code } : {}),
          ...(i.advanceId ? { advanceId: str(i.advanceId) } : {}),
        }))
    : [];
const bands = (v: unknown) =>
  Array.isArray(v)
    ? v.map((b) => ({ width: b && b.width !== null && b.width !== undefined ? num(b.width) : null, rate: num(b?.rate) }))
    : DEFAULT_STATUTORY.payeBands;

export const PAY_TYPE_META: Record<PayrollPayType, { label: string; per: string }> = {
  monthly: { label: 'Monthly salary', per: 'month' },
  daily: { label: 'Daily rate', per: 'day' },
  weekly: { label: 'Weekly wage', per: 'week' },
};

export const RUN_STATUS_META: Record<PayRunStatus, { label: string; icon: string; color: string; bg: string }> = {
  draft:     { label: 'Draft',     icon: 'ri-draft-line',           color: 'text-amber-700',   bg: 'bg-amber-100' },
  approved:  { label: 'Approved',  icon: 'ri-shield-check-line',    color: 'text-indigo-700',  bg: 'bg-indigo-100' },
  paid:      { label: 'Paid',      icon: 'ri-checkbox-circle-line', color: 'text-emerald-700', bg: 'bg-emerald-100' },
  cancelled: { label: 'Cancelled', icon: 'ri-close-circle-line',    color: 'text-slate-600',   bg: 'bg-slate-100' },
};

export const PAYMENT_METHODS: PayrollPaymentMethod[] = ['Cash', 'MoMo', 'Bank Transfer', 'Cheque'];

export const EMPTY_EMPLOYEE: PayrollEmployeeInput = {
  fullName: '',
  phone: '',
  jobTitle: '',
  startDate: null,
  payType: 'monthly',
  payAmount: 0,
  paymentMethod: 'Cash',
  momoNumber: '',
  bankName: '',
  bankAccountName: '',
  bankAccountNumber: '',
  ssnitNumber: '',
  ghanaCardNumber: '',
  ssnitCovered: true,
  payeCovered: true,
  linkedUserId: null,
  notes: '',
};

const DEFAULT_SETTINGS: PayrollSettings = {
  payCycle: 'monthly',
  payday: 28,
  ...DEFAULT_STATUTORY,
  saved: false,
};

const toSettings = (r: Row | null): PayrollSettings =>
  r
    ? {
        payCycle: r.pay_cycle === 'weekly' ? 'weekly' : 'monthly',
        payday: num(r.payday) || 28,
        ssnitEnabled: r.ssnit_enabled === true,
        ssnitEmployeeRate: num(r.ssnit_employee_rate),
        ssnitEmployerRate: num(r.ssnit_employer_rate),
        ssnitMonthlyCap: num(r.ssnit_monthly_cap),
        payeEnabled: r.paye_enabled === true,
        payeBands: bands(r.paye_bands),
        saved: true,
      }
    : DEFAULT_SETTINGS;

const PAY_TYPES: PayrollPayType[] = ['monthly', 'daily', 'weekly'];
const METHODS = new Set<string>(PAYMENT_METHODS);
const method = (v: unknown): PayrollPaymentMethod => (METHODS.has(str(v)) ? (str(v) as PayrollPaymentMethod) : 'Cash');
const payType = (v: unknown): PayrollPayType => (PAY_TYPES.includes(v as PayrollPayType) ? (v as PayrollPayType) : 'monthly');

const toEmployee = (r: Row): PayrollEmployee => ({
  employeeId: str(r.id),
  fullName: str(r.full_name),
  phone: str(r.phone),
  jobTitle: str(r.job_title),
  startDate: r.start_date ? str(r.start_date) : null,
  active: r.active !== false,
  payType: payType(r.pay_type),
  payAmount: num(r.pay_amount),
  paymentMethod: method(r.payment_method),
  momoNumber: str(r.momo_number),
  bankName: str(r.bank_name),
  bankAccountName: str(r.bank_account_name),
  bankAccountNumber: str(r.bank_account_number),
  ssnitNumber: str(r.ssnit_number),
  ghanaCardNumber: str(r.ghana_card_number),
  ssnitCovered: r.ssnit_covered !== false,
  payeCovered: r.paye_covered !== false,
  linkedUserId: r.linked_user_id ? str(r.linked_user_id) : null,
  notes: str(r.notes),
  createdByName: str(r.created_by_name),
  createdAt: str(r.created_at),
  updatedAt: str(r.updated_at),
});

const toItem = (r: Row): PayrollEmployeeItem => ({
  itemId: str(r.id),
  employeeId: str(r.employee_id),
  kind: r.kind === 'deduction' ? 'deduction' : 'allowance',
  name: str(r.name),
  amount: num(r.amount),
  active: r.active !== false,
});

const RUN_STATUSES: PayRunStatus[] = ['draft', 'approved', 'paid', 'cancelled'];

const toRun = (r: Row): PayRun => {
  const snap = (r.statutory_snapshot && typeof r.statutory_snapshot === 'object' ? r.statutory_snapshot : {}) as Row;
  return {
    runId: str(r.id),
    label: str(r.label),
    cycle: r.cycle === 'weekly' ? 'weekly' : 'monthly',
    periodStart: str(r.period_start),
    periodEnd: str(r.period_end),
    status: RUN_STATUSES.includes(r.status as PayRunStatus) ? (r.status as PayRunStatus) : 'draft',
    statutory: {
      ssnitEnabled: snap.ssnit_enabled === true,
      ssnitEmployeeRate: snap.ssnit_employee_rate !== undefined ? num(snap.ssnit_employee_rate) : DEFAULT_STATUTORY.ssnitEmployeeRate,
      ssnitEmployerRate: snap.ssnit_employer_rate !== undefined ? num(snap.ssnit_employer_rate) : DEFAULT_STATUTORY.ssnitEmployerRate,
      ssnitMonthlyCap: snap.ssnit_monthly_cap !== undefined ? num(snap.ssnit_monthly_cap) : DEFAULT_STATUTORY.ssnitMonthlyCap,
      payeEnabled: snap.paye_enabled === true,
      payeBands: bands(snap.paye_bands),
    },
    totalGross: num(r.total_gross),
    totalDeductions: num(r.total_deductions),
    totalNet: num(r.total_net),
    totalEmployerCost: num(r.total_employer_cost),
    employeeCount: num(r.employee_count),
    notes: str(r.notes),
    createdByName: str(r.created_by_name),
    approvedByName: str(r.approved_by_name),
    approvedAt: r.approved_at ? str(r.approved_at) : null,
    paidAt: r.paid_at ? str(r.paid_at) : null,
    paidByName: str(r.paid_by_name),
    cancelledByName: str(r.cancelled_by_name),
    cancelledAt: r.cancelled_at ? str(r.cancelled_at) : null,
    cancelReason: str(r.cancel_reason),
    createdAt: str(r.created_at),
  };
};

const toLine = (r: Row): PayRunLine => ({
  lineId: str(r.id),
  runId: str(r.run_id),
  employeeId: str(r.employee_id),
  employeeName: str(r.employee_name),
  jobTitle: str(r.job_title),
  payType: payType(r.pay_type),
  rate: num(r.rate),
  units: num(r.units),
  basePay: num(r.base_pay),
  earnings: items(r.earnings),
  totalEarnings: num(r.total_earnings),
  grossPay: num(r.gross_pay),
  deductions: items(r.deductions),
  ssnitEmployee: num(r.ssnit_employee),
  paye: num(r.paye),
  totalDeductions: num(r.total_deductions),
  netPay: num(r.net_pay),
  ssnitEmployer: num(r.ssnit_employer),
  paymentStatus: r.payment_status === 'paid' ? 'paid' : 'unpaid',
  paymentMethod: method(r.payment_method),
  paidOn: r.paid_on ? str(r.paid_on) : null,
  expenseId: r.expense_id ? str(r.expense_id) : null,
});

const toAdvance = (r: Row): PayrollAdvance => ({
  advanceId: str(r.id),
  employeeId: str(r.employee_id),
  kind: r.kind === 'loan' ? 'loan' : 'advance',
  amount: num(r.amount),
  givenOn: str(r.given_on),
  plan: r.plan === 'per_run' ? 'per_run' : 'next_run',
  instalment: r.instalment === null || r.instalment === undefined ? null : num(r.instalment),
  repaid: num(r.repaid),
  balance: round2(num(r.amount) - num(r.repaid)),
  status: r.status === 'repaid' ? 'repaid' : 'open',
  note: str(r.note),
  createdByName: str(r.created_by_name),
  createdAt: str(r.created_at),
});

const toRepayment = (r: Row): PayrollAdvanceRepayment => ({
  repaymentId: str(r.id),
  advanceId: str(r.advance_id),
  lineId: str(r.line_id),
  amount: num(r.amount),
  createdAt: str(r.created_at),
});

export function cleanEmployeeInput(input: PayrollEmployeeInput): PayrollEmployeeInput {
  return {
    fullName: sanitizeText(input.fullName),
    phone: sanitizeText(input.phone),
    jobTitle: sanitizeText(input.jobTitle),
    startDate: input.startDate || null,
    payType: payType(input.payType),
    payAmount: Math.max(0, round2(Number(input.payAmount) || 0)),
    paymentMethod: method(input.paymentMethod),
    momoNumber: input.paymentMethod === 'MoMo' ? sanitizeText(input.momoNumber) : '',
    bankName: input.paymentMethod === 'Bank Transfer' ? sanitizeText(input.bankName) : '',
    bankAccountName: input.paymentMethod === 'Bank Transfer' ? sanitizeText(input.bankAccountName) : '',
    bankAccountNumber: input.paymentMethod === 'Bank Transfer' ? sanitizeText(input.bankAccountNumber) : '',
    ssnitNumber: sanitizeText(input.ssnitNumber).toUpperCase(),
    ghanaCardNumber: sanitizeText(input.ghanaCardNumber).toUpperCase(),
    ssnitCovered: input.ssnitCovered !== false,
    payeCovered: input.payeCovered !== false,
    linkedUserId: input.linkedUserId || null,
    notes: sanitizeMultiline(input.notes),
  };
}

const employeeRow = (input: PayrollEmployeeInput, includePay: boolean) => ({
  full_name: input.fullName,
  phone: input.phone,
  job_title: input.jobTitle,
  start_date: input.startDate,
  ...(includePay ? { pay_type: input.payType, pay_amount: input.payAmount } : {}),
  payment_method: input.paymentMethod,
  momo_number: input.momoNumber,
  bank_name: input.bankName,
  bank_account_name: input.bankAccountName,
  bank_account_number: input.bankAccountNumber,
  ssnit_number: input.ssnitNumber,
  ghana_card_number: input.ghanaCardNumber,
  ssnit_covered: input.ssnitCovered,
  paye_covered: input.payeCovered,
  linked_user_id: input.linkedUserId,
  notes: input.notes,
});

export interface RecurringItemInput {
  kind: 'allowance' | 'deduction';
  name: string;
  amount: number;
}

/** What gets sent for each line when a run is created or a line is recalculated. */
export interface LinePayload {
  employee_id: string;
  units: number;
  earnings: PayrollPayItem[];
  deductions: PayrollPayItem[];
  ssnit_employer: number;
  payment_method: PayrollPaymentMethod;
}

const cleanPayItems = (list: PayrollPayItem[]) =>
  list
    .map((i) => ({ ...i, name: sanitizeText(i.name), amount: Math.max(0, round2(Number(i.amount) || 0)) }))
    .filter((i) => i.name !== '');

const TABLES = [
  'payroll_settings', 'payroll_employees', 'payroll_employee_items', 'payroll_runs',
  'payroll_run_lines', 'payroll_advances', 'payroll_advance_repayments',
] as const;

export function usePayroll() {
  const { activeBusinessId } = useBusiness();
  const [settings, setSettings] = useState<PayrollSettings>(DEFAULT_SETTINGS);
  const [employees, setEmployees] = useState<PayrollEmployee[]>([]);
  const [employeeItems, setEmployeeItems] = useState<PayrollEmployeeItem[]>([]);
  const [runs, setRuns] = useState<PayRun[]>([]);
  const [lines, setLines] = useState<PayRunLine[]>([]);
  const [advances, setAdvances] = useState<PayrollAdvance[]>([]);
  const [repayments, setRepayments] = useState<PayrollAdvanceRepayment[]>([]);
  const [loading, setLoading] = useState(true);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchAll = useCallback(async () => {
    if (!activeBusinessId) {
      setEmployees([]); setEmployeeItems([]); setRuns([]); setLines([]); setAdvances([]); setRepayments([]);
      setSettings(DEFAULT_SETTINGS);
      setLoading(false);
      return;
    }
    const b = activeBusinessId;
    const [s, e, i, r, l, a, p] = await Promise.all([
      api.from('payroll_settings').select('*').eq('business_id', b).maybeSingle(),
      api.from('payroll_employees').select('*').eq('business_id', b).order('full_name', { ascending: true }).limit(2000),
      api.from('payroll_employee_items').select('*').eq('business_id', b).limit(5000),
      api.from('payroll_runs').select('*').eq('business_id', b).order('period_start', { ascending: false }).limit(1000),
      api.from('payroll_run_lines').select('*').eq('business_id', b).limit(20000),
      api.from('payroll_advances').select('*').eq('business_id', b).order('given_on', { ascending: false }).limit(5000),
      api.from('payroll_advance_repayments').select('*').eq('business_id', b).limit(20000),
    ]);
    const failed = [s, e, i, r, l, a, p].find((res) => res.error);
    if (failed?.error) {
      reportAppError('Payroll could not be loaded', failed.error);
      setLoading(false);
      return;
    }
    setSettings(toSettings((s.data as Row | null) ?? null));
    setEmployees(((e.data as Row[] | null) ?? []).map(toEmployee));
    setEmployeeItems(((i.data as Row[] | null) ?? []).map(toItem));
    setRuns(((r.data as Row[] | null) ?? []).map(toRun));
    setLines(((l.data as Row[] | null) ?? []).map(toLine));
    setAdvances(((a.data as Row[] | null) ?? []).map(toAdvance));
    setRepayments(((p.data as Row[] | null) ?? []).map(toRepayment));
    setLoading(false);
  }, [activeBusinessId]);

  // Bulk changes (a whole run) arrive as many events: refresh once they settle.
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { fetchAll(); }, 350);
  }, [fetchAll]);

  useEffect(() => {
    setLoading(true);
    fetchAll();
    if (!activeBusinessId) return undefined;
    let channel = api.channel(`payroll-${activeBusinessId}`);
    for (const table of TABLES) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `business_id=eq.${activeBusinessId}` }, scheduleRefresh);
    }
    channel.subscribe();
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      api.removeChannel(channel);
    };
  }, [activeBusinessId, fetchAll, scheduleRefresh]);

  const requireBusiness = () => {
    if (!activeBusinessId) throw new Error('Select a business first.');
    return activeBusinessId;
  };

  // ── Derived ───────────────────────────────────────────────────────────────
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.employeeId, e])), [employees]);
  const linesByRun = useMemo(() => {
    const map = new Map<string, PayRunLine[]>();
    for (const line of lines) {
      const list = map.get(line.runId) ?? [];
      list.push(line);
      map.set(line.runId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
    return map;
  }, [lines]);
  const advanceBalanceByEmployee = useMemo(() => {
    const map = new Map<string, number>();
    for (const adv of advances) {
      if (adv.status !== 'open') continue;
      map.set(adv.employeeId, round2((map.get(adv.employeeId) ?? 0) + adv.balance));
    }
    return map;
  }, [advances]);

  const statutoryFrom = (run: Pick<PayRun, 'statutory'>): StatutorySettings => ({ ...run.statutory });

  /** Builds a line for an employee from their usual pay, recurring items and open advances. */
  const buildLinePayload = (employee: PayrollEmployee, cycle: PayrollCycle, statutory: StatutorySettings, units?: number): LinePayload => {
    const recurring = employeeItems.filter((i) => i.employeeId === employee.employeeId && i.active);
    const earnings = recurring.filter((i) => i.kind === 'allowance').map((i) => ({ name: i.name, amount: i.amount, kind: 'recurring' }));
    const open = advances
      .filter((a) => a.employeeId === employee.employeeId && a.status === 'open' && a.balance > 0)
      .map((a) => ({ advanceId: a.advanceId, kind: a.kind, balance: a.balance, plan: a.plan, instalment: a.instalment }));
    const deductions = [
      ...recurring.filter((i) => i.kind === 'deduction').map((i) => ({ name: i.name, amount: i.amount, kind: 'recurring' })),
      ...planAdvanceRepayments(open),
    ];
    const u = units ?? defaultUnits(employee.payType, cycle);
    const result = calcLine({
      payType: employee.payType,
      rate: employee.payAmount,
      units: u,
      earnings,
      deductions,
      ssnitCovered: employee.ssnitCovered,
      payeCovered: employee.payeCovered,
      cycle,
    }, statutory);
    return {
      employee_id: employee.employeeId,
      units: u,
      earnings: result.earnings,
      deductions: result.deductions,
      ssnit_employer: result.ssnitEmployer,
      payment_method: employee.paymentMethod,
    };
  };

  /** Settings as they would be snapshotted by a run started now. */
  const currentStatutory = (): StatutorySettings => ({
    ssnitEnabled: settings.ssnitEnabled,
    ssnitEmployeeRate: settings.ssnitEmployeeRate,
    ssnitEmployerRate: settings.ssnitEmployerRate,
    ssnitMonthlyCap: settings.ssnitMonthlyCap,
    payeEnabled: settings.payeEnabled,
    payeBands: settings.payeBands,
  });

  /** A run that overlaps the period for any of these employees, if one exists. */
  const findOverlappingRun = (start: string, end: string, employeeIds: string[]) => {
    const ids = new Set(employeeIds);
    return runs.find((run) =>
      run.status !== 'cancelled'
      && run.periodStart <= end
      && run.periodEnd >= start
      && (linesByRun.get(run.runId) ?? []).some((l) => ids.has(l.employeeId)),
    ) ?? null;
  };

  // ── Employees ─────────────────────────────────────────────────────────────
  const saveRecurringItems = async (employeeId: string, list: RecurringItemInput[]) => {
    const businessId = requireBusiness();
    const { error: delError } = await api.from('payroll_employee_items').delete().eq('business_id', businessId).eq('employee_id', employeeId);
    if (delError) throw delError;
    const rows = list
      .map((i) => ({ kind: i.kind, name: sanitizeText(i.name), amount: round2(Number(i.amount) || 0) }))
      .filter((i) => i.name !== '' && i.amount > 0)
      .map((i) => ({ business_id: businessId, employee_id: employeeId, ...i }));
    if (rows.length > 0) {
      const { error } = await api.from('payroll_employee_items').insert(rows);
      if (error) throw error;
    }
  };

  const addEmployee = async (raw: PayrollEmployeeInput, recurring: RecurringItemInput[]) => {
    const businessId = requireBusiness();
    const input = cleanEmployeeInput(raw);
    const { data, error } = await api
      .from('payroll_employees')
      .insert({ business_id: businessId, ...employeeRow(input, true) })
      .select('*')
      .single();
    if (error) throw error;
    const saved = toEmployee(data as Row);
    await saveRecurringItems(saved.employeeId, recurring);
    await fetchAll();
    return saved;
  };

  const updateEmployee = async (employeeId: string, raw: PayrollEmployeeInput, recurring: RecurringItemInput[], canChangePay: boolean) => {
    const businessId = requireBusiness();
    const input = cleanEmployeeInput(raw);
    const { data, error } = await api
      .from('payroll_employees')
      .update(employeeRow(input, canChangePay))
      .eq('business_id', businessId)
      .eq('id', employeeId)
      .select('*')
      .single();
    if (error) throw error;
    await saveRecurringItems(employeeId, recurring);
    await fetchAll();
    return toEmployee(data as Row);
  };

  const setEmployeeActive = async (employeeId: string, active: boolean) => {
    const businessId = requireBusiness();
    const { error } = await api.from('payroll_employees').update({ active }).eq('business_id', businessId).eq('id', employeeId);
    if (error) throw error;
    setEmployees((prev) => prev.map((e) => (e.employeeId === employeeId ? { ...e, active } : e)));
  };

  const deleteEmployee = async (employeeId: string) => {
    const businessId = requireBusiness();
    const { error } = await api.from('payroll_employees').delete().eq('business_id', businessId).eq('id', employeeId);
    if (error) throw error;
    setEmployees((prev) => prev.filter((e) => e.employeeId !== employeeId));
  };

  // ── Runs ──────────────────────────────────────────────────────────────────
  const createRun = async (period: { label: string; cycle: PayrollCycle; start: string; end: string }, payloads: LinePayload[]) => {
    const businessId = requireBusiness();
    const { data, error } = await api.rpc('payroll_create_run', {
      p_business: businessId,
      p_label: sanitizeText(period.label),
      p_cycle: period.cycle,
      p_start: period.start,
      p_end: period.end,
      p_lines: payloads.map((p) => ({ ...p, earnings: cleanPayItems(p.earnings), deductions: cleanPayItems(p.deductions) })),
    });
    if (error) throw error;
    await fetchAll();
    return String(data);
  };

  /** Recalculates a draft line after its days, earnings or deductions change, and saves it. */
  const updateLine = async (run: PayRun, line: PayRunLine, changes: { units?: number; earnings?: PayrollPayItem[]; deductions?: PayrollPayItem[] }) => {
    const businessId = requireBusiness();
    const employee = employeeById.get(line.employeeId);
    const result = calcLine({
      payType: line.payType,
      rate: line.rate,
      units: changes.units ?? line.units,
      earnings: cleanPayItems(changes.earnings ?? line.earnings),
      deductions: cleanPayItems((changes.deductions ?? line.deductions).filter((d) => d.kind !== 'statutory')),
      ssnitCovered: employee?.ssnitCovered ?? true,
      payeCovered: employee?.payeCovered ?? true,
      cycle: run.cycle,
    }, statutoryFrom(run));
    if (result.problem) throw new Error(`${line.employeeName}: ${result.problem} Reduce the deductions and try again.`);
    const { data, error } = await api
      .from('payroll_run_lines')
      .update({
        units: Math.max(0, round2(changes.units ?? line.units)),
        earnings: result.earnings,
        deductions: result.deductions,
        ssnit_employer: result.ssnitEmployer,
      })
      .eq('business_id', businessId)
      .eq('id', line.lineId)
      .select('*')
      .single();
    if (error) throw error;
    const saved = toLine(data as Row);
    setLines((prev) => prev.map((l) => (l.lineId === saved.lineId ? saved : l)));
    return saved;
  };

  const setLineMethod = async (line: PayRunLine, paymentMethod: PayrollPaymentMethod) => {
    const businessId = requireBusiness();
    const { error } = await api.from('payroll_run_lines').update({ payment_method: paymentMethod }).eq('business_id', businessId).eq('id', line.lineId);
    if (error) throw error;
    setLines((prev) => prev.map((l) => (l.lineId === line.lineId ? { ...l, paymentMethod } : l)));
  };

  const addLineForEmployee = async (run: PayRun, employee: PayrollEmployee) => {
    const businessId = requireBusiness();
    const payload = buildLinePayload(employee, run.cycle, statutoryFrom(run));
    const { error } = await api.from('payroll_run_lines').insert({ business_id: businessId, run_id: run.runId, ...payload });
    if (error) throw error;
    await fetchAll();
  };

  const removeLine = async (line: PayRunLine) => {
    const businessId = requireBusiness();
    const { error } = await api.from('payroll_run_lines').delete().eq('business_id', businessId).eq('id', line.lineId);
    if (error) throw error;
    await fetchAll();
  };

  const setRunStatus = async (runId: string, status: 'approved' | 'draft' | 'cancelled', reason?: string) => {
    const { error } = await api.rpc('payroll_set_run_status', { p_run: runId, p_status: status, p_reason: reason ?? null });
    if (error) throw error;
    await fetchAll();
  };

  const updateRunNotes = async (runId: string, notes: string) => {
    const businessId = requireBusiness();
    const { error } = await api.from('payroll_runs').update({ notes: sanitizeMultiline(notes) }).eq('business_id', businessId).eq('id', runId);
    if (error) throw error;
    setRuns((prev) => prev.map((r) => (r.runId === runId ? { ...r, notes } : r)));
  };

  /** Pays the chosen lines (or all unpaid lines when the list is empty). */
  const payLines = async (runId: string, chosen: { lineId: string; paymentMethod: PayrollPaymentMethod }[], paidOn: string) => {
    const { data, error } = await api.rpc('payroll_pay_lines', {
      p_run: runId,
      p_lines: chosen.map((c) => ({ line_id: c.lineId, payment_method: c.paymentMethod })),
      p_paid_on: paidOn,
    });
    if (error) throw error;
    await fetchAll();
    const result = (data ?? {}) as { paid_lines?: number; total_net?: number; run_status?: string };
    return { paidLines: num(result.paid_lines), totalNet: num(result.total_net), runStatus: str(result.run_status) };
  };

  // ── Advances & loans ──────────────────────────────────────────────────────
  /** Records money given to an employee ahead of payday; it is written as a Salaries expense now
   *  and taken back from their next pay run(s). */
  const recordAdvance = async (input: {
    employeeId: string;
    kind: 'advance' | 'loan';
    amount: number;
    givenOn: string;
    plan: 'next_run' | 'per_run';
    instalment: number | null;
    paymentMethod: PayrollPaymentMethod;
    note: string;
  }) => {
    const businessId = requireBusiness();
    const amount = round2(Number(input.amount) || 0);
    if (amount <= 0) throw new Error('Enter an amount greater than zero.');
    const instalment = input.plan === 'per_run' ? round2(Number(input.instalment) || 0) : null;
    if (input.plan === 'per_run' && (!instalment || instalment <= 0)) throw new Error('Enter how much to take back from each pay run.');
    const { data, error } = await api.rpc('payroll_record_advance', {
      p_business: businessId,
      p_employee: input.employeeId,
      p_kind: input.kind,
      p_amount: amount,
      p_given_on: input.givenOn,
      p_plan: input.plan,
      p_instalment: instalment,
      p_method: input.paymentMethod,
      p_note: sanitizeMultiline(input.note),
    });
    if (error) throw error;
    await fetchAll();
    return String(data);
  };

  /** Changes how an open advance is repaid, or its note. */
  const updateAdvance = async (advanceId: string, changes: { plan: 'next_run' | 'per_run'; instalment: number | null; note: string }) => {
    const businessId = requireBusiness();
    const instalment = changes.plan === 'per_run' ? round2(Number(changes.instalment) || 0) : null;
    if (changes.plan === 'per_run' && (!instalment || instalment <= 0)) throw new Error('Enter how much to take back from each pay run.');
    const { error } = await api
      .from('payroll_advances')
      .update({ plan: changes.plan, instalment, note: sanitizeMultiline(changes.note) })
      .eq('business_id', businessId)
      .eq('id', advanceId);
    if (error) throw error;
    await fetchAll();
  };

  // ── Settings ──────────────────────────────────────────────────────────────
  const saveSettings = async (next: Omit<PayrollSettings, 'saved'>) => {
    const businessId = requireBusiness();
    const { error } = await api.from('payroll_settings').upsert({
      business_id: businessId,
      pay_cycle: next.payCycle,
      payday: next.payday,
      ssnit_enabled: next.ssnitEnabled,
      ssnit_employee_rate: next.ssnitEmployeeRate,
      ssnit_employer_rate: next.ssnitEmployerRate,
      ssnit_monthly_cap: next.ssnitMonthlyCap,
      paye_enabled: next.payeEnabled,
      paye_bands: next.payeBands,
    }, { onConflict: 'business_id' });
    if (error) throw error;
    await fetchAll();
  };

  return {
    loading,
    settings,
    employees,
    employeeItems,
    employeeById,
    runs,
    lines,
    linesByRun,
    advances,
    repayments,
    advanceBalanceByEmployee,
    currentStatutory,
    buildLinePayload,
    findOverlappingRun,
    addEmployee,
    updateEmployee,
    setEmployeeActive,
    deleteEmployee,
    createRun,
    updateLine,
    setLineMethod,
    addLineForEmployee,
    removeLine,
    setRunStatus,
    updateRunNotes,
    payLines,
    recordAdvance,
    updateAdvance,
    saveSettings,
    refresh: fetchAll,
  };
}
