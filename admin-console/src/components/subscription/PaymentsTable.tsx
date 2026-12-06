import { useMemo, useState } from 'react';
import { cls } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  formatCedis,
  formatDate,
  networkLabel,
  type SubscriptionPayment,
} from '@/lib/subscriptionAdmin';

export function PaymentsTable({ payments, onOpenOwner, showOwner = true }: {
  payments: SubscriptionPayment[];
  onOpenOwner?: (ownerId: string) => void;
  showOwner?: boolean;
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return payments;
    return payments.filter((p) => [p.owner_name ?? '', p.owner_email ?? '', p.transaction_id, p.plan_name, p.payer_phone ?? ''].some((v) => v.toLowerCase().includes(q)));
  }, [payments, query]);

  if (payments.length === 0) {
    return <EmptyState icon="ri-bank-card-line" title="No payments yet" text="Payments appear here once owners send them or you record one." />;
  }

  return (
    <div className="space-y-3">
      {showOwner && (
        <div className="relative w-full lg:max-w-sm">
          <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search owner, transaction ID or phone" aria-label="Search payments" className="input pl-9" />
        </div>
      )}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead className="table-head border-b border-slate-100 bg-slate-50">
              <tr>
                <th>Sent</th>
                {showOwner && <th>Owner</th>}
                <th>Plan</th>
                <th>Method</th>
                <th>Transaction ID</th>
                <th className="!text-right">Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((p) => {
                const st = PAYMENT_STATUS_LABELS[p.status];
                return (
                  <tr key={p.id} className="align-top hover:bg-slate-50/70">
                    <td className="tabular whitespace-nowrap px-5 py-3 text-sm text-slate-600">{formatDate(p.submitted_at)}</td>
                    {showOwner && (
                      <td className="px-5 py-3 text-sm">
                        <button onClick={() => onOpenOwner?.(p.owner_id)} className="font-semibold text-slate-900 hover:text-indigo-700">{p.owner_name}</button>
                        <span className="block text-xs text-slate-500">{p.owner_email}</span>
                      </td>
                    )}
                    <td className="px-5 py-3 text-sm text-slate-800">{p.plan_name}<span className="block text-xs text-slate-500">{p.months === 12 ? 'Annual' : 'Monthly'}</span></td>
                    <td className="px-5 py-3 text-sm text-slate-600">
                      {METHOD_LABELS[p.method]}
                      <span className="block text-xs text-slate-500">{[networkLabel(p.momo_network), p.payer_phone].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-700">{p.transaction_id}{p.recorded_by_admin && <span className="block font-sans text-[11px] text-slate-500">Recorded by admin</span>}</td>
                    <td className="tabular px-5 py-3 text-right text-sm font-semibold text-slate-900">{formatCedis(p.amount)}</td>
                    <td className="px-5 py-3 text-sm">
                      <span className={cls('inline-flex rounded-md px-2 py-0.5 text-xs font-semibold', st.cls)}>{st.label}</span>
                      {p.status === 'confirmed' && p.period_end && <span className="block text-xs text-slate-500 mt-1">{formatDate(p.period_start)} to {formatDate(p.period_end)}</span>}
                      {p.status === 'declined' && <span className="block text-xs text-red-600 mt-1">{p.decline_reason}</span>}
                      {p.reviewed_by_name && <span className="block text-[11px] text-slate-400 mt-0.5">by {p.reviewed_by_name}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
