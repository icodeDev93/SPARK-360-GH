import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { BrandMark } from '@/components/feature/AuthShell';
import SupportButton from '@/components/feature/SupportButton';
import { NOTIFICATIONS_EVENT, type AppNotification } from '@/lib/notifications';
import { uploadPublicFile, removeUploadedFile, type UploadedFile } from '@/lib/storageUpload';
import { UPLOAD_LIMITS } from '@/lib/uploadLimits';
import {
  METHOD_LABELS,
  MOMO_NETWORKS,
  PAYMENT_STATUS_LABELS,
  STATE_LABELS,
  businessLimitLabel,
  daysUntil,
  formatCedis,
  formatDate,
  formatDateTime,
  formatPercent,
  networkLabel,
  periodMonths,
  plural,
  proofUrl,
  subscriptionAmount,
  subscriptionApi,
  type BillingPeriod,
  type MomoNetwork,
  type OwnerBusinessSlot,
  type PaymentMethod,
  type SubscriptionOverview,
  type SubscriptionPlan,
} from '@/lib/subscription';
import { friendlyErrorMessage } from '@/lib/appErrors';

export default function SubscriptionPage() {
  const { currentUser, sessionLoading } = useAuth();
  const { refresh: refreshNotice } = useSubscription();
  const [overview, setOverview] = useState<SubscriptionOverview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setOverview(await subscriptionApi.overview());
    } catch (error) {
      setLoadError(friendlyErrorMessage(error, 'The subscription could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentUser && currentUser.role !== 'cashier') void load();
  }, [currentUser, load]);

  // A payment was confirmed or declined while this page is open: show it straight away.
  useEffect(() => {
    const onAlert = (e: Event) => {
      if ((e as CustomEvent<AppNotification[]>).detail.some((n) => n.kind.startsWith('payment_'))) void load();
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onAlert);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onAlert);
  }, [load]);

  const reload = useCallback(async () => {
    await load();
    await refreshNotice();
  }, [load, refreshNotice]);

  if (!sessionLoading && !currentUser) return <Navigate to="/login" replace />;
  // Cashiers don't see the subscription.
  if (currentUser?.role === 'cashier') return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-[rgb(var(--page-bg))]">
      <header className="sticky top-0 z-20 h-16 bg-white/85 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between px-4 sm:px-8">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark className="w-8 h-8 flex-shrink-0" />
          <span className="text-slate-950 font-display text-[16px] font-bold truncate">GeoStella</span>
        </div>
        <div className="flex items-center gap-1">
          <SupportButton />
          <Link to="/businesses" className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">
            <i className="ri-arrow-left-line" aria-hidden="true"></i>
            Your businesses
          </Link>
        </div>
      </header>

      <main className="px-4 py-10 sm:px-8">
        <div className="mx-auto w-full max-w-[960px] space-y-6">
          <div>
            <h1 className="text-slate-950 font-display text-[26px] font-bold leading-tight">Subscription</h1>
            <p className="text-slate-500 text-sm mt-1">Your plan covers every business you own and all your staff.</p>
          </div>

          {loading || sessionLoading ? (
            <Card><p className="flex items-center gap-2 text-sm text-slate-500"><i className="ri-loader-4-line animate-spin text-indigo-600"></i>Loading your subscription...</p></Card>
          ) : loadError ? (
            <Card>
              <p className="text-sm text-slate-700">{loadError}</p>
              <button type="button" onClick={() => { setLoading(true); void load(); }} className="mt-4 h-9 px-4 rounded-lg bg-indigo-600 text-white text-xs font-bold">Try again</button>
            </Card>
          ) : overview ? (
            <>
              <StatusCard overview={overview} />
              <BusinessesCard overview={overview} onSaved={reload} />
              <PendingPaymentCard overview={overview} onChanged={reload} />
              {!overview.status.pending_payment && overview.status.state !== 'none' && (
                <PaymentForm overview={overview} ownerId={currentUser?.id ?? ''} onSubmitted={reload} />
              )}
              <HistoryCard overview={overview} />
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------------- pieces

function Card({ title, subtitle, children }: { title?: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs">
      {title && <h2 className="text-slate-900 font-bold text-base">{title}</h2>}
      {subtitle && <p className="text-slate-500 text-sm mt-1">{subtitle}</p>}
      <div className={title ? 'mt-4' : ''}>{children}</div>
    </section>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      <p className="text-slate-500 text-xs font-medium">{label}</p>
      <p className="text-slate-950 font-bold text-[15px] mt-1">{value}</p>
      {note && <p className="text-slate-500 text-xs mt-1">{note}</p>}
    </div>
  );
}

function StatusCard({ overview }: { overview: SubscriptionOverview }) {
  const s = overview.status;
  const badge = STATE_LABELS[s.state];
  const used = s.businesses_used;

  let headline = '';
  if (s.state === 'none') headline = 'Your free trial starts when your first business is approved.';
  else if (s.state === 'trial') headline = s.paid_until
    ? `You're on the free trial until ${formatDate(s.trial_ends_at)}. Your paid plan starts after it.`
    : `You're on the free trial: ${plural(daysUntil(s.trial_ends_at), 'day')} left.`;
  else if (s.state === 'subscribed') headline = `You're subscribed until ${formatDate(s.paid_until)}.`;
  else if (s.state === 'due') headline = `Payment due. Your businesses become read-only on ${formatDate(s.grace_ends_at)} unless a payment is confirmed.`;
  else headline = 'Your subscription has ended. Your businesses are read-only until a payment is confirmed.';

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${badge.cls}`}>{badge.label}</span>
        <p className="text-slate-800 text-sm font-medium">{headline}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
        <Tile
          label="Plan"
          value={s.state === 'trial' ? `Free trial (${s.plan_name ?? ''})` : s.plan_name ?? 'None'}
          note={s.next_plan_name ? `${s.next_plan_name} from ${formatDate(s.next_plan_from)}` : undefined}
        />
        <Tile
          label={s.state === 'trial' || (!s.paid_until && s.trial_ends_at) ? 'Trial ends' : 'Paid until'}
          value={formatDate(s.state === 'trial' || !s.paid_until ? s.trial_ends_at : s.paid_until) || 'Not started'}
          note={s.state === 'trial' && s.paid_until ? `Then paid until ${formatDate(s.paid_until)}` : undefined}
        />
        <Tile
          label="Businesses"
          value={s.max_businesses == null ? `${used} (no limit)` : `${used} of ${s.max_businesses}`}
          note="Active and waiting for approval"
        />
      </div>
    </Card>
  );
}

function BusinessesCard({ overview, onSaved }: { overview: SubscriptionOverview; onSaved: () => Promise<void> }) {
  const max = overview.status.max_businesses;
  const active = useMemo(() => overview.businesses.filter((b) => b.status === 'active'), [overview.businesses]);
  const [order, setOrder] = useState<OwnerBusinessSlot[]>(active);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => setOrder(active), [active]);

  if (max == null || active.length <= max) return null;

  const move = (index: number, delta: number) => {
    setOrder((current) => {
      const next = [...current];
      const target = index + delta;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setMessage('');
    try {
      await subscriptionApi.setBusinessPriority(order.map((b) => b.id));
      await onSaved();
      setMessage('Saved.');
    } catch (error) {
      setMessage(friendlyErrorMessage(error, 'Could not save.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Choose which businesses stay active"
      subtitle={`Your plan allows ${plural(max, 'business', 'businesses')}, and you have ${active.length} active. The first ${max} in this list stay fully usable; the rest are read-only until you upgrade or remove some. Nothing is deleted.`}
    >
      <ol className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {order.map((business, index) => {
          const kept = index < max;
          return (
            <li key={business.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-6 text-xs font-bold text-slate-400">{index + 1}</span>
                <span className="truncate text-sm font-semibold text-slate-800">{business.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${kept ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                  {kept ? 'Active' : 'Read-only'}
                </span>
              </div>
              <div className="flex gap-1">
                <button type="button" aria-label={`Move ${business.name} up`} disabled={index === 0} onClick={() => move(index, -1)} className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><i className="ri-arrow-up-line"></i></button>
                <button type="button" aria-label={`Move ${business.name} down`} disabled={index === order.length - 1} onClick={() => move(index, 1)} className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><i className="ri-arrow-down-line"></i></button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-bold">
          {saving ? 'Saving...' : 'Save order'}
        </button>
        {message && <span className="text-sm text-slate-600">{message}</span>}
      </div>
    </Card>
  );
}

function PendingPaymentCard({ overview, onChanged }: { overview: SubscriptionOverview; onChanged: () => Promise<void> }) {
  const pending = overview.payments.find((p) => p.status === 'pending');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!pending) return null;

  const withdraw = async () => {
    if (!window.confirm('Withdraw this payment? You can send the details again afterwards.')) return;
    setBusy(true);
    setError('');
    try {
      await subscriptionApi.withdrawPayment(pending.id);
      await onChanged();
    } catch (e) {
      setError(friendlyErrorMessage(e, 'Could not withdraw the payment.'));
      setBusy(false);
    }
  };

  return (
    <Card title="Payment waiting for confirmation" subtitle="We'll email you as soon as it's confirmed. Your subscription updates straight away.">
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="font-semibold">
          {formatCedis(pending.amount)} for {pending.plan_name}, {pending.months === 12 ? 'annual (12 months)' : 'monthly'}
        </p>
        <p className="mt-1">
          {METHOD_LABELS[pending.method]}{pending.momo_network ? ` (${networkLabel(pending.momo_network)})` : ''} · Transaction ID {pending.transaction_id} · Sent {formatDateTime(pending.submitted_at)}
        </p>
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <button type="button" onClick={withdraw} disabled={busy} className="mt-4 h-9 px-4 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
        {busy ? 'Withdrawing...' : 'Withdraw payment'}
      </button>
    </Card>
  );
}

const TXN_HINT: Record<PaymentMethod, string> = {
  mobile_money: 'The transaction ID in your Mobile Money confirmation message.',
  bank_transfer: 'The reference on your bank transfer receipt.',
};

function PaymentForm({ overview, ownerId, onSubmitted }: { overview: SubscriptionOverview; ownerId: string; onSubmitted: () => Promise<void> }) {
  const { plans, settings, status } = overview;
  const discount = Number(settings.annual_discount_percent ?? 0);
  const defaultPlan = plans.find((p) => p.id === (status.next_plan_id ?? status.plan_id) && status.state !== 'trial')
    ?? plans.find((p) => p.popular) ?? plans[0];

  const [planId, setPlanId] = useState(defaultPlan?.id ?? '');
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [customAmount, setCustomAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('mobile_money');
  const [network, setNetwork] = useState<MomoNetwork>('mtn');
  const [payerPhone, setPayerPhone] = useState('');
  const [payerName, setPayerName] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const plan = plans.find((p) => p.id === planId) ?? null;
  const months = periodMonths(period);
  const price = plan?.monthly_price == null ? null : subscriptionAmount(Number(plan.monthly_price), months, discount);

  if (plans.length === 0) {
    return (
      <Card title="Pay for your subscription">
        <p className="text-sm text-slate-600">Plans aren't available yet. Please check back soon.</p>
      </Card>
    );
  }

  const whenItStarts = (() => {
    if (status.state === 'trial') return `Your paid time starts when your free trial ends on ${formatDate(status.trial_ends_at)}, so you keep every trial day.`;
    if (status.state === 'subscribed' && status.paid_until) {
      const current = status.next_plan_id ?? status.plan_id;
      return plan && plan.id !== current
        ? `Your current plan runs until ${formatDate(status.paid_until)}; ${plan.name} starts then.`
        : `This adds ${months === 12 ? '12 months' : '1 month'} after ${formatDate(status.paid_until)}.`;
    }
    return 'Your subscription starts as soon as the payment is confirmed.';
  })();

  const overLimit = plan?.max_businesses != null && status.businesses_used > plan.max_businesses;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!plan) found.plan = 'Choose a plan.';
    if (price == null && !(Number(customAmount) > 0)) found.amount = 'Enter the amount you paid.';
    const phone = payerPhone.replace(/[\s-]/g, '');
    if (method === 'mobile_money' && !/^\+?[0-9]{9,15}$/.test(phone)) found.phone = 'Enter the phone number you paid from.';
    if (method === 'bank_transfer' && phone && !/^\+?[0-9]{9,15}$/.test(phone)) found.phone = 'Enter a valid phone number, or leave it empty.';
    const txn = transactionId.trim();
    if (txn.length < 4 || txn.length > 60 || !/^[A-Za-z0-9 ._/:#-]+$/.test(txn)) found.transactionId = 'Enter the transaction ID exactly as it appears on your payment message.';
    setErrors(found);
    if (Object.keys(found).length || !plan) return;

    setSubmitting(true);
    setFormError('');
    let uploaded: UploadedFile | null = null;
    try {
      if (proof) {
        uploaded = await uploadPublicFile({
          bucket: 'payment-proofs',
          file: proof,
          limitKey: 'paymentProof',
          pathPrefix: ownerId,
          baseName: 'payment-proof',
        });
      }
      await subscriptionApi.submitPayment({
        planId: plan.id,
        months,
        amount: price ?? Number(customAmount),
        method,
        momoNetwork: method === 'mobile_money' ? network : null,
        payerName: payerName.trim(),
        payerPhone: phone,
        transactionId: txn,
        note: note.trim(),
        proofPath: uploaded?.path ?? null,
      });
      await onSubmitted();
    } catch (error) {
      await removeUploadedFile(uploaded);
      setFormError(friendlyErrorMessage(error, 'The payment could not be sent. Please try again.'));
      setSubmitting(false);
    }
  };

  const input = 'w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

  return (
    <Card title={status.state === 'subscribed' ? 'Renew or change plan' : 'Pay for your subscription'} subtitle="Pay by Mobile Money or bank transfer first, then send the payment details here.">
      <form onSubmit={submit} className="space-y-6" noValidate>
        {/* Plan */}
        <fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <legend className="text-sm font-semibold text-slate-800">1. Choose a plan</legend>
            <div role="radiogroup" aria-label="Billing period" className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
              {(['monthly', 'annual'] as BillingPeriod[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={period === value}
                  onClick={() => setPeriod(value)}
                  className={`h-8 px-3 rounded-md text-xs font-bold ${period === value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}
                >
                  {value === 'monthly' ? 'Monthly' : `Annual${discount > 0 ? ` · save ${formatPercent(discount)}%` : ''}`}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {plans.map((p) => (
              <PlanOption key={p.id} plan={p} selected={p.id === planId} months={months} discount={discount} onSelect={() => setPlanId(p.id)} />
            ))}
          </div>
          {errors.plan && <p className="mt-2 text-xs text-red-600">{errors.plan}</p>}
          {overLimit && plan && (
            <p className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              You have {plural(status.businesses_used, 'business', 'businesses')} and {plan.name} allows {plan.max_businesses}. When it starts, you choose which stay active; the rest become read-only.
            </p>
          )}
        </fieldset>

        {/* Amount and where to pay */}
        <div>
          <p className="text-sm font-semibold text-slate-800 mb-3">2. Pay</p>
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
            {price != null ? (
              <>
                <p className="text-slate-500 text-xs font-medium">Amount to pay</p>
                <p className="text-slate-950 font-display font-bold text-2xl mt-0.5">{formatCedis(price)}</p>
                <p className="text-slate-500 text-xs mt-1">
                  {period === 'annual'
                    ? `12 × ${formatCedis(plan?.monthly_price)}${discount > 0 ? `, less ${formatPercent(discount)}%` : ''}. Pay exactly this amount.`
                    : 'For 1 month. Pay exactly this amount.'}
                </p>
              </>
            ) : (
              <label className="block">
                <span className="text-slate-500 text-xs font-medium">Amount paid (GH₵), as agreed with GeoStella</span>
                <input inputMode="decimal" value={customAmount} onChange={(e) => setCustomAmount(e.target.value)} className={`${input} mt-1 bg-white`} />
                {errors.amount && <span className="mt-1 block text-xs text-red-600">{errors.amount}</span>}
              </label>
            )}
            <p className="text-slate-600 text-xs mt-3">{whenItStarts}</p>
          </div>
          {settings.payment_instructions && (
            <div className="mt-3 rounded-xl border border-slate-200 p-4">
              <p className="text-slate-500 text-xs font-medium mb-1">Where to pay</p>
              <p className="text-slate-800 text-sm whitespace-pre-line">{settings.payment_instructions}</p>
            </div>
          )}
        </div>

        {/* Details */}
        <fieldset>
          <legend className="text-sm font-semibold text-slate-800 mb-3">3. Send the payment details</legend>
          <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-2 gap-3 mb-4">
            {(['mobile_money', 'bank_transfer'] as PaymentMethod[]).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={method === value}
                onClick={() => setMethod(value)}
                className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${method === value ? 'border-indigo-400 ring-1 ring-indigo-400 bg-indigo-50/40 text-slate-900' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}
              >
                <i className={value === 'mobile_money' ? 'ri-smartphone-line' : 'ri-bank-line'} aria-hidden="true"></i>
                {METHOD_LABELS[value]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {method === 'mobile_money' && (
              <label className="block">
                <span className="block text-sm font-semibold text-slate-700 mb-1.5">Network</span>
                <select value={network} onChange={(e) => setNetwork(e.target.value as MomoNetwork)} className={input}>
                  {MOMO_NETWORKS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
                </select>
              </label>
            )}
            <label className="block">
              <span className="block text-sm font-semibold text-slate-700 mb-1.5">
                {method === 'mobile_money' ? 'Phone number you paid from' : 'Phone number (optional)'}
              </span>
              <input inputMode="tel" value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)} placeholder="024 123 4567" className={input} />
              {errors.phone && <span className="mt-1 block text-xs text-red-600">{errors.phone}</span>}
            </label>
            <label className="block">
              <span className="block text-sm font-semibold text-slate-700 mb-1.5">
                {method === 'mobile_money' ? 'Name on the Mobile Money account (optional)' : 'Account name (optional)'}
              </span>
              <input value={payerName} onChange={(e) => setPayerName(e.target.value)} maxLength={100} className={input} />
            </label>
            <label className="block sm:col-span-2">
              <span className="block text-sm font-semibold text-slate-700 mb-1.5">
                {method === 'mobile_money' ? 'Transaction ID' : 'Bank reference'} <span className="text-red-500">*</span>
              </span>
              <input value={transactionId} onChange={(e) => setTransactionId(e.target.value)} maxLength={60} autoComplete="off" className={`${input} font-mono`} />
              <span className="mt-1 block text-xs text-slate-500">{TXN_HINT[method]} Each ID can only be used once.</span>
              {errors.transactionId && <span className="mt-1 block text-xs text-red-600">{errors.transactionId}</span>}
            </label>
            <label className="block sm:col-span-2">
              <span className="block text-sm font-semibold text-slate-700 mb-1.5">Note (optional)</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={`${input} min-h-[72px] resize-none`} />
            </label>
            <label className="block sm:col-span-2">
              <span className="block text-sm font-semibold text-slate-700 mb-1.5">Proof of payment (optional)</span>
              <input
                type="file"
                accept={UPLOAD_LIMITS.paymentProof.acceptInput}
                onChange={(e) => setProof(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700"
              />
              <span className="mt-1 block text-xs text-slate-500">A screenshot or receipt. {UPLOAD_LIMITS.paymentProof.description}</span>
            </label>
          </div>
        </fieldset>

        {formError && <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</div>}
        <button type="submit" disabled={submitting} className="h-11 px-6 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-bold">
          {submitting ? 'Sending...' : 'Send payment details'}
        </button>
      </form>
    </Card>
  );
}

function PlanOption({ plan, selected, months, discount, onSelect }: {
  plan: SubscriptionPlan; selected: boolean; months: number; discount: number; onSelect: () => void;
}) {
  const price = plan.monthly_price == null ? null : subscriptionAmount(Number(plan.monthly_price), months, discount);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`relative text-left rounded-xl border p-4 transition-[border-color,box-shadow] ${selected ? 'border-indigo-400 ring-1 ring-indigo-400 bg-indigo-50/30' : 'border-slate-200 hover:border-slate-300'}`}
    >
      {plan.popular && <span className="absolute right-3 top-3 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">Most popular</span>}
      <p className="text-slate-900 font-bold text-sm">{plan.name}</p>
      <p className="text-slate-950 font-display font-bold text-lg mt-1">
        {price == null ? 'Custom price' : formatCedis(price)}
        {price != null && <span className="text-slate-500 text-xs font-medium">{months === 12 ? ' / year' : ' / month'}</span>}
      </p>
      <p className="text-slate-600 text-xs mt-1 font-semibold">{businessLimitLabel(plan.max_businesses)}</p>
      {plan.description && <p className="text-slate-500 text-xs mt-1">{plan.description}</p>}
    </button>
  );
}

function HistoryCard({ overview }: { overview: SubscriptionOverview }) {
  if (overview.payments.length === 0) return null;
  return (
    <Card title="Payment history">
      <div className="overflow-x-auto -mx-1">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="px-2 py-2 font-medium">Sent</th>
              <th className="px-2 py-2 font-medium">Plan</th>
              <th className="px-2 py-2 font-medium">Method</th>
              <th className="px-2 py-2 font-medium">Transaction ID</th>
              <th className="px-2 py-2 font-medium text-right">Amount</th>
              <th className="px-2 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {overview.payments.map((p) => {
              const st = PAYMENT_STATUS_LABELS[p.status];
              const url = proofUrl(p.proof_path);
              return (
                <tr key={p.id} className="align-top">
                  <td className="px-2 py-3 whitespace-nowrap text-slate-600">{formatDate(p.submitted_at)}</td>
                  <td className="px-2 py-3 text-slate-800">{p.plan_name}<span className="block text-xs text-slate-500">{p.months === 12 ? 'Annual' : 'Monthly'}</span></td>
                  <td className="px-2 py-3 text-slate-600">{METHOD_LABELS[p.method]}{p.momo_network && <span className="block text-xs text-slate-500">{networkLabel(p.momo_network)}</span>}</td>
                  <td className="px-2 py-3 font-mono text-xs text-slate-700">{p.transaction_id}{url && <a href={url} target="_blank" rel="noreferrer" className="block font-sans text-indigo-600 hover:underline">Proof</a>}</td>
                  <td className="px-2 py-3 text-right font-semibold tabular-nums text-slate-900">{formatCedis(p.amount)}</td>
                  <td className="px-2 py-3">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
                    {p.status === 'confirmed' && p.period_end && <span className="block text-xs text-slate-500 mt-1">Until {formatDate(p.period_end)}</span>}
                    {p.status === 'declined' && p.decline_reason && <span className="block text-xs text-red-600 mt-1">{p.decline_reason}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
