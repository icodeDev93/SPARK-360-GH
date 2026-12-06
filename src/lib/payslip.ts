import { escapePrintHtml as esc, printHtml } from '@/lib/printDocument';
import type { PayRun, PayRunLine, PayrollEmployee } from '@/types/erp';

// Payslips are printed in the same 80mm format as sales receipts (same header theme, fonts and
// dividers), one slip per person. They are built only from the amounts stored on the run line,
// so an old payslip never changes when someone's pay or the tax settings change later.

export interface PayslipBusiness {
  name: string;
  logoUrl: string;
  address: string;
  phone: string;
  email: string;
  receiptTheme: 'minimal' | 'classic' | 'modern';
}

const PER: Record<PayRunLine['payType'], string> = { monthly: 'month', daily: 'day', weekly: 'week' };

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

/** The print window has no page address of its own, so a relative logo path must be made absolute. */
const absoluteUrl = (src: string) => {
  if (!src || src.startsWith('data:')) return src;
  try { return new URL(src, window.location.href).href; } catch { return src; }
};

const row = (label: string, value: string, strong = false) => `
  <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:5px;font-size:11px;">
    <span style="color:#646f85;">${label}</span>
    <span style="text-align:right;color:#1e293b;${strong ? 'font-weight:700;' : ''}">${value}</span>
  </div>`;

const section = (inner: string, bg = '') =>
  `<div style="padding:10px 14px;border-top:1px dashed #e2e5eb;${bg ? `background:${bg};` : ''}">${inner}</div>`;

const heading = (text: string) =>
  `<div style="font-size:10px;font-weight:700;color:#96a0b2;text-transform:uppercase;letter-spacing:0.05em;padding-bottom:6px;border-bottom:1px solid #e2e5eb;margin-bottom:8px;">${text}</div>`;

function slip(run: PayRun, line: PayRunLine, employee: PayrollEmployee | undefined, money: (n: number) => string, header: string, totalColor: string) {
  const unitText = line.payType === 'monthly'
    ? (line.units === 1 ? 'Full month' : `${line.units} of a month`)
    : `${line.units} ${line.payType === 'daily' ? 'days' : 'weeks'} x ${money(line.rate)}`;
  const deductions = [
    ...line.deductions.filter((d) => d.kind === 'statutory'),
    ...line.deductions.filter((d) => d.kind !== 'statutory'),
  ];
  const status = run.status === 'approved' ? 'Approved, not yet paid'
    : run.status === 'draft' ? 'DRAFT - not final'
    : run.status === 'cancelled' ? 'Cancelled' : 'Not paid';

  const earningsHtml = [
    row(`Basic pay<br/><span style="font-size:10px;color:#96a0b2;">${esc(unitText)}</span>`, esc(money(line.basePay))),
    ...line.earnings.map((e) => row(esc(e.name), esc(money(e.amount)))),
  ].join('');
  const deductionsHtml = deductions.length === 0
    ? '<div style="font-size:11px;color:#96a0b2;">None</div>'
    : deductions.map((d) => row(esc(d.name), `-${esc(money(d.amount))}`)).join('');

  return `
  <div class="slip">
    ${header}
    ${section(`
      <div style="text-align:center;font-size:13px;font-weight:800;letter-spacing:0.08em;margin-bottom:8px;">PAYSLIP</div>
      ${row('Period', esc(run.label), true)}
      ${row('Dates', `${esc(fmtDate(run.periodStart))} - ${esc(fmtDate(run.periodEnd))}`)}
      ${row('Employee', esc(line.employeeName), true)}
      ${line.jobTitle ? row('Job', esc(line.jobTitle)) : ''}
      ${row('Rate', `${esc(money(line.rate))} / ${PER[line.payType]}`)}
      ${employee?.ssnitNumber ? row('SSNIT no.', esc(employee.ssnitNumber)) : ''}
      ${line.paymentStatus === 'paid'
        ? row('Paid on', esc(fmtDate(line.paidOn))) + row('Payment', esc(line.paymentMethod))
        : row('Status', esc(status), true)}
    `)}
    ${section(`${heading('Earnings')}${earningsHtml}`)}
    ${section(`${heading('Deductions')}${deductionsHtml}`)}
    ${section(`
      ${row('Gross pay', esc(money(line.grossPay)))}
      ${row('Total deductions', `-${esc(money(line.totalDeductions))}`)}
      <div style="display:flex;justify-content:space-between;padding-top:7px;border-top:1px solid #cdd3dc;margin-top:3px;">
        <span style="font-weight:800;font-size:13px;color:#1e293b;">NET PAY</span>
        <span style="font-weight:800;font-size:15px;color:${totalColor};">${esc(money(line.netPay))}</span>
      </div>
    `, '#f7f8fa')}
    ${line.ssnitEmployer > 0 ? section(`<div style="font-size:10px;color:#646f85;line-height:1.5;">Employer SSNIT paid by the business (not deducted): <b>${esc(money(line.ssnitEmployer))}</b></div>`) : ''}
    ${section(`
      <div style="display:flex;gap:16px;margin-top:22px;font-size:9px;color:#96a0b2;text-align:center;">
        <div style="flex:1;border-top:1px solid #96a0b2;padding-top:3px;">Employee</div>
        <div style="flex:1;border-top:1px solid #96a0b2;padding-top:3px;">For the business</div>
      </div>
      <div style="text-align:center;font-size:9px;color:#96a0b2;margin-top:10px;">Confidential · Printed ${esc(fmtDate(new Date().toISOString()))}</div>
    `)}
  </div>`;
}

