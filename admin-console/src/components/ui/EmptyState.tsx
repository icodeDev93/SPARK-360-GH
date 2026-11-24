import type { ReactNode } from 'react';
import { cls } from '@/lib/format';

export function EmptyState({ icon, title, text, tone = 'brand', children }: { icon: string; title: string; text: string; tone?: 'brand' | 'green'; children?: ReactNode }) {
  return (
    <div className="card flex min-h-72 flex-col items-center justify-center p-10 text-center">
      <div className={cls('mb-4 flex h-12 w-12 items-center justify-center rounded-full ring-1', tone === 'green' ? 'bg-emerald-50 text-emerald-600 ring-emerald-100' : 'bg-indigo-50 text-indigo-600 ring-indigo-100')}>
        <i className={cls(icon, 'text-xl')} aria-hidden="true" />
      </div>
      <h2 className="text-base font-bold text-slate-900">{title}</h2>
      <p className="mt-1.5 max-w-sm text-sm text-slate-500">{text}</p>
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}
