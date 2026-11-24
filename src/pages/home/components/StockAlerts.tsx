import { Link } from 'react-router-dom';
import { useStockAlerts } from '@/hooks/useStockAlerts';

const severityStyle = {
  critical: 'bg-red-50 border-red-100',
  low: 'bg-amber-50 border-amber-100',
  warning: 'bg-yellow-50 border-yellow-100',
};

const severityBadge = {
  critical: 'bg-red-100 text-red-700',
  low: 'bg-amber-100 text-amber-800',
  warning: 'bg-yellow-100 text-yellow-800',
};

export default function StockAlerts() {
  const { activeAlerts, dismissAlert, criticalCount } = useStockAlerts();

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <i className="ri-alert-line text-base text-amber-500"></i>
          <h3 className="text-slate-800 font-bold text-base">Low Stock Alerts</h3>
          {criticalCount > 0 && (
            <span className="bg-red-500 text-white text-[11px] font-bold min-w-[20px] h-5 px-1.5 inline-flex items-center justify-center rounded-full tabular-nums">
              {criticalCount}
            </span>
          )}
        </div>
        <Link
          to="/inventory"
          className="text-indigo-600 text-xs font-semibold hover:text-indigo-700 hover:underline whitespace-nowrap rounded-md px-1.5 py-1"
        >
          View All
        </Link>
      </div>

      {activeAlerts.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-6">
          <i className="ri-checkbox-circle-line text-3xl text-emerald-500 mb-2"></i>
          <p className="text-slate-700 text-sm font-semibold">All stock levels are healthy</p>
          <p className="text-slate-500 text-xs mt-1">Items below their reorder level will show here.</p>
        </div>
      ) : (
        <ul className="space-y-2.5 overflow-y-auto flex-1">
          {activeAlerts.map((item) => (
            <li
              key={item.id}
              className={`flex items-center gap-3 p-3 rounded-lg border ${severityStyle[item.severity]}`}
            >
              <div className="flex-1 min-w-0">
                <p className="text-slate-800 text-sm font-semibold truncate">{item.name}</p>
                <div className="flex items-center gap-2 mt-1">
                  <span className={`text-[10.5px] font-bold tracking-wide px-1.5 py-0.5 rounded-full ${severityBadge[item.severity]}`}>
                    {item.severity.toUpperCase()}
                  </span>
                  <span className="text-slate-600 text-xs font-mono">{item.stock} / {item.reorder} units</span>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <Link
                  to="/suppliers"
                  className="text-xs border border-amber-300 bg-white/60 text-amber-800 px-2.5 h-7 inline-flex items-center rounded-md hover:bg-amber-100 transition-colors font-semibold whitespace-nowrap"
                >
                  Reorder
                </Link>
                <button
                  onClick={() => dismissAlert(item.id)}
                  className="w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/80 transition-colors cursor-pointer"
                  title="Dismiss"
                  aria-label={`Dismiss alert for ${item.name}`}
                >
                  <i className="ri-close-line text-base"></i>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
