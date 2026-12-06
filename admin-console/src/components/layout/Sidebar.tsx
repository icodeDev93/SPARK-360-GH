import { navItems, type PageKey } from '@/lib/nav';
import { cls, initials, titleCase } from '@/lib/format';
import { BrandMark } from '@/components/ui/BrandMark';
import type { PlatformAdminRow } from '@/types';

export function Sidebar({
  page,
  pendingCount,
  paymentsCount = 0,
  supportCount = 0,
  email,
  admin,
  onNavigate,
  onSignOut,
}: {
  page: PageKey;
  pendingCount: number;
  paymentsCount?: number;
  supportCount?: number;
  email: string;
  admin: PlatformAdminRow | null;
  onNavigate: (page: PageKey) => void;
  onSignOut: () => void;
}) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-slate-950 lg:flex">
      {/* Atmosphere */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-64" style={{ background: 'radial-gradient(80% 60% at 0% 0%, rgb(var(--brand-600) / 0.28), transparent 70%)' }} />

      <div className="relative flex h-16 items-center gap-3 px-5">
        <BrandMark className="h-9 w-9 shadow-lg shadow-black/40" />
        <div className="min-w-0">
          <p className="font-display text-[15px] font-bold leading-tight text-white">GeoStella</p>
          <p className="text-[11.5px] text-slate-400">Business Management System</p>
        </div>
      </div>

      <div className="relative px-5 pb-2 pt-3">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.06] px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-indigo-300 ring-1 ring-inset ring-white/10">
          <i className="ri-shield-keyhole-line text-[13px]" aria-hidden="true" />
          Platform admin
        </span>
      </div>

      <nav className="relative flex-1 space-y-1 px-3 py-3" aria-label="Admin">
        {navItems.map((item) => {
          const active = page === item.key;
          const count = item.key === 'approvals' ? pendingCount : item.key === 'subscriptions' ? paymentsCount : item.key === 'support' ? supportCount : 0;
          const showCount = count > 0;
          return (
            <button
              key={item.key}
              onClick={() => onNavigate(item.key)}
              aria-current={active ? 'page' : undefined}
              className={cls('side-item', active && 'is-active')}
            >
              <i className={cls(item.icon, 'text-[18px]', active ? 'text-indigo-300' : 'text-slate-400')} aria-hidden="true" />
              <span className="flex-1">{item.label}</span>
              {showCount && (
                <span className="tabular min-w-[22px] rounded-md bg-amber-400 px-1.5 py-0.5 text-center text-[11px] font-bold text-amber-950" aria-label={`${count} waiting`}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="relative border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-500/90 text-xs font-bold text-white ring-2 ring-white/10">
            {initials(email || 'Admin')}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-white">{email}</p>
            <p className="text-[11.5px] text-slate-400">{admin?.role ? titleCase(admin.role.replace('_', ' ')) : 'Platform admin'}</p>
          </div>
          <button
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.08] hover:text-white"
          >
            <i className="ri-logout-box-r-line text-[17px]" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
