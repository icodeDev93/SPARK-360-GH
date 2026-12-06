import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { playChime, unlockChimeOnInteraction } from '@/lib/chime';
import {
  ALERT_KINDS,
  NOTIFICATIONS_EVENT,
  announcedBefore,
  notificationIcon,
  notificationsApi,
  rememberAnnounced,
  watchNotifications,
  type AppNotification,
} from '@/lib/notifications';
import { SUPPORT_READ_EVENT, supportApi } from '@/lib/support';

/** Backup check; replies normally arrive at once over the live connection. */
const REFRESH_MS = 60_000;
const TOAST_MS = 10_000;

/**
 * For account owners, in the top bar: opens Support, with a badge for unread replies. Also listens
 * for the owner's notifications (support replies, payment confirmed or declined): they chime and
 * pop up in the corner. With listenerOnly it shows only those pop-ups (pages without the top bar).
 */
export default function SupportButton({ compact = false, listenerOnly = false }: { compact?: boolean; listenerOnly?: boolean }) {
  const { currentUser } = useAuth();
  const { notice, refresh: refreshSubscription } = useSubscription();
  const navigate = useNavigate();
  const location = useLocation();
  const isOwner = notice?.is_owner ?? currentUser?.role === 'owner';
  const userId = currentUser?.id;
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const seenUpTo = useRef<number | null>(null);
  const here = useRef('');
  here.current = location.pathname + location.search;

  useEffect(() => unlockChimeOnInteraction(), []);

  const announce = useCallback((fresh: AppNotification[]) => {
    if (!fresh.length) return;
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT, { detail: fresh }));
    if (fresh.some((n) => n.kind === 'payment_confirmed' || n.kind === 'payment_declined')) void refreshSubscription();
    // Don't pop up what's already on screen (the conversation being read).
    const shown = fresh.filter((n) => !n.read && ALERT_KINDS.has(n.kind) && n.link !== here.current);
    if (!shown.length) return;
    rememberAnnounced(shown.map((n) => n.id));
    playChime();
    setToasts((current) => [...shown.slice(0, 3), ...current.filter((t) => !shown.some((s) => s.id === t.id))].slice(0, 3));
    for (const n of shown) window.setTimeout(() => setToasts((current) => current.filter((t) => t.id !== n.id)), TOAST_MS);
  }, [refreshSubscription]);

  const load = useCallback(async () => {
    try {
      const [list, count] = await Promise.all([notificationsApi.list(20), supportApi.unreadCount()]);
      setUnread(count);
      const newest = list.items.reduce((max, n) => Math.max(max, n.id), 0);
      if (seenUpTo.current === null) {
        // Replies that came in while away chime once per browser tab.
        const before = announcedBefore();
        announce(list.items.filter((n) => !n.read && ALERT_KINDS.has(n.kind) && !before.has(n.id)
          && Date.now() - new Date(n.created_at).getTime() < 3 * 86_400_000));
      } else if (newest > seenUpTo.current) {
        const since = seenUpTo.current;
        announce(list.items.filter((n) => n.id > since));
      }
      seenUpTo.current = Math.max(seenUpTo.current ?? 0, newest);
    } catch {
      // The next check tries again.
    }
  }, [announce]);

  useEffect(() => {
    if (!isOwner || !userId) return;
    void load();
    const stop = watchNotifications(userId, () => void load());
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    // The Support page says when it has marked something read.
    const onRead = () => void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(SUPPORT_READ_EVENT, onRead);
    return () => {
      stop();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(SUPPORT_READ_EVENT, onRead);
    };
  }, [isOwner, userId, load]);

  if (!isOwner) return null;

  const open = (n: AppNotification) => {
    setToasts((current) => current.filter((t) => t.id !== n.id));
    void notificationsApi.markRead([n.id]).catch(() => undefined);
    if (n.link.startsWith('/')) navigate(n.link);
  };

  return (
    <>
      {!listenerOnly && <button
        type="button"
        onClick={() => navigate('/support')}
        aria-label={unread ? `Support, ${unread} unread ${unread === 1 ? 'reply' : 'replies'}` : 'Support'}
        title="Contact GeoStella support"
        className={`relative h-10 flex items-center justify-center gap-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer ${compact ? 'w-10' : 'w-10 sm:w-auto sm:px-3'}`}
      >
        <i className="ri-customer-service-2-line text-[19px]" aria-hidden="true"></i>
        {!compact && <span className="hidden sm:inline text-sm font-semibold">Support</span>}
        {unread > 0 && (
          <span className="absolute top-1 right-1 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-indigo-600 text-white text-[10.5px] font-bold px-1 ring-2 ring-white tabular-nums">
            {unread}
          </span>
        )}
      </button>}

      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-4 top-20 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2" aria-live="polite">
          {toasts.map((n) => (
            <div key={n.id} className="pointer-events-auto flex gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-lg">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <i className={`${notificationIcon(n.kind)} text-[18px]`} aria-hidden="true"></i>
              </span>
              <button type="button" onClick={() => open(n)} className="min-w-0 flex-1 text-left cursor-pointer">
                <span className="block text-[13px] font-semibold leading-snug text-slate-900">{n.title}</span>
                {n.body && <span className="mt-0.5 line-clamp-3 block text-xs text-slate-600">{n.body}</span>}
                <span className="mt-1.5 inline-block text-xs font-semibold text-indigo-600">Open</span>
              </button>
              <button
                type="button"
                onClick={() => setToasts((current) => current.filter((t) => t.id !== n.id))}
                aria-label="Dismiss"
                className="h-6 w-6 shrink-0 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <i className="ri-close-line" aria-hidden="true"></i>
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
