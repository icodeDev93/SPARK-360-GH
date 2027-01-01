import { useEffect, useMemo, useRef, useState } from 'react';
import AppLayout from '@/components/feature/AppLayout';
import { useBusiness, usesKitchenScreen } from '@/contexts/BusinessContext';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useAuth } from '@/hooks/useAuth';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useSettings } from '@/hooks/useSettings';
import { ORDER_TYPE_META, kitchenToday, onKitchenDay, orderTotalLabel, useKitchenTickets } from '@/hooks/useKitchenTickets';
import KitchenHistory from './components/KitchenHistory';
import { friendlyErrorMessage } from '@/lib/appErrors';
import { writeLog } from '@/lib/activityLog';
import { playChime, setSoundEnabled, soundEnabled, unlockChimeOnInteraction } from '@/lib/chime';
import type { KitchenTicket, KitchenTicketStatus } from '@/types/erp';

/** Minutes after which a waiting order shows amber, then red. */
const SLOW_AFTER = 10;
const LATE_AFTER = 20;

const minutesBetween = (from: string, to: number) => Math.max(0, Math.floor((to - new Date(from).getTime()) / 60000));
const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

const COLUMNS: { status: KitchenTicketStatus; title: string; empty: string; tone: string }[] = [
  { status: 'new', title: 'New', empty: 'No new orders', tone: 'bg-sky-500' },
  { status: 'preparing', title: 'Preparing', empty: 'Nothing on the fire', tone: 'bg-amber-500' },
  { status: 'ready', title: 'Ready', empty: 'Nothing waiting at the pass', tone: 'bg-emerald-500' },
];

