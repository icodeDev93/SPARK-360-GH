import { useState, useEffect, useMemo } from 'react';
import AppLayout from '@/components/feature/AppLayout';
import { api } from '@/lib/api';
import { ROLE_LABELS, useAuth } from '@/hooks/useAuth';
import { cleanLogText, logActivity, type LogCategory, type LogAction, type LogChange } from '@/lib/activityLog';
import { saveLocalCollection } from '@/lib/localCache';
import { reportAppError } from '@/lib/appErrors';
import { useBusiness } from '@/contexts/BusinessContext';
import { printHtml } from '@/lib/printDocument';
import { exportPermitted } from '@/lib/exportAccess';
import { downloadsAllowed } from '@/lib/readOnlyGate';

interface LogRow {
  id: string;
  business_id: string | null;
  user_id: string | null;
  user_name: string;
  user_role: string;
  category: string;
  action: string;
  description: string;
  changes: LogChange[] | null;
  /** When the server received it (the time shown). */
  created_at: string;
  /** The device's time when it was done; differs only for offline entries or a wrong device clock. */
  occurred_at?: string | null;
}

const CATEGORY_META: Record<LogCategory, { label: string; icon: string; color: string; bg: string }> = {
  sales:     { label: 'Sales',       icon: 'ri-shopping-cart-2-line',    color: 'text-indigo-700',  bg: 'bg-indigo-100' },
  inventory: { label: 'Inventory',   icon: 'ri-archive-drawer-line',     color: 'text-violet-700',  bg: 'bg-violet-100' },
  expenses:  { label: 'Expenses',    icon: 'ri-wallet-3-line',           color: 'text-amber-700',   bg: 'bg-amber-100' },
  customers: { label: 'Customers',   icon: 'ri-group-line',              color: 'text-cyan-700',    bg: 'bg-cyan-100' },
  credit:    { label: 'Credit',      icon: 'ri-hand-coin-line',          color: 'text-purple-700',  bg: 'bg-purple-100' },
  'bank-deposit': { label: 'Bank Deposit', icon: 'ri-bank-card-line',     color: 'text-blue-700',    bg: 'bg-blue-100' },
  deliveries: { label: 'Deliveries', icon: 'ri-e-bike-2-line',           color: 'text-lime-700',    bg: 'bg-lime-100' },
  payroll:    { label: 'Payroll',    icon: 'ri-money-dollar-box-line',   color: 'text-teal-700',    bg: 'bg-teal-100' },
  purchases: { label: 'Purchases',   icon: 'ri-store-3-line',            color: 'text-teal-700',    bg: 'bg-teal-100' },
  suppliers: { label: 'Suppliers',   icon: 'ri-truck-line',              color: 'text-orange-700',  bg: 'bg-orange-100' },
  users:     { label: 'Users',       icon: 'ri-user-settings-line',      color: 'text-rose-700',    bg: 'bg-rose-100' },
  settings:  { label: 'Settings',    icon: 'ri-settings-3-line',         color: 'text-slate-700',   bg: 'bg-slate-100' },
  auth:      { label: 'Sign-in',     icon: 'ri-shield-keyhole-line',     color: 'text-emerald-700', bg: 'bg-emerald-100' },
  reports:   { label: 'Exports & Printing', icon: 'ri-printer-line',     color: 'text-sky-700',     bg: 'bg-sky-100' },
};

const ACTION_META: Record<LogAction, { label: string; color: string; bg: string }> = {
  create:   { label: 'Created',   color: 'text-emerald-700', bg: 'bg-emerald-100' },
  edit:     { label: 'Edited',    color: 'text-indigo-700',  bg: 'bg-indigo-100' },
  delete:   { label: 'Deleted',   color: 'text-red-700',     bg: 'bg-red-100' },
  login:    { label: 'Login',     color: 'text-emerald-700', bg: 'bg-emerald-100' },
  logout:   { label: 'Logout',    color: 'text-slate-600',   bg: 'bg-slate-100' },
  refund:   { label: 'Refunded',  color: 'text-red-700',     bg: 'bg-red-100' },
  complete: { label: 'Completed', color: 'text-indigo-700',  bg: 'bg-indigo-100' },
  open:     { label: 'Opened',    color: 'text-emerald-700', bg: 'bg-emerald-100' },
  export:   { label: 'Exported',  color: 'text-sky-700',     bg: 'bg-sky-100' },
  print:    { label: 'Printed',   color: 'text-sky-700',     bg: 'bg-sky-100' },
};