/** Opens the print dialog with payslips for the given lines, in the receipt format. */
export function printPayslips(
  run: PayRun,
  lines: PayRunLine[],
  employeeById: Map<string, PayrollEmployee>,
  money: (n: number) => string,
  business: PayslipBusiness,
) {
  if (lines.length === 0) return;
  // Same colours as the sales receipt for the chosen receipt theme.
  const theme = business.receiptTheme;
  const headerBg = theme === 'classic' ? '#1e293b' : theme === 'minimal' ? '#eef0f4' : '#2656de';
  const headerTxt = theme === 'minimal' ? '#1e293b' : '#ffffff';
  const headerSub = theme === 'minimal' ? '#646f85' : 'rgba(255,255,255,0.82)';
  const totalColor = theme === 'modern' ? '#2656de' : '#1e293b';

  const name = business.name.trim() || 'Business';
  const logo = business.logoUrl
    ? `<img src="${esc(absoluteUrl(business.logoUrl))}" alt="${esc(name)} logo" style="width:44px;height:44px;object-fit:contain;background:#fff;border-radius:9px;display:block;margin:0 auto 8px;padding:4px;"/>`
    : '';
  const header = `
    <div style="background:${headerBg};color:${headerTxt};text-align:center;padding:18px 14px 14px;">
      ${logo}
      <div style="font-size:15px;font-weight:800;margin-bottom:3px;">${esc(name)}</div>
      ${business.address.trim() ? `<div style="font-size:10px;color:${headerSub};line-height:1.6;">${esc(business.address)}</div>` : ''}
      ${business.phone.trim() ? `<div style="font-size:10px;color:${headerSub};">${esc(business.phone)}</div>` : ''}
    </div>`;

  const slips = lines.map((line) => slip(run, line, employeeById.get(line.employeeId), money, header, totalColor)).join('');
  const who = lines.length === 1 ? lines[0].employeeName : `${lines.length} people`;

  printHtml(`<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Payslip ${esc(run.label)}</title>
  <style>
    @page { size: 80mm auto; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 80mm; font-family: 'Courier New', Consolas, Monaco, monospace; font-size: 10pt; background: #fff; color: #1e293b; }
    .slip { page-break-after: always; break-after: page; }
    .slip:last-child { page-break-after: auto; break-after: auto; }
    @media screen { .slip + .slip { margin-top: 18px; border-top: 2px dashed #cdd3dc; } }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>${slips}</body>
</html>`, {
    title: `Payslip ${run.label}`,
    windowFeatures: 'width=420,height=800',
    autoClose: false,
    activity: `Printed payslip${lines.length === 1 ? '' : 's'} for ${who} (${run.label})`,
  });
}
