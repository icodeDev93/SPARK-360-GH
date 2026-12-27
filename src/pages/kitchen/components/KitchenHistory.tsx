import { useMemo, useState } from 'react';
import { useSettings } from '@/hooks/useSettings';
import { ORDER_TYPE_META, kitchenToday, onKitchenDay, orderTotalLabel, useKitchenHistory } from '@/hooks/useKitchenTickets';
import type { KitchenTicket } from '@/types/erp';

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Africa/Accra', hour: '2-digit', minute: '2-digit' });
const dateOf = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Africa/Accra', day: 'numeric', month: 'short' });
const minutesBetween = (from: string, to: string) =>
  Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 60000));
const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
const shiftDay = (day: string, by: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

/**
 * The kitchen screen's "Finished" tab: collected and cancelled orders for one day, newest first, with
 * who did each step. Read-only: Collected (and undoing it) belongs to the counter.
 */
export default function KitchenHistory() {
  const today = kitchenToday();
  const [day, setDay] = useState(today);
  const { tickets, loading, failed, refresh } = useKitchenHistory(day);
  const { settings } = useSettings();
  const money = (n: number) => `${settings.currencySymbol}${n.toFixed(2)}`;
  const summary = useMemo(() => {
    const collected = tickets.filter((t) => t.status === 'collected');
    const timed = collected.filter((t) => t.readyAt).map((t) => minutesBetween(t.createdAt, t.readyAt!));
    return {
      sales: collected.reduce((sum, t) => sum + t.orderTotal, 0),
      collected: collected.length,
      cancelled: tickets.length - collected.length,
      avg: timed.length ? Math.round(timed.reduce((a, b) => a + b, 0) / timed.length) : null,
    };
  }, [tickets]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setDay(shiftDay(day, -1))} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-slate-500 hover:bg-slate-50 cursor-pointer" aria-label="Previous day">
            <i className="ri-arrow-left-s-line"></i>
          </button>
          <input
            type="date"
            value={day}
            max={today}
            onChange={(e) => { if (e.target.value) setDay(e.target.value > today ? today : e.target.value); }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-indigo-400"
            aria-label="Day"
          />
          <button type="button" disabled={day >= today} onClick={() => setDay(shiftDay(day, 1))} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-slate-500 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-default" aria-label="Next day">
            <i className="ri-arrow-right-s-line"></i>
          </button>
          {day !== today && (
            <button type="button" onClick={() => setDay(today)} className="text-sm font-semibold text-indigo-600 hover:underline cursor-pointer">Today</button>
          )}
        </div>
        {!loading && tickets.length > 0 && (
          <p className="text-sm text-slate-500">
            {summary.collected} collected
            {summary.sales > 0 && <> · {money(summary.sales)}</>}
            {summary.cancelled > 0 && <> · {summary.cancelled} cancelled</>}
            {summary.avg !== null && <> · {fmtMinutes(summary.avg)} on average to get ready</>}
          </p>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-20 text-slate-400"><i className="ri-loader-4-line animate-spin text-2xl"></i></div>
      ) : failed ? (
        <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500">
          The finished orders could not be loaded.{' '}
          <button type="button" onClick={() => { void refresh(); }} className="font-semibold text-indigo-600 hover:underline cursor-pointer">Try again</button>
        </div>
      ) : tickets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-400">
          No finished orders {day === today ? 'yet today' : 'on this day'}.
        </div>
      ) : (
        <ul className="space-y-3">
          {tickets.map((t) => (
            <HistoryRow
              key={t.ticketId}
              ticket={t}
              day={day}
              money={money}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoryRow({ ticket: t, day, money }: { ticket: KitchenTicket; day: string; money: (n: number) => string }) {
  const type = ORDER_TYPE_META[t.orderType];
  const cancelled = t.status === 'cancelled';
  const walkIn = !t.customerName || /^walk-?in/i.test(t.customerName);
  const steps: { label: string; at: string | null; by: string }[] = [
    { label: 'Placed', at: t.createdAt, by: t.cashierName },
    { label: 'Started', at: t.startedAt, by: t.startedBy },
    { label: 'Ready', at: t.readyAt, by: t.readyBy },
    cancelled
      ? { label: 'Cancelled', at: t.cancelledAt, by: t.cancelledBy }
      : { label: 'Collected', at: t.collectedAt, by: t.collectedBy },
  ];
  const readyIn = t.readyAt ? minutesBetween(t.createdAt, t.readyAt) : null;

  return (
    <li className={`bg-white rounded-xl border ${cancelled ? 'border-red-100' : 'border-slate-200'} shadow-sm px-4 py-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-black text-slate-800">#{t.orderNo}</span>
            <span className={`text-[11px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 ${cancelled ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>
              {cancelled ? 'Cancelled' : 'Collected'}
            </span>
            <span className="text-xs text-slate-500">
              <i className={`${type.icon} mr-1`}></i>{type.label}{!walkIn && ` · ${t.customerName}`}
            </span>
            <span className="text-xs text-slate-400">{t.receiptNo || t.invoiceNo}</span>
          </div>
          <p className="text-sm text-slate-700 mt-1.5">
            {t.items.map((i, idx) => (
              <span key={i.itemId}>
                {idx > 0 && ', '}
                {i.quantity} × {i.productName}
                {!i.toKitchen && <span className="text-slate-400"> (counter)</span>}
                {i.lineAmount > 0 && <span className="text-slate-400 font-mono"> {money(i.lineAmount)}</span>}
                {i.note && <span className="text-amber-700"> “{i.note}”</span>}
              </span>
            ))}
          </p>
          {cancelled && t.cancelReason && (
            <p className="text-xs text-red-600 mt-1">Reason: {t.cancelReason}</p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {t.orderTotal > 0 && (
            <span title={orderTotalLabel(t)} className={`text-sm font-bold font-mono whitespace-nowrap ${cancelled ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{money(t.orderTotal)}</span>
          )}
          {readyIn !== null && (
            <span className="text-xs font-semibold text-slate-500 whitespace-nowrap"><i className="ri-time-line mr-1"></i>Ready in {fmtMinutes(readyIn)}</span>
          )}
        </div>
      </div>
      <ol className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        {steps.filter((s) => s.at).map((s) => (
          <li key={s.label}>
            <span className="font-semibold text-slate-600">{s.label}</span> {timeOf(s.at!)}{!onKitchenDay(s.at, day) && ` (${dateOf(s.at!)})`}{s.by && <> · {s.by}</>}
          </li>
        ))}
      </ol>
    </li>
  );
}
