// In-app notifications (public.app_notifications), shared by the app and the admin console.
// New ones arrive at once over the live-updates socket; a timed check is the backup.
import { api } from '@/lib/api';

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string;
  ref: string | null;
  created_at: string;
  read: boolean;
}

export interface NotificationList {
  unread: number;
  items: AppNotification[];
}

/** Kinds that chime and pop up when they arrive. */
export const ALERT_KINDS = new Set(['payment_submitted', 'support_message', 'support_reply', 'payment_confirmed', 'payment_declined']);

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await api.rpc<T>(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.');
  return data as T;
}

export const notificationsApi = {
  list: (limit = 30) => call<NotificationList>('my_notifications', { p_limit: limit }),
  /** Marks the given notifications read, or all of them when no ids are given. */
  markRead: (ids?: number[]) => call<null>('read_notifications', { p_ids: ids?.length ? ids : null }),
};

/**
 * Calls onNew with each notification for this user as it is created. Returns a stop function.
 * The server only sends a person their own notifications.
 */
export function watchNotifications(userId: string, onNew: (id: number) => void) {
  const channel = api
    .channel(`notifications-${userId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'app_notifications', filter: `user_id=eq.${userId}` }, (payload) => {
      const id = Number(payload.new?.id);
      if (Number.isFinite(id)) onNew(id);
    })
    .subscribe();
  return () => {
    void api.removeChannel(channel);
  };
}

/** "just now", "5 min ago", "3 h ago", then a date. */
export function timeAgo(iso: string) {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Fired on window when new notifications arrive (detail: AppNotification[]), so open pages can
 * reload what they show, e.g. the payments list when a new payment comes in.
 */
export const NOTIFICATIONS_EVENT = 'geostella:notifications';

/** Icon (Remix Icon class) for a notification kind. */
export function notificationIcon(kind: string) {
  if (kind.startsWith('payment_')) return kind === 'payment_declined' ? 'ri-close-circle-line' : 'ri-bank-card-line';
  if (kind.startsWith('support_')) return 'ri-customer-service-2-line';
  return 'ri-notification-3-line';
}

/** Notification ids already announced in this browser tab, so a reload doesn't ring for them again. */
const ANNOUNCED_KEY = 'geostella.announced-notifications';
export function announcedBefore(): Set<number> {
  try {
    return new Set(JSON.parse(window.sessionStorage.getItem(ANNOUNCED_KEY) ?? '[]') as number[]);
  } catch {
    return new Set();
  }
}
export function rememberAnnounced(ids: number[]) {
  try {
    window.sessionStorage.setItem(ANNOUNCED_KEY, JSON.stringify([...announcedBefore(), ...ids].slice(-200)));
  } catch {
    // Only stops a second chime after a reload.
  }
}
