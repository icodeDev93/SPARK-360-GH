import type { BusinessStatus } from '@/types';
import { statusConfig, statusOrder } from '@/lib/status';
import { cls } from '@/lib/format';

/** Share of businesses per status. Order and colours are validated; every status is labelled. */
export function StatusBar({ counts, onSelect }: { counts: Record<BusinessStatus, number>; onSelect?: (status: BusinessStatus) => void }) {
  const total = statusOrder.reduce((s, k) => s + counts[k], 0);
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);

  return (
    <div>
      <div
        className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-slate-100"
        role="img"
        aria-label={statusOrder.map((s) => `${statusConfig[s].label} ${counts[s]}`).join(', ')}
      >
        {statusOrder.map((s) =>
          counts[s] > 0 ? (
            <div key={s} className={cls('h-full first:rounded-l-full last:rounded-r-full', statusConfig[s].dot)} style={{ width: `${(counts[s] / total) * 100}%` }} title={`${statusConfig[s].label}: ${counts[s]}`} />
          ) : null,
        )}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {statusOrder.map((s) => (
          <li key={s}>
            <button
              onClick={() => onSelect?.(s)}
              disabled={!onSelect}
              className="flex w-full items-start gap-2.5 rounded-lg p-2 text-left hover:bg-slate-50 disabled:hover:bg-transparent"
            >
              <span className={cls('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm', statusConfig[s].dot)} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-slate-600">{statusConfig[s].label}</span>
                <span className="tabular block text-[15px] font-semibold text-slate-900">
                  {counts[s]} <span className="text-xs font-medium text-slate-500">{pct(counts[s])}%</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {total > 0 && (
        <p className="mt-4 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-[13px] text-slate-600">
          <i className="ri-store-2-line mt-px text-slate-400" aria-hidden="true" />
          <span>
            <span className="tabular font-semibold text-slate-900">{counts.active} of {total}</span> businesses can trade right now
            {counts.pending > 0 && <>; <span className="tabular font-semibold text-slate-900">{counts.pending}</span> waiting on you</>}.
          </span>
        </p>
      )}
    </div>
  );
}
