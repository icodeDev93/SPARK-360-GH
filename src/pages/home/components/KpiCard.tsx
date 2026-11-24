interface KpiCardProps {
  label: string;
  value: string;
  icon: string;
  color: string;
  hint?: string;
  tone?: 'negative';
}

const colorMap: Record<string, { bg: string; icon: string; stripe: string }> = {
  indigo: { bg: 'bg-indigo-50 ring-indigo-100', icon: 'text-indigo-600', stripe: 'bg-indigo-500' },
  violet: { bg: 'bg-violet-50 ring-violet-100', icon: 'text-violet-600', stripe: 'bg-violet-500' },
  emerald: { bg: 'bg-emerald-50 ring-emerald-100', icon: 'text-emerald-600', stripe: 'bg-emerald-500' },
  amber: { bg: 'bg-amber-50 ring-amber-100', icon: 'text-amber-600', stripe: 'bg-amber-500' },
};

export default function KpiCard({ label, value, icon, color, hint, tone }: KpiCardProps) {
  const c = colorMap[color] || colorMap.indigo;
  const negative = tone === 'negative';
  return (
    <div className="relative overflow-hidden bg-white rounded-xl border border-slate-200 pl-6 pr-5 py-5 flex items-start gap-4 min-w-0">
      {/* Accent stripe: straight inner bar so it doesn't bend with the rounded corners */}
      <span aria-hidden className={`absolute left-0 inset-y-0 w-1 ${negative ? 'bg-red-500' : c.stripe}`} />
      <div className={`w-12 h-12 flex items-center justify-center rounded-xl ring-1 ${c.bg} flex-shrink-0`}>
        <i className={`${icon} text-xl ${c.icon}`}></i>
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-slate-500 text-[11.5px] font-semibold uppercase tracking-[0.06em] truncate">{label}</p>
        <p className={`text-2xl font-bold mt-1 font-mono truncate ${negative ? 'text-red-600' : 'text-slate-900'}`}>{value}</p>
        {hint && <p className={`text-xs mt-1 truncate ${negative ? 'text-red-600/80' : 'text-slate-500'}`}>{hint}</p>}
      </div>
    </div>
  );
}
