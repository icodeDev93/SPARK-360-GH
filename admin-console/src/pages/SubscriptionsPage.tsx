import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { cls } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';
import { OwnerSubscriptionPanel } from '@/components/subscription/OwnerSubscriptionPanel';
import { PaymentsTable } from '@/components/subscription/PaymentsTable';
import { NOTIFICATIONS_EVENT, type AppNotification } from '@/lib/alerts';
import {
  METHOD_LABELS,
  STATE_LABELS,
  adminSubscriptionApi,
  daysUntil,
  formatCedis,
  formatDate,
  formatDateTime,
  networkLabel,
  proofUrl,
  type OwnerSubscriptionRow,
  type SubscriptionPayment,
  type SubscriptionState,
} from '@/lib/subscriptionAdmin';
import { friendlyErrorMessage } from '@/lib/errors';

type Tab = 'pending' | 'all' | 'owners';

export function SubscriptionsPage({ onNotice, onError, onPendingCount }: {
  onNotice: (text: string) => void;
  onError: (text: string) => void;
  onPendingCount: (count: number) => void;
}) {
  const [tab, setTab] = useState<Tab>('pending');
  const [pending, setPending] = useState<SubscriptionPayment[]>([]);
  const [all, setAll] = useState<SubscriptionPayment[]>([]);
  const [owners, setOwners] = useState<OwnerSubscriptionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [openOwner, setOpenOwner] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, a, o] = await Promise.all([
        adminSubscriptionApi.payments('pending'),
        adminSubscriptionApi.payments('all'),
        adminSubscriptionApi.owners(),
      ]);
      setPending(p);
      setAll(a);
      setOwners(o);
      onPendingCount(p.length);
    } catch (e) {
      onError(friendlyErrorMessage(e, 'Subscriptions could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [onError, onPendingCount]);

  useEffect(() => { void load(); }, [load]);

  // A new payment arrived (NotificationBell): show it without waiting for Refresh.
  useEffect(() => {
    const onAlert = (e: Event) => {
      if ((e as CustomEvent<AppNotification[]>).detail.some((n) => n.kind === 'payment_submitted')) void load();
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onAlert);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onAlert);
  }, [load]);

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'pending', label: 'To confirm', count: pending.length },
    { key: 'all', label: 'All payments' },
    { key: 'owners', label: 'Owners' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-xs">
          {tabs.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cls('flex h-8 items-center gap-2 rounded-md px-3 text-sm font-semibold', tab === t.key ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900')}
            >
              {t.label}
              {!!t.count && <span className={cls('tabular rounded px-1.5 text-[11px] font-bold', tab === t.key ? 'bg-white/20' : 'bg-amber-400 text-amber-950')}>{t.count}</span>}
            </button>
          ))}
        </div>
        <button onClick={() => void load()} className="btn-secondary" disabled={loading}>
          <i className={cls('ri-refresh-line', loading && 'animate-spin')} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {tab === 'pending' && (
        pending.length === 0 ? (
          <EmptyState icon="ri-checkbox-circle-line" tone="green" title={loading ? 'Loading payments' : 'Nothing to confirm'} text="Payments owners send from their Subscription page appear here, oldest first." />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {pending.map((p) => (
              <PendingPaymentCard key={p.id} payment={p} onOpenOwner={() => setOpenOwner(p.owner_id)} onDone={async (text) => { onNotice(text); await load(); }} onError={onError} />
            ))}
          </div>
        )
      )}

      {tab === 'all' && <PaymentsTable payments={all} onOpenOwner={setOpenOwner} />}

      {tab === 'owners' && <OwnersTable owners={owners} onOpenOwner={setOpenOwner} />}

      {openOwner && (
        <OwnerSubscriptionPanel
          ownerId={openOwner}
          onClose={() => setOpenOwner(null)}
          onChanged={load}
          onNotice={onNotice}
          onError={onError}
        />
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900">{children}</span>
    </div>
  );
}

function PendingPaymentCard({ payment: p, onOpenOwner, onDone, onError }: {
  payment: SubscriptionPayment;
  onOpenOwner: () => void;
  onDone: (text: string) => Promise<void>;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState<'' | 'confirm' | 'decline'>('');
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const url = proofUrl(p.proof_path);
  const custom = p.expected_amount == null;

  const confirm = async () => {
    if (!window.confirm(`Confirm ${formatCedis(p.amount)} from ${p.owner_name ?? 'this owner'}? Check the money has arrived first.`)) return;
    setBusy('confirm');
    try {
      await adminSubscriptionApi.review(p.id, true);
      await onDone(`Payment confirmed. ${p.owner_name ?? 'The owner'} is subscribed on ${p.plan_name}.`);
    } catch (e) {
      onError(friendlyErrorMessage(e, 'Could not confirm the payment.'));
      setBusy('');
    }
  };

  const decline = async () => {
    if (!reason.trim()) { onError('Give a reason for declining.'); return; }
    setBusy('decline');
    try {
      await adminSubscriptionApi.review(p.id, false, reason.trim());
      await onDone('Payment declined. The owner has been told why.');
    } catch (e) {
      onError(friendlyErrorMessage(e, 'Could not decline the payment.'));
      setBusy('');
    }
  };

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button onClick={onOpenOwner} className="truncate text-left text-sm font-bold text-slate-900 hover:text-indigo-700">{p.owner_name ?? 'Owner'}</button>
          <p className="truncate text-xs text-slate-500">{p.owner_email}</p>
        </div>
        <div className="text-right">
          <p className="tabular font-display text-xl font-bold text-slate-900">{formatCedis(p.amount)}</p>
          {custom
            ? <p className="text-[11px] font-semibold text-amber-700">Custom price: check the agreed amount</p>
            : <p className="text-[11px] text-emerald-700">Matches the plan price</p>}
        </div>
      </div>

      <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 px-4 py-1">
        <Row label="Plan">{p.plan_name} · {p.months === 12 ? 'Annual' : 'Monthly'}</Row>
        <Row label="Method">{METHOD_LABELS[p.method]}{p.momo_network ? ` · ${networkLabel(p.momo_network)}` : ''}</Row>
        {p.payer_phone && <Row label="Paid from"><span className="tabular">{p.payer_phone}</span></Row>}
        {p.payer_name && <Row label="Account name">{p.payer_name}</Row>}
        <Row label={p.method === 'mobile_money' ? 'Transaction ID' : 'Bank reference'}>
          <span className="inline-flex items-center gap-1.5 font-mono">
            {p.transaction_id}
            <button onClick={() => void navigator.clipboard?.writeText(p.transaction_id)} aria-label="Copy transaction ID" className="text-slate-400 hover:text-slate-700"><i className="ri-file-copy-line" aria-hidden="true" /></button>
          </span>
        </Row>
        <Row label="Sent">{formatDateTime(p.submitted_at)}{p.submitted_by_name ? ` by ${p.submitted_by_name}` : ''}</Row>
        {url && <Row label="Proof"><a href={url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">Open proof</a></Row>}
      </div>
      {p.note && <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">“{p.note}”</p>}

      {declining ? (
        <div className="mt-4 space-y-2">
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus placeholder="Why can't it be confirmed? The owner sees this." className="input min-h-[72px]" />
          <div className="flex justify-end gap-2">
            <button onClick={() => setDeclining(false)} className="btn-secondary">Cancel</button>
            <button onClick={decline} disabled={busy !== ''} className="btn-danger">{busy === 'decline' && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}Decline payment</button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={() => setDeclining(true)} disabled={busy !== ''} className="btn-secondary">Decline</button>
          <button onClick={confirm} disabled={busy !== ''} className="btn-approve">{busy === 'confirm' && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}Confirm payment</button>
        </div>
      )}
    </div>
  );
}

const STATE_FILTERS: { key: SubscriptionState | 'all' | 'ending'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'trial', label: 'Free trial' },
  { key: 'ending', label: 'Ending in 7 days' },
  { key: 'subscribed', label: 'Subscribed' },
  { key: 'due', label: 'Payment due' },
  { key: 'read_only', label: 'Read-only' },
  { key: 'none', label: 'Not started' },
];

function OwnersTable({ owners, onOpenOwner }: { owners: OwnerSubscriptionRow[]; onOpenOwner: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof STATE_FILTERS)[number]['key']>('all');

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: owners.length, ending: 0 };
    owners.forEach((o) => {
      c[o.state] = (c[o.state] ?? 0) + 1;
      if ((o.state === 'trial' || o.state === 'subscribed') && o.ends_at && daysUntil(o.ends_at) <= 7) c.ending += 1;
    });
    return c;
  }, [owners]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    return owners.filter((o) => {
      const matchesFilter = filter === 'all'
        || (filter === 'ending' ? (o.state === 'trial' || o.state === 'subscribed') && !!o.ends_at && daysUntil(o.ends_at) <= 7 : o.state === filter);
      return matchesFilter && (!q || o.name.toLowerCase().includes(q) || o.email.toLowerCase().includes(q));
    });
  }, [owners, query, filter]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full lg:max-w-xs">
          <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search owner" aria-label="Search owners" className="input pl-9" />
        </div>
        {STATE_FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} className={cls('h-8 rounded-full px-3 text-xs font-semibold ring-1', filter === f.key ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300')}>
            {f.label} <span className="tabular opacity-70">{counts[f.key] ?? 0}</span>
          </button>
        ))}
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon="ri-user-search-line" title="No owners match" text="Try another filter or search." />
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="table-head border-b border-slate-100 bg-slate-50">
                <tr><th>Owner</th><th>Status</th><th>Plan</th><th>Ends</th><th className="!text-right">Businesses</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((o) => {
                  const st = STATE_LABELS[o.state];
                  return (
                    <tr key={o.owner_id} className="cursor-pointer hover:bg-slate-50/70" onClick={() => onOpenOwner(o.owner_id)}>
                      <td className="px-5 py-3.5">
                        <p className="text-sm font-semibold text-slate-900">{o.name}</p>
                        <p className="text-xs text-slate-500">{o.email}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={cls('inline-flex rounded-md px-2 py-0.5 text-xs font-semibold', st.cls)}>{st.label}</span>
                        {o.pending_payment && <span className="ml-1.5 inline-flex rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Payment waiting</span>}
                      </td>
                      <td className="px-5 py-3.5 text-sm text-slate-700">{o.plan_name ?? '—'}{o.next_plan_name && <span className="block text-xs text-slate-500">{o.next_plan_name} from {formatDate(o.next_plan_from)}</span>}</td>
                      <td className="tabular whitespace-nowrap px-5 py-3.5 text-sm text-slate-600">{o.ends_at ? formatDate(o.ends_at) : '—'}{o.ends_at && (o.state === 'trial' || o.state === 'subscribed') && <span className="block text-xs text-slate-500">{daysUntil(o.ends_at)} days left</span>}</td>
                      <td className="tabular px-5 py-3.5 text-right text-sm text-slate-900">{o.businesses_used}{o.max_businesses != null && <span className="text-slate-500"> / {o.max_businesses}</span>}</td>
                      <td className="px-5 py-3.5 text-right"><i className="ri-arrow-right-s-line text-slate-400" aria-hidden="true" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
