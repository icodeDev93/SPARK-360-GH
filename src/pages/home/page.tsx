import AppLayout from '@/components/feature/AppLayout';
import KpiCard from './components/KpiCard';
import SalesChart from './components/SalesChart';
import StockAlerts from './components/StockAlerts';
import RecentTransactions from './components/RecentTransactions';
import PayrollDue from './components/PayrollDue';
import { useSalesLog } from '@/hooks/useSalesLog';
import { useExpenses } from '@/hooks/useExpenses';
import { useAuth } from '@/hooks/useAuth';
import { useInventory } from '@/hooks/useInventory';
import { calcKpiSummary, calcMonthlyPerformance } from '@/services/dashboardService';
import { Link } from 'react-router-dom';

const CURRENT_YEAR = new Date().getFullYear();
const TODAY = new Date().toISOString().split('T')[0];

const KPI_CONFIG = [
  { key: 'totalRevenue',   label: 'Total Revenue',   icon: 'ri-shopping-bag-3-line',        color: 'indigo' },
  { key: 'grossMargin',    label: 'Gross Margin',     icon: 'ri-line-chart-line',             color: 'emerald' },
  { key: 'totalExpenses',  label: 'Total Expenses',   icon: 'ri-money-dollar-circle-line',    color: 'amber' },
  { key: 'netProfit',      label: 'Net Profit',       icon: 'ri-funds-line',                  color: 'violet' },
] as const;

function fmt(val: number) {
  const abs = Math.abs(val).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return val < 0 ? `−₵${abs}` : `₵${abs}`;
}

function calcCreditOutstanding(invoices: ReturnType<typeof useSalesLog>['invoices']) {
  return invoices
    .filter((inv) => inv.balanceDue > 0.005)
    .reduce((sum, inv) => sum + inv.balanceDue, 0);
}

export default function DashboardPage() {
  const { invoices } = useSalesLog();
  const { expenses } = useExpenses();
  const { currentUser, hasPermission } = useAuth();
  const { items: inventoryItems } = useInventory();

  const isAttendant = currentUser?.role === 'cashier';

  // Attendants see only their own sales for today; DB data is untouched
  const scopedInvoices = isAttendant
    ? invoices.filter((inv) => inv.date === TODAY && inv.cashier === currentUser?.name)
    : invoices;
  const scopedExpenses = isAttendant ? [] : expenses;

  const kpi = {
    ...calcKpiSummary(inventoryItems, scopedInvoices, scopedExpenses),
    creditOutstanding: calcCreditOutstanding(invoices),
  };
  const monthlyData = calcMonthlyPerformance(scopedInvoices, scopedExpenses, CURRENT_YEAR);
  const recentInvoices = scopedInvoices.slice(0, 6);
  const recentItems = inventoryItems.slice(0, 4);

  const hasCredit = kpi.creditOutstanding > 0;

  return (
    <AppLayout>
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {KPI_CONFIG.map(({ key, label, icon, color }) => {
          const negative = key === 'netProfit' && kpi[key] < 0;
          return (
            <KpiCard
              key={key}
              label={label}
              value={fmt(kpi[key])}
              icon={icon}
              color={color}
              tone={negative ? 'negative' : undefined}
              hint={negative ? 'Expenses exceed margin' : undefined}
            />
          );
        })}
      </div>

      {/* Stock Value + Credit Outstanding banners */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
        <Link
          to="/inventory"
          className="group bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl px-6 py-3.5 flex items-center justify-between gap-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center flex-shrink-0">
              <i className="ri-archive-stack-line text-lg"></i>
            </span>
            <span className="text-sm font-semibold truncate">Total Stock Value</span>
          </div>
          <span className="text-xl font-bold font-mono whitespace-nowrap">{fmt(kpi.totalStockValue)}</span>
        </Link>
        <Link
          to="/credit"
          className={`group rounded-xl px-6 py-3.5 flex items-center justify-between gap-4 transition-colors ${
            hasCredit
              ? 'bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]'
              : 'bg-slate-500 hover:bg-slate-600 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${hasCredit ? 'bg-amber-950/10' : 'bg-white/15'}`}>
              <i className="ri-hand-coin-line text-lg"></i>
            </span>
            <span className="text-sm font-semibold truncate">Credit Outstanding</span>
          </div>
          <span className="text-xl font-bold font-mono whitespace-nowrap">{fmt(kpi.creditOutstanding)}</span>
        </Link>
      </div>

      {!isAttendant && hasPermission('payroll') && <PayrollDue />}

      {/* Chart + Stock Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 mb-6">
        <div className="lg:col-span-3">
          <SalesChart data={monthlyData} />
        </div>
        <div className="lg:col-span-2">
          <StockAlerts />
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="mb-6">
        <RecentTransactions invoices={recentInvoices} />
      </div>

      {/* Recently Added Items */}
      <div className="bg-white rounded-xl border border-slate-200 p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-slate-800 font-bold text-base">Recently Added Items</h3>
          <Link
            to="/inventory"
            className="text-indigo-600 text-xs font-semibold hover:text-indigo-700 hover:underline whitespace-nowrap rounded-md px-1.5 py-1"
          >
            View Inventory
          </Link>
        </div>
        {recentItems.length === 0 ? (
          <p className="text-slate-500 text-sm py-6 text-center">No products yet. Add your first item from Inventory.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {recentItems.map((item) => (
              <Link
                to="/inventory"
                key={item.itemId}
                className="flex items-center gap-3 p-3 border border-slate-200 rounded-lg hover:border-indigo-200 hover:bg-indigo-50/40 transition-colors min-w-0"
              >
                <div className="w-12 h-12 flex-shrink-0 rounded-lg bg-slate-100 overflow-hidden flex items-center justify-center">
                  {item.image ? (
                    <img src={item.image} alt={item.productName} className="w-full h-full object-cover" />
                  ) : (
                    <i className="ri-box-3-line text-xl text-slate-400"></i>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-slate-800 text-sm font-semibold truncate">{item.productName}</p>
                  <p className="text-slate-500 text-xs truncate">{item.category}</p>
                  <p className="text-indigo-600 text-sm font-bold font-mono mt-0.5">{fmt(item.sellingPrice)}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
