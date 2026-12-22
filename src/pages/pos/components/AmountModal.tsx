import { useEffect, useRef, useState } from 'react';
import type { InventoryItem } from '@/types/erp';
import { amountProblem, quickAmountsFor } from '../pricing';

interface AmountModalProps {
  item: InventoryItem;
  currency: string;
  onAdd: (amount: number) => void;
  onClose: () => void;
}

/** Food sold by amount: the cashier enters what the customer wants to spend, e.g. waakye of 10. */
export default function AmountModal({ item, currency, onAdd, onClose }: AmountModalProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const quick = quickAmountsFor(item);
  const min = item.minAmount ?? 0;
  const typed = Number(value);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const add = (amount: number) => {
    const problem = amountProblem(item, amount, currency);
    if (problem) { setError(problem); return; }
    onAdd(amount);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="amount-title"
        className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
        >
          <i className="ri-close-line text-xl"></i>
        </button>
        <h3 id="amount-title" className="text-slate-800 font-bold text-base pr-8">{item.productName}</h3>
        <p className="text-slate-500 text-sm mt-0.5">How much does the customer want? From {currency}{min.toFixed(2)}.</p>

        {quick.length > 0 && (
          <div className="grid grid-cols-4 gap-2 mt-4">
            {quick.map((amount) => (
              <button
                key={amount}
                type="button"
                onClick={() => add(amount)}
                className="py-3 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-bold font-mono hover:bg-indigo-100 cursor-pointer"
              >
                {currency}{Number.isInteger(amount) ? amount : amount.toFixed(2)}
              </button>
            ))}
          </div>
        )}

        <form
          className="mt-4"
          onSubmit={(event) => { event.preventDefault(); add(typed); }}
        >
          <label htmlFor="amount-other" className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            {quick.length ? 'Other amount' : 'Amount'} ({currency})
          </label>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              id="amount-other"
              type="number"
              inputMode="decimal"
              min={min}
              step={0.5}
              value={value}
              onChange={(event) => { setValue(event.target.value); setError(''); }}
              placeholder={`e.g. ${Math.max(min, 10)}`}
              className="flex-1 min-w-0 border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 font-mono"
            />
            <button
              type="submit"
              disabled={!value}
              className="px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-bold cursor-pointer whitespace-nowrap"
            >
              Add{typed > 0 ? ` ${currency}${typed.toFixed(2)}` : ''}
            </button>
          </div>
          {error && <p className="mt-2 text-sm text-red-600" role="alert">{error}</p>}
        </form>
      </div>
    </div>
  );
}
