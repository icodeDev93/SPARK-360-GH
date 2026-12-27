import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { reportAppError } from '@/lib/appErrors';
import type { KitchenOrderType, KitchenTicket, KitchenTicketItem, KitchenTicketStatus } from '@/types/erp';

type TicketRow = {
  id: string; sale_id: string; invoice_number: string; receipt_number: string | null; order_date: string; order_no: number;
  order_type: string; status: string; customer_name: string; cashier_name: string; created_by: string | null; created_at: string;
  started_at: string | null; ready_at: string | null; collected_at: string | null; cancelled_at: string | null; cancel_reason: string;
  order_total: number | string | null; started_by_name: string | null; ready_by_name: string | null; collected_by_name: string | null; cancelled_by_name: string | null;
};
type ItemRow = {
  id: string; ticket_id: string; product_code: string; product_name: string; quantity: number; note: string;
  to_kitchen: boolean; done: boolean; position: number; line_amount: number | string | null;
};

const ORDER_TYPES: KitchenOrderType[] = ['eat_in', 'takeaway', 'delivery'];
const STATUSES: KitchenTicketStatus[] = ['new', 'preparing', 'ready', 'collected', 'cancelled'];

export const ORDER_TYPE_META: Record<KitchenOrderType, { label: string; icon: string }> = {
  eat_in:   { label: 'Eat in',   icon: 'ri-restaurant-2-line' },
  takeaway: { label: 'Takeaway', icon: 'ri-shopping-bag-3-line' },
  delivery: { label: 'Delivery', icon: 'ri-e-bike-2-line' },
};

const toItem = (r: ItemRow): KitchenTicketItem => ({
  itemId: r.id, productCode: r.product_code, productName: r.product_name, quantity: r.quantity,
  note: r.note ?? '', toKitchen: r.to_kitchen, done: r.done, position: r.position,
  lineAmount: Number(r.line_amount) || 0,
});

const toTicket = (r: TicketRow, items: KitchenTicketItem[]): KitchenTicket => ({
  ticketId: r.id, saleId: r.sale_id, invoiceNo: r.invoice_number, receiptNo: r.receipt_number ?? '',
  orderDate: r.order_date, orderNo: r.order_no,
  orderType: (ORDER_TYPES as string[]).includes(r.order_type) ? r.order_type as KitchenOrderType : 'takeaway',
  status: (STATUSES as string[]).includes(r.status) ? r.status as KitchenTicketStatus : 'new',
  customerName: r.customer_name ?? '', cashierName: r.cashier_name ?? '', createdBy: r.created_by ?? null, createdAt: r.created_at,
  startedAt: r.started_at, readyAt: r.ready_at, collectedAt: r.collected_at, cancelledAt: r.cancelled_at,
  cancelReason: r.cancel_reason ?? '',
  orderTotal: Number(r.order_total) || 0,
  startedBy: r.started_by_name ?? '', readyBy: r.ready_by_name ?? '',
  collectedBy: r.collected_by_name ?? '', cancelledBy: r.cancelled_by_name ?? '',
  items: items.sort((a, b) => a.position - b.position),
});

/** "Order total", or "Order total (incl. tax/discount)" when it differs from the items added up. */
export function orderTotalLabel(t: Pick<KitchenTicket, 'items' | 'orderTotal'>) {
  const items = t.items.reduce((sum, i) => sum + i.lineAmount, 0);
  return Math.abs(items - t.orderTotal) > 0.009 ? 'Order total (incl. tax/discount)' : 'Order total';
}

/** Ghana's date today (the ticket numbers start again each day). */
export const kitchenToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' });

