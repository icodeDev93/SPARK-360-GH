import { useEffect, useState } from 'react';
import { navItems, type PageKey } from '@/lib/nav';
import { initials, timeAgo } from '@/lib/format';
import { BrandMark } from '@/components/ui/BrandMark';
import { NotificationBell } from './NotificationBell';

export function Topbar({
  page,
  email,
  userId,
  onOpenLink,
  loading,
  lastLoadedAt,
  onRefresh,
  onSignOut,
}: {
  page: PageKey;
  email: string;
  userId: string;
  onOpenLink: (link: string) => void;
  loading: boolean;
  lastLoadedAt: number | null;
  onRefresh: () => void;
  onSignOut: () => void;
}) {
  const current = navItems.find((item) => item.key === page);
  // re-render every 30s so "updated x min ago" stays honest
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur-md lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <BrandMark className="h-8 w-8 lg:hidden" />
        <div className="min-w-0">
          <h1 className="truncate text-[17px] font-bold leading-tight text-slate-900">{current?.label}</h1>
          <p className="hidden truncate text-xs text-slate-500 sm:block">{current?.description}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {lastLoadedAt && (
          <span className="hidden text-xs text-slate-500 md:inline" aria-live="polite">
            Updated {timeAgo(lastLoadedAt)}
          </span>
        )}
        <button onClick={onRefresh} disabled={loading} className="btn-secondary h-9" title="Reload platform data">
          <i className={loading ? 'ri-loader-4-line animate-spin' : 'ri-refresh-line'} aria-hidden="true" />
          <span className="hidden sm:inline">Refresh</span>
        </button>
        <NotificationBell userId={userId} onOpenLink={onOpenLink} />
        <div className="flex items-center gap-1 lg:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-bold text-white">{initials(email || 'Admin')}</div>
          <button onClick={onSignOut} aria-label="Sign out" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800">
            <i className="ri-logout-box-r-line text-lg" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
