import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { EMPTY_EMPLOYEE, PAY_TYPE_META, PAYMENT_METHODS, type RecurringItemInput } from '@/hooks/usePayroll';
import type { PayrollEmployee, PayrollEmployeeInput, PayrollEmployeeItem, PayrollPayType } from '@/types/erp';

interface Props {
  /** null = new employee */
  employee: PayrollEmployee | null;
  items: PayrollEmployeeItem[];
  /** Owners can change usual pay; others only set it when adding someone. */
  canChangePay: boolean;
  currencySymbol: string;
  saving: boolean;
  error: string;
  onSave: (input: PayrollEmployeeInput, recurring: RecurringItemInput[]) => void | Promise<void>;
  onClose: () => void;
}

const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-400 bg-white disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-xs font-semibold text-slate-500 mb-1.5';

type Member = { userId: string; name: string };

export default function EmployeeFormModal({ employee, items, canChangePay, currencySymbol, saving, error, onSave, onClose }: Props) {
  const { activeBusinessId } = useBusiness();
  const isNew = employee === null;
  const payLocked = !isNew && !canChangePay;
  const [form, setForm] = useState<PayrollEmployeeInput>(() => (employee ? { ...employee } : { ...EMPTY_EMPLOYEE }));
  const [recurring, setRecurring] = useState<RecurringItemInput[]>(() =>
    items.filter((i) => i.active).map((i) => ({ kind: i.kind, name: i.name, amount: i.amount })),
  );
  const [members, setMembers] = useState<Member[]>([]);
  const [localError, setLocalError] = useState('');

  // Staff logins of this business, for the optional link.
  useEffect(() => {
    if (!activeBusinessId) return;
    let cancelled = false;
    (async () => {
      const { data: links } = await api.from('business_users').select('user_id').eq('business_id', activeBusinessId);
      const ids = ((links as { user_id: string }[] | null) ?? []).map((l) => l.user_id);
      if (ids.length === 0) return;
      const { data: people } = await api.from('profiles').select('id, name').in('id', ids);
      if (cancelled) return;
      setMembers(((people as { id: string; name: string }[] | null) ?? [])
        .map((p) => ({ userId: p.id, name: p.name }))
        .sort((a, b) => a.name.localeCompare(b.name)));
    })();
    return () => { cancelled = true; };
  }, [activeBusinessId]);

  const set = <K extends keyof PayrollEmployeeInput>(key: K, value: PayrollEmployeeInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const updateItem = (index: number, patch: Partial<RecurringItemInput>) =>
    setRecurring((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setLocalError('');
    if (form.fullName.trim() === '') { setLocalError('Enter the employee\'s name.'); return; }
    if (!(Number(form.payAmount) >= 0)) { setLocalError('Enter a pay amount of zero or more.'); return; }
    if (recurring.some((r) => r.name.trim() === '' || !(Number(r.amount) > 0))) {
      setLocalError('Give every allowance and deduction a name and an amount, or remove it.');
      return;
    }
    onSave(form, recurring);
  };

  const shownError = localError || error;
  const per = PAY_TYPE_META[form.payType].per;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <form onSubmit={submit} className="relative bg-white rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-xl">
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-xl bg-teal-50 text-teal-600">
              <i className={`${isNew ? 'ri-user-add-line' : 'ri-user-settings-line'} text-xl`}></i>
            </div>
            <div className="min-w-0">
              <h3 className="text-slate-800 font-bold text-base">{isNew ? 'Add employee' : 'Edit employee'}</h3>
              <p className="text-slate-400 text-xs truncate">{isNew ? 'Someone the business pays. They don\'t need a login.' : employee.fullName}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer" aria-label="Close">
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5 space-y-6">
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelCls}>Full name *</label>
              <input value={form.fullName} onChange={(e) => set('fullName', e.target.value)} className={inputCls} placeholder="e.g. Ama Mensah" autoFocus={isNew} maxLength={120} />
            </div>
            <div>
              <label className={labelCls}>Job title</label>
              <input value={form.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} className={inputCls} placeholder="e.g. Cook, Cashier, Cleaner" maxLength={80} />
            </div>
            <div>
              <label className={labelCls}>Phone</label>
              <input value={form.phone} onChange={(e) => set('phone', e.target.value)} className={inputCls} placeholder="e.g. 024 000 0000" inputMode="tel" maxLength={30} />
            </div>
            <div>
              <label className={labelCls}>Start date</label>
              <input type="date" value={form.startDate ?? ''} onChange={(e) => set('startDate', e.target.value || null)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Staff login (optional)</label>
              <select value={form.linkedUserId ?? ''} onChange={(e) => set('linkedUserId', e.target.value || null)} className={inputCls}>
                <option value="">Not linked</option>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
              </select>
            </div>
          </section>

          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-3">Usual pay</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Pay type</label>
                <select value={form.payType} onChange={(e) => set('payType', e.target.value as PayrollPayType)} disabled={payLocked} className={inputCls}>
                  {(Object.keys(PAY_TYPE_META) as PayrollPayType[]).map((k) => <option key={k} value={k}>{PAY_TYPE_META[k].label}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Amount per {per} ({currencySymbol})</label>
                <input type="number" min={0} step="0.01" value={form.payAmount === 0 && isNew ? '' : form.payAmount} onChange={(e) => set('payAmount', Number(e.target.value))} disabled={payLocked} className={`${inputCls} font-mono`} placeholder="0.00" />
              </div>
            </div>
            {payLocked && (
              <p className="flex items-center gap-1.5 text-xs text-slate-400 mt-2"><i className="ri-lock-line"></i>Only the owner can change pay.</p>
            )}
          </section>

          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-3">How they are paid</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => set('paymentMethod', m)}
                  className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${form.paymentMethod === m ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'}`}
                >
                  {m === 'Bank Transfer' ? 'Bank' : m}
                </button>
              ))}
            </div>
            {form.paymentMethod === 'MoMo' && (
              <div>
                <label className={labelCls}>Mobile money number</label>
                <input value={form.momoNumber} onChange={(e) => set('momoNumber', e.target.value)} className={inputCls} placeholder="e.g. 055 000 0000" inputMode="tel" maxLength={30} />
              </div>
            )}
            {form.paymentMethod === 'Bank Transfer' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Bank</label>
                  <input value={form.bankName} onChange={(e) => set('bankName', e.target.value)} className={inputCls} placeholder="e.g. GCB" maxLength={80} />
                </div>
                <div>
                  <label className={labelCls}>Account name</label>
                  <input value={form.bankAccountName} onChange={(e) => set('bankAccountName', e.target.value)} className={inputCls} maxLength={120} />
                </div>
                <div>
                  <label className={labelCls}>Account number</label>
                  <input value={form.bankAccountNumber} onChange={(e) => set('bankAccountNumber', e.target.value)} className={`${inputCls} font-mono`} maxLength={40} />
                </div>
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-3 mb-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400">Added every pay run</h4>
              <div className="flex gap-2">
                <button type="button" onClick={() => setRecurring((p) => [...p, { kind: 'allowance', name: '', amount: 0 }])} className="flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer whitespace-nowrap">
                  <i className="ri-add-line"></i>Allowance
                </button>
                <button type="button" onClick={() => setRecurring((p) => [...p, { kind: 'deduction', name: '', amount: 0 }])} className="flex items-center gap-1 text-xs font-bold text-red-600 hover:text-red-700 cursor-pointer whitespace-nowrap">
                  <i className="ri-subtract-line"></i>Deduction
                </button>
              </div>
            </div>
            {recurring.length === 0 ? (
              <p className="text-xs text-slate-400 bg-slate-50 rounded-lg px-3 py-2.5">None. Add regular allowances (e.g. transport) or deductions (e.g. a welfare contribution) here.</p>
            ) : (
              <div className="space-y-2">
                {recurring.map((item, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <span className={`w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-lg ${item.kind === 'allowance' ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-500'}`} title={item.kind === 'allowance' ? 'Allowance' : 'Deduction'}>
                      <i className={item.kind === 'allowance' ? 'ri-add-line' : 'ri-subtract-line'}></i>
                    </span>
                    <input value={item.name} onChange={(e) => updateItem(index, { name: e.target.value })} className={`${inputCls} flex-1 min-w-0`} placeholder={item.kind === 'allowance' ? 'e.g. Transport' : 'e.g. Welfare'} maxLength={60} />
                    <input type="number" min={0} step="0.01" value={item.amount || ''} onChange={(e) => updateItem(index, { amount: Number(e.target.value) })} className={`${inputCls} w-28 sm:w-32 font-mono`} placeholder="0.00" />
                    <button type="button" onClick={() => setRecurring((p) => p.filter((_, i) => i !== index))} className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 cursor-pointer" aria-label="Remove">
                      <i className="ri-delete-bin-line"></i>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-3">SSNIT and tax</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-3">
              <div>
                <label className={labelCls}>SSNIT number</label>
                <input value={form.ssnitNumber} onChange={(e) => set('ssnitNumber', e.target.value)} className={`${inputCls} font-mono uppercase`} maxLength={30} />
              </div>
              <div>
                <label className={labelCls}>Ghana Card number</label>
                <input value={form.ghanaCardNumber} onChange={(e) => set('ghanaCardNumber', e.target.value)} className={`${inputCls} font-mono uppercase`} placeholder="GHA-000000000-0" maxLength={30} />
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 sm:gap-6">
              <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                <input type="checkbox" checked={form.ssnitCovered} onChange={(e) => set('ssnitCovered', e.target.checked)} className="w-4 h-4 accent-indigo-600" />
                Deduct SSNIT when it is switched on
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                <input type="checkbox" checked={form.payeCovered} onChange={(e) => set('payeCovered', e.target.checked)} className="w-4 h-4 accent-indigo-600" />
                Deduct PAYE when it is switched on
              </label>
            </div>
          </section>

          <section>
            <label className={labelCls}>Notes</label>
            <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} className={`${inputCls} resize-none`} maxLength={500} />
          </section>

          {shownError && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5 text-sm text-red-600">
              <i className="ri-error-warning-line mt-0.5"></i>
              <span>{shownError}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={saving} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="sm:flex-1 min-w-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
            {saving ? <i className="ri-loader-4-line animate-spin text-base leading-none"></i> : <i className="ri-check-line text-base leading-none"></i>}
            <span className="truncate">{isNew ? 'Add employee' : 'Save changes'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
