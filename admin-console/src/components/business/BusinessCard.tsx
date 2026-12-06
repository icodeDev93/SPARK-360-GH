import type { BusinessRow, ProfileRow } from '@/types';
import type { StatusAction } from '@/lib/status';
import { formatDate, initials, timeAgo } from '@/lib/format';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { BusinessActions } from './BusinessActions';
import { businessTypeLabel } from '@/lib/businessType';

export function BusinessLogo({ business, size = 'md' }: { business: BusinessRow; size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'lg' ? 'h-12 w-12 text-sm' : size === 'md' ? 'h-10 w-10 text-[13px]' : 'h-8 w-8 text-[11px]';
  return (
    <div className={`${dims} flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-indigo-50 font-bold text-indigo-700 ring-1 ring-indigo-100`}>
      {business.logo_url ? <img src={business.logo_url} alt="" className="h-full w-full bg-white object-contain p-0.5" /> : initials(business.business_name)}
    </div>
  );
}

/** Approval request: everything needed to decide, with the decision at the bottom. */
export function BusinessCard({
  business,
  owner,
  actionId,
  onAction,
  onChangeType,
}: {
  business: BusinessRow;
  owner?: ProfileRow;
  actionId: string;
  onAction: (business: BusinessRow, action: StatusAction) => void;
  onChangeType: (business: BusinessRow) => void;
}) {
  return (
    <article className="card flex flex-col p-5">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <BusinessLogo business={business} size="lg" />
          <div className="min-w-0">
            <h3 className="truncate text-[16px] font-bold text-slate-900">{business.business_name}</h3>
            <p className="text-xs text-slate-500">Requested {timeAgo(business.created_at)} · {formatDate(business.created_at)}</p>
          </div>
        </div>
        <StatusBadge status={business.status} />
      </header>

      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="eyebrow">Owner</dt>
          <dd className="mt-1 truncate font-semibold text-slate-900">{owner?.name ?? 'Unknown owner'}</dd>
          <dd className="truncate text-xs text-slate-500">{owner?.email ?? business.owner_id}</dd>
        </div>
        <div className="min-w-0">
          <dt className="eyebrow">Contact</dt>
          <dd className="mt-1 truncate text-slate-700">{business.phone || owner?.phone || 'No phone'}</dd>
          <dd className="truncate text-xs text-slate-500">{business.email || 'No business email'}</dd>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <dt className="eyebrow">Type of business</dt>
          <dd className="mt-1 flex items-center gap-2 text-slate-700">
            <i className={business.business_type === 'restaurant' ? 'ri-restaurant-2-line text-indigo-600' : 'ri-store-2-line text-indigo-600'} aria-hidden="true" />
            <span className="font-semibold">{businessTypeLabel(business.business_type)}</span>
            <button type="button" onClick={() => onChangeType(business)} className="text-xs font-semibold text-indigo-600 hover:underline">Change</button>
          </dd>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <dt className="eyebrow">Address</dt>
          <dd className="mt-1 text-slate-700">{business.address || 'No address given'}</dd>
        </div>
      </dl>

      <footer className="mt-4 flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">Approving lets the owner start trading right away.</p>
        <BusinessActions business={business} actionId={actionId} onAction={onAction} size="md" />
      </footer>
    </article>
  );
}
