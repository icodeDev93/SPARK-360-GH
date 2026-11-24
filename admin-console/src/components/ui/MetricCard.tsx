import { cls } from '@/lib/format';

const tones = {
  brand: 'bg-indigo-50 text-indigo-600 ring-indigo-100',
  green: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
  amber: 'bg-amber-50 text-amber-600 ring-amber-100',
  neutral: 'bg-slate-100 text-slate-600 ring-slate-200',
};

export function MetricCard({
  label,
  value,
  icon,
  tone = 'neutral',
  hint,
  onClick,
}: {
  label: string;
  value: number;
  icon: string;
  tone?: keyof typeof tones;
  hint?: string;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      className={cls('card flex w-full flex-col gap-4 p-5 text-left', onClick && 'cursor-pointer hover:border-slate-300 hover:shadow-sm')}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] font-medium text-slate-500">{label}</p>
        <span className={cls('flex h-8 w-8 items-center justify-center rounded-lg ring-1', tones[tone])}>
          <i className={cls(icon, 'text-base')} aria-hidden="true" />
        </span>
      </div>
      <div>
        <p className="tabular font-display text-[28px] font-bold leading-none text-slate-900">{value.toLocaleString()}</p>
        {hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
      </div>
    </Tag>
  );
}
