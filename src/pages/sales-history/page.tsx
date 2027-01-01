import ReasonField, { REASON_MISSING } from '@/components/feature/ReasonField';
import RowActions from '@/components/ui/RowActions';
import { useState, useEffect, useRef } from 'react';
import AppLayout from '@/components/feature/AppLayout';
import CreditPaymentHistory from '@/components/feature/CreditPaymentHistory';
import { useSalesLog } from '@/hooks/useSalesLog';
import { useAuth } from '@/hooks/useAuth';
import { useApprovalRequests, type ApprovalRequest } from '@/hooks/useApprovalRequests';
import RequestsTab from './components/RequestsTab';
import { useSearchParams } from 'react-router-dom';
import type { InvoiceRecord, PaymentMethod } from '@/types/erp';
import { writeLog } from '@/lib/activityLog';
import Paginator from '@/components/ui/Paginator';
import BulkActionBar from '@/components/ui/BulkActionBar';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import CreditPaymentReceiptModal, { type CreditPaymentReceipt } from '@/pages/credit/components/CreditPaymentReceiptModal';
import ReceiptModal from '@/pages/pos/components/ReceiptModal';
import {
  dateRangeLabel,
  exportRowsCsv,
  exportRowsPdf,
  formatCurrency,
  isWithinDateRange,
  type ExportColumn,
} from '@/lib/exportRecords';

type StatusFilter = 'all' | 'completed' | 'credit' | 'refunded';
const CASH_METHODS: Exclude<PaymentMethod, 'Credit'>[] = ['Cash', 'MoMo', 'Cheque', 'Bank Transfer'];

const PAGE_SIZE = 20;

const PAYMENT_ICONS: Record<string, string> = {
  Cash:            'ri-money-dollar-circle-line',
  MoMo:            'ri-smartphone-line',
  Cheque:          'ri-draft-line',
  'Bank Transfer': 'ri-bank-line',
  Credit:          'ri-hand-coin-line',
};

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }).toLowerCase();
}

function fmt(n: number) {
  return `₵${n.toLocaleString('en-GH', { minimumFractionDigits: 2 })}`;
}

