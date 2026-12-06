import { useState, type ReactNode } from 'react';
import { DEFAULT_PAYE_BANDS_2026, calcLine } from '@/lib/payrollCalc';
import { friendlyErrorMessage } from '@/lib/appErrors';
import type { PayrollCycle, PayrollPayeBand, PayrollSettings } from '@/types/erp';

interface Props {
  settings: PayrollSettings;
  canEdit: boolean;
  isOwner: boolean;
  money: (n: number) => string;
  currencySymbol: string;
  onSave: (next: Omit<PayrollSettings, 'saved'>) => Promise<void>;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-400 disabled:bg-slate-50 disabled:text-slate-500';

type BandDraft = { width: string; rate: string };
const toDraft = (bands: PayrollPayeBand[]): BandDraft[] =>
  bands.map((b) => ({ width: b.width === null ? '' : String(b.width), rate: String(b.rate) }));

export default function PayrollSettingsPanel({ settings, canEdit, isOwner, money, currencySymbol, onSave }: Props) {
  const [payCycle, setPayCycle] = useState<PayrollCycle>(settings.payCycle);
  const [payday, setPayday] = useState(settings.payday);
  const [ssnitEnabled, setSsnitEnabled] = useState(settings.ssnitEnabled);
  const [employeeRate, setEmployeeRate] = useState(String(settings.ssnitEmployeeRate));
  const [employerRate, setEmployerRate] = useState(String(settings.ssnitEmployerRate));
  const [cap, setCap] = useState(String(settings.ssnitMonthlyCap));
  const [payeEnabled, setPayeEnabled] = useState(settings.payeEnabled);
  const [bands, setBands] = useState<BandDraft[]>(toDraft(settings.payeBands));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [example, setExample] = useState('3000');

  const parsedBands = (): PayrollPayeBand[] | string => {
    if (bands.length === 0) return 'Add at least one tax band.';
    const out: PayrollPayeBand[] = [];
    for (let i = 0; i < bands.length; i++) {
      const last = i === bands.length - 1;
      const rate = Number(bands[i].rate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) return `Band ${i + 1}: the rate must be between 0 and 100.`;
      if (last) { out.push({ width: null, rate }); continue; }
      const width = Number(bands[i].width);
      if (!Number.isFinite(width) || width <= 0) return `Band ${i + 1}: enter how much income the band covers.`;
      out.push({ width, rate });
    }
    return out;
  };

  const numbers = {
    employee: Number(employeeRate),
    employer: Number(employerRate),
    cap: Number(cap),
  };

  const save = async () => {
    setError('');
    setSaved(false);
    const parsed = parsedBands();
    if (typeof parsed === 'string') { setError(parsed); return; }
    if (![numbers.employee, numbers.employer].every((n) => Number.isFinite(n) && n >= 0 && n <= 100)) { setError('SSNIT rates must be between 0 and 100.'); return; }
    if (!Number.isFinite(numbers.cap) || numbers.cap < 0) { setError('Enter a valid SSNIT monthly cap.'); return; }
    setSaving(true);
    try {
      await onSave({
        payCycle,
        payday,
        ssnitEnabled,
        ssnitEmployeeRate: numbers.employee,
        ssnitEmployerRate: numbers.employer,
        ssnitMonthlyCap: numbers.cap,
        payeEnabled,
        payeBands: parsed,
      });
      setSaved(true);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The settings could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  // Live example of what a monthly salary would give with these settings.
  const parsed = parsedBands();
  const sample = Number(example) || 0;
  const preview = typeof parsed === 'string' ? null : calcLine({
    payType: 'monthly', rate: sample, units: 1, earnings: [], deductions: [], ssnitCovered: true, payeCovered: true, cycle: 'monthly',
  }, {
    ssnitEnabled, ssnitEmployeeRate: numbers.employee || 0, ssnitEmployerRate: numbers.employer || 0, ssnitMonthlyCap: numbers.cap || 0,
    payeEnabled, payeBands: parsed,
  });

  const bandStarts = bands.map((_, i) => bands.slice(0, i).reduce((sum, b) => sum + (Number(b.width) || 0), 0));

  return (
    <div className="space-y-4 max-w-3xl">
      {!isOwner && (
        <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-600">
          <i className="ri-lock-line mt-0.5"></i><span>Only the business owner can change payroll settings.</span>
        </div>
      )}

      <Section title="Pay schedule" icon="ri-calendar-line">
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Usual pay cycle</label>
            <select value={payCycle} disabled={!canEdit} onChange={(e) => { const c = e.target.value as PayrollCycle; setPayCycle(c); setPayday(c === 'weekly' ? 5 : 28); }} className={`${inputCls} bg-white`}>
              <option value="monthly">Monthly</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Payday</label>
            {payCycle === 'monthly' ? (
              <select value={payday} disabled={!canEdit} onChange={(e) => setPayday(Number(e.target.value))} className={`${inputCls} bg-white`}>
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}{d === 1 || d === 21 || d === 31 ? 'st' : d === 2 || d === 22 ? 'nd' : d === 3 || d === 23 ? 'rd' : 'th'} of the month{d > 28 ? ' (or last day)' : ''}</option>)}
              </select>
            ) : (
              <select value={payday} disabled={!canEdit} onChange={(e) => setPayday(Number(e.target.value))} className={`${inputCls} bg-white`}>
                {WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
              </select>
            )}
          </div>
        </div>
      </Section>

      <Section title="SSNIT" icon="ri-shield-user-line" toggle={{ on: ssnitEnabled, disabled: !canEdit, onChange: setSsnitEnabled }}
        hint="Social security. When on, the employee's share is deducted from basic pay and the business's share is recorded as a cost.">
        {ssnitEnabled && (
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Employee share (%)" value={employeeRate} onChange={setEmployeeRate} disabled={!canEdit} />
            <Field label="Employer share (%)" value={employerRate} onChange={setEmployerRate} disabled={!canEdit} />
            <Field label={`Monthly cap on basic pay (${currencySymbol})`} value={cap} onChange={setCap} disabled={!canEdit} />
          </div>
        )}
      </Section>

      <Section title="PAYE income tax" icon="ri-government-line" toggle={{ on: payeEnabled, disabled: !canEdit, onChange: setPayeEnabled }}
        hint="When on, tax is worked out on gross pay minus the employee's SSNIT, using the monthly bands below. Weekly runs use the same bands scaled to a week.">
        {payeEnabled && (
          <div>
            <div className="space-y-2">
              {bands.map((b, i) => {
                const last = i === bands.length - 1;
                const from = bandStarts[i];
                return (
                  <div key={i} className="flex items-center gap-2">
                    <span className="hidden sm:block w-32 text-xs text-slate-400 flex-shrink-0">{last ? `Above ${money(from)}` : `From ${money(from)}`}</span>
                    {last ? (
                      <span className="flex-1 text-xs text-slate-500 px-3 py-2.5 bg-slate-50 rounded-lg">The rest</span>
                    ) : (
                      <input type="number" min={0} step="0.01" value={b.width} disabled={!canEdit} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, width: e.target.value } : x)))} className={`${inputCls} flex-1 font-mono`} placeholder="Next amount" aria-label={`Band ${i + 1} amount`} />
                    )}
                    <div className="relative w-24 flex-shrink-0">
                      <input type="number" min={0} max={100} step="0.5" value={b.rate} disabled={!canEdit} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} className={`${inputCls} font-mono pr-7`} aria-label={`Band ${i + 1} rate`} />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                    </div>
                    {canEdit && bands.length > 1 && (
                      <button type="button" onClick={() => setBands(bands.filter((_, j) => j !== i))} className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 cursor-pointer flex-shrink-0" aria-label="Remove band"><i className="ri-delete-bin-line"></i></button>
                    )}
                  </div>
                );
              })}
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" onClick={() => setBands([...bands.slice(0, -1), { width: '', rate: '' }, bands[bands.length - 1] ?? { width: '', rate: '0' }])} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"><i className="ri-add-line mr-1"></i>Add band</button>
                <button type="button" onClick={() => setBands(toDraft(DEFAULT_PAYE_BANDS_2026))} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"><i className="ri-refresh-line mr-1"></i>Reset to GRA bands (Sept 2026)</button>
              </div>
            )}
          </div>
        )}
      </Section>

      {(ssnitEnabled || payeEnabled) && preview && (
        <Section title="Example" icon="ri-calculator-line">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="sm:w-48">
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">Monthly salary ({currencySymbol})</label>
              <input type="number" min={0} value={example} onChange={(e) => setExample(e.target.value)} className={`${inputCls} font-mono`} />
            </div>
            <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {ssnitEnabled && <Mini label="SSNIT" value={money(preview.ssnitEmployee)} />}
              {payeEnabled && <Mini label="PAYE" value={money(preview.paye)} />}
              <Mini label="Take-home" value={money(preview.netPay)} strong />
              {ssnitEnabled && <Mini label="Business SSNIT" value={money(preview.ssnitEmployer)} />}
            </div>
          </div>
        </Section>
      )}

      <p className="text-xs text-slate-400 px-1"><i className="ri-information-line mr-1"></i>Changes apply to pay runs started from now on. Runs already started keep the settings they were started with. Check the rates with SSNIT and GRA if unsure.</p>

      {error && <div className="flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5 text-sm text-red-600"><i className="ri-error-warning-line mt-0.5"></i><span>{error}</span></div>}
      {saved && !error && <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2.5 text-sm text-emerald-700"><i className="ri-checkbox-circle-line mt-0.5"></i><span>Payroll settings saved.</span></div>}

      {canEdit && (
        <div className="flex justify-end">
          <button onClick={save} disabled={saving} className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-6 py-2.5 text-sm font-bold text-white cursor-pointer whitespace-nowrap w-full sm:w-auto">
            {saving ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-save-line"></i>}Save settings
          </button>
        </div>
      )}
    </div>
  );
}

