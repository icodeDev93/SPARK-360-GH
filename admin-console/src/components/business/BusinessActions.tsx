import type { BusinessRow } from '@/types';
import { actionsFor, toneClass, type StatusAction } from '@/lib/status';
import { cls } from '@/lib/format';
import RowActions from '@/components/ui/RowActions';

export function BusinessActions({
  business,
  actionId,
  onAction,
  size = 'sm',
  variant = 'buttons',
}: {
  business: BusinessRow;
  actionId: string;
  onAction: (business: BusinessRow, action: StatusAction) => void;
  size?: 'sm' | 'md';
  /** 'menu' shows a single "⋯" button (tables and lists); 'buttons' shows each action (detail card). */
  variant?: 'buttons' | 'menu';
}) {
  if (variant === 'menu') {
    return (
      <RowActions
        label={`Actions for ${business.business_name}`}
        actions={actionsFor(business.status).map((action) => ({
          label: actionId === `${business.id}:${action.to}` ? `${action.label}…` : action.label,
          icon: action.icon,
          danger: action.tone === 'danger',
          disabled: Boolean(actionId),
          onClick: () => onAction(business, action),
        }))}
      />
    );
  }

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
