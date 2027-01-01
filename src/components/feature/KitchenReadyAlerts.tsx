import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useBusiness, usesKitchenScreen } from '@/contexts/BusinessContext';
import DeliveryFormModal from '@/pages/deliveries/components/DeliveryFormModal';
import { EMPTY_DELIVERY, createDelivery, fetchDeliveryForSale, hasRider, riderLabel, saveDelivery } from '@/hooks/useDeliveries';
import { useSettings } from '@/hooks/useSettings';
import { writeLog } from '@/lib/activityLog';
import { useSidebar } from '@/contexts/SidebarContext';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useAuth } from '@/hooks/useAuth';
import { ORDER_TYPE_META, orderTotalLabel, useKitchenTickets } from '@/hooks/useKitchenTickets';
import { friendlyErrorMessage } from '@/lib/appErrors';
import { playChime, unlockChimeOnInteraction } from '@/lib/chime';
import type { DeliveryInput, DeliveryRecord, KitchenTicket } from '@/types/erp';

/** How many ready orders to show before folding the rest into "+N more". */
const SHOW_AT_MOST = 3;
/** How long the "Undo" stays up after marking an order collected. */
const UNDO_FOR_MS = 10_000;

/** Orders already opened this session; kept outside the component because each page mounts its own top bar. */
const openedOrders = new Set<string>();

const minutesSince = (iso: string | null, now: number) => (iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000)) : 0);

/**
 * Restaurants: tells everyone at the till when the kitchen marks an order ready, on any page except
 * the kitchen screen. Each alert stays until the order is collected. Opening it shows the whole order
 * to check against what is handed over, then Collected closes it (with a short Undo).
 *
 * Delivery orders: the rider is chosen here, once the food is ready (the database refuses it earlier).
 * Choosing the rider sends the delivery out and marks the order collected in one step.
 */
