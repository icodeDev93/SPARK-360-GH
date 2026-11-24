import type { BusinessStatus } from '@/types';
import { statusConfig } from '@/lib/status';
import { cls } from '@/lib/format';

export function StatusBadge({ status }: { status: BusinessStatus }) {
  const config = statusConfig[status];
  return (
    <span className={cls('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap', config.badge)}>
      <i className={cls(config.icon, 'text-[13px]')} aria-hidden="true" />
      {config.label}
    </span>
  );
}
