import { useMemo, useState } from 'react';
import Paginator from '@/components/ui/Paginator';
import { useAuth } from '@/hooks/useAuth';
import { useApprovalRequests, APPROVAL_KIND_LABEL, type ApprovalRequest, type ApprovalStatus } from '@/hooks/useApprovalRequests';
import type { InvoiceRecord } from '@/types/erp';
import ApprovalRequestsPanel from './ApprovalRequestsPanel';

interface Props {
  invoices: InvoiceRecord[];
  refund: (invoiceNo: string) => Promise<void>;
  processReturn: (invoiceNo: string, returns: { productId: string; returnQty: number }[]) => Promise<void>;
  /** Can approve or decline requests (sees everyone's). Others see only their own. */
  canApprove: boolean;
  onCancel: (request: ApprovalRequest) => Promise<void>;
}

type StatusFilter = 'all' | ApprovalStatus;

const STATUS: Record<ApprovalStatus, { label: string; cls: string }> = {
  pending:   { label: 'Waiting',   cls: 'bg-amber-100 text-amber-700' },
  approved:  { label: 'Approved',  cls: 'bg-emerald-100 text-emerald-700' },
  declined:  { label: 'Declined',  cls: 'bg-red-100 text-red-700' },
  cancelled: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-500' },
};

const FILTERS: StatusFilter[] = ['all', 'pending', 'approved', 'declined', 'cancelled'];
const PAGE_SIZE = 20;

const fmt = (n: number) => `₵${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '';

/** Every refund and return request: waiting ones first for approvers, then the full record. */
export default function RequestsTab({ invoices, refund, processReturn, canApprove, onCancel }: Props) {
  const { currentUser } = useAuth();
  const { requests, loading } = useApprovalRequests({ name: 'sales-history-requests', history: true });
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const receiptOf = (r: ApprovalRequest) => invoices.find((inv) => inv.invoiceNo === r.invoiceNo)?.receiptNo ?? r.invoiceNo;

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: requests.length, pending: 0, approved: 0, declined: 0, cancelled: 0 };
    for (const r of requests) c[r.status] += 1;
    return c;
  }, [requests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      return [r.invoiceNo, r.requestedByName, r.reason, r.decidedByName ?? '', r.decisionNote ?? '', ...r.lines.map((l) => l.productName)]
        .some((text) => text.toLowerCase().includes(q));
    });
  }, [requests, filter, search]);

  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const cancel = async (r: ApprovalRequest) => {
    setCancellingId(r.id);
    await onCancel(r);
    setCancellingId(null);
  };

  return (
    <div>
      {canApprove && <ApprovalRequestsPanel invoices={invoices} refund={refund} processReturn={processReturn} />}

      <div className="flex flex-col lg:flex-row gap-3 mb-4">
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 flex-1 max-w-xs min-w-0">
          <i className="ri-search-line text-slate-400 text-sm"></i>
          <input
            type="text"
            placeholder="Search receipt, name, reason..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            className="bg-transparent text-sm text-slate-600 placeholder-slate-400 outline-none flex-1 min-w-0"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => { setFilter(f); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                filter === f ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300'
              }`}
            >
              {f === 'all' ? 'All' : STATUS[f].label} ({counts[f]})
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="px-4 py-3">Asked</th>
                <th className="px-4 py-3">Receipt</th>
                <th className="px-4 py-3">Request</th>
                <th className="px-4 py-3 text-right">Amount</th>
                {canApprove && <th className="px-4 py-3">Asked by</th>}
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Answer</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-400">Loading requests…</td></tr>
              ) : shown.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center">
                    <i className="ri-inbox-line text-3xl text-slate-300"></i>
                    <p className="text-sm text-slate-500 mt-2">
                      {requests.length === 0
                        ? (canApprove ? 'No refund or return requests yet.' : 'You haven’t asked for any refunds or returns yet.')
                        : 'No requests match.'}
                    </p>
                  </td>
                </tr>
              ) : shown.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 align-top text-sm">
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{when(r.requestedAt)}</td>
                  <td className="px-4 py-3 font-mono font-semibold text-indigo-600 whitespace-nowrap">{receiptOf(r)}</td>
                  <td className="px-4 py-3 text-slate-700">
                    <span className="font-semibold">{APPROVAL_KIND_LABEL[r.kind]}</span>
                    {r.kind === 'return' && (
                      <span className="block text-xs text-slate-500 mt-0.5">{r.lines.map((l) => `${l.qty} × ${l.productName}`).join(', ')}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800 whitespace-nowrap">{fmt(r.amount)}</td>
                  {canApprove && <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{r.requestedByName}</td>}
                  <td className="px-4 py-3 text-slate-600 max-w-xs">“{r.reason}”</td>
                  <td className="px-4 py-3">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 min-w-[10rem]">
                    {r.status === 'pending' ? (
                      r.requestedBy === currentUser?.id ? (
                        <button
                          type="button"
                          disabled={cancellingId === r.id}
                          onClick={() => void cancel(r)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                        >
                          {cancellingId === r.id ? 'Cancelling…' : 'Cancel my request'}
                        </button>
                      ) : (
                        <span>Waiting for a manager or the owner</span>
                      )
                    ) : r.status === 'cancelled' ? (
                      <span>Cancelled by {r.requestedByName} · {when(r.decidedAt)}</span>
                    ) : (
                      <>
                        <span className="block text-slate-700">{r.decidedByName ?? 'Someone'} · {when(r.decidedAt)}</span>
                        {r.decisionNote && <span className="block mt-0.5">“{r.decisionNote}”</span>}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Paginator
          page={page}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
          onPrev={() => setPage((p) => p - 1)}
          onNext={() => setPage((p) => p + 1)}
        />
      </div>
    </div>
  );
}
