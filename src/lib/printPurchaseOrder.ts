import { escapePrintHtml, printHtml } from '@/lib/printDocument';
import type { PurchaseOrder } from '@/mocks/suppliers';

function fmt(n: number) {
  return `₵${n.toLocaleString('en-GH', { minimumFractionDigits: 2 })}`;
}

export function printPurchaseOrder(order: PurchaseOrder) {
  printHtml(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Purchase Order ${escapePrintHtml(order.id)}</title>
  <style>
    @page { size: A4; margin: 16mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; color: #111827; background: #fff; }
    .header { display: flex; justify-content: space-between; gap: 24px; border-bottom: 2px solid #2656de; padding-bottom: 18px; margin-bottom: 22px; }
    h1 { margin: 0; font-size: 28px; color: #2656de; }
    .muted { color: #646f85; font-size: 12px; line-height: 1.6; }
    .box { border: 1px solid #e2e5eb; border-radius: 12px; padding: 14px; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .label { color: #646f85; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 6px; }
    .value { font-size: 14px; font-weight: 700; }
    .summary { margin-left: auto; width: 320px; border: 1px solid #e2e5eb; border-radius: 12px; overflow: hidden; }
    .row { display: flex; justify-content: space-between; padding: 11px 14px; border-bottom: 1px solid #eef0f4; font-size: 13px; }
    .total { background: #2656de; color: #fff; font-size: 16px; font-weight: 900; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Purchase Order</h1>
      <div class="muted">GeoStella Business Management System</div>
    </div>
    <div style="text-align:right;">
      <div class="label">Order No.</div>
      <div class="value">${escapePrintHtml(order.id)}</div>
      <div class="muted">Generated ${escapePrintHtml(new Date().toLocaleString('en-GH'))}</div>
    </div>
  </div>
  <div class="grid">
    <div class="box">
      <div class="label">Supplier</div>
      <div class="value">${escapePrintHtml(order.supplierName)}</div>
      <div class="muted">Supplier Code: ${escapePrintHtml(order.supplierId)}</div>
    </div>
    <div class="box">
      <div class="label">Order Details</div>
      <div class="muted">Order Date: <strong>${escapePrintHtml(order.date)}</strong></div>
      <div class="muted">Expected Date: <strong>${escapePrintHtml(order.expectedDate || 'TBD')}</strong></div>
      <div class="muted">Status: <strong>${escapePrintHtml(order.status)}</strong></div>
      <div class="muted">Payment: <strong>${escapePrintHtml(order.paymentStatus)}</strong></div>
    </div>
  </div>
  <div class="box">
    <div class="label">Items</div>
    <div class="value">${order.items} item${order.items === 1 ? '' : 's'}</div>
  </div>
  ${order.notes ? `<div class="box"><div class="label">Notes</div><div class="muted">${escapePrintHtml(order.notes)}</div></div>` : ''}
  <div class="summary">
    <div class="row"><span>Total Items</span><strong>${order.items}</strong></div>
    <div class="row total"><span>Total Amount</span><span>${fmt(order.total)}</span></div>
  </div>
</body>
</html>`, { title: `Purchase Order ${order.id}`, windowFeatures: 'width=820,height=900', activity: `Printed purchase order ${order.id} from ${order.supplierName} (₵${Number(order.total).toFixed(2)})` });
}
