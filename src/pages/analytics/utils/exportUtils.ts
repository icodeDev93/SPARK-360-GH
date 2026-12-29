import type { SaleRecord } from '@/hooks/useSalesLog';
import type { ExpenseRecord, InventoryItem, InvoiceRecord } from '@/types/erp';
import { inventoryItems } from '@/mocks/inventory';
import { printHtml } from '@/lib/printDocument';
import { exportPermitted } from '@/lib/exportAccess';
import { logActivity } from '@/lib/activityLog';
import { downloadsAllowed } from '@/lib/readOnlyGate';
import { cleanExportText, type ExportBusinessDetails } from '@/lib/exportRecords';
import { calcRetailStockValue, calcStockValue } from '@/services/inventoryService';

// ─── CSV helpers ────────────────────────────────────────────────────────────

function escapeCSV(val: string | number): string {
  const str = cleanExportText(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCSV(headers: string[], rows: (string | number)[][]): string {
  const lines = [
    headers.map(escapeCSV).join(','),
    ...rows.map((row) => row.map(escapeCSV).join(',')),
  ];
  return lines.join('\n');
}

function businessName(details?: ExportBusinessDetails): string {
  return details?.businessName || details?.legalName || 'Selected Business';
}

function businessContactLine(details?: ExportBusinessDetails): string {
  if (!details) return '';
  return [details.address, details.phone, details.email]
    .map(cleanExportText)
    .filter(Boolean)
    .join(' | ');
}

function escapeHtmlAttr(value: unknown): string {
  return cleanExportText(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function businessLogoMarkup(details: ExportBusinessDetails | undefined, fallbackInitial: string): string {
  if (!details?.logoUrl) return cleanExportText(fallbackInitial);
  return `<img src="${escapeHtmlAttr(details.logoUrl)}" alt="${escapeHtmlAttr(businessName(details))} logo" style="width:100%;height:100%;object-fit:contain;display:block;" />`;
}

function withBusinessCsvHeader(csv: string, business?: ExportBusinessDetails): string {
  const rows: (string | number)[][] = [
    ['Business Name', businessName(business)],
    ...(business?.legalName && business.legalName !== business.businessName ? [['Legal Name', business.legalName]] : []),
    ...(business?.address ? [['Address', business.address]] : []),
    ...(business?.phone ? [['Phone', business.phone]] : []),
    ...(business?.email ? [['Email', business.email]] : []),
    ...(business?.logoUrl ? [['Logo URL', business.logoUrl]] : []),
    ['Generated At', new Date().toLocaleString('en-GH')],
    [],
  ];
  return `${rows.map((row) => row.map(escapeCSV).join(',')).join('\n')}\n${csv}`;
}

/** Downloads a CSV and records it in the Activity Log ("Exported Sales report (This month) as CSV, 42 rows"). */
function downloadCSV(filename: string, csv: string, report: string, label: string, rowCount: number): void {
  if (!exportPermitted()) return;
  if (!downloadsAllowed()) return;
  logActivity({ category: 'reports', action: 'export', description: `Exported ${report} (${label}) as CSV, ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}` });
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── Sales CSV ───────────────────────────────────────────────────────────────

export function exportSalesCSV(sales: SaleRecord[], label: string, business?: ExportBusinessDetails): void {
  const completed = sales.filter((s) => s.status === 'completed');
  const headers = ['Invoice No', 'Receipt No', 'Date', 'Time', 'Cashier', 'Items', 'Subtotal (GHS)', 'Tax (GHS)', 'Discount (GHS)', 'Grand Total (GHS)', 'Payment Method', 'Status'];
  const rows = completed.map((s) => [
    s.invoiceNo,
    s.receiptNo ?? '',
    s.date,
    s.time,
    s.cashier,
    s.items.map((i) => `${i.name} x${i.qty}`).join('; '),
    s.subtotal.toFixed(2),
    s.tax.toFixed(2),
    s.discountAmt.toFixed(2),
    s.grandTotal.toFixed(2),
    s.paymentMethod,
    s.status,
  ]);
  downloadCSV(`sales-report-${label}.csv`, withBusinessCsvHeader(buildCSV(headers, rows), business), 'Sales report', label, rows.length);
}

export function exportCustomerReceivablesCSV(invoices: InvoiceRecord[], label: string, business?: ExportBusinessDetails): void {
  const creditInvoices = invoices.filter((inv) => inv.balanceDue > 0.005);
  const headers = ['Invoice No', 'Date', 'Customer', 'Invoice Total (GHS)', 'Amount Paid (GHS)', 'Outstanding (GHS)', 'Status'];
  const rows: (string | number)[][] = creditInvoices.map((inv) => [
    inv.invoiceNo,
    inv.date,
    inv.customerName,
    inv.netSales.toFixed(2),
    inv.amountPaid.toFixed(2),
    inv.balanceDue.toFixed(2),
    inv.status === 'credit' ? 'Credit' : 'Outstanding',
  ]);
  rows.push([
    'TOTAL',
    '',
    '',
    creditInvoices.reduce((sum, inv) => sum + inv.netSales, 0).toFixed(2),
    creditInvoices.reduce((sum, inv) => sum + inv.amountPaid, 0).toFixed(2),
    creditInvoices.reduce((sum, inv) => sum + inv.balanceDue, 0).toFixed(2),
    '',
  ]);
  downloadCSV(`customer-receivables-report-${label}.csv`, withBusinessCsvHeader(buildCSV(headers, rows), business), 'Customer receivables report', label, rows.length);
}

// ─── Products CSV ────────────────────────────────────────────────────────────

export function exportProductsCSV(sales: SaleRecord[], label: string, business?: ExportBusinessDetails): void {
  const completed = sales.filter((s) => s.status === 'completed');
  const map = new Map<number, { name: string; category: string; qty: number; revenue: number; cost: number; profit: number }>();

  completed.forEach((sale) => {
    sale.items.forEach((item) => {
      const inv = inventoryItems.find((i) => Number(i.itemId.replace(/\D/g, '')) === item.id);
      const cost = inv ? inv.costPrice * item.qty : 0;
      const revenue = item.price * item.qty;
      const existing = map.get(item.id);
      if (existing) {
        existing.qty += item.qty;
        existing.revenue += revenue;
        existing.cost += cost;
        existing.profit += revenue - cost;
      } else {
        map.set(item.id, {
          name: item.name,
          category: inv?.category || 'Other',
          qty: item.qty,
          revenue,
          cost,
          profit: revenue - cost,
        });
      }
    });
  });

  const headers = ['Product', 'Category', 'Qty Sold', 'Revenue (GHS)', 'COGS (GHS)', 'Gross Profit (GHS)', 'Margin (%)'];
  const rows = Array.from(map.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((p) => [
      p.name,
      p.category,
      p.qty,
      p.revenue.toFixed(2),
      p.cost.toFixed(2),
      p.profit.toFixed(2),
      p.revenue > 0 ? ((p.profit / p.revenue) * 100).toFixed(1) : '0.0',
    ]);

  downloadCSV(`products-report-${label}.csv`, withBusinessCsvHeader(buildCSV(headers, rows), business), 'Products report', label, rows.length);
}

export function exportInventoryCSV(items: InventoryItem[], label: string, business?: ExportBusinessDetails): void {
  const headers = [
    'Product',
    'Product Code',
    'Category',
    'Supplier',
    'Current Stock',
    'Reorder Level',
    'Cost Price (GHS)',
    'Selling Price (GHS)',
    'Stock Value Cost (GHS)',
    'Retail Value (GHS)',
    'Margin (%)',
    'Status',
  ];
  const rows = items.map((item) => {
    const stockValue = calcStockValue(item);
    const retailValue = calcRetailStockValue(item);
    const marginPct = item.sellingPrice > 0
      ? ((item.sellingPrice - item.costPrice) / item.sellingPrice) * 100
      : 0;
    return [
      item.productName,
      item.itemId,
      item.category,
      item.supplier,
      item.currentStock,
      item.reorderLevel,
      item.costPrice.toFixed(2),
      item.sellingPrice.toFixed(2),
      stockValue.toFixed(2),
      retailValue.toFixed(2),
      marginPct.toFixed(1),
      item.stockStatus,
    ];
  });
  downloadCSV(`inventory-report-${label}.csv`, withBusinessCsvHeader(buildCSV(headers, rows), business), 'Inventory report', label, rows.length);
}

// ─── Expenses CSV ────────────────────────────────────────────────────────────

export function exportExpensesCSV(expenses: ExpenseRecord[], label: string, business?: ExportBusinessDetails): void {
  const headers = ['Description', 'Category', 'Amount (GHS)', 'Date', 'Paid By', 'Notes'];
  const rows = expenses.map((e) => [
    e.description,
    e.category,
    e.amountGHS.toFixed(2),
    e.date,
    e.paidBy,
    e.notes,
  ]);
  downloadCSV(`expenses-report-${label}.csv`, withBusinessCsvHeader(buildCSV(headers, rows), business), 'Expenses report', label, rows.length);
}

// ─── Profit Summary CSV ──────────────────────────────────────────────────────

export function exportProfitCSV(
  sales: SaleRecord[],
  expenses: ExpenseRecord[],
  label: string,
  business?: ExportBusinessDetails,
  invoiceRecords: InvoiceRecord[] = [],
): void {
  const completed = sales.filter((s) => s.status === 'completed');
  const completedInvoices = invoiceRecords.filter((inv) => inv.status === 'completed');
  const hasInvoiceMetrics = completedInvoices.length > 0;
  const totalRevenue = hasInvoiceMetrics
    ? completedInvoices.reduce((sum, inv) => sum + inv.netSales, 0)
    : completed.reduce((sum, sale) => sum + sale.grandTotal, 0);
  const totalCOGS = hasInvoiceMetrics
    ? completedInvoices.reduce((sum, inv) => sum + inv.totalCost, 0)
    : completed.reduce((sum, sale) => {
        return sum + sale.items.reduce((itemSum, item) => {
          const inv = inventoryItems.find((i) => Number(i.itemId.replace(/\D/g, '')) === item.id);
          return itemSum + (inv ? inv.costPrice * item.qty : 0);
        }, 0);
      }, 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amountGHS, 0);
  const grossProfit = hasInvoiceMetrics
    ? completedInvoices.reduce((sum, inv) => sum + inv.grossMargin, 0)
    : totalRevenue - totalCOGS;
  const netProfit = grossProfit - totalExpenses;

  const headers = ['Metric', 'Amount (GHS)'];
  const rows: (string | number)[][] = [
    ['Total Revenue', totalRevenue.toFixed(2)],
    ['Cost of Goods Sold (COGS)', totalCOGS.toFixed(2)],
    ['Gross Profit', grossProfit.toFixed(2)],
    ['Gross Margin (%)', totalRevenue > 0 ? ((grossProfit / totalRevenue) * 100).toFixed(1) : '0.0'],
    ['Total Operating Expenses', totalExpenses.toFixed(2)],
    ['Net Profit', netProfit.toFixed(2)],
    ['Net Margin (%)', totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(1) : '0.0'],
  ];
  downloadCSV(`profit-summary-${label}.csv`, withBusinessCsvHeader(buildCSV(headers, rows), business), 'Profit summary', label, rows.length);
}

// ─── PDF Print ───────────────────────────────────────────────────────────────

export function printAnalyticsPDF(
  tab: string,
  tabKey: string,
  label: string,
  sales: SaleRecord[],
  expenses: ExpenseRecord[],
  liveItems?: InventoryItem[],
  creditInvoiceRecords: InvoiceRecord[] = [],
  business?: ExportBusinessDetails,
  invoiceRecords: InvoiceRecord[] = [],
): void {
  if (!exportPermitted()) return;
  // ── Computed metrics ─────────────────────────────────────────────────────
  const completed = sales.filter((s) => s.status === 'completed');
  const completedInvoices = invoiceRecords.filter((inv) => inv.status === 'completed');
  const hasInvoiceMetrics = completedInvoices.length > 0;
  const totalRevenue  = hasInvoiceMetrics
    ? completedInvoices.reduce((sum, inv) => sum + inv.netSales, 0)
    : completed.reduce((sum, sale) => sum + sale.grandTotal, 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amountGHS, 0);
  const totalCOGS = hasInvoiceMetrics
    ? completedInvoices.reduce((sum, inv) => sum + inv.totalCost, 0)
    : completed.reduce((sum, sale) =>
        sum + sale.items.reduce((is, item) => {
          const inv = inventoryItems.find((i) => Number(i.itemId.replace(/\D/g, '')) === item.id);
          return is + (inv ? inv.costPrice * item.qty : 0);
        }, 0), 0);
  const grossProfit = hasInvoiceMetrics
    ? completedInvoices.reduce((sum, inv) => sum + inv.grossMargin, 0)
    : totalRevenue - totalCOGS;
  const netProfit   = grossProfit - totalExpenses;
  const grossMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
  const netMargin   = totalRevenue > 0 ? (netProfit  / totalRevenue) * 100 : 0;

  // Daily revenue (last 14 days)
  const dailyMap = new Map<string, number>();
  completed.forEach((s) => { dailyMap.set(s.date, (dailyMap.get(s.date) || 0) + s.grandTotal); });
  const dailyRevenue = Array.from(dailyMap.entries())
    .map(([date, revenue]) => ({ date, revenue }))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .slice(-14);

  // Top products
  const productMap = new Map<number, { name: string; qty: number; revenue: number; cost: number }>();
  completed.forEach((sale) => {
    sale.items.forEach((item) => {
      const inv = inventoryItems.find((i) => Number(i.itemId.replace(/\D/g, '')) === item.id);
      const cost = inv ? inv.costPrice * item.qty : 0;
      const rev  = item.price * item.qty;
      const e = productMap.get(item.id);
      if (e) { e.qty += item.qty; e.revenue += rev; e.cost += cost; }
      else    { productMap.set(item.id, { name: item.name, qty: item.qty, revenue: rev, cost }); }
    });
  });
  const topProducts = Array.from(productMap.values()).sort((a, b) => b.revenue - a.revenue);

  // Expense by category
  const expMap: Record<string, number> = {};
  expenses.forEach((e) => { expMap[e.category] = (expMap[e.category] || 0) + e.amountGHS; });
  const expByCategory = Object.entries(expMap)
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  // Payment methods
  const pmMap: Record<string, { amount: number; count: number }> = {};
  completed.forEach((s) => {
    if (!pmMap[s.paymentMethod]) pmMap[s.paymentMethod] = { amount: 0, count: 0 };
    pmMap[s.paymentMethod].amount += s.grandTotal;
    pmMap[s.paymentMethod].count  += 1;
  });
  const paymentMethods = Object.entries(pmMap)
    .map(([method, d]) => ({ method, ...d }))
    .sort((a, b) => b.amount - a.amount);

  // Cashier performance
  const cashMap: Record<string, { revenue: number; count: number }> = {};
  completed.forEach((s) => {
    if (!cashMap[s.cashier]) cashMap[s.cashier] = { revenue: 0, count: 0 };
    cashMap[s.cashier].revenue += s.grandTotal;
    cashMap[s.cashier].count  += 1;
  });
  const cashierPerf = Object.entries(cashMap)
    .map(([name, d]) => ({ name, ...d }))
    .sort((a, b) => b.revenue - a.revenue);

  // Inventory items to use
  const invItems = liveItems && liveItems.length > 0 ? liveItems : inventoryItems;

  // ── Format helpers ───────────────────────────────────────────────────────
  const C = '₵';
  const fmt = (n: number) =>
    `${n < 0 ? '-' : ''}${C}${Math.abs(n).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtS = (n: number) => {
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    if (abs >= 1_000_000) return `${sign}${C}${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000)     return `${sign}${C}${(abs / 1_000).toFixed(1)}k`;
    return `${sign}${C}${abs.toFixed(0)}`;
  };
  const sd  = (s: string) => {
    try { return new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }
    catch { return s; }
  };
  const pct = (a: number, b: number) => b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '-';
  const text = (value: unknown): string => cleanExportText(value);

  // ── SVG bar chart ────────────────────────────────────────────────────────
  function barChart(data: { label: string; value: number }[], color: string, h = 200): string {
    if (!data.length) return '<p style="font-size:12px;color:#96a0b2;padding:20px 0;text-align:center;">No data for this period</p>';
    const W = 680, H = h;
    const PL = 56, PR = 14, PT = 28, PB = 34;
    const cW = W - PL - PR, cH = H - PT - PB;
    const max = Math.max(...data.map((d) => d.value), 1);
    const step = cW / data.length;
    const bW = Math.max(10, Math.min(40, step - 6));

    let out = `<svg width="${W}" height="${H}" style="display:block;max-width:100%;overflow:visible;">`;
    // Gridlines + y-axis labels
    for (let i = 0; i <= 4; i++) {
      const y = PT + cH - (i / 4) * cH;
      out += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${(W - PR).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${i === 0 ? '#cdd3dc' : '#eef0f4'}" stroke-width="${i === 0 ? 1.5 : 1}"/>`;
      out += `<text x="${(PL - 5).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="9" fill="#96a0b2" font-family="Arial,Helvetica,sans-serif">${fmtS((i / 4) * max)}</text>`;
    }
    // Bars + x-labels
    data.forEach((d, i) => {
      const bH   = Math.max((d.value / max) * cH, 2);
      const x    = PL + i * step + (step - bW) / 2;
      const y    = PT + cH - bH;
      out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bW.toFixed(1)}" height="${bH.toFixed(1)}" fill="${color}" rx="3" opacity="0.88"/>`;
      if (bH > 22 && bW > 18)
        out += `<text x="${(x + bW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="8" fill="${color}" font-family="Arial" font-weight="700">${fmtS(d.value)}</text>`;
      out += `<text x="${(x + bW / 2).toFixed(1)}" y="${(H - 3).toFixed(1)}" text-anchor="middle" font-size="8" fill="#646f85" font-family="Arial,Helvetica,sans-serif">${text(d.label)}</text>`;
    });
    out += '</svg>';
    return out;
  }

  // ── Shared style tokens ──────────────────────────────────────────────────
  const TH  = `padding:9px 12px;text-align:left;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:#96a0b2;background:#f7f8fa;border-bottom:1px solid #e2e5eb;white-space:nowrap;`;
  const THR = `${TH}text-align:right;`;
  const THC = `${TH}text-align:center;`;
  const TD  = `padding:9px 12px;border-bottom:1px solid #eef0f4;color:#344054;font-size:12px;`;
  const TDR = `${TD}text-align:right;`;
  const TDC = `${TD}text-align:center;`;
  const SEC = `background:#fff;border:1px solid #e2e5eb;border-radius:12px;overflow:hidden;margin-bottom:22px;`;
  const SH  = `padding:14px 20px;border-bottom:1px solid #eef0f4;display:flex;justify-content:space-between;align-items:center;`;
  const ITH  = `padding:7px 7px;text-align:left;font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:0.02em;color:#96a0b2;background:#f7f8fa;border-bottom:1px solid #e2e5eb;white-space:normal;`;
  const ITHR = `${ITH}text-align:right;`;
  const ITHC = `${ITH}text-align:center;`;
  const ITD  = `padding:7px 7px;border-bottom:1px solid #eef0f4;color:#344054;font-size:10px;line-height:1.25;`;
  const ITDR = `${ITD}text-align:right;white-space:nowrap;`;
  const ITDC = `${ITD}text-align:center;`;

  // ── Component builders ───────────────────────────────────────────────────
  function kpi(lbl: string, val: string, sub: string, accent: string): string {
    return `<div style="flex:1;min-width:130px;background:#fff;border:1px solid #e2e5eb;border-radius:10px;padding:16px 18px;border-left:4px solid ${accent};">
      <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#96a0b2;margin-bottom:5px;">${text(lbl)}</div>
      <div style="font-size:21px;font-weight:800;color:#111827;font-family:'Courier New',Courier,monospace;line-height:1.1;">${text(val)}</div>
      <div style="font-size:11px;color:#646f85;margin-top:5px;">${text(sub)}</div>
    </div>`;
  }

  function badge(label: string, bg: string, color: string): string {
    return `<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:10px;font-weight:700;background:${bg};color:${color};">${text(label)}</span>`;
  }

  function marginBadge(m: number): string {
    return m >= 40
      ? badge(`${m.toFixed(1)}%`, '#dcfce7', '#15803d')
      : m >= 20
      ? badge(`${m.toFixed(1)}%`, '#fef9c3', '#a16207')
      : badge(`${m.toFixed(1)}%`, '#fee2e2', '#b91c1c');
  }

  function statusBadge(s: string): string {
    return s === 'OK'
      ? badge('In Stock', '#dcfce7', '#15803d')
      : s === 'LOW'
      ? badge('Low Stock', '#fef9c3', '#a16207')
      : badge('Out of Stock', '#fee2e2', '#b91c1c');
  }

  // P&L income-statement row
  function plRow(
    lbl: string, val: string, bold = false, color = '#344054',
    topBorder = false, indent = false, muted = false,
  ): string {
    const bg = bold
      ? (color === '#059669' ? '#f0fdf4' : color === '#e11d48' ? '#fff1f2' : '#f7f8fa')
      : 'transparent';
    const fs   = bold ? '13px' : '12px';
    const fw   = bold ? '700' : indent ? '400' : '500';
    const tc   = muted ? '#96a0b2' : bold ? color : '#344054';
    const topB = topBorder ? 'border-top:2px solid #e2e5eb;' : '';
    const pl   = indent ? 'padding-left:36px;' : '';
    return `<tr style="background:${bg};">
      <td style="padding:10px 20px;font-size:${fs};font-weight:${fw};color:${tc};border-bottom:1px solid #eef0f4;${topB}${pl}">${text(lbl)}</td>
      <td style="padding:10px 20px;text-align:right;font-size:${fs};font-weight:${bold ? '800' : '600'};font-family:'Courier New',Courier,monospace;color:${color};border-bottom:1px solid #eef0f4;${topB}">${text(val)}</td>
    </tr>`;
  }

  // ── Tab detection ────────────────────────────────────────────────────────
  const isOverview  = tabKey === 'overview' || tabKey === 'sales';
  const isProfit    = tabKey === 'profit';
  const isProducts  = tabKey === 'products' || tabKey === 'top-products' || tabKey === 'product-report';
  const isCustomers = tabKey === 'customers' || tabKey === 'top-customers' || tabKey === 'customer-report';
  const isInventory = tabKey === 'inventory' || tabKey === 'stock-report';
  const isReceivables = tabKey === 'customer-receivables';
  const creditInvoices = creditInvoiceRecords.filter((inv) => inv.balanceDue > 0.005);
  const totalReceivables = creditInvoices.reduce((sum, inv) => sum + inv.balanceDue, 0);
  const totalCreditValue = creditInvoices.reduce((sum, inv) => sum + inv.netSales, 0);
  const totalCreditPaid = creditInvoices.reduce((sum, inv) => sum + inv.amountPaid, 0);
  const receivableCustomers = new Set(creditInvoices.map((inv) => inv.customerId || inv.customerName)).size;

  const now = new Date().toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' });
  const reportBusinessName = businessName(business);
  const reportBusinessContact = businessContactLine(business);
  const reportBusinessInitial = text(reportBusinessName).charAt(0).toUpperCase() || 'B';
  const reportLogoMarkup = businessLogoMarkup(business, reportBusinessInitial);
  let body = '';

  // ══════════════════════════════════════════════════════════════════════════
  // OVERVIEW / SALES
  // ══════════════════════════════════════════════════════════════════════════
  if (isOverview) {
    body += `
    <div style="display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap;">
      ${kpi('Total Revenue',  fmt(totalRevenue),  `${completed.length} completed sales`,             '#2656de')}
      ${kpi('Total Expenses', fmt(totalExpenses), `${expenses.length} expense records`,              '#e11d48')}
      ${kpi('Net Profit',     fmt(netProfit),     `Margin: ${netMargin.toFixed(1)}%`,                netProfit >= 0 ? '#059669' : '#e11d48')}
      ${kpi('Customer Receivables', fmt(totalReceivables), `${creditInvoices.length} open invoices`, '#7c3aed')}
    </div>

    ${dailyRevenue.length > 0 ? `
    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Daily Revenue Trend</h3>
        <span style="font-size:11px;color:#646f85;">${text(label)} - ${dailyRevenue.length} data points</span>
      </div>
      <div style="padding:16px 20px;">${barChart(dailyRevenue.map((d) => ({ label: sd(d.date), value: d.revenue })), '#2656de', 200)}</div>
    </div>` : ''}

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:22px;">

      <div style="${SEC}margin-bottom:0;">
        <div style="${SH}"><h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Payment Methods</h3></div>
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr><th style="${TH}">Method</th><th style="${THC}">Sales</th><th style="${THR}">Revenue</th><th style="${THR}">Share</th></tr></thead>
          <tbody>
            ${paymentMethods.map((p, i) => `
            <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
              <td style="${TD}font-weight:600;">${p.method}</td>
              <td style="${TDC}">${p.count}</td>
              <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#2656de;">${fmt(p.amount)}</td>
              <td style="${TDR}color:#646f85;">${pct(p.amount, totalRevenue)}</td>
            </tr>`).join('')}
          </tbody>
          <tfoot><tr style="background:#f7f8fa;border-top:2px solid #e2e5eb;">
            <td style="${TD}font-weight:700;color:#1e293b;" colspan="2">Total</td>
            <td style="${TDR}font-weight:800;font-family:'Courier New',monospace;color:#2656de;">${fmt(totalRevenue)}</td>
            <td style="${TDR}font-weight:700;">100%</td>
          </tr></tfoot>
        </table>
      </div>

      <div style="${SEC}margin-bottom:0;">
        <div style="${SH}"><h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Financial Summary</h3></div>
        <table style="width:100%;border-collapse:collapse;">
          <tbody>
            ${[
              ['Revenue',                 fmt(totalRevenue),  '#2656de', false],
              ['Cost of Goods (COGS)',    `(${fmt(totalCOGS)})`, '#646f85', false],
              ['Gross Profit',            fmt(grossProfit),   '#059669', true],
              ['Operating Expenses',      `(${fmt(totalExpenses)})`, '#646f85', false],
              ['Net Profit',              fmt(netProfit),     netProfit >= 0 ? '#059669' : '#e11d48', true],
              ['Gross Margin %',          `${grossMargin.toFixed(1)}%`, '#646f85', false],
              ['Net Margin %',            `${netMargin.toFixed(1)}%`,   netProfit >= 0 ? '#059669' : '#e11d48', false],
            ].map(([l, v, c, b]) => `
            <tr style="background:${b ? '#f7f8fa' : '#fff'};">
              <td style="${TD}font-weight:${b ? 700 : 500};color:${b ? '#1e293b' : '#344054'};">${l}</td>
              <td style="${TDR}font-weight:${b ? 800 : 600};font-family:'Courier New',monospace;color:${c};">${v}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>

    </div>

    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:22px;">
      ${[
        ['Completed',   `${completed.length}`,                                                                '#2656de'],
        ['Refunded',    `${sales.filter((s) => s.status === 'refunded').length}`,                             '#e11d48'],
        ['Units Sold',  `${completed.reduce((s, t) => s + t.items.reduce((is, it) => is + it.qty, 0), 0)}`,  '#7c3aed'],
        ['Gross Margin',`${grossMargin.toFixed(1)}%`,                                                         '#059669'],
        ['Net Margin',  `${netMargin.toFixed(1)}%`,                                                           netProfit >= 0 ? '#059669' : '#e11d48'],
      ].map(([l, v, c]) => `
      <div style="flex:1;min-width:90px;text-align:center;padding:14px 10px;background:#f7f8fa;border-radius:10px;border:1px solid #e2e5eb;">
        <div style="font-size:21px;font-weight:800;color:${c};font-family:'Courier New',monospace;">${v}</div>
        <div style="font-size:10px;color:#96a0b2;margin-top:5px;text-transform:uppercase;letter-spacing:0.05em;">${l}</div>
      </div>`).join('')}
    </div>

    ${cashierPerf.length > 0 ? `
    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Sales by Cashier</h3>
        <span style="font-size:11px;color:#646f85;">${cashierPerf.length} cashier${cashierPerf.length !== 1 ? 's' : ''}</span>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr>
          <th style="${TH}">Cashier</th><th style="${THC}">Transactions</th>
          <th style="${THR}">Revenue</th><th style="${THR}">Avg. Sale</th><th style="${THR}">Share</th>
        </tr></thead>
        <tbody>
          ${cashierPerf.map((c, i) => `
          <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
            <td style="${TD}font-weight:600;">${c.name}</td>
            <td style="${TDC}">${c.count}</td>
            <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#2656de;">${fmt(c.revenue)}</td>
            <td style="${TDR}font-family:'Courier New',monospace;color:#646f85;">${fmt(c.count > 0 ? c.revenue / c.count : 0)}</td>
            <td style="${TDR}color:#646f85;">${pct(c.revenue, totalRevenue)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>` : ''}`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PROFIT & LOSS
  // ══════════════════════════════════════════════════════════════════════════
  if (isProfit) {
    body += `
    <div style="display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap;">
      ${kpi('Total Revenue', fmt(totalRevenue), `${completed.length} transactions`, '#2656de')}
      ${kpi('COGS',          fmt(totalCOGS),    `Ratio: ${pct(totalCOGS, totalRevenue)}`,     '#f97316')}
      ${kpi('Gross Profit',  fmt(grossProfit),  `Margin: ${grossMargin.toFixed(1)}%`,          '#059669')}
      ${kpi('Net Profit',    fmt(netProfit),    `Margin: ${netMargin.toFixed(1)}%`,            netProfit >= 0 ? '#059669' : '#e11d48')}
    </div>

    <div style="${SEC}">
      <div style="background:#111827;padding:15px 20px;">
        <div style="font-size:12px;font-weight:700;color:#fff;letter-spacing:0.06em;text-transform:uppercase;">Income Statement</div>
        <div style="font-size:10px;color:#96a0b2;margin-top:3px;">Period: ${label}</div>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <tbody>
          ${plRow('Revenue',                         fmt(totalRevenue),    false, '#2656de')}
          ${plRow('Cost of Goods Sold (COGS)',        `(${fmt(totalCOGS)})`, false, '#646f85')}
          ${plRow('GROSS PROFIT',                    fmt(grossProfit),     true,  grossProfit >= 0 ? '#059669' : '#e11d48', true)}
          ${plRow('Gross Margin',                    `${grossMargin.toFixed(2)}%`, false, '#646f85', false, true, true)}
          <tr><td colspan="2" style="padding:2px;background:#f7f8fa;"></td></tr>
          ${plRow('Operating Expenses',              `(${fmt(totalExpenses)})`, false, '#646f85')}
          ${expByCategory.map((e) => plRow(e.category, `(${fmt(e.amount)})`, false, '#96a0b2', false, true, true)).join('')}
          ${plRow('NET PROFIT',                      fmt(netProfit),       true,  netProfit >= 0 ? '#059669' : '#e11d48', true)}
          ${plRow('Net Margin',                      `${netMargin.toFixed(2)}%`, false, '#646f85', false, true, true)}
        </tbody>
      </table>
    </div>

    <div style="display:grid;grid-template-columns:2fr 1fr;gap:16px;margin-bottom:22px;">

      ${dailyRevenue.length > 0 ? `
      <div style="${SEC}margin-bottom:0;">
        <div style="${SH}">
          <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Revenue Trend</h3>
          <span style="font-size:11px;color:#646f85;">${label}</span>
        </div>
        <div style="padding:16px 20px;">${barChart(dailyRevenue.map((d) => ({ label: sd(d.date), value: d.revenue })), '#2656de', 180)}</div>
      </div>` : '<div></div>'}

      <div style="${SEC}margin-bottom:0;">
        <div style="${SH}"><h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Expense Breakdown</h3></div>
        <div style="padding:16px 20px;">
          ${expByCategory.length === 0
            ? '<p style="font-size:12px;color:#96a0b2;text-align:center;padding:20px 0;">No expenses</p>'
            : expByCategory.map((e, i) => {
                const COLORS = ['#2656de','#e11d48','#059669','#d97706','#7c3aed','#0891b2','#ea580c','#0f766e'];
                const c = COLORS[i % COLORS.length];
                const w = totalExpenses > 0 ? (e.amount / totalExpenses) * 100 : 0;
                return `
                <div style="margin-bottom:11px;">
                  <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px;">
                    <span style="color:#344054;font-weight:600;">${e.category}</span>
                    <span style="color:#646f85;font-family:'Courier New',monospace;">${fmt(e.amount)}</span>
                  </div>
                  <div style="width:100%;height:8px;background:#eef0f4;border-radius:4px;overflow:hidden;">
                    <div style="width:${w.toFixed(1)}%;height:100%;background:${c};border-radius:4px;"></div>
                  </div>
                  <div style="font-size:10px;color:#96a0b2;margin-top:2px;">${w.toFixed(0)}% of total</div>
                </div>`;
              }).join('')}
        </div>
      </div>

    </div>

    <div style="display:flex;gap:12px;flex-wrap:wrap;">
      ${[
        ['Gross Margin',  `${grossMargin.toFixed(1)}%`, 'Revenue − COGS',    grossMargin >= 30 ? '#059669' : grossMargin >= 15 ? '#d97706' : '#e11d48'],
        ['Net Margin',    `${netMargin.toFixed(1)}%`,   'After all costs',   netMargin   >= 15 ? '#059669' : netMargin   >= 5  ? '#d97706' : '#e11d48'],
        ['Expense Ratio', `${pct(totalExpenses, totalRevenue)}`, 'Expenses ÷ Revenue', '#646f85'],
        ['COGS Ratio',    `${pct(totalCOGS,     totalRevenue)}`, 'COGS ÷ Revenue',     '#646f85'],
      ].map(([l, v, s, c]) => kpi(l as string, v as string, s as string, c as string)).join('')}
    </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PRODUCTS
  // ══════════════════════════════════════════════════════════════════════════
  if (isProducts) {
    const totalUnits = completed.reduce((s, t) => s + t.items.reduce((is, it) => is + it.qty, 0), 0);
    body += `
    <div style="display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap;">
      ${kpi('Total Revenue', fmt(totalRevenue), `From ${topProducts.length} products`, '#2656de')}
      ${kpi('Gross Profit',  fmt(grossProfit),  `Margin: ${grossMargin.toFixed(1)}%`,  '#059669')}
      ${kpi('Top Product',   topProducts[0]?.name.split(' ').slice(0, 2).join(' ') || '-', topProducts[0] ? `${fmt(topProducts[0].revenue)} revenue` : '-', '#7c3aed')}
      ${kpi('Units Sold',    `${totalUnits}`,   'Total units',                          '#d97706')}
    </div>

    ${topProducts.length > 0 ? `
    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Revenue by Product - Top 10</h3>
        <span style="font-size:11px;color:#646f85;">${label}</span>
      </div>
      <div style="padding:16px 20px;">
        ${barChart(topProducts.slice(0, 10).map((p) => ({ label: p.name.split(' ').slice(0, 2).join(' '), value: p.revenue })), '#7c3aed', 190)}
      </div>
    </div>` : ''}

    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Product Performance</h3>
        <span style="font-size:11px;color:#646f85;">${topProducts.length} products - ${text(label)}</span>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr>
          <th style="${TH}width:28px;">#</th>
          <th style="${TH}">Product</th>
          <th style="${THC}">Qty</th>
          <th style="${THR}">Revenue</th>
          <th style="${THR}">COGS</th>
          <th style="${THR}">Gross Profit</th>
          <th style="${THR}">Margin</th>
        </tr></thead>
        <tbody>
          ${topProducts.map((p, i) => {
            const profit = p.revenue - p.cost;
            const margin = p.revenue > 0 ? (profit / p.revenue) * 100 : 0;
            return `
            <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
              <td style="${TDC}">
                <span style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:${i < 3 ? '#2656de' : '#e2e5eb'};color:${i < 3 ? '#fff' : '#646f85'};font-size:9px;font-weight:700;">${i + 1}</span>
              </td>
              <td style="${TD}font-weight:600;color:#1e293b;">${p.name}</td>
              <td style="${TDC}">${p.qty}</td>
              <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#2656de;">${fmt(p.revenue)}</td>
              <td style="${TDR}font-family:'Courier New',monospace;color:#646f85;">${fmt(p.cost)}</td>
              <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#059669;">${fmt(profit)}</td>
              <td style="${TDR}">${marginBadge(margin)}</td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot style="background:#f7f8fa;border-top:2px solid #e2e5eb;">
          <tr>
            <td colspan="2" style="${TD}font-weight:700;color:#1e293b;">TOTAL</td>
            <td style="${TDC}font-weight:700;">${topProducts.reduce((s, p) => s + p.qty, 0)}</td>
            <td style="${TDR}font-weight:800;font-family:'Courier New',monospace;color:#2656de;">${fmt(totalRevenue)}</td>
            <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#646f85;">${fmt(totalCOGS)}</td>
            <td style="${TDR}font-weight:800;font-family:'Courier New',monospace;color:#059669;">${fmt(grossProfit)}</td>
            <td style="${TDR}font-weight:700;">${grossMargin.toFixed(1)}%</td>
          </tr>
        </tfoot>
      </table>
    </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CUSTOMERS / TOP CUSTOMERS
  // ══════════════════════════════════════════════════════════════════════════
  if (isCustomers) {
    body += `
    <div style="display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap;">
      ${kpi('Total Revenue', fmt(totalRevenue), `${completed.length} transactions`, '#2656de')}
      ${kpi('Cashiers Active', `${cashierPerf.length}`, 'In this period', '#7c3aed')}
      ${kpi('Avg. Sale', fmt(completed.length > 0 ? totalRevenue / completed.length : 0), 'Per transaction', '#d97706')}
      ${kpi('Refunds', `${sales.filter((s) => s.status === 'refunded').length}`, 'Refunded transactions', '#e11d48')}
    </div>

    ${cashierPerf.length > 0 ? `
    <div style="${SEC}">
      <div style="${SH}"><h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Revenue by Cashier</h3></div>
      <div style="padding:16px 20px;">
        ${barChart(cashierPerf.map((c) => ({ label: c.name.split(' ')[0], value: c.revenue })), '#059669', 180)}
      </div>
    </div>` : ''}

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">

      <div style="${SEC}margin-bottom:0;">
        <div style="${SH}"><h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Cashier Performance</h3></div>
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr>
            <th style="${TH}">Cashier</th><th style="${THC}">Txns</th>
            <th style="${THR}">Revenue</th><th style="${THR}">Avg</th>
          </tr></thead>
          <tbody>
            ${cashierPerf.map((c, i) => `
            <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
              <td style="${TD}font-weight:600;">${c.name}</td>
              <td style="${TDC}">${c.count}</td>
              <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#059669;">${fmt(c.revenue)}</td>
              <td style="${TDR}font-family:'Courier New',monospace;color:#646f85;">${fmt(c.count > 0 ? c.revenue / c.count : 0)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <div style="${SEC}margin-bottom:0;">
        <div style="${SH}"><h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Payment Methods</h3></div>
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr>
            <th style="${TH}">Method</th><th style="${THC}">Txns</th>
            <th style="${THR}">Revenue</th><th style="${THR}">Share</th>
          </tr></thead>
          <tbody>
            ${paymentMethods.map((p, i) => `
            <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
              <td style="${TD}font-weight:600;">${p.method}</td>
              <td style="${TDC}">${p.count}</td>
              <td style="${TDR}font-weight:700;font-family:'Courier New',monospace;color:#2656de;">${fmt(p.amount)}</td>
              <td style="${TDR}color:#646f85;">${pct(p.amount, totalRevenue)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>

    </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // STOCK / INVENTORY
  // ══════════════════════════════════════════════════════════════════════════
  if (isReceivables) {
    body += `
    <div style="display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap;">
      ${kpi('Credit Invoices', `${creditInvoices.length}`, 'Outstanding invoices', '#2656de')}
      ${kpi('Customers', `${receivableCustomers}`, 'With receivables', '#7c3aed')}
      ${kpi('Invoice Value', fmt(totalCreditValue), 'Original credit total', '#d97706')}
      ${kpi('Total Receivable', fmt(totalReceivables), 'Balance still unpaid', '#e11d48')}
    </div>

    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Customer Receivables</h3>
        <span style="font-size:11px;color:#646f85;">${creditInvoices.length} invoice${creditInvoices.length !== 1 ? 's' : ''} - ${text(label)}</span>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr>
          <th style="${TH}">Invoice No.</th>
          <th style="${TH}">Date</th>
          <th style="${TH}">Customer</th>
          <th style="${THR}">Invoice Total</th>
          <th style="${THR}">Amount Paid</th>
          <th style="${THR}">Outstanding</th>
          <th style="${THC}">Status</th>
        </tr></thead>
        <tbody>
          ${creditInvoices.length === 0
            ? `<tr><td colspan="7" style="${TDC}padding:24px;color:#96a0b2;">No customer receivables found for this date range</td></tr>`
            : creditInvoices.map((inv, i) => `
            <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
              <td style="${TD}font-weight:700;font-family:'Courier New',monospace;color:#1e293b;">${inv.invoiceNo}</td>
              <td style="${TD}">${sd(inv.date)}</td>
              <td style="${TD}font-weight:600;color:#1e293b;">${inv.customerName}</td>
              <td style="${TDR}font-family:'Courier New',monospace;color:#344054;">${fmt(inv.netSales)}</td>
              <td style="${TDR}font-family:'Courier New',monospace;color:#059669;">${fmt(inv.amountPaid)}</td>
              <td style="${TDR}font-weight:800;font-family:'Courier New',monospace;color:#e11d48;">${fmt(inv.balanceDue)}</td>
              <td style="${TDC}">${badge('Credit', '#fef3c7', '#b45309')}</td>
            </tr>`).join('')}
        </tbody>
        <tfoot style="background:#f7f8fa;border-top:2px solid #e2e5eb;">
          <tr>
            <td colspan="3" style="${TD}font-weight:700;color:#1e293b;">TOTAL</td>
            <td style="${TDR}font-weight:800;font-family:'Courier New',monospace;color:#344054;">${fmt(totalCreditValue)}</td>
            <td style="${TDR}font-weight:800;font-family:'Courier New',monospace;color:#059669;">${fmt(totalCreditPaid)}</td>
            <td style="${TDR}font-weight:900;font-family:'Courier New',monospace;color:#e11d48;">${fmt(totalReceivables)}</td>
            <td style="${TDC}"></td>
          </tr>
        </tfoot>
      </table>
    </div>`;
  }

  if (isInventory) {
    const totalValue   = invItems.reduce((s, i) => s + calcStockValue(i), 0);
    const totalRetailValue = invItems.reduce((s, i) => s + calcRetailStockValue(i), 0);
    const outOfStock   = invItems.filter((i) => i.stockStatus === 'OUT OF STOCK').length;
    const lowStock     = invItems.filter((i) => i.stockStatus === 'LOW').length;
    const catMap: Record<string, number> = {};
    invItems.forEach((i) => { catMap[i.category] = (catMap[i.category] || 0) + calcStockValue(i); });
    const catValues = Object.entries(catMap).sort((a, b) => b[1] - a[1]);

    body += `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:22px;">
      ${kpi('Total Products', `${invItems.length}`, 'Products tracked',       '#2656de')}
      ${kpi('Stock Value',    fmt(totalValue),      'At cost price',          '#059669')}
      ${kpi('Retail Value',   fmt(totalRetailValue), 'At selling price',      '#7c3aed')}
      ${kpi('Low Stock',      `${lowStock}`,         'At or below reorder',   '#d97706')}
      ${kpi('Out of Stock',   `${outOfStock}`,       'Zero units remaining',  '#e11d48')}
    </div>

    ${catValues.length > 0 ? `
    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Stock Value by Category</h3>
      </div>
      <div style="padding:16px 20px;">
        ${barChart(catValues.map(([c, v]) => ({ label: c, value: v })), '#059669', 160)}
      </div>
    </div>` : ''}

    <div style="${SEC}">
      <div style="${SH}">
        <h3 style="font-size:13px;font-weight:700;color:#1e293b;margin:0;">Inventory Status</h3>
        <span style="font-size:11px;color:#646f85;">${invItems.length} items</span>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr>
          <th style="${ITH};width:18%;">Product</th><th style="${ITH};width:12%;">Product Code</th><th style="${ITH};width:12%;">Category</th>
          <th style="${ITHR};width:7%;">Stock</th><th style="${ITHR};width:7%;">Reorder</th>
          <th style="${ITHR};width:8%;">Cost</th><th style="${ITHR};width:8%;">Price</th><th style="${ITHR};width:10%;">Cost Value</th><th style="${ITHR};width:10%;">Retail Value</th>
          <th style="${ITHC};width:8%;">Status</th>
        </tr></thead>
        <tbody>
          ${invItems.map((item, i) => {
            const value = calcStockValue(item);
            const retailValue = calcRetailStockValue(item);
            return `
            <tr style="background:${i % 2 ? '#fafafa' : '#fff'};">
              <td style="${ITD}font-weight:700;color:#1e293b;overflow-wrap:anywhere;">${item.productName}</td>
              <td style="${ITD}font-family:'Courier New',monospace;color:#646f85;font-size:9px;overflow-wrap:anywhere;">${item.itemId}</td>
              <td style="${ITD}color:#646f85;overflow-wrap:anywhere;">${item.category}</td>
              <td style="${ITDR}font-weight:700;">${item.currentStock}</td>
              <td style="${ITDR}color:#646f85;">${item.reorderLevel}</td>
              <td style="${ITDR}font-family:'Courier New',monospace;color:#646f85;">${fmt(item.costPrice)}</td>
              <td style="${ITDR}font-family:'Courier New',monospace;color:#2656de;">${fmt(item.sellingPrice)}</td>
              <td style="${ITDR}font-weight:700;font-family:'Courier New',monospace;">${fmt(value)}</td>
              <td style="${ITDR}font-weight:700;font-family:'Courier New',monospace;color:#7c3aed;">${fmt(retailValue)}</td>
              <td style="${ITDC}">${statusBadge(item.stockStatus)}</td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot style="background:#f7f8fa;border-top:2px solid #e2e5eb;">
          <tr>
            <td colspan="7" style="${ITD}font-weight:700;color:#1e293b;">Total Stock Value</td>
            <td style="${ITDR}font-weight:800;font-family:'Courier New',monospace;color:#2656de;">${fmt(totalValue)}</td>
            <td style="${ITDR}font-weight:800;font-family:'Courier New',monospace;color:#7c3aed;">${fmt(totalRetailValue)}</td>
            <td style="${ITDC}"></td>
          </tr>
        </tfoot>
      </table>
    </div>`;
  }

  // ── Assemble full document ───────────────────────────────────────────────
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${text(reportBusinessName)} - ${text(tab)} Report</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: ${isInventory ? 'A4 landscape' : 'A4'}; margin: ${isInventory ? '12mm' : '16mm 15mm'}; }
    body { font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color: #1e293b; background: #fff; font-size: ${isInventory ? '11px' : '12px'}; line-height: 1.45; }
    @media print { body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } }
  </style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:16px;border-bottom:3px solid #2656de;margin-bottom:22px;">
    <div style="display:flex;align-items:center;gap:12px;">
      <div style="width:42px;height:42px;background:#fff;border:1px solid #dbe3f0;border-radius:10px;padding:4px;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;color:#2656de;flex-shrink:0;">${reportLogoMarkup}</div>
      <div>
        <div style="font-size:20px;font-weight:800;color:#111827;letter-spacing:-0.02em;line-height:1.1;">${text(reportBusinessName)}</div>
        ${reportBusinessContact ? `<div style="font-size:10px;color:#646f85;margin-top:2px;max-width:430px;">${text(reportBusinessContact)}</div>` : ''}
      </div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:17px;font-weight:800;color:#111827;margin-bottom:4px;">${text(tab)} Report</div>
      <div style="font-size:11px;color:#646f85;">Period: <strong>${text(label)}</strong></div>
      <div style="font-size:10px;color:#96a0b2;margin-top:2px;">Generated: ${text(now)}</div>
    </div>
  </div>

  ${body}

  <div style="margin-top:34px;padding-top:12px;border-top:1px solid #e2e5eb;display:flex;justify-content:space-between;align-items:center;">
    <span style="font-size:10px;color:#96a0b2;">${text(reportBusinessName)} - Confidential - Internal Use Only</span>
    <span style="font-size:10px;color:#96a0b2;">${text(tab)} - ${text(label)}</span>
  </div>

</body>
</html>`;

  printHtml(html, { title: `${tab} Report`, windowFeatures: 'width=1050,height=820', activity: `Printed ${tab} report (${label})` });
}
