import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { BusinessRow, BusinessType } from '@/types';
import { BUSINESS_TYPE_OPTIONS, businessTypeLabel } from '@/lib/businessType';
import { cls } from '@/lib/format';

/**
 * Change a business's type. Owners can't once the business is approved, so it comes to us.
 * A reason is required after approval and goes into the business's Activity Log. Switching a
 * restaurant to a shop makes its made-to-order dishes stock-counted again, so we list them first.
 */
export function BusinessTypeDialog({
  business,
  onClose,
  onChanged,
}: {
  business: BusinessRow;
  onClose: () => void;
  onChanged: (business: BusinessRow, type: BusinessType, convertedItems: number) => void;
}) {
  const current: BusinessType = business.business_type === 'restaurant' ? 'restaurant' : 'general';
  const [type, setType] = useState<BusinessType>(current === 'restaurant' ? 'general' : 'restaurant');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [madeToOrder, setMadeToOrder] = useState<{ product_code: string; product_name: string }[] | null>(null);
  const needsReason = business.status !== 'pending';
  const losesMadeToOrder = current === 'restaurant' && type === 'general';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  useEffect(() => {
    if (current !== 'restaurant') return;
    let cancelled = false;
    void api.rpc('admin_made_to_order_items', { p_business: business.id }).then(({ data, error: rpcError }) => {
      if (cancelled) return;
      if (rpcError) setError(rpcError.message);
      else setMadeToOrder((data ?? []) as { product_code: string; product_name: string }[]);
    });
    return () => { cancelled = true; };
  }, [business.id, current]);

  const save = async () => {
    if (busy) return;
    if (type === current) { onClose(); return; }
    if (needsReason && reason.trim().length < 5) { setError('Give a reason for the change (at least 5 characters).'); return; }
    setBusy(true);
    setError('');
    const { data, error: rpcError } = await api.rpc('admin_set_business_type', {
      p_business: business.id,
      p_type: type,
      p_reason: reason.trim(),
    });
    setBusy(false);
    if (rpcError) { setError(rpcError.message); return; }
    const converted = Number((data as { converted_items?: number } | null)?.converted_items ?? 0);
    onChanged(business, type, converted);
  };

  return (
    <div
      className="animate-overlay-in fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="type-title" className="animate-panel-in w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <h2 id="type-title" className="text-[17px] font-bold text-slate-900">Change business type</h2>
        <p className="mt-1 text-sm text-slate-600">
          {business.business_name} is now <span className="font-semibold">{businessTypeLabel(current)}</span>.
        </p>

        <div role="radiogroup" aria-label="Business type" className="mt-4 grid gap-2">
          {BUSINESS_TYPE_OPTIONS.map((option) => {
            const selected = type === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => { setType(option.value); setError(''); }}
                className={cls(
                  'flex items-start gap-3 rounded-lg border px-4 py-2.5 text-left',
                  selected ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:border-slate-300',
                )}
              >
                <i className={cls(option.value === 'restaurant' ? 'ri-restaurant-2-line' : 'ri-store-2-line', 'mt-0.5 text-lg', selected ? 'text-indigo-600' : 'text-slate-400')} aria-hidden="true" />
                <span>
                  <span className="block text-sm font-semibold text-slate-900">
                    {option.label}{option.value === current ? ' (current)' : ''}
                  </span>
                  <span className="block text-xs text-slate-500">{option.examples}</span>
                </span>
              </button>
            );
          })}
        </div>

        {losesMadeToOrder && madeToOrder && madeToOrder.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-semibold">
              {madeToOrder.length} made-to-order item{madeToOrder.length === 1 ? '' : 's'} will be counted as stock again
            </p>
            <p className="mt-0.5 text-xs">Their stock will start from what is recorded now (often 0), so they may show as out of stock at the till until the owner updates them.</p>
            <ul className="mt-2 max-h-28 list-disc overflow-y-auto pl-5 text-xs">
              {madeToOrder.map((item) => <li key={item.product_code}>{item.product_name} ({item.product_code})</li>)}
            </ul>
          </div>
        )}

        <label htmlFor="type-reason" className="mt-4 block text-sm font-semibold text-slate-700">
          Reason{needsReason ? '' : ' (optional)'}
        </label>
        <textarea
          id="type-reason"
          value={reason}
          maxLength={500}
          onChange={(event) => { setReason(event.target.value); setError(''); }}
          placeholder="e.g. Owner asked by support ticket #12: the shop now sells food"
          className="input mt-1.5 min-h-[72px] resize-none py-2"
        />
        <p className="mt-1 text-xs text-slate-500">Saved in the business’s Activity Log.</p>

        {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} disabled={busy || type === current} className="btn-primary">
            {busy && <i className="ri-loader-4-line animate-spin" aria-hidden="true" />}
            Change type
          </button>
        </div>
      </div>
    </div>
  );
}
