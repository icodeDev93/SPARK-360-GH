import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useApprovalRequests } from '@/hooks/useApprovalRequests';
import { playChime, unlockChimeOnInteraction } from '@/lib/chime';

const SEEN_KEY = 'gs-approval-answers-seen';

function loadSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}
function saveSeen(seen: Set<string>) {
  // Answers are only fetched for two days, so a short list is enough.
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-100))); } catch { /* storage full or blocked */ }
}

/**
 * Refund and return requests, on every page:
 * - people who approve see how many are waiting, with a link to Sales History;
 * - the person who asked sees the answer (approved or declined) until they dismiss it.
 */
export default function ApprovalAlerts() {
  const { currentUser, hasPermission } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const enabled = !!currentUser && hasPermission('sales-history');
  const canApprove = hasPermission('void-sales') && hasPermission('approve');
  const { requests, pending, loading } = useApprovalRequests({ enabled, name: 'approval-alerts' });
  const [seen, setSeen] = useState<Set<string>>(loadSeen);
  const knownPending = useRef<Set<string> | null>(null);

  useEffect(() => unlockChimeOnInteraction(), []);

  const waiting = useMemo(
    () => (canApprove ? pending.filter((r) => r.requestedBy !== currentUser?.id) : []),
    [canApprove, pending, currentUser?.id],
  );

  // Chime for approvers when a new request arrives (not for ones already waiting on page load).
  useEffect(() => {
    if (loading || !canApprove) return;
    const ids = new Set(waiting.map((r) => r.id));
    if (knownPending.current && waiting.some((r) => !knownPending.current!.has(r.id))) playChime();
    knownPending.current = ids;
  }, [waiting, loading, canApprove]);

  const answers = requests.filter((r) =>
    r.requestedBy === currentUser?.id && (r.status === 'approved' || r.status === 'declined') && !seen.has(r.id));

  const dismiss = (id: string) => {
    setSeen((prev) => { const next = new Set(prev); next.add(id); saveSeen(next); return next; });
  };

  const showWaiting = waiting.length > 0 && !pathname.startsWith('/sales-history');
  if (!enabled || (!showWaiting && answers.length === 0)) return null;

  return createPortal(
    <div className="fixed z-40 bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-80 flex flex-col gap-2" role="status" aria-live="polite">
      {answers.slice(0, 3).map((r) => {
        const approved = r.status === 'approved';
        return (
          <div key={r.id} className={`flex items-start gap-3 rounded-xl border bg-white px-3.5 py-2.5 shadow-lg ${approved ? 'border-emerald-300' : 'border-red-200'}`}>
            <span className={`w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-full text-white ${approved ? 'bg-emerald-500' : 'bg-red-500'}`}>
              <i className={approved ? 'ri-check-line' : 'ri-close-line'}></i>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-slate-800">
                {r.kind === 'refund' ? 'Refund' : 'Return'} for {r.invoiceNo} {approved ? 'approved' : 'declined'}
              </span>
              <span className="block text-xs text-slate-500">
                {r.decidedByName ? `By ${r.decidedByName}` : ''}
                {r.decisionNote ? ` · “${r.decisionNote}”` : ''}
                {approved ? (r.kind === 'refund' ? ' · The sale is now refunded.' : ' · The items are back in stock.') : ''}
              </span>
            </span>
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(r.id)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
              <i className="ri-close-line"></i>
            </button>
          </div>
        );
      })}
      {showWaiting && (
        <button
          type="button"
          onClick={() => navigate('/sales-history?tab=requests')}
          className="flex items-center gap-3 rounded-xl border border-amber-300 bg-white px-3.5 py-2.5 text-left shadow-lg cursor-pointer hover:bg-amber-50"
        >
          <span className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-full bg-amber-500 text-white">
            <i className="ri-time-line"></i>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-slate-800">
              {waiting.length === 1 ? '1 request needs your approval' : `${waiting.length} requests need your approval`}
            </span>
            <span className="block text-xs text-slate-500 truncate">
              {waiting[0].requestedByName} · {waiting[0].kind === 'refund' ? 'refund' : 'return'} on {waiting[0].invoiceNo}
            </span>
          </span>
          <span className="text-xs font-semibold text-amber-700 whitespace-nowrap">Review <i className="ri-arrow-right-s-line"></i></span>
        </button>
      )}
    </div>,
    document.body,
  );
}