/** Start and end (UTC) of a Ghana calendar day. Ghana is on UTC all year, so the day is midnight to midnight UTC. */
export function kitchenDayBounds(day: string) {
  const start = new Date(`${day}T00:00:00Z`);
  const end = new Date(start.getTime() + 86_400_000);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** Is this time on the given Ghana day? */
export const onKitchenDay = (iso: string | null, day: string) =>
  !!iso && new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' }) === day;

type LoadResult = { tickets: KitchenTicket[] } | { error: unknown };

/** Loads tickets matching a PostgREST `or` filter, with their items. */
async function loadTickets(businessId: string, orFilter: string, newestFirst: boolean): Promise<LoadResult> {
  const { data, error } = await api
    .from('kitchen_tickets')
    .select('*')
    .eq('business_id', businessId)
    .or(orFilter)
    .order('created_at', { ascending: !newestFirst })
    .limit(500);
  if (error) return { error };
  const rows = (data as TicketRow[] | null) ?? [];
  let items: ItemRow[] = [];
  if (rows.length > 0) {
    const res = await api
      .from('kitchen_ticket_items')
      .select('*')
      .eq('business_id', businessId)
      .in('ticket_id', rows.map((r) => r.id));
    if (res.error) return { error: res.error };
    items = (res.data as ItemRow[] | null) ?? [];
  }
  const byTicket = new Map<string, KitchenTicketItem[]>();
  items.forEach((it) => {
    const list = byTicket.get(it.ticket_id) ?? [];
    list.push(toItem(it));
    byTicket.set(it.ticket_id, list);
  });
  return { tickets: rows.map((r) => toTicket(r, byTicket.get(r.id) ?? [])) };
}

/** Reloads (debounced) when any kitchen ticket of the business changes, plus a 60-second safety poll. */
function useKitchenLive(businessId: string | null | undefined, enabled: boolean, name: string, reloadNow: () => void) {
  useEffect(() => {
    if (!businessId || !enabled) return undefined;
    // Changes come in bursts (a ticket and its items): reload once they settle.
    let timer: number | undefined;
    const reload = () => { window.clearTimeout(timer); timer = window.setTimeout(reloadNow, 250); };
    const filter = `business_id=eq.${businessId}`;
    const channel = api
      .channel(`${name}-${businessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kitchen_tickets', filter }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kitchen_ticket_items', filter }, reload)
      .subscribe();
    // A safety net in case a live update is missed (e.g. the tablet's Wi-Fi dropped).
    const poll = window.setInterval(reloadNow, 60_000);
    return () => { window.clearTimeout(timer); window.clearInterval(poll); api.removeChannel(channel); };
  }, [businessId, enabled, name, reloadNow]);
}

/**
 * Sends a saved restaurant sale to the kitchen. Returns the order number, or null when nothing in
 * the sale goes to the kitchen (or the business isn't a restaurant).
 */
export async function createKitchenTicket(
  businessId: string, invoiceNo: string, orderType: KitchenOrderType, notes: Record<string, string>,
): Promise<number | null> {
  const { data, error } = await api.rpc('create_kitchen_ticket', {
    p_business: businessId, p_invoice: invoiceNo, p_order_type: orderType, p_notes: notes,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { order_no?: number } | undefined;
  return row?.order_no ?? null;
}

/**
 * The kitchen's live tickets for the open business. Loads open tickets from any day (so an order left
 * open overnight still shows) plus everything placed or finished today, for the summary.
 */
export function useKitchenTickets({ enabled = true }: { enabled?: boolean } = {}) {
  const { activeBusinessId } = useBusiness();
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const loadId = useRef(0);

  const fetchTickets = useCallback(async () => {
    if (!activeBusinessId || !enabled) { setTickets([]); setLoading(false); return; }
    const id = ++loadId.current;
    const today = kitchenToday();
    const { start } = kitchenDayBounds(today);
    const res = await loadTickets(
      activeBusinessId,
      `order_date.eq.${today},status.in.(new,preparing,ready),collected_at.gte.${start},cancelled_at.gte.${start}`,
      false,
    );
    if (id !== loadId.current) return;
    if ('error' in res) { reportAppError('Kitchen orders could not be loaded', res.error); setLoading(false); return; }
    setTickets(res.tickets);
    setLoading(false);
  }, [activeBusinessId, enabled]);

  const reloadNow = useCallback(() => { void fetchTickets(); }, [fetchTickets]);

  useEffect(() => {
    setLoading(true);
    void fetchTickets();
  }, [fetchTickets]);

  useKitchenLive(activeBusinessId, enabled, 'kitchen', reloadNow);

  const setStatus = useCallback(async (ticketId: string, status: KitchenTicketStatus, reason = '') => {
    const { error } = await api.rpc('set_kitchen_ticket_status', { p_ticket: ticketId, p_status: status, p_reason: reason });
    if (error) throw error;
    await fetchTickets();
  }, [fetchTickets]);

  const setItemDone = useCallback(async (itemId: string, done: boolean) => {
    setTickets((prev) => prev.map((t) => ({ ...t, items: t.items.map((i) => (i.itemId === itemId ? { ...i, done } : i)) })));
    const { error } = await api.rpc('set_kitchen_item_done', { p_item: itemId, p_done: done });
    if (error) { await fetchTickets(); throw error; }
    await fetchTickets();
  }, [fetchTickets]);

  return { tickets, loading, setStatus, setItemDone, refresh: fetchTickets };
}

/**
 * Finished orders (collected or cancelled) for one Ghana day, newest first: those placed that day
 * plus those finished that day (an order placed late and collected after midnight shows on both).
 */
export function useKitchenHistory(day: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { activeBusinessId } = useBusiness();
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const loadId = useRef(0);

  const fetchHistory = useCallback(async () => {
    if (!activeBusinessId || !enabled || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { setTickets([]); setLoading(false); return; }
    const id = ++loadId.current;
    const { start, end } = kitchenDayBounds(day);
    const res = await loadTickets(
      activeBusinessId,
      `order_date.eq.${day},and(collected_at.gte.${start},collected_at.lt.${end}),and(cancelled_at.gte.${start},cancelled_at.lt.${end})`,
      true,
    );
    if (id !== loadId.current) return;
    if ('error' in res) { reportAppError('Kitchen history could not be loaded', res.error); setFailed(true); setLoading(false); return; }
    const finishedAt = (t: KitchenTicket) => new Date(t.collectedAt ?? t.cancelledAt ?? t.createdAt).getTime();
    setTickets(
      res.tickets
        .filter((t) => t.status === 'collected' || t.status === 'cancelled')
        .sort((a, b) => finishedAt(b) - finishedAt(a)),
    );
    setFailed(false);
    setLoading(false);
  }, [activeBusinessId, enabled, day]);

  const reloadNow = useCallback(() => { void fetchHistory(); }, [fetchHistory]);

  useEffect(() => {
    setLoading(true);
    void fetchHistory();
  }, [fetchHistory]);

  useKitchenLive(activeBusinessId, enabled, 'kitchen-history', reloadNow);

  return { tickets, loading, failed, refresh: fetchHistory };
}
