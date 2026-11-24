import type { MonthlyPerformance } from '@/types/erp';

interface SalesChartProps {
  data: MonthlyPerformance[];
}

const k = (v: number) => `₵${(v / 1000).toFixed(1)}k`;

export default function SalesChart({ data }: SalesChartProps) {
  const maxVal = Math.max(...data.flatMap((d) => [d.income, d.expenses]), 1);

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 h-full flex flex-col">
      <div className="flex items-center justify-between gap-4 mb-6">
        <div>
          <h3 className="text-slate-800 font-bold text-base">Monthly Performance</h3>
          <p className="text-slate-500 text-xs mt-0.5">Income vs Expenses</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-indigo-500"></span>
            <span className="text-xs text-slate-600">Income</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-amber-400"></span>
            <span className="text-xs text-slate-600">Expenses</span>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-[12rem] flex items-end gap-2 sm:gap-3 border-b border-slate-100">
        {data.map((d) => {
          const incomeH = (d.income / maxVal) * 100;
          const expenseH = (d.expenses / maxVal) * 100;
          return (
            <div key={d.month} className="group relative flex-1 h-full flex flex-col items-center justify-end">
              <div className="w-full flex-1 flex items-end justify-center gap-1">
                <div
                  className="flex-1 max-w-[18px] bg-indigo-500 rounded-t-md group-hover:bg-indigo-600 transition-colors duration-150"
                  style={{ height: `${incomeH}%`, minHeight: d.income > 0 ? 2 : 0 }}
                />
                <div
                  className="flex-1 max-w-[18px] bg-amber-400 rounded-t-md group-hover:bg-amber-500 transition-colors duration-150"
                  style={{ height: `${expenseH}%`, minHeight: d.expenses > 0 ? 2 : 0 }}
                />
              </div>
              {/* One tooltip per month, showing both series */}
              <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 z-10 bg-slate-900 text-white text-[11px] rounded-lg px-2.5 py-1.5 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none shadow-lg">
                <p className="font-semibold mb-0.5">{d.month}</p>
                <p className="font-mono text-slate-300"><span className="inline-block w-1.5 h-1.5 rounded-sm bg-indigo-400 mr-1.5" />{k(d.income)}</p>
                <p className="font-mono text-slate-300"><span className="inline-block w-1.5 h-1.5 rounded-sm bg-amber-400 mr-1.5" />{k(d.expenses)}</p>
              </div>
              <span className="text-xs text-slate-500 font-medium mt-1.5 mb-1">{d.month}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
