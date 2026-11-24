import { Link } from 'react-router-dom';
import type { InvoiceRecord } from '@/types/erp';

interface RecentTransactionsProps {
  invoices: InvoiceRecord[];
}

const statusStyle: Record<string, string> = {
  completed: 'bg-emerald-100 text-emerald-700',
  refunded: 'bg-red-100 text-red-700',
};

const methodIcon: Record<string, string> = {
  Cash: 'ri-money-dollar-circle-line',
  MoMo: 'ri-smartphone-line',
  Cheque: 'ri-draft-line',
  'Bank Transfer': 'ri-bank-line',
};

const money = (v: number) => `₵${v.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const th = 'text-xs font-semibold text-slate-500 uppercase tracking-wide pb-3';

export default function RecentTransactions({ invoices }: RecentTransactionsProps) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-slate-800 font-bold text-base">Recent Transactions</h3>
        <Link
          to="/sales-history"
          className="text-indigo-600 text-xs font-semibold hover:text-indigo-700 hover:underline whitespace-nowrap rounded-md px-1.5 py-1"
        >
          View All
        </Link>
      </div>

      {invoices.length === 0 ? (
        <div className="py-10 text-center border-t border-slate-100">
          <i className="ri-receipt-line text-2xl text-slate-300"></i>
          <p className="text-slate-700 text-sm font-semibold mt-2">No sales yet</p>
          <p className="text-slate-500 text-xs mt-1">Completed sales from the POS will appear here.</p>
        </div>
      ) : (
        <div className="overflow-x-auto -mx-6 px-6">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-100">
                <th className={`text-left ${th}`}>Invoice / Receipt</th>
                <th className={`text-left ${th}`}>Customer</th>
                <th className={`text-left ${th}`}>Date</th>
                <th className={`text-left ${th}`}>Method</th>
                <th className={`text-right ${th}`}>Net Sales</th>
                <th className={`text-right ${th}`}>Margin</th>
                <th className={`text-center ${th}`}>Status</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv, i) => (
                <tr key={inv.invoiceNo} className={`border-b border-slate-100 last:border-0 ${i % 2 === 0 ? '' : 'bg-slate-50/60'}`}>
                  <td className="py-3.5 pr-4 whitespace-nowrap">
                    <span className="text-indigo-600 text-sm font-semibold font-mono">{inv.invoiceNo}</span>
                    <p className="text-slate-500 text-xs font-mono mt-0.5">{inv.receiptNo ?? 'Receipt pending'}</p>
                  </td>
                  <td className="py-3.5 pr-4">
                    <p className="text-slate-800 text-sm font-medium truncate max-w-[14rem]">{inv.customerName}</p>
                    <p className="text-slate-500 text-xs mt-0.5">{inv.cashier}</p>
                  </td>
                  <td className="py-3.5 pr-4 whitespace-nowrap">
                    <span className="text-slate-600 text-sm">{inv.date}</span>
                  </td>
                  <td className="py-3.5 pr-4 whitespace-nowrap">
                    <div className="flex items-center gap-1.5 text-slate-600 text-sm">
                      <i className={`${methodIcon[inv.paymentMethod] ?? 'ri-money-dollar-circle-line'} text-sm text-slate-400`}></i>
                      <span>{inv.paymentMethod}</span>
                    </div>
                  </td>
                  <td className="py-3.5 pr-4 text-right whitespace-nowrap">
                    <span className="text-slate-900 text-sm font-bold font-mono">{money(inv.netSales)}</span>
                  </td>
                  <td className="py-3.5 pr-4 text-right whitespace-nowrap">
                    <span className="text-emerald-700 text-sm font-semibold font-mono">{money(inv.grossMargin)}</span>
                  </td>
                  <td className="py-3.5 text-center">
                    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full capitalize ${statusStyle[inv.status] ?? 'bg-slate-100 text-slate-600'}`}>
                      {inv.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
