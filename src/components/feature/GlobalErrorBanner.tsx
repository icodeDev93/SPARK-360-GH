import { useEffect, useState } from 'react';
import { subscribeToAppErrors, type AppErrorNotice } from '@/lib/appErrors';

export default function GlobalErrorBanner() {
  const [notice, setNotice] = useState<AppErrorNotice | null>(null);

  useEffect(() => subscribeToAppErrors(setNotice), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 9000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;
  const warning = notice.level === 'warning';
  return (
    <div className="fixed left-1/2 top-4 z-[100] w-[min(92vw,560px)] -translate-x-1/2">
      <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 shadow-xl ${
        warning ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-red-200 bg-red-50 text-red-800'
      }`}>
        <i className={`${warning ? 'ri-error-warning-line' : 'ri-close-circle-line'} mt-0.5 text-lg`}></i>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">{notice.title}</p>
          <p className="mt-0.5 text-sm leading-5">{notice.message}</p>
        </div>
        <button type="button" onClick={() => setNotice(null)} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-black/5" aria-label="Dismiss message">
          <i className="ri-close-line"></i>
        </button>
      </div>
    </div>
  );
}

