import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { useSettings } from '@/hooks/useSettings';
import { friendlyErrorMessage } from '@/lib/appErrors';

/**
 * Owners and managers: what each cashier entered for food sold by amount on a day, so a GH₵5
 * plate rung up for a GH₵10 order stands out. Lines below the item's lowest amount are flagged.
 */

type ReviewRow = {
  cashier: string;
  product_code: string;
  product_name: string;
  amount: number;
  times_sold: number;
  total: number;
  below_minimum: number;
};

type CashierGroup = { cashier: string; sales: number; total: number; flagged: number; rows: ReviewRow[] };

function ghanaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Accra' });
}

export default function AmountSalesReview() {
  const { activeBusinessId } = useBusiness();
  const { settings } = useSettings();
  const money = (value: number) => `${settings.currencySymbol}${Number(value).toFixed(2)}`;
  const [day, setDay] = useState(ghanaToday);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeBusinessId) return;
    setLoading(true);
    setError('');
    const { data, error: rpcError } = await api.rpc('amount_sales_review', { p_business: activeBusinessId, p_from: day, p_to: day });
    if (rpcError) {
      setError(friendlyErrorMessage(rpcError, 'The amounts could not be loaded. Check your connection and try again.'));
      setRows([]);
    } else {
      setRows(((data ?? []) as ReviewRow[]).map((row) => ({
        ...row,
        amount: Number(row.amount),
        times_sold: Number(row.times_sold),
        total: Number(row.total),
        below_minimum: Number(row.below_minimum),
      })));
    }
    setLoading(false);
  }, [activeBusinessId, day]);

  useEffect(() => { void load(); }, [load]);

  const byItem = useMemo(() => {
    const map = new Map<string, { name: string; sales: number; total: number }>();
    for (const row of rows) {
      const entry = map.get(row.product_code) ?? { name: row.product_name, sales: 0, total: 0 };
      entry.sales += row.times_sold;
      entry.total += row.total;
      map.set(row.product_code, entry);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [rows]);

  const byCashier = useMemo(() => {
    const map = new Map<string, CashierGroup>();
    for (const row of rows) {
      const group = map.get(row.cashier) ?? { cashier: row.cashier, sales: 0, total: 0, flagged: 0, rows: [] };
      group.sales += row.times_sold;
      group.total += row.total;
      group.flagged += row.below_minimum;
      group.rows.push(row);
      map.set(row.cashier, group);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [rows]);

  const grand = byItem.reduce((acc, item) => ({ sales: acc.sales + item.sales, total: acc.total + item.total }), { sales: 0, total: 0 });

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
        <div>
          <h2 className="text-slate-800 font-bold text-base">Food sold by amount</h2>
          <p className="text-xs text-slate-500">What each cashier entered at the till. Only managers and the owner see this.</p>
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

      {error ? (
        <p className="p-5 text-sm text-red-600">{error}</p>
      ) : loading ? (
        <p className="p-5 text-sm text-slate-400">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">No food was sold by amount on this day.</p>
      ) : (
        <div className="p-5 space-y-6">
          <div>
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wide mb-2">By item</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50">
                    <th className="px-4 py-2.5">Item</th>
                    <th className="px-4 py-2.5 text-right">Sales</th>
                    <th className="px-4 py-2.5 text-right">Money taken</th>
                  </tr>
                </thead>
                <tbody>
                  {byItem.map((item) => (
                    <tr key={item.name} className="border-t border-slate-100">
                      <td className="px-4 py-2.5 font-semibold text-slate-800">{item.name}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{item.sales}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{money(item.total)}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-slate-200 bg-slate-50 font-bold">
                    <td className="px-4 py-2.5 text-slate-700">Total</td>
                    <td className="px-4 py-2.5 text-right font-mono">{grand.sales}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{money(grand.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wide mb-2">By cashier</h3>
            <div className="space-y-3">
              {byCashier.map((group) => (
                <details key={group.cashier} className="border border-slate-200 rounded-lg" open={byCashier.length === 1 || group.flagged > 0}>
                  <summary className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 cursor-pointer">
                    <span className="font-semibold text-slate-800">{group.cashier}</span>
                    <span className="text-xs text-slate-500">
                      {group.sales} sale{group.sales !== 1 ? 's' : ''} · <span className="font-mono font-semibold text-slate-700">{money(group.total)}</span>
                      {group.flagged > 0 && (
                        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-600">
                          <i className="ri-error-warning-line"></i>{group.flagged} below the lowest amount
                        </span>
                      )}
                    </span>
                  </summary>
                  <div className="overflow-x-auto border-t border-slate-100">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50">
                          <th className="px-4 py-2">Item</th>
                          <th className="px-4 py-2 text-right">Amount</th>
                          <th className="px-4 py-2 text-right">Times</th>
                          <th className="px-4 py-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.rows.map((row) => (
                          <tr key={`${row.product_code}-${row.amount}`} className={`border-t border-slate-100 ${row.below_minimum > 0 ? 'bg-rose-50/60' : ''}`}>
                            <td className="px-4 py-2 text-slate-700">
                              {row.product_name}
                              {row.below_minimum > 0 && <span className="ml-2 text-xs font-semibold text-rose-600">Below lowest amount</span>}
                            </td>
                            <td className="px-4 py-2 text-right font-mono">{money(row.amount)}</td>
                            <td className="px-4 py-2 text-right font-mono">{row.times_sold}</td>
                            <td className="px-4 py-2 text-right font-mono">{money(row.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
