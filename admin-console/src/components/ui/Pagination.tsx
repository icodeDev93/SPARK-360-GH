import { cls } from '@/lib/format';

/** Page numbers to show: always first, last, current ±1, with gaps as '…'. */
function pageList(page: number, count: number): (number | '…')[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const set = new Set([1, count, page - 1, page, page + 1].filter((p) => p >= 1 && p <= count));
  const sorted = [...set].sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1] > 1) out.push('…');
    out.push(p);
  });
  return out;
}

export function Pagination({
  page,
  pageCount,
  from,
  to,
  total,
  noun,
  onPage,
  className,
}: {
  page: number;
  pageCount: number;
  from: number;
  to: number;
  total: number;
  noun: string;
  onPage: (page: number) => void;
  className?: string;
}) {
  return (
    <div className={cls('flex flex-col gap-3 px-5 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between', className)}>
      <p aria-live="polite">
        Showing <span className="tabular font-semibold text-slate-700">{from}–{to}</span> of{' '}
        <span className="tabular font-semibold text-slate-700">{total}</span> {noun}
      </p>
      {pageCount > 1 && (
        <nav className="flex items-center gap-1" aria-label={`${noun} pages`}>
          <button onClick={() => onPage(page - 1)} disabled={page === 1} aria-label="Previous page" className="btn-ghost h-8 px-2.5 text-xs disabled:opacity-40">
            <i className="ri-arrow-left-s-line text-base" aria-hidden="true" />
            <span className="hidden sm:inline">Previous</span>
          </button>
          {pageList(page, pageCount).map((p, i) =>
            p === '…' ? (
              <span key={`gap-${i}`} className="px-1 text-slate-400" aria-hidden="true">…</span>
            ) : (
              <button
                key={p}
                onClick={() => onPage(p)}
                aria-current={p === page ? 'page' : undefined}
                aria-label={`Page ${p}`}
                className={cls(
                  'tabular h-8 min-w-8 rounded-lg px-2 text-xs font-semibold',
                  p === page ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                )}
              >
                {p}
              </button>
            ),
          )}
          <button onClick={() => onPage(page + 1)} disabled={page === pageCount} aria-label="Next page" className="btn-ghost h-8 px-2.5 text-xs disabled:opacity-40">
            <span className="hidden sm:inline">Next</span>
            <i className="ri-arrow-right-s-line text-base" aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