export default function KitchenPage() {
  const { activeBusiness } = useBusiness();
  const { readOnly } = useSubscription();
  const { currentUser } = useAuth();
  const { showFeedback } = useFeedbackModal();
  const { settings } = useSettings();
  const money = (n: number) => `${settings.currencySymbol}${n.toFixed(2)}`;
  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  const kitchenOn = usesKitchenScreen(activeBusiness);
  const { tickets, loading, setStatus, setItemDone } = useKitchenTickets({ enabled: kitchenOn });
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [sound, setSound] = useState(soundEnabled);
  const [cancelTarget, setCancelTarget] = useState<KitchenTicket | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [view, setView] = useState<'live' | 'finished'>('live');
  const seen = useRef<Set<string> | null>(null);

  // Clock for the waiting times.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => unlockChimeOnInteraction(), []);

  // Chime when a new order arrives (not for the ones already there when the screen opened).
  useEffect(() => {
    if (loading) return;
    const ids = new Set(tickets.map((t) => t.ticketId));
    if (seen.current) {
      const arrived = tickets.some((t) => t.status === 'new' && !seen.current!.has(t.ticketId));
      if (arrived) playChime();
    }
    seen.current = ids;
  }, [tickets, loading]);

  const open = tickets.filter((t) => t.status === 'new' || t.status === 'preparing' || t.status === 'ready');
  const today = kitchenToday();
  const summary = useMemo(() => {
    // Placed today, or placed earlier and collected today.
    const todays = tickets.filter((t) => t.status !== 'cancelled' && (t.orderDate === today || onKitchenDay(t.collectedAt, today)));
    const timed = todays.filter((t) => t.readyAt).map((t) => minutesBetween(t.createdAt, new Date(t.readyAt!).getTime()));
    const avg = timed.length ? Math.round(timed.reduce((a, b) => a + b, 0) / timed.length) : null;
    return { orders: todays.length, avg, late: timed.filter((m) => m >= LATE_AFTER).length };
  }, [tickets, today]);

  const move = async (ticket: KitchenTicket, status: KitchenTicketStatus, reason = '') => {
    if (busy) return;
    setBusy(ticket.ticketId);
    try {
      await setStatus(ticket.ticketId, status, reason);
      if (status === 'cancelled' && currentUser) {
        writeLog(currentUser, {
          category: 'sales', action: 'edit',
          description: `Cancelled kitchen order #${ticket.orderNo} (${ticket.receiptNo || ticket.invoiceNo})${reason ? ` - ${reason}` : ''}`,
        });
      }
    } catch (error) {
      showFeedback({ title: 'Not updated', message: friendlyErrorMessage(error, 'The order could not be updated. Please try again.'), buttonLabel: 'OK', kind: 'warning' });
    } finally {
      setBusy(null);
    }
  };

  const toggleItem = async (itemId: string, done: boolean) => {
    try {
      await setItemDone(itemId, done);
    } catch (error) {
      showFeedback({ title: 'Not updated', message: friendlyErrorMessage(error, 'The item could not be updated.'), buttonLabel: 'OK', kind: 'warning' });
    }
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSoundEnabled(next);
    if (next) playChime({ force: true });
  };

  const fullScreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  if (activeBusiness && !isRestaurant) {
    return (
      <AppLayout>
        <div className="max-w-lg mx-auto mt-10 bg-white border border-slate-100 rounded-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-4 flex items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <i className="ri-restaurant-line text-2xl"></i>
          </div>
          <h2 className="text-slate-800 font-bold text-lg mb-1">The kitchen screen is for restaurants</h2>
          <p className="text-slate-500 text-sm">This business is set up as a shop.</p>
        </div>
      </AppLayout>
    );
  }

  if (activeBusiness && !kitchenOn) {
    return (
      <AppLayout>
        <div className="max-w-lg mx-auto mt-10 bg-white border border-slate-100 rounded-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-4 flex items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <i className="ri-restaurant-line text-2xl"></i>
          </div>
          <h2 className="text-slate-800 font-bold text-lg mb-1">The kitchen screen is switched off</h2>
          <p className="text-slate-500 text-sm">
            {currentUser?.role === 'owner'
              ? 'Switch on "Use the kitchen screen" in Settings > Kitchen to send orders to the kitchen.'
              : 'Ask the owner to switch it on in Settings if you want orders sent to the kitchen.'}
          </p>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-5 min-w-0">
        <div>
          <h2 className="text-slate-800 font-bold text-xl">Kitchen</h2>
          <p className="text-slate-400 text-sm mt-0.5">
            Today: {summary.orders} order{summary.orders !== 1 ? 's' : ''}
            {summary.avg !== null && <> · {fmtMinutes(summary.avg)} on average to get ready</>}
            {summary.late > 0 && <> · <span className="text-red-500 font-semibold">{summary.late} took {LATE_AFTER} min or more</span></>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5" role="tablist" aria-label="Kitchen view">
            {([['live', 'Live orders', 'ri-fire-line'], ['finished', 'Finished', 'ri-history-line']] as const).map(([key, label, icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-semibold cursor-pointer ${view === key ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-50'}`}
              >
                <i className={icon}></i>{label}
              </button>
            ))}
          </div>
          <button type="button" onClick={toggleSound} className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold cursor-pointer ${sound ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-500'}`}>
            <i className={sound ? 'ri-volume-up-line' : 'ri-volume-mute-line'}></i>{sound ? 'Sound on' : 'Sound off'}
          </button>
          <button type="button" onClick={fullScreen} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
            <i className="ri-fullscreen-line"></i>Full screen
          </button>
        </div>
      </div>

      {view === 'finished' ? (
        <KitchenHistory />
      ) : loading ? (
        <div className="flex justify-center py-20 text-slate-400"><i className="ri-loader-4-line animate-spin text-2xl"></i></div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          {COLUMNS.map((col) => {
            const list = open.filter((t) => t.status === col.status);
            return (
              <section key={col.status} className="min-w-0">
                <div className="flex items-center gap-2 mb-3">
                  <span className={`w-2.5 h-2.5 rounded-full ${col.tone}`}></span>
                  <h3 className="font-bold text-slate-700">{col.title}</h3>
                  <span className="text-xs font-bold text-slate-400 bg-slate-100 rounded-full px-2 py-0.5">{list.length}</span>
                </div>
                <div className="space-y-3">
                  {list.length === 0 && (
                    <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">{col.empty}</div>
                  )}
                  {list.map((t) => (
                    <TicketCard
                      key={t.ticketId}
                      ticket={t}
                      now={now}
                      busy={busy === t.ticketId}
                      readOnly={readOnly}
                      money={money}
                      onMove={(s) => { void move(t, s); }}
                      onCancel={() => { setCancelReason(''); setCancelTarget(t); }}
                      onToggleItem={(id, done) => { void toggleItem(id, done); }}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <h3 className="text-slate-800 font-bold text-base mb-1">Cancel order #{cancelTarget.orderNo}?</h3>
            <p className="text-slate-500 text-sm mb-4">It leaves the kitchen screen. The sale itself isn't changed: refund it from Sales History if the money goes back.</p>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={2}
              maxLength={200}
              autoFocus
              placeholder="Why? e.g. customer left, ran out of tilapia"
              className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-400 resize-none mb-4"
            />
            <div className="flex gap-3">
              <button type="button" onClick={() => setCancelTarget(null)} className="flex-1 rounded-lg border border-slate-200 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">Keep it</button>
              <button
                type="button"
                onClick={() => { const t = cancelTarget; setCancelTarget(null); void move(t, 'cancelled', cancelReason.trim()); }}
                className="flex-1 rounded-lg bg-red-600 hover:bg-red-700 py-2.5 text-sm font-bold text-white cursor-pointer"
              >
                Cancel order
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}

function TicketCard({
  ticket: t, now, busy, readOnly, money, onMove, onCancel, onToggleItem,
}: {
  ticket: KitchenTicket;
  now: number;
  busy: boolean;
  readOnly: boolean;
  money: (n: number) => string;
  onMove: (status: KitchenTicketStatus) => void;
  onCancel: () => void;
  onToggleItem: (itemId: string, done: boolean) => void;
}) {
  const waited = minutesBetween(t.createdAt, t.readyAt ? new Date(t.readyAt).getTime() : now);
  const readyFor = t.readyAt ? minutesBetween(t.readyAt, now) : 0;
  const tone = t.status === 'ready'
    ? 'border-emerald-200'
    : waited >= LATE_AFTER ? 'border-red-300 ring-2 ring-red-100' : waited >= SLOW_AFTER ? 'border-amber-300' : 'border-slate-200';
  const timeTone = t.status === 'ready' ? 'text-emerald-600' : waited >= LATE_AFTER ? 'text-red-600' : waited >= SLOW_AFTER ? 'text-amber-600' : 'text-slate-500';
  const kitchenItems = t.items.filter((i) => i.toKitchen);
  const counterItems = t.items.filter((i) => !i.toKitchen);
  const type = ORDER_TYPE_META[t.orderType];
  const walkIn = !t.customerName || /^walk-?in/i.test(t.customerName);

  return (
    <article className={`bg-white rounded-xl border ${tone} shadow-sm overflow-hidden`}>
      <header className="flex items-start justify-between gap-2 px-4 pt-3 pb-2 border-b border-slate-100">
        <div className="min-w-0">
          <p className="text-2xl font-black text-slate-800 leading-none">#{t.orderNo}</p>
          <p className="text-xs text-slate-500 mt-1 truncate">
            <i className={`${type.icon} mr-1`}></i>{type.label}{!walkIn && ` · ${t.customerName}`}
          </p>
        </div>
        <div className={`text-right text-sm font-bold ${timeTone}`}>
          <i className="ri-time-line mr-1"></i>
          {t.status === 'ready' ? `ready ${fmtMinutes(readyFor)}` : fmtMinutes(waited)}
        </div>
      </header>

      <ul className="px-4 py-3 space-y-2">
        {kitchenItems.map((item) => (
          <li key={item.itemId}>
            <button
              type="button"
              disabled={readOnly || t.status === 'ready'}
              onClick={() => onToggleItem(item.itemId, !item.done)}
              className="w-full flex items-start gap-2.5 text-left cursor-pointer disabled:cursor-default"
              title={item.done ? 'Tap to mark not done' : 'Tap when this item is done'}
            >
              <span className={`mt-0.5 w-5 h-5 flex-shrink-0 rounded-md border-2 flex items-center justify-center ${item.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300'}`}>
                {item.done && <i className="ri-check-line text-xs"></i>}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-base font-bold ${item.done ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                  {item.quantity} × {item.productName}
                </span>
                {item.note && <span className="block text-sm font-semibold text-amber-700">“{item.note}”</span>}
              </span>
              {item.lineAmount > 0 && <span className="flex-shrink-0 text-sm font-semibold text-slate-500 font-mono">{money(item.lineAmount)}</span>}
            </button>
          </li>
        ))}
      </ul>

      {counterItems.length > 0 && (
        <p className="mx-4 mb-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          <i className="ri-store-2-line mr-1"></i>From the counter: {counterItems.map((i) => `${i.quantity} × ${i.productName}${i.lineAmount > 0 ? ` (${money(i.lineAmount)})` : ''}`).join(', ')}
        </p>
      )}

      {t.orderTotal > 0 && (
        <p className="mx-4 mb-3 flex items-center justify-between border-t border-slate-100 pt-2 text-sm">
          <span className="font-semibold text-slate-500">{orderTotalLabel(t)}</span>
          <span className="font-bold text-slate-800 font-mono">{money(t.orderTotal)}</span>
        </p>
      )}

      {!readOnly && (
        <footer className="flex items-center gap-2 px-4 pb-3">
          {t.status === 'new' && (
            <>
              <button type="button" disabled={busy} onClick={() => onMove('preparing')} className="flex-1 rounded-lg bg-amber-500 hover:bg-amber-600 py-2.5 text-sm font-bold text-white disabled:opacity-60 cursor-pointer">Start</button>
              <button type="button" disabled={busy} onClick={() => onMove('ready')} className="flex-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 py-2.5 text-sm font-bold text-emerald-700 disabled:opacity-60 cursor-pointer">Ready</button>
            </>
          )}
          {t.status === 'preparing' && (
            <>
              <button type="button" disabled={busy} onClick={() => onMove('new')} className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-60 cursor-pointer" title="Back to New">
                <i className="ri-arrow-go-back-line"></i>
              </button>
              <button type="button" disabled={busy} onClick={() => onMove('ready')} className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 py-2.5 text-sm font-bold text-white disabled:opacity-60 cursor-pointer">Ready</button>
            </>
          )}
          {t.status === 'ready' && (
            <>
              <button type="button" disabled={busy} onClick={() => onMove('preparing')} className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-60 cursor-pointer" title="Back to Preparing">
                <i className="ri-arrow-go-back-line"></i>
              </button>
              {/* The counter marks it Collected once they have checked and handed it over. */}
              <p className="flex-1 rounded-lg bg-emerald-50 py-2.5 text-center text-sm font-semibold text-emerald-700">
                <i className="ri-store-2-line mr-1"></i>Waiting at the counter
              </p>
            </>
          )}
          <button type="button" disabled={busy} onClick={onCancel} className="rounded-lg px-2.5 py-2.5 text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-60 cursor-pointer" title="Cancel this order" aria-label={`Cancel order ${t.orderNo}`}>
            <i className="ri-close-circle-line text-lg"></i>
          </button>
        </footer>
      )}
    </article>
  );
}
