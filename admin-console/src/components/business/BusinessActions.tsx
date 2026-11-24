import type { BusinessRow } from '@/types';
import { actionsFor, toneClass, type StatusAction } from '@/lib/status';
import { cls } from '@/lib/format';

export function BusinessActions({
  business,
  actionId,
  onAction,
  size = 'sm',
}: {
  business: BusinessRow;
  actionId: string;
  onAction: (business: BusinessRow, action: StatusAction) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {actionsFor(business.status).map((action) => {
        const loading = actionId === `${business.id}:${action.to}`;
        return (
          <button
            key={action.to}
            onClick={() => onAction(business, action)}
            disabled={Boolean(actionId)}
            className={cls(toneClass[action.tone], size === 'sm' ? 'h-8 px-3 text-xs' : 'h-9')}
          >
            <i className={cls(loading ? 'ri-loader-4-line animate-spin' : action.icon, 'text-sm')} aria-hidden="true" />
            {action.label}
          </button>
        );
      })}
    </div>
  );
}
