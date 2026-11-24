import type { BusinessRow } from '@/types';

/** New businesses per month for the last `months` months (single series: no legend box). */
export function SignupsChart({ businesses, months = 6 }: { businesses: BusinessRow[]; months?: number }) {
  const now = new Date();
  const buckets = Array.from({ length: months }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return { key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString('en-GB', { month: 'short' }), full: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), count: 0 };
  });
  for (const b of businesses) {
    const d = new Date(b.created_at);
    const bucket = buckets.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
    if (bucket) bucket.count += 1;
  }
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const niceMax = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
  const ticks = [niceMax, niceMax / 2, 0];
  const total = buckets.reduce((s, b) => s + b.count, 0);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">New businesses per month, last {months} months: {total} in total.</figcaption>
      <div className="flex h-44">
        {/* y-axis */}
        <div className="flex w-7 shrink-0 flex-col justify-between pb-6 text-right text-[11px] text-slate-500 tabular" aria-hidden="true">
          {ticks.map((t) => <span key={t} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">{t}</span>)}
        </div>
        <div className="relative ml-3 flex-1">
          <div className="pointer-events-none absolute inset-x-0 bottom-6 top-0 flex flex-col justify-between" aria-hidden="true">
            {ticks.map((t) => <div key={t} className={t === 0 ? 'h-px bg-slate-300' : 'h-px bg-slate-100'} />)}
          </div>
          <div className="relative flex h-full items-end gap-2" aria-hidden="true">
            {buckets.map((b) => (
              <div key={b.key} className="group relative flex h-full flex-1 flex-col items-center justify-end">
                <div className="flex w-full flex-1 items-end justify-center rounded-md group-hover:bg-slate-50">
                  <div
                    className="w-full max-w-[28px] rounded-t-[4px] bg-indigo-600 group-hover:bg-indigo-700"
                    style={{ height: `${(b.count / niceMax) * 100}%`, minHeight: b.count ? 3 : 0 }}
                  />
                </div>
                <span className="flex h-6 items-end text-[11px] font-medium text-slate-500">{b.label}</span>
                <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100">
                  <span className="font-semibold">{b.full}</span>
                  <span className="text-slate-300"> · {b.count} new {b.count === 1 ? 'business' : 'businesses'}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <thead><tr><th>Month</th><th>New businesses</th></tr></thead>
        <tbody>{buckets.map((b) => <tr key={b.key}><td>{b.full}</td><td>{b.count}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
