import type { BusinessRow, ProfileRow } from '@/types';
import type { StatusAction } from '@/lib/status';
import { EmptyState } from '@/components/ui/EmptyState';
import { BusinessCard } from '@/components/business/BusinessCard';
import { Pagination } from '@/components/ui/Pagination';
import { usePagination } from '@/lib/usePagination';

export function ApprovalsPage({
  businesses,
  profileById,
  actionId,
  onAction,
  onChangeType,
}: {
  businesses: BusinessRow[];
  profileById: Map<string, ProfileRow>;
  actionId: string;
  onAction: (business: BusinessRow, action: StatusAction) => void;
  onChangeType: (business: BusinessRow) => void;
}) {
  const oldestFirst = [...businesses].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  const pager = usePagination(oldestFirst, '');

  if (businesses.length === 0) {
    return (
      <EmptyState
        icon="ri-check-double-line"
        tone="green"
        title="No pending approvals"
        text="When an owner registers a new business, it appears here for you to approve or decline."
      />
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        <span className="font-semibold text-slate-900">{businesses.length}</span> request{businesses.length === 1 ? '' : 's'}, oldest first.
        Approve to let the owner start trading, or decline to keep the business inactive.
      </p>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {pager.pageItems.map((business) => (
          <BusinessCard key={business.id} business={business} owner={profileById.get(business.owner_id)} actionId={actionId} onAction={onAction} onChangeType={onChangeType} />
        ))}
      </div>
      {pager.pageCount > 1 && (
        <div className="card">
          <Pagination page={pager.page} pageCount={pager.pageCount} from={pager.from} to={pager.to} total={pager.total} noun="requests" onPage={pager.setPage} />
        </div>
      )}
    </div>
  );
}
