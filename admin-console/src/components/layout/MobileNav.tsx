import { navItems, type PageKey } from '@/lib/nav';
import { cls } from '@/lib/format';

/** Bottom tab bar on phones and tablets. */
export function MobileNav({ page, pendingCount, paymentsCount = 0, supportCount = 0, onNavigate }: { page: PageKey; pendingCount: number; paymentsCount?: number; supportCount?: number; onNavigate: (page: PageKey) => void }) {
  const countFor = (key: PageKey) => (key === 'approvals' ? pendingCount : key === 'subscriptions' ? paymentsCount : key === 'support' ? supportCount : 0);
  return (
    <nav aria-label="Admin" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-7 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
      {navItems.map((item) => {
        const active = page === item.key;
        return (
          <button
            key={item.key}
            onClick={() => onNavigate(item.key)}
            aria-current={active ? 'page' : undefined}
            className={cls('relative flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 truncate px-0.5 text-[9.5px] font-semibold', active ? 'text-indigo-600' : 'text-slate-500')}
          >
            <i className={cls(item.icon, 'text-[20px]')} aria-hidden="true" />
            {item.label}
            {countFor(item.key) > 0 && (
              <span className="tabular absolute right-[14%] top-1.5 min-w-[18px] rounded-full bg-amber-400 px-1 text-[10px] font-bold leading-[18px] text-amber-950">{countFor(item.key)}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
