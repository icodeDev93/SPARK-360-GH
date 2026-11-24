import { useEffect } from 'react';
import { cls } from '@/lib/format';

/** Toast in the bottom-right. Success messages clear themselves; errors stay until closed. */
export function Alert({ kind, text, onClose }: { kind: 'success' | 'error'; text: string; onClose?: () => void }) {
  const isSuccess = kind === 'success';

  useEffect(() => {
    if (!isSuccess || !onClose) return undefined;
    const timer = setTimeout(onClose, 4500);
    return () => clearTimeout(timer);
  }, [isSuccess, onClose, text]);

  return (
    <div
      role={isSuccess ? 'status' : 'alert'}
      className={cls(
        'animate-pop-in pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border bg-white px-4 py-3 text-sm shadow-xl',
        isSuccess ? 'border-emerald-200' : 'border-red-200',
      )}
    >
      <span className={cls('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full', isSuccess ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700')}>
        <i className={cls('text-[13px]', isSuccess ? 'ri-check-line' : 'ri-error-warning-line')} aria-hidden="true" />
      </span>
      <span className="flex-1 leading-relaxed text-slate-700">{text}</span>
      {onClose && (
        <button onClick={onClose} aria-label="Dismiss" className="-mr-1 flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <i className="ri-close-line" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
