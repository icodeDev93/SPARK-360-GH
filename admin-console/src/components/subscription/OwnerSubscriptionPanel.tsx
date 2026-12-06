import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { cls } from '@/lib/format';
import { PaymentsTable } from './PaymentsTable';
import {
  MOMO_NETWORKS,
  STATE_LABELS,
  adminSubscriptionApi,
  daysUntil,
  eventLabel,
  eventSummary,
  formatCedis,
  formatDate,
  formatDateTime,
  plural,
  subscriptionAmount,
  type AdminPlan,
  type MomoNetwork,
  type OwnerSubscriptionDetail,
  type PaymentMethod,
  type TrialMode,
} from '@/lib/subscriptionAdmin';
import { friendlyErrorMessage } from '@/lib/errors';

type Section = 'overview' | 'payments' | 'history';

/** Slide-over with one owner's subscription: status, trial controls, payments and history. */
export function OwnerSubscriptionPanel({ ownerId, onClose, onChanged, onNotice, onError }: {
  ownerId: string;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onNotice: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [detail, setDetail] = useState<OwnerSubscriptionDetail | null>(null);
  const [plans, setPlans] = useState<AdminPlan[]>([]);
  const [discount, setDiscount] = useState(0);
  const [section, setSection] = useState<Section>('overview');

  const load = useCallback(async () => {
    try {
      const [d, p, s] = await Promise.all([adminSubscriptionApi.owner(ownerId), adminSubscriptionApi.plans(), adminSubscriptionApi.settings()]);
      setDetail(d);
      setPlans(p);
      setDiscount(Number(s.annual_discount_percent));
    } catch (e) {
      onError(friendlyErrorMessage(e, 'This owner could not be loaded.'));
    }
  }, [ownerId, onError]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const changed = async (text: string) => {
    onNotice(text);
    await load();
    await onChanged();
  };

  const s = detail?.status;

  return (
    <div className="animate-overlay-in fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside role="dialog" aria-modal="true" aria-label="Owner subscription" className="animate-panel-in flex h-full w-full max-w-2xl flex-col bg-[rgb(var(--page-bg))] shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
          <div className="min-w-0">
            <p className="truncate text-lg font-bold text-slate-900">{detail?.owner.name ?? 'Loading...'}</p>
            <p className="truncate text-sm text-slate-500">{detail?.owner.email}{detail?.owner.phone ? ` · ${detail.owner.phone}` : ''}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="btn-ghost h-9 w-9 !p-0"><i className="ri-close-line text-lg" aria-hidden="true" /></button>
        </header>

        {detail && s && (
          <>
            <nav className="flex gap-1 border-b border-slate-200 bg-white px-6">
              {(['overview', 'payments', 'history'] as Section[]).map((key) => (
                <button key={key} onClick={() => setSection(key)} className={cls('-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold capitalize', section === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
                  {key}{key === 'payments' && detail.payments.length ? ` (${detail.payments.length})` : ''}
                </button>
              ))}
            </nav>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {section === 'overview' && (
                <>
                  <div className="card p-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cls('inline-flex rounded-md px-2 py-0.5 text-xs font-semibold', STATE_LABELS[s.state].cls)}>{STATE_LABELS[s.state].label}</span>
                      {s.pending_payment && <span className="inline-flex rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Payment waiting</span>}
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
                      <Item label="Plan in use" value={s.state === 'trial' ? `Free trial (${s.plan_name})` : s.plan_name ?? '—'} />
                      <Item label="Businesses" value={`${s.businesses_used}${s.max_businesses != null ? ` of ${s.max_businesses}` : ' (no limit)'}`} />
                      <Item label="Trial" value={s.trial_starts_at ? `${formatDate(s.trial_starts_at)} to ${formatDate(s.trial_ends_at)}` : s.trial_days_override ? `Not started · ${s.trial_days_override} days when it starts` : `Not started · ${detail.default_trial_days} days (default)`} />
                      <Item label="Paid" value={s.paid_until ? `${s.paid_plan_name} until ${formatDate(s.paid_until)}` : 'Not yet'} />
                      {s.next_plan_name && <Item label="Plan change" value={`${s.next_plan_name} from ${formatDate(s.next_plan_from)}`} />}
                      {s.grace_ends_at && (s.state === 'due' || s.state === 'read_only') && <Item label="Read-only from" value={formatDate(s.grace_ends_at)} />}
                    </dl>
                  </div>

                  {!s.paid_until && <TrialControls detail={detail} onDone={changed} onError={onError} />}

                  <div className="card p-5">
                    <h3 className="text-sm font-bold text-slate-900">Businesses</h3>
                    {detail.businesses.length === 0 ? (
                      <p className="mt-2 text-sm text-slate-500">No businesses yet.</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-slate-100">
                        {detail.businesses.map((b) => (
                          <li key={b.id} className="flex items-center justify-between py-2 text-sm">
                            <span className="text-slate-800">{b.name}</span>
                            <span className="flex gap-1.5">
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold capitalize text-slate-600">{b.status}</span>
                              {b.status === 'active' && !b.writable && <span className="rounded-md bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">Read-only</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <RecordPayment ownerId={ownerId} plans={plans} discount={discount} pending={s.pending_payment} onDone={changed} onError={onError} />
                </>
              )}

              {section === 'payments' && <PaymentsTable payments={detail.payments} showOwner={false} />}

              {section === 'history' && (
                <div className="card p-5">
                  {detail.events.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
                    <ol className="space-y-4">
                      {detail.events.map((e) => (
                        <li key={e.id} className="flex gap-3">
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900">{eventLabel(e.action)}</p>
                            {eventSummary(e) && <p className="text-sm text-slate-600">{eventSummary(e)}</p>}
                            <p className="text-xs text-slate-400">{formatDateTime(e.created_at)} · {e.actor_name ?? 'System'}</p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-medium text-slate-900">{value}</dd>
    </div>
  );
}

function TrialControls({ detail, onDone, onError }: { detail: OwnerSubscriptionDetail; onDone: (text: string) => Promise<void>; onError: (text: string) => void }) {
  const started = !!detail.status.trial_starts_at;
  const [mode, setMode] = useState<TrialMode>(started ? 'add_days' : 'length');
  const [days, setDays] = useState('7');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const modes: { key: TrialMode; label: string; show: boolean }[] = [
    { key: 'length', label: started ? 'Set length from its start' : 'Set trial length', show: true },
    { key: 'add_days', label: 'Add days', show: true },
    { key: 'end_date', label: 'Set end date', show: started },
  ];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) { onError('Give a reason for the trial change.'); return; }
    const n = Number(days);
    if (mode !== 'end_date' && !(Number.isInteger(n) && n >= 1 && n <= 365)) { onError('Enter between 1 and 365 days.'); return; }
    if (mode === 'end_date' && !endDate) { onError('Choose the end date.'); return; }
    setBusy(true);
    try {
      // End of the chosen day, in the admin's time zone.
      const end = mode === 'end_date' ? new Date(`${endDate}T23:59:59`).toISOString() : null;
      await adminSubscriptionApi.setTrial(detail.owner.id, mode, mode === 'end_date' ? null : n, end, reason.trim());
      setReason('');
      await onDone('Free trial updated.');
    } catch (e) {
      onError(friendlyErrorMessage(e, 'The trial could not be changed.'));
    } finally {
      setBusy(false);
    }
  };

  const daysLeft = daysUntil(detail.status.trial_ends_at);

  return (
    <form onSubmit={submit} className="card space-y-4 p-5">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Free trial for this owner</h3>
        <p className="mt-1 text-xs text-slate-500">
          {started
            ? detail.status.state === 'trial' ? `${plural(daysLeft, 'day')} left. An ended trial is extended from today.` : 'The trial has ended. Adding days extends it from today.'
            : `Starts when their first business is approved. Default: ${detail.default_trial_days} days.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {modes.filter((m) => m.show).map((m) => (
          <button type="button" key={m.key} onClick={() => setMode(m.key)} className={cls('h-8 rounded-full px-3 text-xs font-semibold ring-1', mode === m.key ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200')}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        {mode === 'end_date' ? (
          <label className="block text-xs font-semibold text-slate-600">End date
            <input type="date" value={endDate} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setEndDate(e.target.value)} className="input mt-1" />
          </label>
        ) : (
          <label className="block text-xs font-semibold text-slate-600">Days
            <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} className="input mt-1" />
          </label>
        )}
        <label className="block text-xs font-semibold text-slate-600">Reason (kept in the history)
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Partner shop, agreed on the phone" className="input mt-1" />
        </label>
      </div>
      <div className="flex justify-end">
        <button type="submit" disabled={busy} className="btn-primary">{busy && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}Save trial</button>
      </div>
    </form>
  );
}

function RecordPayment({ ownerId, plans, discount, pending, onDone, onError }: {
  ownerId: string; plans: AdminPlan[]; discount: number; pending: boolean;
  onDone: (text: string) => Promise<void>; onError: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [planId, setPlanId] = useState('');
  const [months, setMonths] = useState<1 | 12>(1);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('mobile_money');
  const [network, setNetwork] = useState<MomoNetwork>('mtn');
  const [phone, setPhone] = useState('');
  const [txn, setTxn] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const plan = plans.find((p) => p.id === planId);
  const suggested = plan?.monthly_price != null ? subscriptionAmount(Number(plan.monthly_price), months, discount) : null;

  useEffect(() => {
    if (suggested != null) setAmount(String(suggested));
  }, [suggested]);

  if (!open) {
    return (
      <div className="card flex items-center justify-between gap-3 p-5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Record a payment</h3>
          <p className="mt-1 text-xs text-slate-500">For money received that the owner didn't send details for. It is confirmed straight away.</p>
        </div>
        <button onClick={() => setOpen(true)} disabled={pending} title={pending ? 'Confirm or decline the waiting payment first.' : undefined} className="btn-secondary">Record payment</button>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!plan) { onError('Choose a plan.'); return; }
    if (!(Number(amount) > 0)) { onError('Enter the amount received.'); return; }
    if (txn.trim().length < 4) { onError('Enter the transaction ID or bank reference.'); return; }
    if (!window.confirm(`Record ${formatCedis(Number(amount))} for ${plan.name} (${months === 12 ? 'annual' : 'monthly'})? It is confirmed straight away.`)) return;
    setBusy(true);
    try {
      await adminSubscriptionApi.recordPayment({
        ownerId, planId: plan.id, months, amount: Number(amount), method,
        momoNetwork: method === 'mobile_money' ? network : null,
        payerPhone: phone.replace(/[\s-]/g, ''), transactionId: txn.trim(), note: note.trim(),
      });
      setOpen(false);
      setTxn(''); setNote(''); setPhone('');
      await onDone('Payment recorded and confirmed.');
    } catch (e) {
      onError(friendlyErrorMessage(e, 'The payment could not be recorded.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="card space-y-3 p-5">
      <h3 className="text-sm font-bold text-slate-900">Record a payment</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-slate-600">Plan
          <select value={planId} onChange={(e) => setPlanId(e.target.value)} className="input mt-1">
            <option value="">Choose a plan</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.visible ? '' : ' (hidden)'}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-600">Period
          <select value={months} onChange={(e) => setMonths(Number(e.target.value) as 1 | 12)} className="input mt-1">
            <option value={1}>Monthly (1 month)</option>
            <option value={12}>Annual (12 months)</option>
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-600">Amount received (GH₵)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="input mt-1" />
          {suggested != null && <span className="mt-1 block font-normal text-slate-500">Plan price: {formatCedis(suggested)}</span>}
        </label>
        <label className="block text-xs font-semibold text-slate-600">Method
          <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className="input mt-1">
            <option value="mobile_money">Mobile Money</option>
            <option value="bank_transfer">Bank transfer</option>
          </select>
        </label>
        {method === 'mobile_money' && (
          <>
            <label className="block text-xs font-semibold text-slate-600">Network
              <select value={network} onChange={(e) => setNetwork(e.target.value as MomoNetwork)} className="input mt-1">
                {MOMO_NETWORKS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-600">Paid from (phone)
              <input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="input mt-1" />
            </label>
          </>
        )}
        <label className="block text-xs font-semibold text-slate-600 sm:col-span-2">{method === 'mobile_money' ? 'Transaction ID' : 'Bank reference'}
          <input value={txn} onChange={(e) => setTxn(e.target.value)} maxLength={60} className="input mt-1 font-mono" />
        </label>
        <label className="block text-xs font-semibold text-slate-600 sm:col-span-2">Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="input mt-1" />
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={busy} className="btn-primary">{busy && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}Record and confirm</button>
      </div>
    </form>
  );
}