const ALL_CATEGORIES: LogCategory[] = ['sales', 'inventory', 'expenses', 'customers', 'credit', 'bank-deposit', 'deliveries', 'payroll', 'purchases', 'suppliers', 'users', 'settings', 'auth', 'reports'];
const ALL_ACTIONS: LogAction[] = ['create', 'edit', 'delete', 'login', 'logout', 'refund', 'complete', 'open', 'export', 'print'];

/**
 * The device's time, when it differs from the time the server received the entry by more than two
 * minutes (done offline and sent later, or a device with a wrong clock). Otherwise empty.
 */
function deviceTime(log: LogRow) {
  if (!log.occurred_at) return '';
  const gap = Math.abs(new Date(log.created_at).getTime() - new Date(log.occurred_at).getTime());
  return gap > 2 * 60 * 1000 ? fullTime(log.occurred_at) : '';
}

function normalizeFilterValue(value: string | null | undefined) {
  return String(value ?? '').trim().toLowerCase();
}

function getCategoryMeta(category: string) {
  return CATEGORY_META[normalizeFilterValue(category) as LogCategory] ?? {
    label: category || 'Other',
    icon: 'ri-file-list-3-line',
    color: 'text-slate-700',
    bg: 'bg-slate-100',
  };
}

function getActionMeta(action: string) {
  return ACTION_META[normalizeFilterValue(action) as LogAction] ?? {
    label: action || 'Action',
    color: 'text-slate-600',
    bg: 'bg-slate-100',
  };
}