function Section({ title, icon, hint, toggle, children }: {
  title: string; icon: string; hint?: string; toggle?: { on: boolean; disabled: boolean; onChange: (v: boolean) => void }; children?: ReactNode;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-100 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center flex-shrink-0"><i className={icon}></i></div>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-slate-800">{title}</p>
          {hint && <p className="text-xs text-slate-400 mt-0.5">{hint}</p>}
        </div>
        {toggle && (
          <button type="button" role="switch" aria-checked={toggle.on} aria-label={title} disabled={toggle.disabled} onClick={() => toggle.onChange(!toggle.on)}
            className={`relative w-11 h-6 rounded-full flex-shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${toggle.on ? 'bg-indigo-600' : 'bg-slate-200'}`}>
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${toggle.on ? 'translate-x-5' : ''}`}></span>
          </button>
        )}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

function Field({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 mb-1.5">{label}</label>
      <input type="number" min={0} step="0.01" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`${inputCls} font-mono`} />
    </div>
  );
}

function Mini({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg px-2.5 py-1.5 min-w-0 ${strong ? 'bg-indigo-50' : 'bg-slate-50'}`}>
      <p className={strong ? 'text-indigo-500' : 'text-slate-400'}>{label}</p>
      <p className={`font-mono font-semibold truncate ${strong ? 'text-indigo-700' : 'text-slate-700'}`}>{value}</p>
    </div>
  );
}
