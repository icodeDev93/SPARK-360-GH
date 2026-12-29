import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { friendlyErrorMessage } from '@/lib/appErrors';

export type ApprovalKind = 'refund' | 'return';
export type ApprovalStatus = 'pending' | 'approved' | 'declined' | 'cancelled';

export interface ApprovalLine {
  productCode: string;
  productName: string;
  qty: number;
}

export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  saleId: string | null;
  invoiceNo: string;
  amount: number;
  lines: ApprovalLine[];
  reason: string;
  status: ApprovalStatus;
  requestedBy: string | null;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export const APPROVAL_KIND_LABEL: Record<ApprovalKind, string> = {
  refund: 'Refund',
  return: 'Return items',
};

function toRequest(r: Record<string, unknown>): ApprovalRequest {
  const lines = Array.isArray(r.details) ? (r.details as Record<string, unknown>[]) : [];
  return {
    id: r.id as string,
    kind: r.kind as ApprovalKind,
    saleId: (r.sale_id as string | null) ?? null,
    invoiceNo: (r.invoice_number as string) ?? '',
    amount: Number(r.amount ?? 0),
    lines: lines.map((l) => ({ productCode: String(l.product_code ?? ''), productName: String(l.product_name ?? ''), qty: Number(l.qty ?? 0) })),
    reason: (r.reason as string) ?? '',
    status: r.status as ApprovalStatus,
    requestedBy: (r.requested_by as string | null) ?? null,
    requestedByName: (r.requested_by_name as string) || 'A staff member',
    requestedAt: r.requested_at as string,
    decidedByName: (r.decided_by_name as string | null) ?? null,
    decidedAt: (r.decided_at as string | null) ?? null,
    decisionNote: (r.decision_note as string | null) ?? null,
  };
}

type Result = { ok: true; request: ApprovalRequest } | { ok: false; error: string };

async function callRpc(fn: string, args: Record<string, unknown>, fallback: string): Promise<Result> {
  const { data, error } = await api.rpc(fn, args);
  if (error || !data) return { ok: false, error: friendlyErrorMessage(error, fallback) };
  return { ok: true, request: toRequest(data as Record<string, unknown>) };
}

/**
 * Refund and return requests for the open business: the ones still waiting, and ones answered in
 * the last two days (so the person who asked sees the answer). The database only returns requests
 * the person may see: their own, or all of them for people who approve.
 * With `history`, every request (newest first, up to 500) for the Requests tab.
 */
export function useApprovalRequests({ enabled = true, name = 'approvals', history = false }: { enabled?: boolean; name?: string; history?: boolean } = {}) {
  const { activeBusinessId } = useBusiness();
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!activeBusinessId || !enabled) { setRequests([]); setLoading(false); return; }
    const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
    let query = api.from('approval_requests')
      .select('*')
      .eq('business_id', activeBusinessId);
    if (!history) query = query.or(`status.eq.pending,decided_at.gte.${since}`);
    const { data } = await query
      .order('requested_at', { ascending: false })
      .limit(history ? 500 : 200);
    setRequests(((data ?? []) as Record<string, unknown>[]).map(toRequest));
    setLoading(false);
  }, [activeBusinessId, enabled, history]);

  useEffect(() => {
    void load();
    if (!activeBusinessId || !enabled) return undefined;
    let timer = 0;
    const reload = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(); }, 250); };
    const channel = api
      .channel(`${name}-${activeBusinessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'approval_requests', filter: `business_id=eq.${activeBusinessId}` }, reload)
      .subscribe();
    const poll = window.setInterval(() => { void load(); }, 60_000);
    return () => { window.clearTimeout(timer); window.clearInterval(poll); api.removeChannel(channel); };
  }, [activeBusinessId, enabled, load, name]);

  const pending = useMemo(() => requests.filter((r) => r.status === 'pending'), [requests]);

  const finish = async (result: Result) => { if (result.ok) await load(); return result; };

  const requestApproval = async (invoiceNo: string, kind: ApprovalKind, reason: string, lines: { productCode: string; qty: number }[] = []) =>
    finish(await callRpc('request_sale_approval', {
      p_business: activeBusinessId,
      p_invoice: invoiceNo,
      p_kind: kind,
      p_reason: reason,
      p_details: lines.map((l) => ({ product_code: l.productCode, qty: l.qty })),
    }, 'The request could not be sent. Please try again.'));

  const decide = async (id: string, approve: boolean, note = '') =>
    finish(await callRpc('decide_approval_request', { p_request: id, p_approve: approve, p_note: note }, 'The request could not be answered. Please try again.'));

  const cancel = async (id: string) =>
    finish(await callRpc('cancel_approval_request', { p_request: id }, 'The request could not be cancelled. Please try again.'));

  const reopen = async (id: string) =>
    finish(await callRpc('reopen_approval_request', { p_request: id }, 'The request could not be put back. Please try again.'));

  return {
    requests,
    pending,
    loading,
    reload: load,
    requestApproval,
    decide,
    cancel,
    reopen,
  };
}
