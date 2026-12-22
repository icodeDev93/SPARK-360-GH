import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useAuth } from '@/hooks/useAuth';
import type { InventoryItem } from '@/types/erp';
import AmountSalesReview from './AmountSalesReview';

/**
 * Restaurants only: record food cooked in batches ("Cooked today") and food thrown away ("Waste"),
 * and see, per day, how much was cooked, sold and wasted. Only "Food cooked in batches" items are
 * listed: drinks are bought in, and made-to-order dishes have no stock.
 */

type SummaryRow = {
  product_code: string;
  product_name: string;
  cooked: number;
  sold: number;
  wasted: number;
  left_now: number;
};

/** Today's date in Ghana (UTC, no daylight saving), as YYYY-MM-DD. */
function ghanaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' });
}

function friendlyError(error: unknown): string {
  const message = (error as { message?: string } | null)?.message ?? '';
  return message || 'That could not be saved. Check your connection and try again.';
}

export default function FoodPanel({ items }: { items: InventoryItem[] }) {
  const { activeBusinessId } = useBusiness();
  const { showFeedback } = useFeedbackModal();
  const { currentUser } = useAuth();
  // Managers and the owner record cooked food and waste; cashiers can see the summary.
  const canRecord = currentUser?.role === 'owner' || currentUser?.role === 'manager';
  const batchItems = useMemo(
    () => items.filter((item) => item.itemKind === 'batch').sort((a, b) => a.productName.localeCompare(b.productName)),
    [items],
  );

  const hasAmountItems = items.some((item) => item.itemKind === 'amount');
  const [itemCode, setItemCode] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'cooked' | 'waste'>('cooked');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [day, setDay] = useState(ghanaToday);
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [summaryError, setSummaryError] = useState('');
  const isToday = day === ghanaToday();

  const selected = batchItems.find((item) => item.itemId === itemCode) ?? null;

  const loadSummary = useCallback(async () => {
    if (!activeBusinessId) return;
    setLoadingSummary(true);
    setSummaryError('');
    const { data, error: rpcError } = await api.rpc('food_daily_summary', { p_business: activeBusinessId, p_day: day });
    if (rpcError) {
      setSummaryError(friendlyError(rpcError));
      setRows([]);
    } else {
      setRows((data ?? []) as SummaryRow[]);
    }
    setLoadingSummary(false);
  }, [activeBusinessId, day]);

  useEffect(() => { void loadSummary(); }, [loadSummary]);

  const submit = async () => {
    if (saving || !activeBusinessId) return;
    const qty = Math.floor(Number(quantity));
    if (!selected) { setError('Choose a food item.'); return; }
    if (!Number.isFinite(qty) || qty < 1) { setError('Enter how many portions.'); return; }
    if (mode === 'waste' && qty > selected.currentStock) {
      setError(`Only ${selected.currentStock} of ${selected.productName} left.`);
      return;
    }
    setSaving(true);
    setError('');
    const { error: rpcError } = await api.rpc('record_food_stock', {
      p_business: activeBusinessId,
      p_product_code: selected.itemId,
      p_kind: mode,
      p_quantity: qty,
      p_reason: mode === 'waste' ? reason.trim() || null : null,
    });
    setSaving(false);
    if (rpcError) { setError(friendlyError(rpcError)); return; }
    window.dispatchEvent(new CustomEvent('bizzyapp:inventory-refresh', { detail: { businessId: activeBusinessId } }));
    showFeedback({
      title: mode === 'cooked' ? 'Cooked food recorded' : 'Waste recorded',
      message: mode === 'cooked'
        ? `${qty} x ${selected.productName} added to stock.`
        : `${qty} x ${selected.productName} recorded as waste and taken out of stock.`,
      buttonLabel: 'Continue',
    });
    setQuantity('');
    setReason('');
    if (isToday) void loadSummary();
    else setDay(ghanaToday());
  };

  const totals = rows.reduce(
    (acc, row) => ({ cooked: acc.cooked + row.cooked, sold: acc.sold + row.sold, wasted: acc.wasted + row.wasted }),
    { cooked: 0, sold: 0, wasted: 0 },
  );

  return (
    <div className="space-y-6">
    <div className={canRecord ? 'grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]' : 'grid gap-4'}>
      {!canRecord && (
        <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
          <i className="ri-information-line mr-1 text-slate-400"></i>
          Cooked food and waste are recorded by a manager or the owner.
        </p>
      )}
      {/* Record */}
      {canRecord && (
      <div className="bg-white border border-slate-200 rounded-xl p-5 h-fit">
        <h2 className="text-slate-800 font-bold text-base">Record cooked food</h2>
        <p className="text-xs text-slate-500 mt-1">
          For food you cook in batches, such as a pot of jollof or a tray of pies. Record what you cooked, and at the end of the
          day record anything thrown away. Leftovers you keep for tomorrow stay in stock.
        </p>

        <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1 mt-4" role="tablist">
          {(['cooked', 'waste'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => { setMode(m); setError(''); }}
              className={`flex-1 py-2 rounded-md text-sm font-semibold cursor-pointer ${mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
            >
              {m === 'cooked' ? 'Cooked today' : 'Leftover / waste'}
            </button>
          ))}
        </div>

        {batchItems.length === 0 ? (
          <p className="text-sm text-slate-500 mt-4">
            Add your batch-cooked food under Items first: choose “Food cooked in batches” when adding it.
          </p>
        ) : (
          <>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5 mt-4" htmlFor="food-item">Food item</label>
            <select
              id="food-item"
              value={itemCode}
              onChange={(e) => { setItemCode(e.target.value); setError(''); }}
              className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 bg-white"
            >
              <option value="">Choose…</option>
              {batchItems.map((item) => (
                <option key={item.itemId} value={item.itemId}>{item.productName} ({item.currentStock} in stock)</option>
              ))}
            </select>

            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5 mt-4" htmlFor="food-qty">
              {mode === 'cooked' ? 'Portions cooked' : 'Portions thrown away'}
            </label>
            <input
              id="food-qty"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={quantity}
              onChange={(e) => { setQuantity(e.target.value); setError(''); }}
              className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 font-mono"
              placeholder="e.g. 40"
            />

            {mode === 'waste' && (
              <>
                <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5 mt-4" htmlFor="food-reason">Reason (optional)</label>
                <input
                  id="food-reason"
                  value={reason}
                  maxLength={300}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400"
                  placeholder="e.g. Spoilt, end of day"
                />
              </>
            )}

            {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}

            <button
              type="button"
              onClick={submit}
              disabled={saving}
              className={`mt-4 w-full py-2.5 rounded-lg text-sm font-bold text-white cursor-pointer disabled:opacity-60 ${mode === 'cooked' ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-rose-600 hover:bg-rose-700'}`}
            >
              {saving ? 'Saving…' : mode === 'cooked' ? 'Add to stock' : 'Take out as waste'}
            </button>
          </>
        )}
      </div>

      )}

      {/* Daily summary */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-slate-800 font-bold text-base">Daily food summary</h2>
            <p className="text-xs text-slate-500">Cooked, sold and wasted per item for the day.</p>
          </div>
          <input
            type="date"
            value={day}
            max={ghanaToday()}
            onChange={(e) => setDay(e.target.value || ghanaToday())}
            aria-label="Day"
            className="border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 outline-none focus:border-indigo-400"
          />
        </div>
        {summaryError ? (
          <p className="p-5 text-sm text-red-600">{summaryError}</p>
        ) : loadingSummary ? (
          <p className="p-5 text-sm text-slate-400">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">Nothing was recorded as cooked or wasted on this day.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50">
                  <th className="px-5 py-3">Item</th>
                  <th className="px-4 py-3 text-right">Cooked</th>
                  <th className="px-4 py-3 text-right">Sold</th>
                  <th className="px-4 py-3 text-right">Wasted</th>
                  {isToday && <th className="px-4 py-3 text-right">Left now</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.product_code} className="border-t border-slate-100">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-slate-800">{row.product_name}</p>
                      <p className="text-xs text-slate-400 font-mono">{row.product_code}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{row.cooked}</td>
                    <td className="px-4 py-3 text-right font-mono">{row.sold}</td>
                    <td className={`px-4 py-3 text-right font-mono ${row.wasted > 0 ? 'text-rose-600' : ''}`}>{row.wasted}</td>
                    {isToday && <td className="px-4 py-3 text-right font-mono font-bold">{row.left_now}</td>}
                  </tr>
                ))}
                <tr className="border-t border-slate-200 bg-slate-50 font-bold">
                  <td className="px-5 py-3 text-slate-700">Total</td>
                  <td className="px-4 py-3 text-right font-mono">{totals.cooked}</td>
                  <td className="px-4 py-3 text-right font-mono">{totals.sold}</td>
                  <td className="px-4 py-3 text-right font-mono">{totals.wasted}</td>
                  {isToday && <td className="px-4 py-3"></td>}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
    {canRecord && hasAmountItems && <AmountSalesReview />}
    </div>
  );
}
