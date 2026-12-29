import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useApprovalRequests, type ApprovalRequest } from '@/hooks/useApprovalRequests';
import { writeLog } from '@/lib/activityLog';
import { friendlyErrorMessage } from '@/lib/appErrors';
import type { InvoiceRecord } from '@/types/erp';

interface Props {
  invoices: InvoiceRecord[];
  refund: (invoiceNo: string) => Promise<void>;
  processReturn: (invoiceNo: string, returns: { productId: string; returnQty: number }[]) => Promise<void>;
}

const fmt = (n: number) => `₵${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function whenAsked(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Why a request can no longer be carried out as asked, or '' when it can. */
function staleReason(request: ApprovalRequest, invoice: InvoiceRecord | undefined): string {
  if (!invoice) return 'This sale isn’t in the list on this screen. Refresh the page and try again.';
  if (request.kind === 'refund' && invoice.status !== 'completed') return `This sale is now ${invoice.status}, so it can’t be refunded.`;
  if (request.kind === 'return') {
    for (const line of request.lines) {
      const item = invoice.items.find((i) => i.productId === line.productCode);
      if (!item || item.qty - item.returnsQty < line.qty) return `${line.productName} has already been returned. Decline this request.`;
    }
  }
  return '';
}

/**
 * Managers and owners who can approve: the refund and return requests waiting for an answer.
 * Approving claims the request first (so two people can't both carry it out), then records the
 * refund or return with the approver's own access.
 */
export default function ApprovalRequestsPanel({ invoices, refund, processReturn }: Props) {
  const { currentUser } = useAuth();
  const { showFeedback } = useFeedbackModal();
  const { pending, decide, reopen } = useApprovalRequests({ name: 'sales-history-approve' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (pending.length === 0) return null;

  const setError = (id: string, text: string) => setErrors((prev) => ({ ...prev, [id]: text }));

  const approve = async (request: ApprovalRequest) => {
    const invoice = invoices.find((inv) => inv.invoiceNo === request.invoiceNo);
    const stale = staleReason(request, invoice);
    if (stale || !invoice) { setError(request.id, stale); return; }
    setBusyId(request.id);
    setError(request.id, '');
    const claimed = await decide(request.id, true);
    if (!claimed.ok) { setBusyId(null); setError(request.id, claimed.error); return; }
    try {
      if (request.kind === 'refund') {
        await refund(invoice.invoiceNo);
      } else {
        await processReturn(invoice.invoiceNo, request.lines.map((l) => ({ productId: l.productCode, returnQty: l.qty })));
      }
    } catch (err) {
      await reopen(request.id);
      setBusyId(null);
      setError(request.id, friendlyErrorMessage(err, 'It could not be recorded. The request is still waiting; try again.'));
      return;
    }
    if (currentUser) writeLog(currentUser, {
      category: 'sales', action: 'refund',
      description: request.kind === 'refund'
        ? `Approved ${request.requestedByName}'s refund request and refunded sale ${invoice.receiptNo ?? invoice.invoiceNo} for ${invoice.customerName} — ₵${invoice.netSales.toFixed(2)}. Reason given: ${request.reason}`
        : `Approved ${request.requestedByName}'s return request on ${invoice.invoiceNo} — ${request.lines.map((l) => `${l.qty} × ${l.productName}`).join(', ')}. Reason given: ${request.reason}`,
    });
    setBusyId(null);
    showFeedback({
      title: request.kind === 'refund' ? 'Refund Approved' : 'Return Approved',
      message: request.kind === 'refund'
        ? `${invoice.receiptNo ?? invoice.invoiceNo} has been refunded. ${request.requestedByName} will see that you approved it.`
        : `The items are back in stock. ${request.requestedByName} will see that you approved it.`,
      buttonLabel: 'Continue',
    });
  };

  const decline = async (request: ApprovalRequest) => {
    setBusyId(request.id);
    setError(request.id, '');
    const result = await decide(request.id, false, declineNote.trim());
    setBusyId(null);
    if (!result.ok) { setError(request.id, result.error); return; }
    if (currentUser) writeLog(currentUser, {
      category: 'sales', action: 'edit',
      description: `Declined ${request.requestedByName}'s ${request.kind === 'refund' ? 'refund' : 'return'} request for sale ${request.invoiceNo}${declineNote.trim() ? ` — ${declineNote.trim()}` : ''}`,
    });
    setDecliningId(null);
    setDeclineNote('');
  };

  return (
    <section id="approvals" className="mb-6 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="w-8 h-8 flex items-center justify-center rounded-lg bg-amber-500 text-white"><i className="ri-time-line"></i></span>
        <div>
          <h3 className="text-slate-800 font-bold text-sm">Waiting for your approval ({pending.length})</h3>
          <p className="text-slate-500 text-xs">Approving carries out the refund or return straight away.</p>
        </div>
      </div>
      <ul className="space-y-2">
        {pending.map((r) => {
          const invoice = invoices.find((inv) => inv.invoiceNo === r.invoiceNo);
          const busy = busyId === r.id;
          return (
            <li key={r.id} className="rounded-lg bg-white border border-amber-100 px-3.5 py-3">
              <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-800">
                    <span className="font-semibold">{r.requestedByName}</span>
                    {r.kind === 'refund' ? ' asks to refund ' : ' asks to return items from '}
                    <span className="font-mono font-semibold text-indigo-600">{invoice?.receiptNo ?? r.invoiceNo}</span>
                    {' · '}<span className="font-semibold">{fmt(r.amount)}</span>
                  </p>
                  {r.kind === 'return' && (
                    <p className="text-xs text-slate-600 mt-0.5">{r.lines.map((l) => `${l.qty} × ${l.productName}`).join(', ')}</p>
                  )}
                  <p className="text-xs text-slate-500 mt-1">
                    <i className="ri-chat-quote-line mr-1"></i>“{r.reason}”
                    <span className="text-slate-400"> · {whenAsked(r.requestedAt)}{invoice ? ` · ${invoice.customerName}` : ''}</span>
                  </p>
                </div>
                {decliningId !== r.id && (
                  <div className="flex gap-2 sm:flex-shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => { setDecliningId(r.id); setDeclineNote(''); }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void approve(r)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {busy ? 'Working…' : 'Approve'}
                    </button>
                  </div>
                )}
              </div>
              {decliningId === r.id && (
                <div className="mt-3 flex flex-col sm:flex-row gap-2">
                  <input
                    autoFocus
                    value={declineNote}
                    onChange={(e) => setDeclineNote(e.target.value)}
                    maxLength={200}
                    placeholder="Tell them why (optional)"
                    className="flex-1 border border-slate-200 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-indigo-400"
                  />
                  <button type="button" disabled={busy} onClick={() => setDecliningId(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold cursor-pointer">Back</button>
                  <button type="button" disabled={busy} onClick={() => void decline(r)} className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60">
                    {busy ? 'Declining…' : 'Decline request'}
                  </button>
                </div>
              )}
              {errors[r.id] && <p className="text-xs text-red-600 mt-2">{errors[r.id]}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
