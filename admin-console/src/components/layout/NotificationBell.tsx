import { useCallback, useEffect, useRef, useState } from 'react';
import { cls } from '@/lib/format';
import {
  ALERT_KINDS,
  NOTIFICATIONS_EVENT,
  announcedBefore,
  desktopAlertsOn,
  desktopAlertsSupported,
  notificationIcon,
  notificationsApi,
  playChime,
  rememberAnnounced,
  setDesktopAlerts,
  setSoundEnabled,
  soundEnabled,
  timeAgo,
  unlockChimeOnInteraction,
  watchNotifications,
  type AppNotification,
} from '@/lib/alerts';

/** Backup check; new notifications normally arrive at once over the live connection. */
const REFRESH_MS = 30_000;
/** How long an ordinary pop-up stays. Payments to confirm stay until opened or dismissed. */
const TOAST_MS = 10_000;
const BASE_TITLE = typeof document !== 'undefined' ? document.title : 'GeoStella Admin';

const sticky = (item: AppNotification) => item.kind === 'payment_submitted';

/**
 * The admin's notifications, in the top bar. New payments to confirm and support messages chime,
 * pop up in the corner, and show as desktop alerts when the tab is in the background (if turned on).
 */
export function NotificationBell({ userId, onOpenLink }: { userId: string; onOpenLink: (link: string) => void }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const [sound, setSound] = useState(soundEnabled);
  const [desktop, setDesktop] = useState(desktopAlertsOn);
  const seenUpTo = useRef<number | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const openLink = useRef(onOpenLink);
  openLink.current = onOpenLink;

  useEffect(() => unlockChimeOnInteraction(), []);

  const announce = useCallback((fresh: AppNotification[]) => {
    const shown = fresh.filter((item) => !item.read && ALERT_KINDS.has(item.kind));
    if (!fresh.length) return;
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT, { detail: fresh }));
    if (!shown.length) return;
    rememberAnnounced(shown.map((item) => item.id));
    playChime();
    if (document.visibilityState === 'visible') {
      setToasts((current) => [...shown.slice(0, 3), ...current.filter((t) => !shown.some((s) => s.id === t.id))].slice(0, 4));
      for (const item of shown) {
        if (!sticky(item)) window.setTimeout(() => setToasts((current) => current.filter((t) => t.id !== item.id)), TOAST_MS);
      }
    } else if (desktopAlertsOn()) {
      for (const item of shown.slice(0, 3)) {
        const alert = new Notification(item.title, { body: item.body, tag: `gs-${item.id}` });
        alert.onclick = () => {
          window.focus();
          void notificationsApi.markRead([item.id]).catch(() => undefined);
          openLink.current(item.link);
          alert.close();
        };
      }
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await notificationsApi.list(30);
      setItems(data.items);
      setUnread(data.unread);
      const newest = data.items.reduce((max, item) => Math.max(max, item.id), 0);
      if (seenUpTo.current === null) {
        // Opening the console: payments and messages that came in while away still ring once.
        const before = announcedBefore();
        const waiting = data.items.filter((item) => !item.read && ALERT_KINDS.has(item.kind) && !before.has(item.id));
        if (waiting.length) announce(waiting);
      } else if (newest > seenUpTo.current) {
        const since = seenUpTo.current;
        announce(data.items.filter((item) => item.id > since));
      }
      seenUpTo.current = Math.max(seenUpTo.current ?? 0, newest);
    } catch {
      // The next check tries again.
    }
  }, [announce]);

  useEffect(() => {
    void load();
    const stop = watchNotifications(userId, () => void load());
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, load]);

  // The unread count in the tab title, so it shows in a background tab.
  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) ${BASE_TITLE}` : BASE_TITLE;
    return () => { document.title = BASE_TITLE; };
  }, [unread]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!wrapper.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const openItem = async (item: AppNotification) => {
    setOpen(false);
    setToasts((current) => current.filter((t) => t.id !== item.id));
    if (!item.read) {
      setItems((current) => current.map((x) => (x.id === item.id ? { ...x, read: true } : x)));
      setUnread((n) => Math.max(0, n - 1));
      void notificationsApi.markRead([item.id]).catch(() => undefined);
    }
    if (item.link) onOpenLink(item.link);
  };

  const markAll = async () => {
    setItems((current) => current.map((x) => ({ ...x, read: true })));
    setUnread(0);
    await notificationsApi.markRead().catch(() => undefined);
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSoundEnabled(next);
    if (next) playChime({ force: true });
  };

  const toggleDesktop = async () => setDesktop(await setDesktopAlerts(!desktop));

  return (
    <div ref={wrapper} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      >
        <i className={cls(unread ? 'ri-notification-badge-line' : 'ri-notification-3-line', 'text-[19px]')} aria-hidden="true" />
        {unread > 0 && (
          <span className="tabular absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-[18px] text-white ring-2 ring-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-40 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-bold text-slate-900">Notifications</p>
            {unread > 0 && (
              <button onClick={() => void markAll()} className="text-xs font-semibold text-indigo-600 hover:text-indigo-800">Mark all read</button>
            )}
          </div>
          <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
            {items.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-500">No notifications yet.</li>}
            {items.map((item) => (
              <li key={item.id}>
                <button onClick={() => void openItem(item)} className={cls('flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50', !item.read && 'bg-indigo-50/50')}>
                  <i className={cls(notificationIcon(item.kind), 'mt-0.5 text-[18px]', item.read ? 'text-slate-400' : 'text-indigo-600')} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className={cls('block text-[13px] leading-snug', item.read ? 'text-slate-700' : 'font-semibold text-slate-900')}>{item.title}</span>
                    {item.body && <span className="mt-0.5 line-clamp-2 block text-xs text-slate-500">{item.body}</span>}
                    <span className="mt-1 block text-[11px] text-slate-400">{timeAgo(item.created_at)}</span>
                  </span>
                  {!item.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-600" aria-label="Unread" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs">
            <button onClick={toggleSound} className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-slate-900">
              <i className={sound ? 'ri-volume-up-line' : 'ri-volume-mute-line'} aria-hidden="true" />
              Sound {sound ? 'on' : 'off'}
            </button>
            {desktopAlertsSupported() && (
              <button onClick={() => void toggleDesktop()} className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-slate-900">
                <i className={desktop ? 'ri-computer-line' : 'ri-computer-line opacity-50'} aria-hidden="true" />
                Desktop alerts {desktop ? 'on' : 'off'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pop-ups for new alerts */}
      <div className="pointer-events-none fixed right-4 top-20 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 lg:right-6" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className="pointer-events-auto flex gap-3 rounded-xl border border-indigo-100 bg-white p-3.5 shadow-lg ring-1 ring-black/5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <i className={cls(notificationIcon(item.kind), 'text-[18px]')} aria-hidden="true" />
            </span>
            <button onClick={() => void openItem(item)} className="min-w-0 flex-1 text-left">
              <span className="block text-[13px] font-semibold leading-snug text-slate-900">{item.title}</span>
              {item.body && <span className="mt-0.5 line-clamp-3 block text-xs text-slate-600">{item.body}</span>}
              <span className="mt-1.5 inline-block text-xs font-semibold text-indigo-600">{item.kind === 'payment_submitted' ? 'Review payment' : 'Open'}</span>
            </button>
            <button onClick={() => setToasts((current) => current.filter((t) => t.id !== item.id))} aria-label="Dismiss" className="h-6 w-6 shrink-0 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700">
              <i className="ri-close-line" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