export default function KitchenReadyAlerts() {
  const { activeBusiness, activeBusinessId } = useBusiness();
  const { settings } = useSettings();
  const { currentUser, hasPermission } = useAuth();
  const { readOnly } = useSubscription();
  const { pathname } = useLocation();
  const { isCollapsed } = useSidebar();
  const [now, setNow] = useState(() => Date.now());
  const enabled = usesKitchenScreen(activeBusiness) && hasPermission('pos') && !pathname.startsWith('/kitchen');
  const { tickets, loading, setStatus } = useKitchenTickets({ enabled });
  const [openId, setOpenId] = useState<string | null>(null);
  const [, setOpenedCount] = useState(openedOrders.size);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<{ ticketId: string; text: string; canUndo: boolean } | null>(null);
  // Delivery orders: the delivery recorded for the open order (undefined while loading).
  const [delivery, setDelivery] = useState<DeliveryRecord | null | undefined>(undefined);
  const [assigning, setAssigning] = useState(false);
  const [deliverySaving, setDeliverySaving] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const known = useRef<Set<string> | null>(null);

  const ready = tickets
    .filter((t) => t.status === 'ready')
    .sort((a, b) => new Date(a.readyAt ?? a.createdAt).getTime() - new Date(b.readyAt ?? b.createdAt).getTime());
  const openTicket = ready.find((t) => t.ticketId === openId) ?? null;

  useEffect(() => unlockChimeOnInteraction(), []);

  // Clock for the "ready for N min" times.
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  // Chime when an order becomes ready (not for the ones already waiting when the page opened).
  useEffect(() => {
    if (loading || !enabled) return;
    const ids = new Set(ready.map((t) => t.ticketId));
    if (known.current && ready.some((t) => !known.current!.has(t.ticketId))) playChime();
    known.current = ids;
  }, [ready, loading, enabled]);

  // Close the check window if the order was collected or cancelled elsewhere.
  useEffect(() => {
    if (openId && !loading && !openTicket) { setOpenId(null); setAssigning(false); }
  }, [openId, openTicket, loading]);

  // Delivery orders: load the delivery details recorded at the till.
  const openSaleId = openTicket?.orderType === 'delivery' ? openTicket.saleId : null;
  useEffect(() => {
    if (!openSaleId || !activeBusinessId) return undefined;
    let live = true;
    setDelivery(undefined);
    fetchDeliveryForSale(activeBusinessId, openSaleId)
      .then((d) => { if (live) setDelivery(d); })
      .catch(() => { if (live) setDelivery(null); });
    return () => { live = false; };
  }, [openSaleId, activeBusinessId]);

  useEffect(() => {
    if (!undo) return undefined;
    const timer = window.setTimeout(() => setUndo(null), UNDO_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  if (!enabled) return null;

  const open = (t: KitchenTicket) => {
    setError('');
    setOpenId(t.ticketId);
    openedOrders.add(t.ticketId);
    setOpenedCount(openedOrders.size);
  };

  const collect = async (t: KitchenTicket) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await setStatus(t.ticketId, 'collected');
      setOpenId(null);
      setUndo({ ticketId: t.ticketId, text: `Order #${t.orderNo} collected`, canUndo: true });
    } catch (err) {
      setError(friendlyErrorMessage(err, 'Could not mark it collected. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const undoCollect = async () => {
    if (!undo || busy) return;
    const target = undo;
    setBusy(true);
    try {
      await setStatus(target.ticketId, 'ready');
      setUndo(null);
    } catch (err) {
      setUndo(null);
      setError(friendlyErrorMessage(err, 'Could not undo. The order may have changed.'));
    } finally {
      setBusy(false);
    }
  };

  /** Saves the rider on the delivery (sending it out), then marks the kitchen order collected. */
  const sendOut = async (t: KitchenTicket, input: DeliveryInput) => {
    if (!activeBusinessId || deliverySaving) return;
    if (!hasRider(input)) { setDeliveryError('Choose who is taking the order.'); return; }
    setDeliverySaving(true);
    setDeliveryError('');
    try {
      const next: DeliveryInput = { ...input, status: 'on_the_way' };
      const saved = delivery
        ? await saveDelivery(activeBusinessId, delivery.deliveryId, next)
        : await createDelivery(activeBusinessId, next);
      if (currentUser) {
        writeLog(currentUser, {
          category: 'deliveries', action: delivery ? 'edit' : 'create',
          description: `Sent out delivery ${saved.receiptNo || saved.invoiceNo} (order #${t.orderNo}) with ${riderLabel(saved)}${saved.whatsappSentAt ? ', details sent on WhatsApp' : ''}`,
        });
      }
      try {
        await setStatus(t.ticketId, 'collected');
      } catch {
        // The delivery is out; the order only needs closing. Leave the alert so it can be done.
        setAssigning(false);
        setError('The rider is assigned, but the order could not be closed. Tap Collected.');
        return;
      }
      setAssigning(false);
      setOpenId(null);
      setUndo({ ticketId: t.ticketId, text: `Order #${t.orderNo} sent out with ${riderLabel(saved)}`, canUndo: false });
    } catch (err) {
      setDeliveryError(friendlyErrorMessage(err, 'The delivery could not be saved. Please try again.'));
    } finally {
      setDeliverySaving(false);
    }
  };

  const visible = showAll ? ready : ready.slice(0, SHOW_AT_MOST);
  const hidden = ready.length - visible.length;

  return createPortal(
    <>
      {(ready.length > 0 || undo) && (
        <div
          className={`fixed z-40 top-[4.5rem] left-3 right-3 sm:left-auto sm:right-4 sm:w-80 lg:top-auto lg:bottom-4 lg:right-auto flex flex-col gap-2 ${isCollapsed ? 'lg:left-[calc(76px+1rem)]' : 'lg:left-[calc(16rem+1rem)]'}`}
          role="status"
          aria-live="polite"
        >
          {visible.map((t) => {
            const type = ORDER_TYPE_META[t.orderType];
            const fresh = !openedOrders.has(t.ticketId);
            const mine = !!currentUser && t.createdBy === currentUser.id;
            return (
              <button
                key={t.ticketId}
                type="button"
                onClick={() => open(t)}
                className={`flex items-center gap-3 rounded-xl border bg-white px-3.5 py-2.5 text-left shadow-lg cursor-pointer hover:bg-emerald-50 ${fresh ? 'border-emerald-400 ring-2 ring-emerald-200' : 'border-emerald-200'}`}
              >
                <span className={`w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-full bg-emerald-500 text-white ${fresh ? 'animate-pulse' : ''}`}>
                  <i className="ri-restaurant-line"></i>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-slate-800">Order #{t.orderNo} is ready</span>
                  <span className="block text-xs text-slate-500 truncate">
                    <i className={`${type.icon} mr-0.5`}></i>{type.label}
                    {mine ? ' · Your sale' : t.cashierName ? ` · Sold by ${t.cashierName}` : ''}
                    {' · '}{minutesSince(t.readyAt, now)} min
                  </span>
                </span>
                <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">Check <i className="ri-arrow-right-s-line"></i></span>
              </button>
            );
          })}
          {hidden > 0 && (
            <button type="button" onClick={() => setShowAll(true)} className="rounded-lg bg-white border border-emerald-200 py-1.5 text-xs font-semibold text-emerald-700 shadow cursor-pointer">
              + {hidden} more ready
            </button>
          )}
          {showAll && ready.length > SHOW_AT_MOST && (
            <button type="button" onClick={() => setShowAll(false)} className="rounded-lg bg-white border border-slate-200 py-1.5 text-xs font-semibold text-slate-500 shadow cursor-pointer">
              Show fewer
            </button>
          )}
          {undo && (
            <div className="flex items-center gap-3 rounded-xl bg-slate-800 px-3.5 py-2.5 text-sm text-white shadow-lg">
              <i className="ri-check-double-line text-emerald-400"></i>
              <span className="flex-1">{undo.text}</span>
              {undo.canUndo && (
                <button type="button" disabled={busy} onClick={() => { void undoCollect(); }} className="font-bold text-emerald-300 hover:text-emerald-200 disabled:opacity-60 cursor-pointer">Undo</button>
              )}
            </div>
          )}
          {error && !openTicket && (
            <p className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 shadow">{error}</p>
          )}
        </div>
      )}

      {openTicket && !assigning && (
        <OrderCheck
          ticket={openTicket}
          mine={!!currentUser && openTicket.createdBy === currentUser.id}
          busy={busy}
          error={error}
          readOnly={readOnly}
          delivery={openTicket.orderType === 'delivery' ? delivery : null}
          money={(n) => `${settings.currencySymbol}${n.toFixed(2)}`}
          canDeliver={hasPermission('deliveries.edit')}
          onClose={() => setOpenId(null)}
          onCollect={() => { void collect(openTicket); }}
          onAssign={() => { setDeliveryError(''); setAssigning(true); }}
        />
      )}

      {openTicket && assigning && (
        <DeliveryFormModal
          mode={delivery ? 'send' : 'new'}
          initial={delivery ?? {
            ...EMPTY_DELIVERY,
            invoiceNo: openTicket.invoiceNo,
            receiptNo: openTicket.receiptNo,
            customerName: /^walk-?in/i.test(openTicket.customerName) ? '' : openTicket.customerName,
            itemsSummary: openTicket.items.map((i) => `${i.quantity} × ${i.productName}`).join(', '),
          }}
          currencySymbol={settings.currencySymbol}
          saving={deliverySaving}
          error={deliveryError}
          onSave={(input) => sendOut(openTicket, input)}
          onClose={() => { if (!deliverySaving) setAssigning(false); }}
          closeLabel="Back"
          subtitle={`Order #${openTicket.orderNo} is ready · ${openTicket.receiptNo || openTicket.invoiceNo}`}
          submitLabel="Send out & mark collected"
        />
      )}
    </>,
    document.body,
  );
}

function OrderCheck({
  ticket: t, mine, busy, error, readOnly, delivery, money, canDeliver, onClose, onCollect, onAssign,
}: {
  money: (n: number) => string;
  ticket: KitchenTicket;
  mine: boolean;
  busy: boolean;
  error: string;
  readOnly: boolean;
  /** Delivery orders: the recorded delivery, null if none, undefined while loading. Null for other orders. */
  delivery: DeliveryRecord | null | undefined;
  canDeliver: boolean;
  onClose: () => void;
  onCollect: () => void;
  onAssign: () => void;
}) {
  const isDelivery = t.orderType === 'delivery';
  // A delivery already sent out (e.g. from the Deliveries page) only needs closing here.
  const alreadyOut = !!delivery && delivery.status !== 'pending';
  const type = ORDER_TYPE_META[t.orderType];
  const kitchenItems = t.items.filter((i) => i.toKitchen);
  const counterItems = t.items.filter((i) => !i.toKitchen);
  const walkIn = !t.customerName || /^walk-?in/i.test(t.customerName);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-check-title"
        className="bg-white rounded-2xl w-full max-w-md shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-slate-100">
          <div className="min-w-0">
            <h3 id="order-check-title" className="text-2xl font-black text-slate-800 leading-none">Order #{t.orderNo}</h3>
            <p className="text-sm text-slate-500 mt-1.5">
              <i className={`${type.icon} mr-1`}></i>{type.label}{!walkIn && ` · ${t.customerName}`}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              {t.receiptNo || t.invoiceNo}
              {mine ? ' · Your sale' : t.cashierName ? ` · Sold by ${t.cashierName}` : ''}
              {t.readyBy && ` · Ready by ${t.readyBy}`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer">
            <i className="ri-close-line text-xl"></i>
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 max-h-[60vh] overflow-y-auto">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Check before handing over</p>
          <div>
            <p className="text-xs font-bold text-slate-500 mb-1.5"><i className="ri-restaurant-line mr-1"></i>From the kitchen</p>
            <ul className="space-y-1.5">
              {kitchenItems.map((i) => (
                <li key={i.itemId} className="flex items-start justify-between gap-3 text-base font-bold text-slate-800">
                  <span className="min-w-0">
                    {i.quantity} × {i.productName}
                    {i.note && <span className="block text-sm font-semibold text-amber-700">“{i.note}”</span>}
                  </span>
                  {i.lineAmount > 0 && <span className="flex-shrink-0 text-sm font-semibold text-slate-500 font-mono">{money(i.lineAmount)}</span>}
                </li>
              ))}
            </ul>
          </div>
          {counterItems.length > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-100 px-3 py-2.5">
              <p className="text-xs font-bold text-amber-800 mb-1"><i className="ri-store-2-line mr-1"></i>Add from the counter</p>
              <ul className="space-y-0.5">
                {counterItems.map((i) => (
                  <li key={i.itemId} className="flex justify-between gap-3 text-sm font-semibold text-slate-800">
                    <span>{i.quantity} × {i.productName}</span>
                    {i.lineAmount > 0 && <span className="text-slate-500 font-mono">{money(i.lineAmount)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {t.orderTotal > 0 && (
            <p className="flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
              <span className="font-semibold text-slate-500">{orderTotalLabel(t)}</span>
              <span className="text-base font-black text-slate-800 font-mono">{money(t.orderTotal)}</span>
            </p>
          )}
          {isDelivery && (
            <div className="rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2.5 text-sm text-indigo-900">
              <p className="text-xs font-bold text-indigo-700 mb-0.5"><i className="ri-e-bike-2-line mr-1"></i>Delivery</p>
              {delivery === undefined ? (
                <p className="text-indigo-700/80">Loading the delivery details…</p>
              ) : delivery ? (
                <>
                  <p className="font-semibold">{delivery.customerName}{delivery.customerPhone && ` · ${delivery.customerPhone}`}</p>
                  <p className="text-indigo-800/80 line-clamp-2">{delivery.address}</p>
                  {alreadyOut && <p className="mt-1 text-xs font-semibold">Already sent out with {riderLabel(delivery) || 'a rider'}.</p>}
                </>
              ) : (
                <p className="text-indigo-800/80">No delivery details were recorded at the till. Add them when you choose the rider.</p>
              )}
              {!canDeliver && !alreadyOut && (
                <p className="mt-1 text-xs text-indigo-700/80">Your role can't choose riders. Ask someone who can to choose the rider before you hand it over.</p>
              )}
            </div>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>

        <div className="flex gap-3 px-5 pb-5">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-slate-200 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">Not yet</button>
          {!readOnly && isDelivery && !alreadyOut && canDeliver && (
            <button type="button" disabled={busy || delivery === undefined} onClick={onAssign} className="flex-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 py-2.5 text-sm font-bold text-white disabled:opacity-60 cursor-pointer">
              <i className="ri-e-bike-2-line mr-1"></i>Assign rider
            </button>
          )}
          {/* Someone without delivery access can still close it, so the order never gets stuck. */}
          {!readOnly && (!isDelivery || alreadyOut || !canDeliver) && (
            <button type="button" disabled={busy} onClick={onCollect} className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 py-2.5 text-sm font-bold text-white disabled:opacity-60 cursor-pointer">
              {busy ? 'Saving…' : 'Collected'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
