import { cls } from '@/lib/format';
import { BrandMark } from './BrandMark';

export function FullPageMessage({
  icon,
  title,
  text,
  actionLabel,
  onAction,
}: {
  icon: string;
  title: string;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[rgb(var(--page-bg))] p-4">
      <div className="mb-8 flex items-center gap-2.5">
        <BrandMark className="h-8 w-8" />
        <span className="font-display text-[15px] font-bold text-slate-900">GeoStella <span className="font-medium text-slate-500">Admin</span></span>
      </div>
      <div className="card w-full max-w-md p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100">
          <i className={cls(icon, 'text-xl')} aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">{text}</p>
        {actionLabel && <button onClick={onAction} className="btn-primary mt-6 h-10 px-5">{actionLabel}</button>}
      </div>
    </div>
  );
}
