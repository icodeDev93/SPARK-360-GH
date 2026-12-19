import { useState } from 'react';
import type { BusinessRow, BusinessStatus, BusinessType, ProfileRow } from '@/types';
import { businessTypeLabel } from '@/lib/businessType';
import { statusOrder, type StatusAction, type StatusFilter } from '@/lib/status';
import { cls, formatDate, titleCase } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { BusinessActions } from '@/components/business/BusinessActions';
import { BusinessLogo } from '@/components/business/BusinessCard';
import { Pagination } from '@/components/ui/Pagination';
import { usePagination } from '@/lib/usePagination';

export function BusinessesPage({
  businesses,
  totalCount,
  statusCounts,
  profileById,
  actionId,
  search,
  statusFilter,
  onSearch,
  onStatusFilter,
  onAction,
  onChangeType,
}: {
  businesses: BusinessRow[];
  totalCount: number;
  statusCounts: Record<BusinessStatus, number>;
  profileById: Map<string, ProfileRow>;
  actionId: string;
  search: string;
  statusFilter: StatusFilter;
  onSearch: (value: string) => void;
  onStatusFilter: (value: StatusFilter) => void;
  onAction: (business: BusinessRow, action: StatusAction) => void;
  onChangeType: (business: BusinessRow) => void;
}) {
  const [typeFilter, setTypeFilter] = useState<'all' | BusinessType>('all');
  const shown = typeFilter === 'all'
    ? businesses
    : businesses.filter((business) => (business.business_type === 'restaurant' ? 'restaurant' : 'general') === typeFilter);
  const pager = usePagination(shown, `${search}|${statusFilter}|${typeFilter}`);
  const filtered = search.trim() !== '' || statusFilter !== 'all' || typeFilter !== 'all';

  const filters: { key: StatusFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: totalCount },
    ...statusOrder.map((s) => ({ key: s as StatusFilter, label: titleCase(s), count: statusCounts[s] })),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="Search name, owner, email or address"
            aria-label="Search businesses"
            className="input pl-9"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value as 'all' | BusinessType)}
          aria-label="Filter by type of business"
          className="input w-full lg:w-56"
        >
          <option value="all">All types</option>
          <option value="restaurant">Restaurant / Food</option>
          <option value="general">Shop / General business</option>
        </select>
        <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-200/60 p-1" role="tablist" aria-label="Filter by status">
          {filters.map((f) => {
            const active = statusFilter === f.key;
            return (
              <button
                key={f.key}
                role="tab"
                aria-selected={active}
                onClick={() => onStatusFilter(f.key)}
                className={cls(
                  'flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-semibold',
                  active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900',
                )}
              >
                {f.label}
                <span className={cls('tabular rounded px-1.5 text-[11px] font-bold', active ? 'bg-indigo-50 text-indigo-700' : 'bg-white/70 text-slate-500')}>{f.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState icon="ri-search-eye-line" title="No businesses match" text="Try a different search or status filter.">
          {(search || statusFilter !== 'all' || typeFilter !== 'all') && (
            <button onClick={() => { onSearch(''); onStatusFilter('all'); setTypeFilter('all'); }} className="btn-secondary">Clear filters</button>
          )}
        </EmptyState>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="table-head border-b border-slate-100 bg-slate-50">
                <tr><th>Business</th><th>Owner</th><th>Type</th><th>Status</th><th>Signed up</th><th className="!text-right">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pager.pageItems.map((business) => {
                  const owner = profileById.get(business.owner_id);
                  return (
                    <tr key={business.id} className="align-middle hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <BusinessLogo business={business} />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-900">{business.business_name}</p>
                            <p className="max-w-[18rem] truncate text-xs text-slate-500">{business.address || 'No address'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-sm font-medium text-slate-800">{owner?.name ?? 'Unknown owner'}</p>
                        <p className="max-w-[16rem] truncate text-xs text-slate-500">{owner?.email ?? business.email ?? business.owner_id}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="whitespace-nowrap text-sm text-slate-700">{businessTypeLabel(business.business_type)}</p>
                        <button type="button" onClick={() => onChangeType(business)} className="text-xs font-semibold text-indigo-600 hover:underline">Change</button>
                      </td>
                      <td className="px-5 py-3.5"><StatusBadge status={business.status} /></td>
                      <td className="tabular whitespace-nowrap px-5 py-3.5 text-sm text-slate-600">{formatDate(business.created_at)}</td>
                      <td className="px-5 py-3.5">
                        <div className="flex justify-end"><BusinessActions business={business} actionId={actionId} onAction={onAction} variant="menu" /></div>
                      </td>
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
            noun={filtered ? `matching businesses (${totalCount} in total)` : 'businesses'}
            onPage={pager.setPage}
          />
        </div>
      )}
    </div>
  );
}
