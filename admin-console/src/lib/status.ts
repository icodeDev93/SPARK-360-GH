import type { BusinessStatus } from '@/types';

export type StatusFilter = 'all' | BusinessStatus;

// Display order (also the order of the status bar: keeps similar colours apart).
export const statusOrder: BusinessStatus[] = ['active', 'pending', 'inactive', 'archived'];

export const statusConfig: Record<BusinessStatus, { label: string; icon: string; badge: string; dot: string; fill: string }> = {
  active: {
    label: 'Active',
    icon: 'ri-checkbox-circle-fill',
    badge: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
    dot: 'bg-[rgb(var(--status-active))]',
    fill: 'rgb(var(--status-active))',
  },
  pending: {
    label: 'Pending',
    icon: 'ri-time-fill',
    badge: 'bg-amber-50 text-amber-800 ring-amber-600/25',
    dot: 'bg-[rgb(var(--status-pending))]',
    fill: 'rgb(var(--status-pending))',
  },
  inactive: {
    label: 'Inactive',
    icon: 'ri-pause-circle-fill',
    badge: 'bg-slate-100 text-slate-700 ring-slate-500/20',
    dot: 'bg-[rgb(var(--status-inactive))]',
    fill: 'rgb(var(--status-inactive))',
  },
  archived: {
    label: 'Archived',
    icon: 'ri-archive-fill',
    badge: 'bg-red-50 text-red-700 ring-red-600/20',
    dot: 'bg-[rgb(var(--status-archived))]',
    fill: 'rgb(var(--status-archived))',
  },
};

export interface StatusAction {
  to: BusinessStatus;
  label: string;
  icon: string;
  tone: 'approve' | 'secondary' | 'danger' | 'primary';
  confirm?: { title: string; text: string; confirmLabel: string };
}

/** What an admin can do from each status, worded for that situation. */
export function actionsFor(status: BusinessStatus): StatusAction[] {
  const archive: StatusAction = {
    to: 'archived', label: 'Archive', icon: 'ri-archive-line', tone: 'danger',
    confirm: {
      title: 'Archive this business?',
      text: 'Its owner and staff lose access straight away. Records are kept, and you can restore it later.',
      confirmLabel: 'Archive business',
    },
  };
  switch (status) {
    case 'pending':
      return [
        { to: 'active', label: 'Approve', icon: 'ri-check-line', tone: 'approve' },
        { to: 'inactive', label: 'Decline', icon: 'ri-close-line', tone: 'secondary' },
      ];
    case 'active':
      return [{ to: 'inactive', label: 'Deactivate', icon: 'ri-pause-line', tone: 'secondary' }, archive];
    case 'inactive':
      return [{ to: 'active', label: 'Reactivate', icon: 'ri-play-line', tone: 'primary' }, archive];
    default:
      return [{ to: 'active', label: 'Restore', icon: 'ri-arrow-go-back-line', tone: 'primary' }];
  }
}

export const toneClass: Record<StatusAction['tone'], string> = {
  approve: 'btn-approve',
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  danger: 'btn border border-red-200 bg-white text-red-700 hover:bg-red-50 hover:border-red-300',
};
