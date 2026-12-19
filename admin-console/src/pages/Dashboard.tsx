import type { BusinessRow, BusinessStatus, BusinessUserRow, ProfileRow } from '@/types';
import type { StatusAction, StatusFilter } from '@/lib/status';
import { formatDate, timeAgo } from '@/lib/format';
import { MetricCard } from '@/components/ui/MetricCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SignupsChart } from '@/components/charts/SignupsChart';
import { StatusBar } from '@/components/charts/StatusBar';
import { BusinessActions } from '@/components/business/BusinessActions';
import { BusinessLogo } from '@/components/business/BusinessCard';

export function Dashboard({
  businesses,
  profiles,
  memberships,
  statusCounts,
  profileById,
  actionId,
  onAction,
  onOpenApprovals,
  onOpenBusinesses,
  onOpenOwners,
}: {
  businesses: BusinessRow[];
  profiles: ProfileRow[];
  memberships: BusinessUserRow[];
  statusCounts: Record<BusinessStatus, number>;
  profileById: Map<string, ProfileRow>;
  actionId: string;
  onAction: (business: BusinessRow, action: StatusAction) => void;
  onOpenApprovals: () => void;
  onOpenBusinesses: (filter: StatusFilter) => void;
  onOpenOwners: () => void;
}) {
  const owners = profiles.filter((p) => p.role === 'owner').length;
  const staff = profiles.filter((p) => p.role !== 'owner').length;
  const pending = businesses
    .filter((b) => b.status === 'pending')
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()); // oldest first
  const recent = [...businesses].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Needs attention */}
      {pending.length > 0 ? (
        <section className="card overflow-hidden border-amber-200">
          <div className="flex flex-col gap-3 border-b border-amber-100 bg-amber-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-700 ring-1 ring-amber-200">
                <i className="ri-time-line text-lg" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[15px] font-bold text-slate-900">
                  {pending.length} business{pending.length === 1 ? '' : 'es'} waiting for approval
                </h2>
                <p className="text-xs text-slate-600">Owners can't start trading until you decide. Oldest requests first.</p>
              </div>
            </div>
            <button onClick={onOpenApprovals} className="btn-secondary self-start sm:self-auto">
              Review all <i className="ri-arrow-right-line" aria-hidden="true" />
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {pending.slice(0, 3).map((b) => {
              const owner = profileById.get(b.owner_id);
              return (
                <li key={b.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <BusinessLogo business={b} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{b.business_name}</p>
                      <p className="truncate text-xs text-slate-500">{owner?.name ?? 'Unknown owner'} · requested {timeAgo(b.created_at)}</p>
                    </div>
                  </div>
                  <BusinessActions business={b} actionId={actionId} onAction={onAction} variant="menu" />
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <section className="card flex items-center gap-3 px-5 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
            <i className="ri-check-double-line text-lg" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">All caught up</h2>
            <p className="text-xs text-slate-500">No businesses are waiting for approval.</p>
          </div>
        </section>
      )}

      {/* Key numbers */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <MetricCard label="Businesses" value={businesses.length} icon="ri-building-4-line" tone="brand" hint={`${statusCounts.active} active`} onClick={() => onOpenBusinesses('all')} />
        <MetricCard label="Waiting for approval" value={statusCounts.pending} icon="ri-time-line" tone="amber" hint={statusCounts.pending ? 'Needs a decision' : 'Nothing waiting'} onClick={onOpenApprovals} />
        <MetricCard label="Owners" value={owners} icon="ri-user-star-line" tone="green" hint="Business owner accounts" onClick={onOpenOwners} />
        <MetricCard label="Staff accounts" value={staff} icon="ri-team-line" tone="neutral" hint={`${memberships.length} business memberships`} />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <section className="card p-5 xl:col-span-3">
          <h2 className="text-[15px] font-bold text-slate-900">New businesses per month</h2>
          <p className="mb-5 text-xs text-slate-500">Sign-ups over the last 6 months</p>
          <SignupsChart businesses={businesses} />
        </section>
        <section className="card p-5 xl:col-span-2">
          <h2 className="text-[15px] font-bold text-slate-900">Business status</h2>
          <p className="mb-5 text-xs text-slate-500">Where every business stands today. Select one to filter.</p>
          <StatusBar counts={statusCounts} onSelect={(s) => onOpenBusinesses(s)} />
        </section>
      </div>

      {/* Recent sign-ups */}
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">Recent sign-ups</h2>
            <p className="text-xs text-slate-500">The newest businesses on GeoStella</p>
          </div>
          <button onClick={() => onOpenBusinesses('all')} className="btn-ghost h-8 text-xs text-indigo-700">
            All businesses <i className="ri-arrow-right-s-line" aria-hidden="true" />
          </button>
        </div>
        {recent.length === 0 ? (
          <p className="border-t border-slate-100 px-5 py-10 text-center text-sm text-slate-500">No businesses yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head border-y border-slate-100 bg-slate-50">
                <tr><th>Business</th><th>Owner</th><th>Status</th><th className="!text-right">Signed up</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recent.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <BusinessLogo business={b} size="sm" />
                        <span className="truncate text-sm font-semibold text-slate-900">{b.business_name}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-sm text-slate-600">{profileById.get(b.owner_id)?.name ?? 'Unknown owner'}</td>
                    <td className="px-5 py-3"><StatusBadge status={b.status} /></td>
                    <td className="tabular px-5 py-3 text-right text-sm text-slate-600">{formatDate(b.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