export default function SalesHistoryPage() {
  const { invoices, creditPayments, refund, deleteInvoice, recordCreditPayment, processReturn } = useSalesLog();
  const { currentUser, hasPermission } = useAuth();
  const canExport = hasPermission('export');
  // Refunds, returns and deleting sales. Without the right, staff send a request instead.
  const canVoid = hasPermission('void-sales');
  const canApprove = canVoid && hasPermission('approve');
  // Deleting a sale is manager-level work in the database.
  const canDeleteSales = canVoid && currentUser?.role !== 'cashier';
  const { pending, requestApproval, cancel: cancelRequest } = useApprovalRequests({ name: 'sales-history-approvals' });
  // Sales or Requests, kept in the address (?tab=requests) so alerts can link straight to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: 'sales' | 'requests' = searchParams.get('tab') === 'requests' ? 'requests' : 'sales';
  const setTab = (next: 'sales' | 'requests') => setSearchParams(next === 'requests' ? { tab: 'requests' } : {}, { replace: true });
  // Approvers count everyone's waiting requests; others count their own.
  const waitingCount = canApprove ? pending.length : pending.filter((r) => r.requestedBy === currentUser?.id).length;
  const pendingFor = (invoiceNo: string): ApprovalRequest | undefined => pending.find((r) => r.invoiceNo === invoiceNo);
  const [requestReason, setRequestReason] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState('');
  const { showFeedback } = useFeedbackModal();
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRecord | null>(null);
  const [printReceiptInvoice, setPrintReceiptInvoice] = useState<InvoiceRecord | null>(null);
  const [refundTarget, setRefundTarget] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceRecord | null>(null);
  const [markPaidTarget, setMarkPaidTarget] = useState<InvoiceRecord | null>(null);
  const [paymentBackInvoice, setPaymentBackInvoice] = useState<InvoiceRecord | null>(null);
  const [markPaidMethod, setMarkPaidMethod] = useState<Exclude<PaymentMethod, 'Credit'>>('Cash');
  const [markPaidAmount, setMarkPaidAmount] = useState('');
  const [recordingPayment, setRecordingPayment] = useState(false);
  const paymentSubmitRef = useRef(false);
  const [paymentReceipt, setPaymentReceipt] = useState<CreditPaymentReceipt | null>(null);
  const [returnInvoice, setReturnInvoice] = useState<InvoiceRecord | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('all');
  const [filterPayment, setFilterPayment] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  useEffect(() => { setPage(1); }, [filterStatus, filterPayment, searchQuery, startDate, endDate]);

  const today = new Date().toISOString().split('T')[0];
  const isAttendant = currentUser?.role === 'cashier';

  // Attendants see only their own sales for today
  const baseInvoices = isAttendant
    ? invoices.filter((inv) => inv.date === today && inv.cashier === currentUser?.name)
    : invoices;

  const filtered = baseInvoices.filter((inv) => {
    const matchStatus  = filterStatus === 'all' || inv.status === filterStatus;
    const matchPayment = filterPayment === 'all' || inv.paymentMethod === filterPayment;
    const q = searchQuery.toLowerCase();
    const matchSearch  =
      (inv.receiptNo ?? '').toLowerCase().includes(q) ||
      inv.invoiceNo.toLowerCase().includes(q) ||
      inv.customerName.toLowerCase().includes(q) ||
      inv.cashier.toLowerCase().includes(q) ||
      inv.items.some((i) => i.productName.toLowerCase().includes(q));
    const matchDate = isWithinDateRange(inv.date, startDate, endDate);
    return matchStatus && matchPayment && matchSearch && matchDate;
  });

  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selectedInvoices = baseInvoices.filter((invoice) => selectedIds.includes(invoice.invoiceNo));
  const visibleIds = paginated.map((invoice) => invoice.invoiceNo);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((invoiceNo) => invoiceNo !== id) : [...prev, id]);
  };

  const toggleVisibleSelection = () => {
    setSelectedIds((prev) => {
      if (allVisibleSelected) return prev.filter((id) => !visibleIds.includes(id));
      return Array.from(new Set([...prev, ...visibleIds]));
    });
  };

  const handleBulkDelete = async () => {
    if (bulkDeleting || selectedInvoices.length === 0) return;
    setBulkDeleting(true);
    for (const invoice of selectedInvoices) {
      await deleteInvoice(invoice.invoiceNo);
    }
    if (currentUser) writeLog(currentUser, {
      category: 'sales',
      action: 'delete',
      description: `Bulk deleted ${selectedInvoices.length} sale record(s): ${selectedInvoices.map((invoice) => invoice.invoiceNo).join(', ')}`,
    });
    showFeedback({
      title: 'Sales Deleted',
      message: `${selectedInvoices.length} sale record${selectedInvoices.length === 1 ? '' : 's'} removed successfully.`,
      buttonLabel: 'Continue',
      kind: 'deleted',
    });
    setSelectedIds([]);
    setBulkDeleteOpen(false);
    setBulkDeleting(false);
  };

  const totalRevenue    = baseInvoices.filter((i) => i.status === 'completed').reduce((s, i) => s + i.netSales, 0);
  const todayCount      = baseInvoices.filter((i) => i.date === today).length;
  const refundedCount   = baseInvoices.filter((i) => i.status === 'refunded').length;
  const creditOutstanding = baseInvoices.filter((i) => i.status === 'credit').reduce((s, i) => s + i.balanceDue, 0);

  const salesColumns: ExportColumn<InvoiceRecord>[] = [
    { header: 'Invoice No.', value: (invoice) => invoice.invoiceNo },
    { header: 'Receipt No.', value: (invoice) => invoice.receiptNo ?? 'Pending payment' },
    { header: 'Date', value: (invoice) => formatDate(invoice.date) },
    { header: 'Time', value: (invoice) => formatTime(invoice.time) },
    { header: 'Customer', value: (invoice) => invoice.customerName },
    { header: 'Items', value: (invoice) => invoice.items.map((item) => `${item.productName} [${item.netQty} pcs]`).join(', ') },
    { header: 'Cashier', value: (invoice) => invoice.cashier },
    { header: 'Payment Method', value: (invoice) => invoice.paymentMethod },
    { header: 'Net Sales', value: (invoice) => formatCurrency(invoice.netSales) },
    { header: 'Amount Paid', value: (invoice) => formatCurrency(invoice.amountPaid) },
    { header: 'Balance Due', value: (invoice) => formatCurrency(invoice.balanceDue) },
    { header: 'Total Cost', value: (invoice) => formatCurrency(invoice.totalCost) },
    { header: 'Gross Margin', value: (invoice) => formatCurrency(invoice.grossMargin) },
    { header: 'Status', value: (invoice) => invoice.status },
  ];

  const exportSalesHistory = (format: 'csv' | 'pdf') => {
    const completedTotal = filtered
      .filter((invoice) => invoice.status === 'completed')
      .reduce((sum, invoice) => sum + invoice.netSales, 0);
    const creditTotal = filtered
      .filter((invoice) => invoice.status === 'credit')
      .reduce((sum, invoice) => sum + invoice.balanceDue, 0);
    const options = {
      title: 'Sales History Report',
      filename: `sales-history-${new Date().toISOString().slice(0, 10)}`,
      subtitle: dateRangeLabel(startDate, endDate),
      columns: salesColumns,
      rows: filtered,
      totals: [
        { label: 'Transactions', value: String(filtered.length) },
        { label: 'Completed Sales', value: formatCurrency(completedTotal) },
        { label: 'Credit Outstanding', value: formatCurrency(creditTotal) },
      ],
    };
    if (format === 'csv') exportRowsCsv(options);
    else exportRowsPdf(options);
  };

  const summaryCards = [
    { label: 'Total Transactions', value: String(baseInvoices.length), icon: 'ri-receipt-line',       color: 'bg-indigo-50 text-indigo-600' },
    { label: 'Total Revenue',      value: fmt(totalRevenue),           icon: 'ri-funds-line',          color: 'bg-emerald-50 text-emerald-600' },
    { label: 'Credit Outstanding', value: fmt(creditOutstanding),      icon: 'ri-hand-coin-line',      color: 'bg-amber-50 text-amber-600' },
    { label: 'Refunded',           value: String(refundedCount),       icon: 'ri-refund-2-line',       color: 'bg-red-50 text-red-500' },
  ];

  const openPaymentModal = (invoice: InvoiceRecord, backInvoice: InvoiceRecord | null = null) => {
    setPaymentBackInvoice(backInvoice);
    setMarkPaidTarget(invoice);
    setMarkPaidMethod('Cash');
    setMarkPaidAmount(invoice.balanceDue.toFixed(2));
  };

  const backFromPaymentModal = () => {
    if (paymentSubmitRef.current) return;
    const backInvoice = paymentBackInvoice;
    setMarkPaidTarget(null);
    setPaymentBackInvoice(null);
    if (backInvoice) setSelectedInvoice(backInvoice);
  };

  const closePaymentModal = (force = false) => {
    if (paymentSubmitRef.current && !force) return;
    setMarkPaidTarget(null);
    setPaymentBackInvoice(null);
    if (!paymentSubmitRef.current) setRecordingPayment(false);
  };

  const resetRequest = () => { setRequestReason(''); setRequestError(''); setRequestBusy(false); };

  /** Staff without Refunds & returns: send the refund or return for approval. */
  const sendRequest = async (invoice: InvoiceRecord, kind: 'refund' | 'return', lines: { productCode: string; qty: number }[] = []) => {
    if (requestBusy) return false;
    if (!requestReason.trim()) { setRequestError('Say why, so the person approving knows what happened.'); return false; }
    setRequestBusy(true);
    setRequestError('');
    const result = await requestApproval(invoice.invoiceNo, kind, requestReason.trim(), lines);
    setRequestBusy(false);
    if (!result.ok) { setRequestError(result.error); return false; }
    if (currentUser) writeLog(currentUser, {
      category: 'sales', action: 'create',
      description: `Asked for approval to ${kind === 'refund' ? 'refund' : 'return items from'} sale ${invoice.receiptNo ?? invoice.invoiceNo} — ₵${result.request.amount.toFixed(2)}. Reason: ${result.request.reason}`,
    });
    showFeedback({
      title: 'Sent for Approval',
      message: `A manager or the owner will see your request on their screen. You'll be told when they answer.`,
      buttonLabel: 'Continue',
    });
    setRequestReason('');
    return true;
  };

  const withdrawRequest = async (request: ApprovalRequest) => {
    const result = await cancelRequest(request.id);
    if (!result.ok) { showFeedback({ title: 'Could Not Cancel', message: result.error, buttonLabel: 'OK' }); return; }
    if (currentUser) writeLog(currentUser, {
      category: 'sales', action: 'edit',
      description: `Cancelled their ${request.kind === 'refund' ? 'refund' : 'return'} request for sale ${request.invoiceNo}`,
    });
  };

  return (
    <AppLayout>
      {/* Header */}
      <div className="mb-6">
        <h2 className="text-slate-800 font-bold text-xl">Sales History</h2>
        <p className="text-slate-400 text-sm mt-0.5">
          {isAttendant ? 'Your sales transactions for today' : 'All completed POS transactions'}
        </p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 border-b border-slate-200">
        {([
          { key: 'sales', label: 'Sales', icon: 'ri-receipt-line' },
          { key: 'requests', label: canApprove ? 'Refund & return requests' : 'My requests', icon: 'ri-chat-check-line' },
        ] as const).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-2 px-4 py-2.5 -mb-px border-b-2 text-sm font-semibold cursor-pointer whitespace-nowrap ${
              tab === t.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <i className={t.icon}></i>
            {t.label}
            {t.key === 'requests' && waitingCount > 0 && (
              <span className="min-w-[1.25rem] px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold leading-none">{waitingCount}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'requests' && (
        <RequestsTab
          invoices={invoices}
          refund={refund}
          processReturn={processReturn}
          canApprove={canApprove}
          onCancel={withdrawRequest}
        />
      )}

      {tab === 'sales' && (<>
      {canApprove && waitingCount > 0 && (
        <button
          type="button"
          onClick={() => setTab('requests')}
          className="w-full mb-6 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-left cursor-pointer hover:bg-amber-50"
        >
          <span className="w-8 h-8 flex items-center justify-center rounded-lg bg-amber-500 text-white flex-shrink-0"><i className="ri-time-line"></i></span>
          <span className="text-sm text-slate-700 flex-1">
            <span className="font-semibold">{waitingCount} {waitingCount === 1 ? 'request is' : 'requests are'} waiting for your approval.</span>
            <span className="text-slate-500"> Open requests</span>
          </span>
          <i className="ri-arrow-right-line text-slate-400"></i>
        </button>
      )}


      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {summaryCards.map((c) => (
          <div key={c.label} className="bg-white rounded-xl p-5 border border-slate-100 flex items-center gap-4">
            <div className={`w-11 h-11 flex items-center justify-center rounded-xl flex-shrink-0 ${c.color}`}>
              <i className={`${c.icon} text-xl`}></i>
            </div>
            <div>
              <p className="text-slate-500 text-xs font-semibold uppercase tracking-wide">{c.label}</p>
              <p className="text-slate-900 text-xl font-bold mt-0.5 font-mono">{c.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:flex-wrap gap-3 mb-4 min-w-0">
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 flex-1 max-w-xs min-w-0">
          <i className="ri-search-line text-slate-400 text-sm"></i>
          <input
            type="text"
            placeholder="Search receipt, cashier, item..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-transparent text-sm text-slate-600 placeholder-slate-400 outline-none flex-1"
          />
        </div>
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="border border-slate-200 bg-white rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none min-w-0"
          title="Start date"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="border border-slate-200 bg-white rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none min-w-0"
          title="End date"
        />
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
          {canExport && (<>
          <button
            onClick={() => exportSalesHistory('csv')}
            className="flex items-center justify-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
          >
            <i className="ri-file-excel-2-line text-base"></i>
            Export to CSV
          </button>
          <button
            onClick={() => exportSalesHistory('pdf')}
            className="flex items-center justify-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
          >
            <i className="ri-file-pdf-2-line text-base"></i>
            Export to PDF
          </button>
          </>)}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {(['all', 'completed', 'credit', 'refunded'] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => setFilterStatus(s)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                filterStatus === s
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300'
              }`}
            >
              {s === 'all' ? 'All Status' : s === 'credit' ? 'Credit' : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
          <select
            value={filterPayment}
            onChange={(e) => setFilterPayment(e.target.value)}
            className="border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-600 outline-none focus:border-indigo-400 bg-white cursor-pointer"
          >
            <option value="all">All Payments</option>
            <option value="Cash">Cash</option>
            <option value="MoMo">MoMo</option>
            <option value="Cheque">Cheque</option>
            <option value="Bank Transfer">Bank Transfer</option>
            <option value="Credit">Credit</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <BulkActionBar
        selectedCount={selectedIds.length}
        onClear={() => setSelectedIds([])}
        onDelete={canDeleteSales ? () => setBulkDeleteOpen(true) : undefined}
      />
      <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                <th className="text-left px-5 py-3.5">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleVisibleSelection}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    aria-label="Select visible sales"
                  />
                </th>
                {['Invoice No.', 'Receipt No.', 'Date', 'Time', 'Customer', 'Items', 'Cashier', 'Payment', 'Net Sales', 'Margin', 'Status', 'Actions'].map((h) => (
                  <th key={h} className="text-left text-xs font-semibold text-slate-400 uppercase tracking-wide px-5 py-3.5 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-5 py-12 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <i className="ri-receipt-line text-3xl text-slate-300"></i>
                      <p className="text-slate-400 text-sm font-medium">No receipts found</p>
                      <p className="text-slate-300 text-xs">Adjust your filters or complete a sale</p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map((inv, i) => {
                  const totalQty = inv.items.reduce((s, item) => s + item.netQty, 0);
                  return (
                    <tr key={inv.invoiceNo} className={`border-b border-slate-50 hover:bg-slate-50 transition-all ${i % 2 !== 0 ? 'bg-slate-50/40' : ''}`}>
                      <td className="px-5 py-3.5">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(inv.invoiceNo)}
                          onChange={() => toggleSelected(inv.invoiceNo)}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          aria-label={`Select ${inv.invoiceNo}`}
                        />
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-indigo-600 font-bold text-sm font-mono">{inv.invoiceNo}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        {inv.receiptNo ? (
                          <span className="text-slate-700 font-bold text-sm font-mono">{inv.receiptNo}</span>
                        ) : (
                          <span className="text-slate-400 text-xs font-semibold">Pending payment</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <p className="text-slate-700 text-sm font-semibold">{formatDate(inv.date)}</p>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <p className="text-slate-600 text-sm font-mono">{formatTime(inv.time)}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-slate-700 text-sm font-medium">{inv.customerName}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-slate-700 text-sm">
                          {inv.items.slice(0, 2).map((i) => i.productName).join(', ')}
                          {inv.items.length > 2 && <span className="text-slate-400"> +{inv.items.length - 2} more</span>}
                        </p>
                        <p className="text-slate-400 text-xs">{totalQty} units</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-slate-600 text-sm">{inv.cashier}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="flex items-center gap-1.5 text-slate-600 text-sm whitespace-nowrap">
                          <i className={`${PAYMENT_ICONS[inv.paymentMethod] ?? 'ri-money-dollar-circle-line'} text-slate-400 text-sm`}></i>
                          {inv.paymentMethod}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className="text-slate-800 font-bold font-mono text-sm">{fmt(inv.status === 'credit' ? inv.balanceDue : inv.netSales)}</span>
                        {inv.status === 'credit' && inv.amountPaid > 0 && <p className="text-emerald-600 text-xs font-mono">Paid {fmt(inv.amountPaid)}</p>}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className="text-emerald-600 font-semibold font-mono text-sm">{fmt(inv.grossMargin)}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${
                          inv.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-700'
                            : inv.status === 'credit'
                            ? 'bg-violet-100 text-violet-700'
                            : 'bg-red-100 text-red-600'
                        }`}>
                          <i className={`${
                            inv.status === 'completed' ? 'ri-checkbox-circle-line'
                            : inv.status === 'credit' ? 'ri-hand-coin-line'
                            : 'ri-refund-2-line'
                          } text-xs`}></i>
                          {inv.status === 'credit' ? 'Credit' : inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                        </span>
                        {pendingFor(inv.invoiceNo) && (
                          <span
                            className="mt-1 flex w-fit items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700"
                            title={`${pendingFor(inv.invoiceNo)?.requestedByName} asked: ${pendingFor(inv.invoiceNo)?.reason}`}
                          >
                            <i className="ri-time-line"></i>
                            {pendingFor(inv.invoiceNo)?.kind === 'refund' ? 'Refund' : 'Return'} awaiting approval
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <RowActions
                          label={`Actions for ${inv.invoiceNo}`}
                          actions={[
                            { label: 'View details', icon: 'ri-eye-line', onClick: () => setSelectedInvoice(inv) },
                            inv.status === 'completed' && !!inv.receiptNo && { label: 'Print receipt', icon: 'ri-printer-line', onClick: () => setPrintReceiptInvoice(inv) },
                            !pendingFor(inv.invoiceNo) && (inv.status === 'completed' || inv.status === 'credit') && { label: canVoid ? 'Return items' : 'Ask to return items', icon: 'ri-arrow-go-back-line', onClick: () => { setReturnInvoice(inv); setReturnQtys({}); resetRequest(); } },
                            inv.status === 'credit' && { label: 'Mark as paid', icon: 'ri-checkbox-circle-line', onClick: () => openPaymentModal(inv) },
                            !pendingFor(inv.invoiceNo) && inv.status === 'completed' && { label: canVoid ? 'Mark as refunded' : 'Ask for a refund', icon: 'ri-refund-2-line', onClick: () => { setRefundTarget(inv.invoiceNo); resetRequest(); } },
                            pendingFor(inv.invoiceNo)?.requestedBy === currentUser?.id && { label: 'Cancel my request', icon: 'ri-close-circle-line', onClick: () => { const r = pendingFor(inv.invoiceNo); if (r) void withdrawRequest(r); } },
                            canDeleteSales && { label: 'Delete record', icon: 'ri-delete-bin-line', danger: true, onClick: () => setDeleteTarget(inv) },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Paginator
          page={page}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
          onPrev={() => setPage((p) => p - 1)}
          onNext={() => setPage((p) => p + 1)}
        />
      </div>
      </>)}

      {/* Sale Detail Modal */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-800 font-bold text-base">Sale Details</h2>
                <p className="text-indigo-600 text-xs font-bold font-mono mt-0.5">{selectedInvoice.invoiceNo}</p>
              </div>
              <button aria-label="Close"
                onClick={() => setSelectedInvoice(null)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer"
              >
                <i className="ri-close-line text-lg"></i>
              </button>
            </div>

            <div className="px-6 py-5 space-y-4 max-h-[70vh] overflow-y-auto">
              {/* Meta */}
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-slate-400 text-xs mb-0.5">Date</p>
                  <p className="text-slate-700 font-semibold">{formatDate(selectedInvoice.date)}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-xs mb-0.5">Customer</p>
                  <p className="text-slate-700 font-semibold">{selectedInvoice.customerName}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-xs mb-0.5">Cashier</p>
                  <p className="text-slate-700 font-semibold">{selectedInvoice.cashier}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-xs mb-0.5">Receipt</p>
                  <p className="text-slate-700 font-semibold">{selectedInvoice.receiptNo ?? 'Pending payment'}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-xs mb-0.5">Payment</p>
                  <p className="text-slate-700 font-semibold">{selectedInvoice.paymentMethod}</p>
                </div>
              </div>

              {/* Line items */}
              <div className="border-t border-slate-100 pt-4">
                <p className="text-slate-500 text-xs font-semibold uppercase tracking-wide mb-3">Line Items</p>
                <div className="space-y-2">
                  {selectedInvoice.items.map((item) => (
                    <div key={item.productId} className="flex items-start justify-between text-sm gap-4">
                      <div className="flex-1 min-w-0">
                        <p className="text-slate-700 font-semibold truncate">{item.productName}</p>
                        <p className="text-slate-400 text-xs">
                          ₵{item.unitPrice.toFixed(2)} × {item.netQty} units
                          {item.returnsQty > 0 && <span className="text-red-400 ml-1">({item.returnsQty} returned)</span>}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-slate-800 font-bold font-mono">{fmt(item.netSales)}</p>
                        <p className="text-emerald-600 text-xs font-mono">+{fmt(item.grossMargin)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals */}
              <div className="bg-slate-50 rounded-xl p-4 space-y-2 text-sm">
                <div className="flex justify-between text-slate-500">
                  <span>Total Cost</span>
                  <span className="font-mono">{fmt(selectedInvoice.totalCost)}</span>
                </div>
                <div className="flex justify-between text-emerald-600">
                  <span>Gross Margin</span>
                  <span className="font-mono">{fmt(selectedInvoice.grossMargin)}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-800 pt-2 border-t border-slate-200">
                  <span>{selectedInvoice.status === 'credit' ? 'Balance Due' : 'Net Sales'}</span>
                  <span className="font-mono text-indigo-600 text-base">{fmt(selectedInvoice.status === 'credit' ? selectedInvoice.balanceDue : selectedInvoice.netSales)}</span>
                </div>
                {selectedInvoice.status === 'credit' && selectedInvoice.amountPaid > 0 && (
                  <div className="flex justify-between text-emerald-600 text-sm">
                    <span>Amount Paid</span>
                    <span className="font-mono">{fmt(selectedInvoice.amountPaid)}</span>
                  </div>
                )}
              </div>

              {(selectedInvoice.paymentMethod === 'Credit' || selectedInvoice.amountPaid > 0) && (
                <CreditPaymentHistory invoice={selectedInvoice} payments={creditPayments} />
              )}

              <div className="flex justify-center">
                <span className={`inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-1.5 rounded-full ${
                  selectedInvoice.status === 'completed'
                    ? 'bg-emerald-100 text-emerald-700'
                    : selectedInvoice.status === 'credit'
                    ? 'bg-violet-100 text-violet-700'
                    : 'bg-red-100 text-red-600'
                }`}>
                  <i className={`${
                    selectedInvoice.status === 'completed' ? 'ri-checkbox-circle-fill'
                    : selectedInvoice.status === 'credit' ? 'ri-hand-coin-line'
                    : 'ri-refund-2-line'
                  } text-sm`}></i>
                  {selectedInvoice.status === 'credit' ? 'Credit (Unpaid)' : selectedInvoice.status.charAt(0).toUpperCase() + selectedInvoice.status.slice(1)}
                </span>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-100 flex gap-3">
              <button
                onClick={() => setSelectedInvoice(null)}
                className="flex-1 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-sm font-bold cursor-pointer transition-all"
              >
                Close
              </button>
              {selectedInvoice.status === 'credit' && (
                <button
                  onClick={() => { openPaymentModal(selectedInvoice, selectedInvoice); setSelectedInvoice(null); }}
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-bold cursor-pointer transition-all"
                >
                  Record Payment
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm mx-4">
            <div className="w-12 h-12 flex items-center justify-center bg-red-100 rounded-xl mb-4">
              <i className="ri-delete-bin-line text-red-500 text-xl"></i>
            </div>
            <h3 className="text-slate-800 font-bold text-base mb-2">Delete Sale Record?</h3>
            <p className="text-slate-500 text-sm mb-2 leading-relaxed">
              Invoice <span className="font-bold text-indigo-600">{deleteTarget.invoiceNo}</span> for{' '}
              <span className="font-bold text-slate-700">{deleteTarget.customerName}</span> will be permanently removed.
            </p>
            <p className="text-slate-400 text-xs mb-6">This action cannot be undone.</p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  deleteInvoice(deleteTarget.invoiceNo);
                  if (currentUser) writeLog(currentUser, {
                    category: 'sales', action: 'delete',
                    description: `Deleted sale ${deleteTarget.invoiceNo} for ${deleteTarget.customerName} — ₵${deleteTarget.netSales.toFixed(2)}`,
                  });
                  showFeedback({
                    title: 'Sale Deleted',
                    message: `${deleteTarget.invoiceNo} has been removed successfully.`,
                    buttonLabel: 'Continue',
                    kind: 'deleted',
                  });
                  setDeleteTarget(null);
                }}
                className="flex-1 py-2.5 rounded-lg bg-red-500 hover:bg-red-600 text-white text-sm font-bold cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm mx-4">
            <div className="w-12 h-12 flex items-center justify-center bg-red-100 rounded-xl mb-4">
              <i className="ri-delete-bin-line text-red-500 text-xl"></i>
            </div>
            <h3 className="text-slate-800 font-bold text-base mb-2">Delete Selected Sales?</h3>
            <p className="text-slate-500 text-sm mb-2 leading-relaxed">
              {selectedInvoices.length} sale record{selectedInvoices.length === 1 ? '' : 's'} will be permanently removed.
            </p>
            <p className="text-slate-400 text-xs mb-6">Related line items, receipts, and credit payments will also be removed.</p>
            <div className="flex gap-3">
              <button
                onClick={() => setBulkDeleteOpen(false)}
                disabled={bulkDeleting}
                className="flex-1 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
                className="flex-1 py-2.5 rounded-lg bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
              >
                {bulkDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mark as Paid Modal */}
      {markPaidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="relative bg-white rounded-2xl p-6 w-full max-w-sm mx-4">
            <button
              type="button"
              onClick={backFromPaymentModal}
              disabled={recordingPayment}
              className="absolute left-4 top-4 h-8 flex items-center gap-1.5 rounded-lg px-2 text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
              aria-label="Back"
              title="Back"
            >
              <i className="ri-arrow-left-line text-lg"></i>
              <span className="text-xs font-bold">Back</span>
            </button>
            <div className="w-12 h-12 flex items-center justify-center bg-emerald-100 rounded-xl mb-4 mt-8">
              <i className="ri-checkbox-circle-line text-emerald-600 text-xl"></i>
            </div>
            <h3 className="text-slate-800 font-bold text-base mb-1">Record Credit Payment</h3>
            <p className="text-slate-500 text-sm mb-4">
              Invoice <span className="font-bold text-indigo-600">{markPaidTarget.invoiceNo}</span> — <span className="font-bold text-slate-700">{fmt(markPaidTarget.balanceDue)}</span>
              <br />
              <span className="text-slate-400 text-xs">Each payment generates its own receipt.</span>
            </p>
            <div className="mb-4">
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Amount (₵)</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                max={markPaidTarget.balanceDue}
                value={markPaidAmount}
                onChange={(e) => setMarkPaidAmount(e.target.value)}
                placeholder={`Max: ${fmt(markPaidTarget.balanceDue)}`}
                className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 font-mono"
              />
            </div>
            <div className="mb-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Payment Received Via</p>
              <div className="grid grid-cols-2 gap-2">
                {CASH_METHODS.map((m) => (
                  <button
                    key={m}
                    onClick={() => setMarkPaidMethod(m)}
                    className={`py-2 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                      markPaidMethod === m
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => closePaymentModal()}
                disabled={recordingPayment}
                className="flex-1 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Cancel
              </button>
                <button
                onClick={async () => {
                  if (paymentSubmitRef.current) return;
                  const amount = Math.min(markPaidTarget.balanceDue, Math.max(0, parseFloat(markPaidAmount) || 0));
                  if (amount <= 0) return;
                  const target = markPaidTarget;
                  const previousPaid = target.amountPaid;
                  try {
                    paymentSubmitRef.current = true;
                    setRecordingPayment(true);
                    const payment = await recordCreditPayment(target.invoiceNo, amount, markPaidMethod);
                    if (!payment) return;
                    if (currentUser) writeLog(currentUser, {
                      category: 'credit', action: 'edit',
                      description: `Recorded ${fmt(amount)} payment for credit invoice ${target.invoiceNo} with receipt ${payment.receiptNo} via ${markPaidMethod}`,
                    });
                    setPaymentReceipt({
                      receiptNo: payment.receiptNo,
                      invoiceNo: target.invoiceNo,
                      customerName: target.customerName,
                      invoiceDate: target.date,
                      paymentDate: new Date().toISOString(),
                      paymentMethod: markPaidMethod,
                      cashier: currentUser?.name ?? target.cashier,
                      invoiceTotal: target.netSales,
                      previousPaid,
                      amountPaid: amount,
                      totalPaid: previousPaid + amount,
                      balanceLeft: payment.remainingBalance,
                    });
                    closePaymentModal(true);
                  } finally {
                    paymentSubmitRef.current = false;
                    setRecordingPayment(false);
                  }
                }}
                disabled={recordingPayment || !markPaidAmount || parseFloat(markPaidAmount) <= 0 || parseFloat(markPaidAmount) > markPaidTarget.balanceDue}
                className="flex-1 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-bold cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {recordingPayment && <i className="ri-loader-4-line animate-spin text-base"></i>}
                {recordingPayment ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Return Items Modal */}
      {returnInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-800 font-bold text-base">{canVoid ? 'Return Items' : 'Ask to Return Items'}</h2>
                <p className="text-indigo-600 text-xs font-bold font-mono mt-0.5">{returnInvoice.invoiceNo} — {returnInvoice.customerName}</p>
              </div>
              <button aria-label="Close" onClick={() => setReturnInvoice(null)} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer">
                <i className="ri-close-line text-lg"></i>
              </button>
            </div>
            <div className="px-6 py-4 max-h-[50vh] overflow-y-auto space-y-3">
              {returnInvoice.items.map((item) => {
                const maxReturn = item.qty - item.returnsQty;
                return (
                  <div key={item.productId} className="flex items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <p className="text-slate-800 text-sm font-semibold truncate">{item.productName}</p>
                      <p className="text-slate-400 text-xs">
                        Sold: {item.qty} · Returned: {item.returnsQty} · Available: {maxReturn}
                      </p>
                    </div>
                    {maxReturn > 0 ? (
                      <input
                        type="number"
                        min={0}
                        max={maxReturn}
                        value={returnQtys[item.productId] ?? 0}
                        onChange={(e) => setReturnQtys((prev) => ({
                          ...prev,
                          [item.productId]: Math.min(maxReturn, Math.max(0, Number(e.target.value))),
                        }))}
                        className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-center font-mono outline-none focus:border-indigo-400"
                      />
                    ) : (
                      <span className="text-slate-400 text-xs">Fully returned</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="px-6 py-4 border-t border-slate-100">
              <ReasonField forApprover={!canVoid} value={requestReason} onChange={(v) => { setRequestReason(v); setRequestError(''); }} error={requestError} />
              <p className="text-slate-400 text-xs mb-3">
                {canVoid ? 'Returned items will be added back to inventory.' : 'A manager or the owner approves it, then the items go back into stock.'}
                {canVoid && returnInvoice.status === 'credit' && ' Customer\'s outstanding balance will be reduced.'}
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setReturnInvoice(null)}
                  className="flex-1 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    const returns = Object.entries(returnQtys)
                      .filter(([, qty]) => qty > 0)
                      .map(([productId, returnQty]) => ({ productId, returnQty }));
                    if (returns.length === 0) { setReturnInvoice(null); return; }
                    if (!canVoid) {
                      const sent = await sendRequest(returnInvoice, 'return', returns.map((r) => ({ productCode: r.productId, qty: r.returnQty })));
                      if (sent) { setReturnInvoice(null); setReturnQtys({}); }
                      return;
                    }
                    const reason = requestReason.trim();
                    if (!reason) { setRequestError(REASON_MISSING); return; }
                    await processReturn(returnInvoice.invoiceNo, returns);
                    if (currentUser) writeLog(currentUser, {
                      category: 'sales', action: 'refund',
                      description: `Processed return on ${returnInvoice.invoiceNo} for ${returnInvoice.customerName} — ${returns.length} item(s) returned. Reason: ${reason}`,
                    });
                    setRequestReason('');
                    showFeedback({
                      title: 'Return Recorded',
                      message: `Return has been processed for ${returnInvoice.invoiceNo}.`,
                      buttonLabel: 'Continue',
                    });
                    setReturnInvoice(null);
                    setReturnQtys({});
                  }}
                  disabled={requestBusy || Object.values(returnQtys).every((q) => q <= 0)}
                  className="flex-1 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-bold cursor-pointer"
                >
                  {canVoid ? 'Confirm Returns' : requestBusy ? 'Sending…' : 'Send for Approval'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Refund Confirm Modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm mx-4">
            <div className="w-12 h-12 flex items-center justify-center bg-amber-100 rounded-xl mb-4">
              <i className="ri-refund-2-line text-amber-600 text-xl"></i>
            </div>
            <h3 className="text-slate-800 font-bold text-base mb-2">{canVoid ? 'Mark as Refunded?' : 'Ask for a Refund'}</h3>
            <p className="text-slate-500 text-sm mb-2 leading-relaxed">
              Receipt <span className="font-bold text-indigo-600">{invoices.find((inv) => inv.invoiceNo === refundTarget)?.receiptNo ?? refundTarget}</span>
              {canVoid ? ' will be marked as refunded.' : ' will be refunded once a manager or the owner approves.'}
            </p>
            <div className="mb-5">
              <ReasonField forApprover={!canVoid} value={requestReason} onChange={(v) => { setRequestReason(v); setRequestError(''); }} error={requestError} />
              {canVoid && <p className="text-slate-400 text-xs">This action cannot be undone.</p>}
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setRefundTarget(null)}
                className="flex-1 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={requestBusy}
                onClick={async () => {
                  const inv = invoices.find((i) => i.invoiceNo === refundTarget);
                  if (!canVoid) {
                    if (inv && await sendRequest(inv, 'refund')) setRefundTarget(null);
                    return;
                  }
                  const reason = requestReason.trim();
                  if (!reason) { setRequestError(REASON_MISSING); return; }
                  refund(refundTarget);
                  if (currentUser && inv) writeLog(currentUser, {
                    category: 'sales', action: 'refund',
                    description: `Refunded sale ${inv.receiptNo ?? inv.invoiceNo} for ${inv.customerName} — ₵${inv.netSales.toFixed(2)} (${inv.paymentMethod}). Reason: ${reason}`,
                  });
                  setRequestReason('');
                  showFeedback({
                    title: 'Sale Refunded',
                    message: `${inv?.invoiceNo ?? 'The sale'} has been marked as refunded.`,
                    buttonLabel: 'Continue',
                  });
                  setRefundTarget(null);
                }}
                className="flex-1 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
              >
                {canVoid ? 'Confirm Refund' : requestBusy ? 'Sending…' : 'Send for Approval'}
              </button>
            </div>
          </div>
        </div>
      )}

      {paymentReceipt && (
        <CreditPaymentReceiptModal
          receipt={paymentReceipt}
          onClose={() => setPaymentReceipt(null)}
        />
      )}

      {printReceiptInvoice?.receiptNo && (
        <ReceiptModal
          items={printReceiptInvoice.items.map((item) => ({
            id: item.productId,
            name: item.productName,
            price: item.unitPrice,
            costPrice: item.costPrice,
            qty: item.netQty,
            stock: item.netQty,
            image: '',
          }))}
          subtotal={printReceiptInvoice.subtotal ?? printReceiptInvoice.netSales}
          tax={printReceiptInvoice.taxAmount ?? 0}
          discountAmt={printReceiptInvoice.discountAmount ?? 0}
          grandTotal={printReceiptInvoice.netSales}
          discount={0}
          receiptNo={printReceiptInvoice.receiptNo}
          paymentMethod={printReceiptInvoice.paymentMethod}
          customerName={printReceiptInvoice.customerName}
          saleTime={printReceiptInvoice.time || printReceiptInvoice.date}
          onClose={() => setPrintReceiptInvoice(null)}
          onNewSale={() => setPrintReceiptInvoice(null)}
          newSaleLabel="Close"
          reprint
        />
      )}
    </AppLayout>
  );
}