function fullTime(iso: string) {
  return new Date(iso).toLocaleString('en-GH', { timeZone: 'Africa/Accra',
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function escapeCsv(value: unknown) {
  const text = cleanLogText(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportToCsv(rows: LogRow[], dateFrom: string, dateTo: string, businessName?: string) {
  if (!exportPermitted()) return;
  const headers = ['Date', 'Time (Ghana)', 'Device Time (if different)', 'User Name', 'User Role', 'Category', 'Action', 'Description', 'Changed Field', 'Previous Value', 'New Value'];
  const lines = rows.flatMap((log) => {
    const created = new Date(log.created_at);
    const base = [
      created.toLocaleDateString('en-GH', { timeZone: 'Africa/Accra', day: 'numeric', month: 'short', year: 'numeric' }),
      created.toLocaleTimeString('en-GH', { timeZone: 'Africa/Accra', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      deviceTime(log),
      log.user_name,
      ROLE_LABELS[log.user_role as keyof typeof ROLE_LABELS]?.label ?? log.user_role,
      getCategoryMeta(log.category).label,
      getActionMeta(log.action).label,
      log.description,
    ];

    if (!log.changes?.length) return [[...base, '', '', ''].map(escapeCsv).join(',')];

    return log.changes.map((change) => [
      ...base,
      change.field,
      change.old,
      change.new,
    ].map(escapeCsv).join(','));
  });
  const csv = `\uFEFF${[headers.map(escapeCsv).join(','), ...lines].join('\n')}`;
  const suffix = dateFrom && dateTo ? `${dateFrom}-to-${dateTo}` : dateFrom ? `from-${dateFrom}` : dateTo ? `to-${dateTo}` : 'all';
  const scope = businessName ? `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-` : '';
  const filename = `activity-log-${scope}${suffix}.csv`;
  if (!downloadsAllowed()) return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
  logActivity({ category: 'reports', action: 'export', description: `Exported the Activity Log (${suffix.replace(/-/g, ' ')}) as CSV, ${rows.length} entries` });
}

function escapeHtml(value: unknown) {
  return cleanLogText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function expandedLogRows(rows: LogRow[]) {
  return rows.flatMap((log) => {
    const created = new Date(log.created_at);
    const base = {
      date: created.toLocaleDateString('en-GH', { timeZone: 'Africa/Accra', day: 'numeric', month: 'short', year: 'numeric' }),
      time: created.toLocaleTimeString('en-GH', { timeZone: 'Africa/Accra', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      deviceTime: deviceTime(log),
      userName: log.user_name,
      userRole: ROLE_LABELS[log.user_role as keyof typeof ROLE_LABELS]?.label ?? log.user_role,
      category: getCategoryMeta(log.category).label,
      action: getActionMeta(log.action).label,
      description: log.description,
    };

    if (!log.changes?.length) return [{ ...base, field: '', old: '', next: '' }];
    return log.changes.map((change) => ({
      ...base,
      field: change.field,
      old: change.old,
      next: change.new,
    }));
  });
}

function printLogsPdf(rows: LogRow[], dateFrom: string, dateTo: string, businessName?: string) {
  if (!exportPermitted()) return;
  const suffix = dateFrom && dateTo ? `${dateFrom} to ${dateTo}` : dateFrom ? `From ${dateFrom}` : dateTo ? `To ${dateTo}` : 'All dates';
  const reportRows = expandedLogRows(rows);
  const generatedAt = new Date().toLocaleString('en-GH', { timeZone: 'Africa/Accra',
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  printHtml(`
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Activity Log Report</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; font-family: Arial, sans-serif; color: #111827; background: #fff; }
    .header { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; border-bottom: 2px solid #e2e5eb; padding-bottom: 16px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 22px; line-height: 1.2; }
    .meta { margin-top: 6px; color: #646f85; font-size: 12px; line-height: 1.5; }
    .badge { display: inline-block; border: 1px solid #c1d4fe; background: #eff4ff; color: #1e44bc; padding: 6px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th { text-align: left; background: #f7f8fa; color: #485468; padding: 8px; border: 1px solid #e2e5eb; text-transform: uppercase; letter-spacing: .03em; }
    td { padding: 8px; border: 1px solid #e2e5eb; vertical-align: top; line-height: 1.35; }
    tr { break-inside: avoid; }
    .muted { color: #646f85; }
    .empty { text-align: center; color: #96a0b2; padding: 40px; border: 1px dashed #cdd3dc; border-radius: 12px; }
    @media print {
      body { padding: 18px; }
      .no-print { display: none; }
      table { font-size: 10px; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Activity Log Report</h1>
      <div class="meta">
        <div><strong>Business:</strong> ${escapeHtml(businessName || 'Current Business')}</div>
        <div><strong>Date Range:</strong> ${escapeHtml(suffix)}</div>
        <div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div>
        <div><strong>Total Rows:</strong> ${reportRows.length}</div>
      </div>
    </div>
    <div class="badge">GeoStella Business Management System</div>
  </div>

  ${reportRows.length === 0 ? '<div class="empty">No log entries found for the selected filters.</div>' : `
  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Time (Ghana)</th>
        <th>User</th>
        <th>Role</th>
        <th>Category</th>
        <th>Action</th>
        <th>Description</th>
        <th>Changed Field</th>
        <th>Previous Value</th>
        <th>New Value</th>
      </tr>
    </thead>
    <tbody>
      ${reportRows.map((row) => `
        <tr>
          <td>${escapeHtml(row.date)}</td>
          <td>${escapeHtml(row.time)}${row.deviceTime ? `<div class="muted">Device: ${escapeHtml(row.deviceTime)}</div>` : ''}</td>
          <td>${escapeHtml(row.userName)}</td>
          <td>${escapeHtml(row.userRole)}</td>
          <td>${escapeHtml(row.category)}</td>
          <td>${escapeHtml(row.action)}</td>
          <td>${escapeHtml(row.description)}</td>
          <td class="muted">${escapeHtml(row.field)}</td>
          <td class="muted">${escapeHtml(row.old)}</td>
          <td>${escapeHtml(row.next)}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>
  `}
</body>
</html>`, {
    title: 'Activity Log Report',
    windowFeatures: 'width=1100,height=820',
    activity: `Printed the Activity Log (${suffix}), ${rows.length} entries`,
  });
}

function getInitials(name: string) {
  return name.trim().split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

const AVATAR_CYCLE = [
  'bg-indigo-600', 'bg-emerald-600', 'bg-amber-500',
  'bg-rose-500', 'bg-violet-600', 'bg-cyan-600',
];

function avatarColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_CYCLE[Math.abs(hash) % AVATAR_CYCLE.length];
}

const LOGS_PER_PAGE = 25;

export default function LogsPage() {
  const { activeBusiness, activeBusinessId } = useBusiness();
  const { currentUser, hasPermission } = useAuth();
  const canExport = hasPermission('export');
  // Only GeoStella platform administrators may delete entries (the database enforces this too).
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  useEffect(() => {
    if (!currentUser?.id) { setIsPlatformAdmin(false); return; }
    let cancelled = false;
    void api.from('platform_admins').select('user_id').eq('user_id', currentUser.id).eq('is_active', true).maybeSingle()
      .then(({ data }) => { if (!cancelled) setIsPlatformAdmin(Boolean(data)); });
    return () => { cancelled = true; };
  }, [currentUser?.id]);
  const [logs, setLogs]               = useState<LogRow[]>([]);
  const [loading, setLoading]         = useState(true);
  const [expandedId, setExpandedId]   = useState<string | null>(null);
  const [catFilter, setCatFilter]     = useState<string>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [search, setSearch]           = useState('');
  const [dateFrom, setDateFrom]       = useState('');
  const [dateTo, setDateTo]           = useState('');
  const [page, setPage]               = useState(1);
  const [totalCount, setTotalCount]   = useState(0);

  useEffect(() => {
    const loadPage = async () => {
      if (!activeBusinessId) {
        setLogs([]);
        setTotalCount(0);
        setLoading(false);
        return;
      }
      setLoading(true);
      let query = api
        .from('user_logs')
        .select('*', { count: 'exact' })
        .eq('business_id', activeBusinessId)
        .order('created_at', { ascending: false });
      if (catFilter !== 'all') query = query.eq('category', catFilter);
      if (actionFilter !== 'all') query = query.eq('action', actionFilter);
      if (dateFrom) query = query.gte('created_at', `${dateFrom}T00:00:00`);
      if (dateTo) query = query.lte('created_at', `${dateTo}T23:59:59.999`);
      const cleanedSearch = search.trim().replace(/[,%()]/g, ' ');
      if (cleanedSearch) {
        query = query.or(`description.ilike.%${cleanedSearch}%,user_name.ilike.%${cleanedSearch}%`);
      }
      const from = (page - 1) * LOGS_PER_PAGE;
      const { data, error, count } = await query.range(from, from + LOGS_PER_PAGE - 1);
      if (!error && data) {
        const nextLogs = data as LogRow[];
        setLogs(nextLogs);
        setTotalCount(count ?? 0);
        saveLocalCollection('user_logs', nextLogs);
      } else if (error) {
        reportAppError('Activity logs could not be loaded', error);
      }
      setLoading(false);
    };

    const timer = window.setTimeout(loadPage, 250);

    const channel = api
      .channel(`user_logs_${activeBusinessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_logs', filter: `business_id=eq.${activeBusinessId}` }, loadPage)
      .subscribe();

    return () => { window.clearTimeout(timer); api.removeChannel(channel); };
  }, [actionFilter, activeBusinessId, catFilter, dateFrom, dateTo, page, search]);

  const categoryOptions = useMemo(() => {
    const present = new Set(logs.map((log) => normalizeFilterValue(log.category)).filter(Boolean));
    return [
      ...ALL_CATEGORIES,
      ...Array.from(present).filter((category) => !ALL_CATEGORIES.includes(category as LogCategory)).sort(),
    ];
  }, [logs]);

  const logsForSelectedCategory = useMemo(
    () => logs.filter((log) => catFilter === 'all' || normalizeFilterValue(log.category) === catFilter),
    [catFilter, logs],
  );

  const actionOptions = useMemo(() => {
    const present = new Set(logsForSelectedCategory.map((log) => normalizeFilterValue(log.action)).filter(Boolean));
    return [
      ...ALL_ACTIONS,
      ...Array.from(present).filter((action) => !ALL_ACTIONS.includes(action as LogAction)).sort(),
    ];
  }, [logsForSelectedCategory]);

  useEffect(() => {
    if (catFilter !== 'all' && !categoryOptions.includes(catFilter)) setCatFilter('all');
  }, [catFilter, categoryOptions]);

  useEffect(() => {
    if (actionFilter !== 'all' && !actionOptions.includes(actionFilter)) setActionFilter('all');
  }, [actionFilter, actionOptions]);

  useEffect(() => {
    setExpandedId(null);
    setPage(1);
  }, [catFilter, actionFilter, search, dateFrom, dateTo, activeBusinessId]);

  const filtered = logs;
  const paginatedLogs = logs;
  const totalPages = Math.max(1, Math.ceil(totalCount / LOGS_PER_PAGE));
  const pageStart = totalCount === 0 ? 0 : (page - 1) * LOGS_PER_PAGE + 1;
  const pageEnd = Math.min(page * LOGS_PER_PAGE, totalCount);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const selectCategory = (category: string) => {
    setCatFilter(category);
    setActionFilter('all');
  };

  const handleDelete = async (logId: string) => {
    if (currentUser?.role !== 'owner') return;
    const { error } = await api.from('user_logs').delete().eq('id', logId);
    if (!error) {
      const nextLogs = logs.filter((log) => log.id !== logId);
      setLogs(nextLogs);
      setTotalCount((count) => Math.max(0, count - 1));
      saveLocalCollection('user_logs', nextLogs);
    } else {
      reportAppError('Activity log could not be deleted', error);
    }
  };

  return (
    <AppLayout>
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-slate-800 font-bold text-xl">Activity Log</h2>
          <p className="text-slate-400 text-sm mt-0.5">Full audit trail of all user actions</p>
        </div>
        <div className="flex items-center gap-3">
          {canExport && (<>
          <button
            onClick={() => printLogsPdf(filtered, dateFrom, dateTo, activeBusiness?.businessName)}
            disabled={filtered.length === 0}
            className="flex items-center gap-2 bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 hover:text-indigo-700 px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
          >
            <i className="ri-printer-line text-base"></i>
            Export to PDF
          </button>
          <button
            onClick={() => exportToCsv(filtered, dateFrom, dateTo, activeBusiness?.businessName)}
            disabled={filtered.length === 0}
            className="flex items-center gap-2 bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 hover:text-indigo-700 px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
          >
            <i className="ri-download-2-line text-base"></i>
            Export to CSV
          </button>
          </>)}
          <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-2">
            <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse"></span>
            <span className="text-indigo-700 text-xs font-semibold">Live</span>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-slate-100 p-4 mb-5 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          {/* Search */}
          <div className="flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-2 flex-1">
            <i className="ri-search-line text-slate-400 text-sm"></i>
            <input
              type="text"
              placeholder="Search by description or user..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-transparent text-sm text-slate-600 placeholder-slate-400 outline-none flex-1"
            />
          </div>
          {/* Date range */}
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-600 outline-none focus:border-indigo-400 cursor-pointer"
            />
            <span className="text-slate-400 text-sm">—</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-600 outline-none focus:border-indigo-400 cursor-pointer"
            />
          </div>
        </div>

        {/* Category pills */}
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => selectCategory('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${catFilter === 'all' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            All Categories
          </button>
          {categoryOptions.map((cat) => {
            const m = getCategoryMeta(cat);
            return (
              <button
                key={cat}
                onClick={() => selectCategory(cat)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${catFilter === cat ? `${m.bg} ${m.color}` : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                <i className={`${m.icon} text-xs`}></i>
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Action pills */}
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setActionFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${actionFilter === 'all' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            All Actions
          </button>
          {actionOptions.map((action) => {
            const m = getActionMeta(action);
            return (
              <button
                key={action}
                onClick={() => setActionFilter(action)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${actionFilter === action ? `${m.bg} ${m.color}` : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Log entries */}
      <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center gap-2 py-16">
            <i className="ri-loader-4-line animate-spin text-2xl text-indigo-400"></i>
            <p className="text-slate-400 text-sm">Loading activity log…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16">
            <i className="ri-file-list-3-line text-3xl text-slate-300"></i>
            <p className="text-slate-400 text-sm font-medium">No log entries found</p>
            <p className="text-slate-300 text-xs">Try adjusting your filters</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-50">
            {paginatedLogs.map((log) => {
              const catMeta    = getCategoryMeta(log.category);
              const actionMeta = getActionMeta(log.action);
              const roleMeta   = ROLE_LABELS[log.user_role as keyof typeof ROLE_LABELS];
              const expanded   = expandedId === log.id;
              const hasChanges = log.changes && log.changes.length > 0;

              return (
                <div key={log.id} className="px-5 py-4 hover:bg-slate-50/60 transition-all">
                  <div className="flex items-start gap-4">
                    {/* User avatar */}
                    <div className={`w-9 h-9 rounded-full flex-shrink-0 flex items-center justify-center text-white text-xs font-bold ${avatarColor(log.user_name)}`}>
                      {getInitials(log.user_name)}
                    </div>

                    <div className="flex-1 min-w-0">
                      {/* Top row */}
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-slate-800 text-sm font-semibold">{log.user_name}</span>
                        {roleMeta && (
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${roleMeta.bg} ${roleMeta.color}`}>
                            {roleMeta.label}
                          </span>
                        )}
                        <span className={`flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${catMeta.bg} ${catMeta.color}`}>
                          <i className={`${catMeta.icon} text-xs`}></i>
                          {catMeta.label}
                        </span>
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${actionMeta.bg} ${actionMeta.color}`}>
                          {actionMeta.label}
                        </span>
                      </div>

                      {/* Description */}
                      <p className="text-slate-600 text-sm leading-relaxed">{log.description}</p>

                      {/* Changes diff */}
                      {hasChanges && (
                        <div className="mt-2">
                          <button
                            onClick={() => setExpandedId(expanded ? null : log.id)}
                            className="flex items-center gap-1.5 text-xs text-indigo-600 font-semibold hover:text-indigo-800 cursor-pointer"
                          >
                            <i className={`${expanded ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} text-sm`}></i>
                            {expanded ? 'Hide changes' : `Show ${log.changes!.length} change${log.changes!.length !== 1 ? 's' : ''}`}
                          </button>

                          {expanded && (
                            <div className="mt-2 rounded-lg border border-slate-100 overflow-hidden">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="bg-slate-50">
                                    <th className="text-left px-3 py-2 text-slate-500 font-semibold uppercase tracking-wide w-1/3">Field</th>
                                    <th className="text-left px-3 py-2 text-red-500 font-semibold uppercase tracking-wide w-1/3">Before</th>
                                    <th className="text-left px-3 py-2 text-emerald-600 font-semibold uppercase tracking-wide w-1/3">After</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                  {log.changes!.map((c, i) => (
                                    <tr key={i} className="bg-white">
                                      <td className="px-3 py-2 text-slate-700 font-semibold">{c.field}</td>
                                      <td className="px-3 py-2 text-red-600 font-mono line-through opacity-70">{c.old}</td>
                                      <td className="px-3 py-2 text-emerald-700 font-mono font-semibold">{c.new}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Timestamp */}
                    <div className="flex-shrink-0 text-right">
                      <p className="text-slate-500 text-xs font-medium whitespace-nowrap">
                        {new Date(log.created_at).toLocaleDateString('en-GH', { timeZone: 'Africa/Accra', day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                      <p className="text-slate-400 text-xs mt-0.5 whitespace-nowrap">
                        {new Date(log.created_at).toLocaleTimeString('en-GH', { timeZone: 'Africa/Accra', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </p>
                      {deviceTime(log) && (
                        <p className="text-amber-600 text-[11px] mt-1 whitespace-nowrap" title="The device's time when this was done. It differs when the entry was made offline and sent later, or the device's clock is wrong.">
                          Device: {deviceTime(log)}
                        </p>
                      )}
                      {isPlatformAdmin && (
                        <button
                          type="button"
                          onClick={() => handleDelete(log.id)}
                          className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-red-500 hover:text-red-700"
                        >
                          <i className="ri-delete-bin-line"></i>
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Footer count */}
        {!loading && filtered.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-slate-100 bg-slate-50 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-slate-400 text-xs">
              Showing <strong className="text-slate-600">{pageStart}–{pageEnd}</strong> of{' '}
              <strong className="text-slate-600">{totalCount}</strong> matching entries
            </p>
            {totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page === 1}
                  aria-label="Previous page"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <i className="ri-arrow-left-s-line"></i>
                </button>
                <span className="min-w-20 text-center text-xs font-semibold text-slate-500">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                  disabled={page === totalPages}
                  aria-label="Next page"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <i className="ri-arrow-right-s-line"></i>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
