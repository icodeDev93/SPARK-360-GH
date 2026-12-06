import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { cls } from '@/lib/format';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  adminSubscriptionApi,
  businessLimitLabel,
  eventLabel,
  eventSummary,
  formatCedis,
  formatDateTime,
  formatPercent,
  subscriptionAmount,
  type AdminPlan,
  type SubscriptionEvent,
  type SubscriptionSettings,
} from '@/lib/subscriptionAdmin';
import { friendlyErrorMessage } from '@/lib/errors';

export function PlansPage({ onNotice, onError }: { onNotice: (text: string) => void; onError: (text: string) => void }) {
  const [plans, setPlans] = useState<AdminPlan[]>([]);
  const [settings, setSettings] = useState<SubscriptionSettings | null>(null);
  const [events, setEvents] = useState<SubscriptionEvent[]>([]);
  const [editing, setEditing] = useState<AdminPlan | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AdminPlan | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, s, e] = await Promise.all([adminSubscriptionApi.plans(), adminSubscriptionApi.settings(), adminSubscriptionApi.events(50)]);
      setPlans(p);
      setSettings(s);
      setEvents(e.filter((x) => x.owner_id == null));
    } catch (err) {
      onError(friendlyErrorMessage(err, 'Plans could not be loaded.'));
    }
  }, [onError]);

  useEffect(() => { void load(); }, [load]);

  const discount = Number(settings?.annual_discount_percent ?? 0);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Plans</h2>
            <p className="text-sm text-slate-500">What owners pay, and how many businesses each plan allows. Only plans shown on the pricing page can be chosen by owners.</p>
          </div>
          <button onClick={() => setEditing('new')} className="btn-primary"><i className="ri-add-line" aria-hidden="true" />New plan</button>
        </div>
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="table-head border-b border-slate-100 bg-slate-50">
                <tr><th>Plan</th><th className="!text-right">Monthly</th><th className="!text-right">Annual</th><th>Businesses</th><th>Pricing page</th><th className="!text-right">Subscribers</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {plans.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        {p.name}
                        {p.popular && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">Most popular</span>}
                        {p.is_trial_plan && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Free trial plan</span>}
                      </p>
                      {p.description && <p className="max-w-xs truncate text-xs text-slate-500">{p.description}</p>}
                    </td>
                    <td className="tabular px-5 py-3.5 text-right text-sm text-slate-900">{p.monthly_price == null ? 'Custom' : formatCedis(p.monthly_price)}</td>
                    <td className="tabular px-5 py-3.5 text-right text-sm text-slate-600">{p.monthly_price == null ? '—' : formatCedis(subscriptionAmount(Number(p.monthly_price), 12, discount))}</td>
                    <td className="px-5 py-3.5 text-sm text-slate-700">{businessLimitLabel(p.max_businesses)}</td>
                    <td className="px-5 py-3.5 text-sm">
                      <span className={cls('inline-flex rounded-md px-2 py-0.5 text-xs font-semibold', p.visible ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600')}>{p.visible ? 'Shown' : 'Hidden'}</span>
                    </td>
                    <td className="tabular px-5 py-3.5 text-right text-sm text-slate-900">{p.subscribers}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                      <button onClick={() => setEditing(p)} className="btn-ghost h-8 px-2 text-xs">Edit</button>
                      {!p.used && !p.is_trial_plan && <button onClick={() => setDeleting(p)} className="btn-ghost h-8 px-2 text-xs text-red-600 hover:text-red-700">Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {settings && <SettingsForm settings={settings} plans={plans} onSaved={async () => { onNotice('Subscription settings saved.'); await load(); }} onError={onError} />}

      <section className="card p-5">
        <h2 className="text-sm font-bold text-slate-900">Recent changes to plans and settings</h2>
        {events.length === 0 ? <p className="mt-2 text-sm text-slate-500">No changes yet.</p> : (
          <ol className="mt-3 divide-y divide-slate-100">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-sm">
                <span><span className="font-semibold text-slate-900">{eventLabel(e.action)}</span>{eventSummary(e) && <span className="text-slate-600"> · {eventSummary(e)}</span>}</span>
                <span className="text-xs text-slate-400">{formatDateTime(e.created_at)} · {e.actor_name}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {editing && (
        <PlanEditor
          plan={editing === 'new' ? null : editing}
          nextSort={plans.length + 1}
          onClose={() => setEditing(null)}
          onSaved={async (text) => { setEditing(null); onNotice(text); await load(); }}
          onError={onError}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete plan"
          text={`${deleting.name} has never been used, so it can be deleted. This can't be undone.`}
          confirmLabel="Delete plan"
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await adminSubscriptionApi.deletePlan(deleting.id);
              onNotice(`${deleting.name} deleted.`);
              setDeleting(null);
              await load();
            } catch (err) {
              onError(friendlyErrorMessage(err, 'The plan could not be deleted.'));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}

function SettingsForm({ settings, plans, onSaved, onError }: {
  settings: SubscriptionSettings; plans: AdminPlan[]; onSaved: () => Promise<void>; onError: (text: string) => void;
}) {
  const [trialDays, setTrialDays] = useState(String(settings.default_trial_days));
  const [graceDays, setGraceDays] = useState(String(settings.grace_days));
  const [discount, setDiscount] = useState(String(settings.annual_discount_percent));
  const [instructions, setInstructions] = useState(settings.payment_instructions);
  const [trialPlan, setTrialPlan] = useState(settings.trial_plan_id);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const t = Number(trialDays), g = Number(graceDays), d = Number(discount);
    if (!(Number.isInteger(t) && t >= 1 && t <= 365)) { onError('The free trial must be between 1 and 365 days.'); return; }
    if (!(Number.isInteger(g) && g >= 0 && g <= 60)) { onError('The grace period must be between 0 and 60 days.'); return; }
    if (!(d >= 0 && d <= 90)) { onError('The annual discount must be between 0 and 90%.'); return; }
    setBusy(true);
    try {
      await adminSubscriptionApi.updateSettings({
        default_trial_days: t, grace_days: g, annual_discount_percent: Math.round(d * 100) / 100,
        payment_instructions: instructions, trial_plan_id: trialPlan,
      });
      await onSaved();
    } catch (err) {
      onError(friendlyErrorMessage(err, 'Settings could not be saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="card space-y-5 p-5">
      <div>
        <h2 className="text-base font-bold text-slate-900">Subscription settings</h2>
        <p className="text-sm text-slate-500">Changing the trial length only affects trials that start from now; running trials keep their end date. Individual owners can be given a different trial from their subscription page.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-xs font-semibold text-slate-600">Free trial (days)
          <input type="number" min={1} max={365} value={trialDays} onChange={(e) => setTrialDays(e.target.value)} className="input mt-1" />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Free trial plan
          <select value={trialPlan} onChange={(e) => setTrialPlan(e.target.value)} className="input mt-1">
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({businessLimitLabel(p.max_businesses)})</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-600">Grace period after it ends (days)
          <input type="number" min={0} max={60} value={graceDays} onChange={(e) => setGraceDays(e.target.value)} className="input mt-1" />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Annual discount (%)
          <input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} className="input mt-1" />
          <span className="mt-1 block font-normal text-slate-500">Annual = 12 × monthly{Number(discount) > 0 ? `, less ${formatPercent(Number(discount))}%` : ''}</span>
        </label>
      </div>
      <label className="block text-xs font-semibold text-slate-600">Where owners pay (shown on their Subscription page)
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} rows={4} placeholder={'MTN MoMo: 024 000 0000 (GeoStella Ltd)\nBank: ...'} className="input mt-1 h-auto py-2" />
      </label>
      <div className="flex justify-end">
        <button type="submit" disabled={busy} className="btn-primary">{busy && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}Save settings</button>
      </div>
    </form>
  );
}

function PlanEditor({ plan, nextSort, onClose, onSaved, onError }: {
  plan: AdminPlan | null; nextSort: number; onClose: () => void; onSaved: (text: string) => Promise<void>; onError: (text: string) => void;
}) {
  const [name, setName] = useState(plan?.name ?? '');
  const [description, setDescription] = useState(plan?.description ?? '');
  const [customPrice, setCustomPrice] = useState(plan ? plan.monthly_price == null : false);
  const [price, setPrice] = useState(plan?.monthly_price != null ? String(plan.monthly_price) : '');
  const [unlimited, setUnlimited] = useState(plan ? plan.max_businesses == null : false);
  const [maxBusinesses, setMaxBusinesses] = useState(plan?.max_businesses != null ? String(plan.max_businesses) : '1');
  const [highlights, setHighlights] = useState((plan?.highlights ?? []).join('\n'));
  const [visible, setVisible] = useState(plan?.visible ?? false);
  const [popular, setPopular] = useState(plan?.popular ?? false);
  const [sortOrder, setSortOrder] = useState(String(plan?.sort_order ?? nextSort));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const p = Number(price), m = Number(maxBusinesses);
    if (!name.trim()) { onError('Give the plan a name.'); return; }
    if (!customPrice && !(p > 0)) { onError('Enter a monthly price above 0, or choose a custom price.'); return; }
    if (!unlimited && !(Number.isInteger(m) && m >= 1 && m <= 1000)) { onError('The number of businesses must be between 1 and 1,000.'); return; }
    setBusy(true);
    try {
      await adminSubscriptionApi.savePlan({
        id: plan?.id ?? null,
        name: name.trim(),
        description: description.trim(),
        monthlyPrice: customPrice ? null : Math.round(p * 100) / 100,
        maxBusinesses: unlimited ? null : m,
        highlights: highlights.split('\n').map((l) => l.trim()).filter(Boolean),
        visible,
        popular,
        sortOrder: Number(sortOrder) || 0,
      });
      await onSaved(plan ? `${name.trim()} saved.` : `${name.trim()} created.`);
    } catch (err) {
      onError(friendlyErrorMessage(err, 'The plan could not be saved.'));
      setBusy(false);
    }
  };

  return (
    <div className="animate-overlay-in fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={plan ? 'Edit plan' : 'New plan'} className="animate-panel-in max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <h2 className="text-[17px] font-bold text-slate-900">{plan ? `Edit ${plan.name}` : 'New plan'}</h2>
        {plan && plan.subscribers > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {plan.subscribers} owner{plan.subscribers === 1 ? ' is' : 's are'} on this plan. A new price applies to their next payment; a lower business limit applies straight away.
          </p>
        )}
        <label className="block text-xs font-semibold text-slate-600">Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="input mt-1" autoFocus />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Who it's for (optional)
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className="input mt-1" />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-600">Monthly price (GH₵)
              <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} disabled={customPrice} className="input mt-1 disabled:bg-slate-50" />
            </label>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={customPrice} onChange={(e) => setCustomPrice(e.target.checked)} />Custom price, agreed with each owner</label>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600">Businesses allowed
              <input type="number" min={1} max={1000} value={maxBusinesses} onChange={(e) => setMaxBusinesses(e.target.value)} disabled={unlimited} className="input mt-1 disabled:bg-slate-50" />
            </label>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />No limit</label>
          </div>
        </div>
        <label className="block text-xs font-semibold text-slate-600">Extra lines for the pricing page (one per line, optional)
          <textarea value={highlights} onChange={(e) => setHighlights(e.target.value)} rows={3} className="input mt-1 h-auto py-2" />
        </label>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />Show on the pricing page</label>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={popular} onChange={(e) => setPopular(e.target.checked)} />Mark "Most popular"</label>
          <label className="flex items-center gap-2 text-sm text-slate-700">Order <input type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className="input h-8 w-16" /></label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="btn-primary">{busy && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}{plan ? 'Save plan' : 'Create plan'}</button>
        </div>
      </form>
    </div>
  );
}
