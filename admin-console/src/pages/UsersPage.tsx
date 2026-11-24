import { useMemo, useState } from 'react';
import type { ProfileRow } from '@/types';
import { cls, formatDate, initials } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { usePagination } from '@/lib/usePagination';

export function UsersPage({
  owners,
  businessCountByOwner,
  staffCountByOwner,
}: {
  owners: ProfileRow[];
  businessCountByOwner: Map<string, number>;
  staffCountByOwner: Map<string, number>;
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return owners;
    return owners.filter((o) => [o.name, o.email, o.phone ?? '', o.address ?? ''].some((v) => v.toLowerCase().includes(q)));
  }, [owners, query]);
  const pager = usePagination(filtered, query);

  return (
    <div className="space-y-4">
      <div className="relative w-full lg:max-w-sm">
        <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email, phone or address" aria-label="Search owners" className="input pl-9" />
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon="ri-user-search-line" title={owners.length ? 'No owners match' : 'No owners yet'} text={owners.length ? 'Try a different search.' : 'Owners appear here when they register.'} />
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="table-head border-b border-slate-100 bg-slate-50">
                <tr><th>Owner</th><th>Phone</th><th>Status</th><th className="!text-right">Businesses</th><th className="!text-right">Staff</th><th className="!text-right">Joined</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pager.pageItems.map((owner) => {
                  const active = owner.status === 'Active';
                  return (
                    <tr key={owner.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white ring-2 ring-white shadow-xs">{initials(owner.name)}</div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-900">{owner.name}</p>
                            <p className="max-w-[18rem] truncate text-xs text-slate-500">{owner.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="tabular whitespace-nowrap px-5 py-3.5 text-sm text-slate-600">{owner.phone || '—'}</td>
                      <td className="px-5 py-3.5">
                        <span className={cls('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', active ? 'bg-emerald-50 text-emerald-800 ring-emerald-600/20' : 'bg-slate-100 text-slate-700 ring-slate-500/20')}>
                          <i className={cls(active ? 'ri-checkbox-circle-fill' : 'ri-pause-circle-fill', 'text-[13px]')} aria-hidden="true" />
                          {owner.status}
                        </span>
                      </td>
                      <td className="tabular px-5 py-3.5 text-right text-sm font-semibold text-slate-900">{businessCountByOwner.get(owner.id) ?? 0}</td>
                      <td className="tabular px-5 py-3.5 text-right text-sm text-slate-600">{staffCountByOwner.get(owner.id) ?? 0}</td>
                      <td className="tabular whitespace-nowrap px-5 py-3.5 text-right text-sm text-slate-600">{formatDate(owner.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            className="border-t border-slate-100"
            page={pager.page}
            pageCount={pager.pageCount}
            from={pager.from}
            to={pager.to}
            total={pager.total}
            noun={query.trim() ? `matching owners (${owners.length} in total)` : 'owners'}
            onPage={pager.setPage}
          />
        </div>
      )}
    </div>
  );
}
