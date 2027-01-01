import RowActions from '@/components/ui/RowActions';
import { lazy, Suspense, useMemo, useState } from 'react';
import AppLayout from '@/components/feature/AppLayout';
import Paginator from '@/components/ui/Paginator';
import { useAuth } from '@/hooks/useAuth';
import { useCustomers } from '@/hooks/useCustomers';
import { useSalesLog } from '@/hooks/useSalesLog';
import { useSettings } from '@/hooks/useSettings';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useBusiness, usesKitchenScreen } from '@/contexts/BusinessContext';
import { writeLog } from '@/lib/activityLog';
import { friendlyErrorMessage } from '@/lib/appErrors';
import { dateRangeLabel, exportRowsCsv, exportRowsPdf, formatCurrency, isWithinDateRange, type ExportColumn } from '@/lib/exportRecords';
import type { DeliveryInput, DeliveryRecord, DeliveryStatus } from '@/types/erp';
import { DELIVERY_STATUS_META, EMPTY_DELIVERY, hasRider, riderLabel, useDeliveries } from '@/hooks/useDeliveries';
import { useKitchenTickets } from '@/hooks/useKitchenTickets';
import DeliveryFormModal, { type DeliveryFormMode } from './components/DeliveryFormModal';
import RidersPanel from './components/RidersPanel';
import { deliveryMessage, directionsLink, formatLatLng, mapsLink, whatsappLink, whatsappNumber } from '@/lib/deliveryLocation';

const PinMap = lazy(() => import('@/components/maps/PinMap'));

/** Free Google embedded map (Maps Embed API). Used only when a key is set; otherwise the free OpenStreetMap map. */
const GOOGLE_EMBED_KEY = (import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY as string | undefined) ?? '';

const PAGE_SIZE = 20;

type StatusFilter = 'all' | DeliveryStatus;

const FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Waiting to go' },
  { key: 'on_the_way', label: 'On the way' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'failed', label: 'Not delivered' },
  { key: 'cancelled', label: 'Cancelled' },
];

const localDay = (iso: string | Date) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function fmtTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function fmtDateTime(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const sameDay = localDay(d) === localDay(new Date());
  return sameDay
    ? `Today, ${fmtTime(iso)}`
    : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${fmtTime(iso)}`;
}

/** "25 min" or "1 h 10 min" */
function duration(from: string | null, to: string | null) {
  if (!from || !to) return '';
  const mins = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

const toInput = (d: DeliveryRecord): DeliveryInput => ({
  invoiceNo: d.invoiceNo,
  receiptNo: d.receiptNo,
  customerId: d.customerId,
  customerName: d.customerName,
  customerPhone: d.customerPhone,
  address: d.address,
  latitude: d.latitude,
  longitude: d.longitude,
  locationCode: d.locationCode,
  itemsSummary: d.itemsSummary,
  orderAmount: d.orderAmount,
  deliveryFee: d.deliveryFee,
  riderType: d.riderType,
  riderId: d.riderId,
  riderName: d.riderName,
  riderPhone: d.riderPhone,
  riderVehicle: d.riderVehicle,
  deliveryService: d.deliveryService,
  status: d.status,
  notes: d.notes,
  whatsappSentAt: d.whatsappSentAt,
});

function StatusBadge({ status }: { status: DeliveryStatus }) {
  const meta = DELIVERY_STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${meta.bg} ${meta.color}`}>
      <i className={meta.icon}></i>{meta.label}
    </span>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-b border-slate-100 py-2.5 last:border-0">
      <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-0.5">{label}</p>
      <div className="text-sm text-slate-800 font-medium break-words whitespace-pre-line">{value || '-'}</div>
    </div>
  );
}

export default function DeliveriesPage() {
  const { deliveries, loading, counts, addDelivery, updateDelivery, markWhatsappSent, deleteDelivery } = useDeliveries();
  const { invoices } = useSalesLog();
  const { customers } = useCustomers();
  const { settings } = useSettings();
  const { currentUser, hasPermission } = useAuth();
  const { activeBusiness } = useBusiness();
  const { readOnly } = useSubscription();
  const { showFeedback } = useFeedbackModal();
  const cur = settings.currencySymbol || '₵';
  const money = (n: number) => `${cur}${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const [tab, setTab] = useState<'deliveries' | 'riders'>('deliveries');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [formMode, setFormMode] = useState<DeliveryFormMode | null>(null);
  const [formTarget, setFormTarget] = useState<DeliveryRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [viewTarget, setViewTarget] = useState<DeliveryRecord | null>(null);
  const [reasonTarget, setReasonTarget] = useState<{ delivery: DeliveryRecord; status: 'failed' | 'cancelled' } | null>(null);
  const [reason, setReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DeliveryRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Restaurants: a delivery waits until the kitchen marks its order ready before a rider can take it.
  const { tickets: kitchenTickets } = useKitchenTickets({
    enabled: usesKitchenScreen(activeBusiness) && (hasPermission('kitchen') || hasPermission('pos')),
  });
  const cookingSales = useMemo(
    () => new Set(kitchenTickets.filter((t) => t.status === 'new' || t.status === 'preparing').map((t) => t.saleId)),
    [kitchenTickets],
  );
  const waitingForKitchen = (d: DeliveryRecord) => d.status === 'pending' && !!d.saleId && cookingSales.has(d.saleId);

  // Access level: View only can look; Add & edit can record and update; Full can also delete.
  const canEdit = !readOnly && hasPermission('deliveries.edit');
  const canDelete = canEdit && hasPermission('deliveries.delete');
  const today = localDay(new Date());

  const todayDeliveries = deliveries.filter((d) => localDay(d.createdAt) === today);
  const deliveredToday = deliveries.filter((d) => d.status === 'delivered' && d.deliveredAt && localDay(d.deliveredAt) === today);
  const feesToday = todayDeliveries
    .filter((d) => d.status !== 'cancelled')
    .reduce((sum, d) => sum + d.deliveryFee, 0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deliveries.filter((d) => {
      if (filter !== 'all' && d.status !== filter) return false;
      if (!isWithinDateRange(d.createdAt, startDate, endDate)) return false;
      if (!q) return true;
      return [d.customerName, d.customerPhone, d.address, d.riderName, d.riderVehicle, d.deliveryService, d.receiptNo, d.invoiceNo, d.itemsSummary]
        .some((v) => v.toLowerCase().includes(q));
    });
  }, [deliveries, filter, search, startDate, endDate]);

  // Back to page 1 whenever the filters change; stay on a real page if rows disappear.
  const [page, setPage] = useState(1);
  const filterKey = `${filter}|${search}|${startDate}|${endDate}`;
  const [pageFilterKey, setPageFilterKey] = useState(filterKey);
  if (pageFilterKey !== filterKey) {
    setPageFilterKey(filterKey);
    setPage(1);
  }
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const log = (action: 'create' | 'edit' | 'delete' | 'complete', description: string) => {
    if (currentUser) writeLog(currentUser, { category: 'deliveries', action, description });
  };

  const ref = (d: Pick<DeliveryRecord, 'receiptNo' | 'invoiceNo' | 'customerName'>) =>
    `${d.receiptNo || d.invoiceNo ? `${d.receiptNo || d.invoiceNo} ` : ''}for ${d.customerName}`;

  const openNew = () => { setFormError(''); setFormTarget(null); setFormMode('new'); };
  const openEdit = (d: DeliveryRecord) => { setFormError(''); setFormTarget(d); setFormMode('edit'); };
  const openSend = (d: DeliveryRecord) => { setFormError(''); setFormTarget(d); setFormMode('send'); };
  const closeForm = () => { if (!saving) { setFormMode(null); setFormTarget(null); } };

  const handleSave = async (input: DeliveryInput) => {
    setSaving(true);
    setFormError('');
    try {
      if (formMode === 'new') {
        const saved = await addDelivery(input);
        log('create', `Recorded delivery ${ref(saved)} to ${saved.address}${saved.status === 'on_the_way' ? `, sent out with ${riderLabel(saved)}` : ''}${saved.whatsappSentAt ? ', details sent on WhatsApp' : ''}`);
      } else if (formTarget) {
        const saved = await updateDelivery(formTarget.deliveryId, input);
        const sentWhatsapp = saved.whatsappSentAt !== formTarget.whatsappSentAt ? ', details sent on WhatsApp' : '';
        if (formMode === 'send') {
          log('edit', `Sent out delivery ${ref(saved)} with ${riderLabel(saved)}${sentWhatsapp}`);
        } else {
          log('edit', `Edited delivery ${ref(saved)}${saved.status !== formTarget.status ? ` - status: ${DELIVERY_STATUS_META[saved.status].label}` : ''}${sentWhatsapp}`);
        }
      }
      setFormMode(null);
      setFormTarget(null);
    } catch (error) {
      setFormError(friendlyErrorMessage(error, 'The delivery could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  /** Opens WhatsApp with the details ready for the rider, and notes that it was sent. */
  const sendOnWhatsapp = (d: DeliveryRecord) => {
    const message = deliveryMessage({ ...d, businessName: activeBusiness?.businessName });
    window.open(whatsappLink(d.riderPhone, message), '_blank', 'noopener,noreferrer');
    if (!canEdit) return;
    void markWhatsappSent(d.deliveryId)
      .then((saved) => {
        log('edit', `Sent delivery ${ref(saved)} details to ${riderLabel(saved) || 'the rider'} on WhatsApp`);
        if (viewTarget?.deliveryId === d.deliveryId) setViewTarget(saved);
      })
      .catch(() => { /* WhatsApp still opened; only the note that it was sent is missing. */ });
  };

  const markDelivered = async (d: DeliveryRecord) => {
    if (busyId) return;
    setBusyId(d.deliveryId);
    try {
      const saved = await updateDelivery(d.deliveryId, { ...toInput(d), status: 'delivered' });
      log('complete', `Delivery ${ref(saved)} delivered by ${riderLabel(saved) || 'rider'}${saved.sentAt ? ` (${duration(saved.sentAt, saved.deliveredAt)} after leaving)` : ''}`);
      if (viewTarget?.deliveryId === d.deliveryId) setViewTarget(saved);
    } catch (error) {
      showFeedback({ title: 'Not saved', message: friendlyErrorMessage(error, 'The delivery could not be updated.'), buttonLabel: 'OK', kind: 'warning' });
    } finally {
      setBusyId(null);
    }
  };

  const submitReason = async () => {
    if (!reasonTarget || busyId) return;
    const { delivery: d, status } = reasonTarget;
    const label = status === 'failed' ? 'Not delivered' : 'Cancelled';
    const note = reason.trim() ? `${label}: ${reason.trim()}` : '';
    setBusyId(d.deliveryId);
    try {
      const saved = await updateDelivery(d.deliveryId, {
        ...toInput(d),
        status,
        notes: note ? [d.notes, note].filter(Boolean).join('\n') : d.notes,
      });
      log('edit', `Delivery ${ref(saved)} marked ${label.toLowerCase()}${reason.trim() ? ` - ${reason.trim()}` : ''}`);
      if (viewTarget?.deliveryId === d.deliveryId) setViewTarget(saved);
      setReasonTarget(null);
      setReason('');
    } catch (error) {
      showFeedback({ title: 'Not saved', message: friendlyErrorMessage(error, 'The delivery could not be updated.'), buttonLabel: 'OK', kind: 'warning' });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || busyId) return;
    const d = deleteTarget;
    setBusyId(d.deliveryId);
    try {
      await deleteDelivery(d.deliveryId);
      log('delete', `Deleted delivery ${ref(d)} (${DELIVERY_STATUS_META[d.status].label})`);
      setDeleteTarget(null);
      if (viewTarget?.deliveryId === d.deliveryId) setViewTarget(null);
    } catch (error) {
      showFeedback({ title: 'Not deleted', message: friendlyErrorMessage(error, 'The delivery could not be deleted.'), buttonLabel: 'OK', kind: 'warning' });
    } finally {
      setBusyId(null);
    }
  };

  const columns: ExportColumn<DeliveryRecord>[] = [
    { header: 'Recorded', value: (d) => fmtDateTime(d.createdAt) },
    { header: 'Receipt / Invoice', value: (d) => d.receiptNo || d.invoiceNo },
    { header: 'Customer', value: (d) => d.customerName },
    { header: 'Phone', value: (d) => d.customerPhone },
    { header: 'Address', value: (d) => d.address },
    { header: 'Items', value: (d) => d.itemsSummary },
    { header: 'Order amount', value: (d) => formatCurrency(d.orderAmount) },
    { header: 'Delivery fee', value: (d) => formatCurrency(d.deliveryFee) },
    { header: 'Delivered by', value: (d) => riderLabel(d) },
    { header: 'Rider phone', value: (d) => d.riderPhone },
    { header: 'Vehicle number', value: (d) => d.riderVehicle },
    { header: 'Status', value: (d) => DELIVERY_STATUS_META[d.status].label },
    { header: 'Left', value: (d) => fmtDateTime(d.sentAt) },
    { header: 'Delivered', value: (d) => fmtDateTime(d.deliveredAt) },
    { header: 'Recorded by', value: (d) => d.createdByName },
  ];

  const exportList = (format: 'csv' | 'pdf') => {
    const options = {
      title: 'Deliveries Report',
      filename: `deliveries-${today}`,
      subtitle: dateRangeLabel(startDate, endDate),
      columns,
      rows: filtered,
      totals: [
        { label: 'Deliveries', value: String(filtered.length) },
        { label: 'Delivered', value: String(filtered.filter((d) => d.status === 'delivered').length) },
        { label: 'Delivery fees', value: formatCurrency(filtered.filter((d) => d.status !== 'cancelled').reduce((s, d) => s + d.deliveryFee, 0)) },
      ],
    };
    if (format === 'csv') exportRowsCsv(options);
    else exportRowsPdf(options);
  };

  const recentSales = useMemo(() => {
    const linked = new Set(deliveries.filter((d) => d.status !== 'cancelled').map((d) => d.invoiceNo).filter(Boolean));
    return invoices.filter((inv) => !linked.has(inv.invoiceNo));
  }, [invoices, deliveries]);

  const statCards = [
    { label: 'Waiting to go', value: String(counts.pending), icon: 'ri-time-line', tone: 'bg-amber-50 text-amber-600', onClick: () => setFilter('pending') },
    { label: 'On the way', value: String(counts.on_the_way), icon: 'ri-e-bike-2-line', tone: 'bg-indigo-50 text-indigo-600', onClick: () => setFilter('on_the_way') },
    { label: 'Delivered today', value: String(deliveredToday.length), icon: 'ri-checkbox-circle-line', tone: 'bg-emerald-50 text-emerald-600', onClick: () => setFilter('delivered') },
    { label: 'Delivery fees today', value: money(feesToday), icon: 'ri-money-dollar-circle-line', tone: 'bg-sky-50 text-sky-600' },
  ];

  if (activeBusiness && !activeBusiness.offersDelivery) {
    return (
      <AppLayout>
        <div className="max-w-lg mx-auto mt-10 bg-white border border-slate-100 rounded-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-4 flex items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <i className="ri-e-bike-2-line text-2xl"></i>
          </div>
          <h2 className="text-slate-800 font-bold text-lg mb-1">Deliveries are switched off</h2>
          <p className="text-slate-500 text-sm">
            {currentUser?.role === 'owner'
              ? 'Switch on "We offer delivery" in Settings to record orders taken to customers.'
              : 'Ask the owner to switch on deliveries in Settings.'}
          </p>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 min-w-0">
        <div>
          <h2 className="text-slate-800 font-bold text-xl">Deliveries</h2>
          <p className="text-slate-400 text-sm mt-0.5">Who delivered what, to whom, and when</p>
        </div>
        {tab === 'deliveries' && (readOnly || canEdit) && (
          <button
            onClick={openNew}
            disabled={readOnly}
            className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
          >
            <i className={readOnly ? 'ri-lock-line text-base' : 'ri-add-line text-base'}></i>
            Record delivery
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 mb-5 border-b border-slate-200">
        {([
          { key: 'deliveries', label: 'Deliveries', icon: 'ri-e-bike-2-line' },
          { key: 'riders', label: 'Riders', icon: 'ri-team-line' },
        ] as const).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-bold border-b-2 transition-all cursor-pointer ${
              tab === t.key ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <i className={t.icon}></i>{t.label}
          </button>
        ))}
      </div>

      {tab === 'riders' && <RidersPanel deliveries={deliveries} readOnly={readOnly} canEdit={canEdit} canDelete={canDelete} />}

      {tab === 'deliveries' && (
        <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
        {statCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            disabled={!card.onClick}
            className="text-left bg-white rounded-xl p-4 sm:p-5 border border-slate-100 enabled:hover:border-indigo-200 enabled:cursor-pointer transition-all min-w-0"
          >
            <div className="flex items-center gap-3 mb-2">
              <div className={`w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-xl ${card.tone}`}>
                <i className={`${card.icon} text-lg`}></i>
              </div>
              <p className="text-slate-500 text-xs font-semibold uppercase tracking-wide truncate">{card.label}</p>
            </div>
            <p className="text-slate-900 text-xl sm:text-2xl font-bold font-mono truncate">{card.value}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {FILTERS.map((f) => {
          const count = f.key === 'all' ? deliveries.length : counts[f.key];
          return (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                filter === f.key ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
              }`}
            >
              {f.label}
              <span className={`rounded-full px-1.5 ${filter === f.key ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>{count}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-3 mb-4 min-w-0">
        <div className="relative flex-1 min-w-0 lg:max-w-sm">
          <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"></i>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, phone, rider, receipt..." className="w-full border border-slate-200 bg-white rounded-lg pl-9 pr-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400" />
        </div>
        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border border-slate-200 bg-white rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none min-w-0" title="From" />
        <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border border-slate-200 bg-white rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none min-w-0" title="To" />
        <div className="flex gap-2">
          {hasPermission('export') && (<>
          <button onClick={() => exportList('csv')} className="flex items-center justify-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2.5 rounded-lg text-sm font-semibold cursor-pointer whitespace-nowrap">
            <i className="ri-file-excel-2-line text-base"></i>CSV
          </button>
          <button onClick={() => exportList('pdf')} className="flex items-center justify-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2.5 rounded-lg text-sm font-semibold cursor-pointer whitespace-nowrap">
            <i className="ri-file-pdf-2-line text-base"></i>PDF
          </button>
          </>)}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
        {loading && deliveries.length === 0 ? (
          <div className="py-16 text-center text-slate-400 text-sm"><i className="ri-loader-4-line animate-spin mr-2"></i>Loading deliveries...</div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center">
            <i className="ri-e-bike-2-line text-4xl text-slate-200"></i>
            <p className="text-slate-500 text-sm mt-2">{deliveries.length === 0 ? 'No deliveries yet.' : 'No deliveries match these filters.'}</p>
            {deliveries.length === 0 && (
              <p className="text-slate-400 text-xs mt-1">At the till, switch on "Delivery" before completing a sale, or press "Record delivery".</p>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-400 uppercase text-xs font-bold">
                <tr>
                  <th className="text-left px-4 py-3">Order</th>
                  <th className="text-left px-4 py-3">Customer</th>
                  <th className="text-left px-4 py-3">Delivered by</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((d) => {
                  const busy = busyId === d.deliveryId;
                  return (
                    <tr key={d.deliveryId} className="hover:bg-slate-50/60 align-top">
                      <td className="px-4 py-3 min-w-[200px] max-w-[280px]">
                        <button type="button" onClick={() => setViewTarget(d)} className="text-left cursor-pointer">
                          <p className="font-semibold text-slate-800">{d.receiptNo || d.invoiceNo || 'No receipt'}</p>
                          <p className="text-slate-500 text-xs line-clamp-2">{d.itemsSummary || '-'}</p>
                          <p className="text-slate-400 text-xs mt-0.5">
                            {money(d.orderAmount)}{d.deliveryFee > 0 ? ` + ${money(d.deliveryFee)} fee` : ''} · {fmtDateTime(d.createdAt)}
                          </p>
                        </button>
                      </td>
                      <td className="px-4 py-3 min-w-[200px] max-w-[280px]">
                        <p className="font-semibold text-slate-800">{d.customerName}</p>
                        {d.customerPhone && <a href={`tel:${d.customerPhone}`} className="text-indigo-600 text-xs hover:underline">{d.customerPhone}</a>}
                        <p className="text-slate-500 text-xs line-clamp-2">{d.address}</p>
                        {(d.latitude != null || d.locationCode) && (
                          <a href={mapsLink(d)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-indigo-600 text-xs font-semibold hover:underline mt-0.5">
                            <i className="ri-map-pin-2-line"></i>{d.latitude != null ? 'On the map' : d.locationCode}
                          </a>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[150px]">
                        {riderLabel(d) ? (
                          <>
                            <p className="font-semibold text-slate-800">{riderLabel(d)}</p>
                            <p className="text-slate-400 text-xs">{d.riderType === 'outside' ? 'Outside service' : 'Own rider'}{d.riderVehicle ? ` · ${d.riderVehicle}` : ''}{d.riderPhone ? ` · ${d.riderPhone}` : ''}</p>
                            {waitingForKitchen(d) && (
                              <p className="inline-flex items-center gap-1 text-amber-700 text-xs font-semibold mt-0.5"><i className="ri-restaurant-line"></i>Waiting for kitchen</p>
                            )}
                          </>
                        ) : waitingForKitchen(d) ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 text-xs font-semibold"><i className="ri-restaurant-line"></i>Waiting for kitchen</span>
                        ) : (
                          <span className="text-slate-400 text-xs">Not assigned yet</span>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[170px]">
                        <StatusBadge status={d.status} />
                        <div className="text-slate-400 text-xs mt-1 space-y-0.5">
                          {d.sentAt && <p>Left {fmtTime(d.sentAt)}</p>}
                          {d.deliveredAt && <p>Arrived {fmtTime(d.deliveredAt)} · {duration(d.sentAt, d.deliveredAt)}</p>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end">
                          <RowActions
                            label={`Actions for delivery to ${d.customerName || d.address}`}
                            actions={[
                              canEdit && d.status === 'pending' && (waitingForKitchen(d)
                                ? { label: 'Send out (waiting for kitchen)', icon: 'ri-restaurant-line', disabled: true, onClick: () => {} }
                                : { label: 'Send out', icon: 'ri-send-plane-line', disabled: busy, onClick: () => openSend(d) }),
                              (d.status === 'pending' || d.status === 'on_the_way') && hasRider(d) && !waitingForKitchen(d) && { label: `Send to ${d.riderName || d.deliveryService || 'rider'} on WhatsApp`, icon: 'ri-whatsapp-line', onClick: () => sendOnWhatsapp(d) },
                              (d.status === 'pending' || d.status === 'on_the_way') && !waitingForKitchen(d) && { label: 'Directions', icon: 'ri-direction-line', onClick: () => { window.open(directionsLink(d), '_blank', 'noopener,noreferrer'); } },
                              canEdit && d.status === 'on_the_way' && { label: 'Mark as delivered', icon: 'ri-check-line', disabled: busy, onClick: () => { void markDelivered(d); } },
                              canEdit && d.status === 'on_the_way' && { label: 'Not delivered', icon: 'ri-error-warning-line', disabled: busy, onClick: () => { setReason(''); setReasonTarget({ delivery: d, status: 'failed' }); } },
                              canEdit && { label: 'Edit', icon: 'ri-pencil-line', onClick: () => openEdit(d) },
                              canEdit && d.status === 'pending' && { label: 'Cancel delivery', icon: 'ri-close-line', danger: true, disabled: busy, onClick: () => { setReason(''); setReasonTarget({ delivery: d, status: 'cancelled' }); } },
                              canDelete && { label: 'Delete', icon: 'ri-delete-bin-6-line', danger: true, onClick: () => setDeleteTarget(d) },
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filtered.length > 0 && (
          <Paginator
            page={currentPage}
            totalItems={filtered.length}
            pageSize={PAGE_SIZE}
            onPrev={() => setPage(Math.max(1, currentPage - 1))}
            onNext={() => setPage(Math.min(totalPages, currentPage + 1))}
          />
        )}
      </div>

        </>
      )}

      {formMode && (
        <DeliveryFormModal
          mode={formMode}
          initial={formTarget ? toInput(formTarget) : EMPTY_DELIVERY}
          currencySymbol={cur}
          saving={saving}
          error={formError}
          onSave={handleSave}
          onClose={closeForm}
          customers={customers}
          sales={formMode === 'new' ? recentSales : undefined}
          waitingForKitchen={!!formTarget && waitingForKitchen(formTarget)}
          subtitle={formTarget ? `${formTarget.receiptNo || formTarget.invoiceNo || 'Delivery'} · ${formTarget.customerName}` : undefined}
        />
      )}

      {viewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={() => setViewTarget(null)}>
          <div className="bg-white rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto shadow-xl p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h3 className="text-slate-800 font-bold text-base">{viewTarget.receiptNo || viewTarget.invoiceNo || 'Delivery'}</h3>
                <div className="mt-1"><StatusBadge status={viewTarget.status} /></div>
              </div>
              <button onClick={() => setViewTarget(null)} className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer" aria-label="Close">
                <i className="ri-close-line text-xl"></i>
              </button>
            </div>

            <ol className="relative border-l-2 border-slate-100 ml-2 my-4 space-y-3">
              {[
                { at: viewTarget.createdAt, label: `Recorded${viewTarget.createdByName ? ` by ${viewTarget.createdByName}` : ''}`, icon: 'ri-file-add-line' },
                { at: viewTarget.whatsappSentAt, label: `Details sent to ${riderLabel(viewTarget) || 'the rider'} on WhatsApp`, icon: 'ri-whatsapp-line' },
                { at: viewTarget.sentAt, label: `Left with ${riderLabel(viewTarget) || 'rider'}`, icon: 'ri-e-bike-2-line' },
                { at: viewTarget.deliveredAt, label: `Delivered${viewTarget.sentAt ? ` (${duration(viewTarget.sentAt, viewTarget.deliveredAt)})` : ''}`, icon: 'ri-checkbox-circle-line' },
                ...(viewTarget.status === 'failed' || viewTarget.status === 'cancelled'
                  ? [{ at: viewTarget.closedAt, label: DELIVERY_STATUS_META[viewTarget.status].label, icon: DELIVERY_STATUS_META[viewTarget.status].icon }]
                  : []),
              ].filter((step) => step.at).sort((a, b) => new Date(a.at as string).getTime() - new Date(b.at as string).getTime()).map((step) => (
                <li key={step.label} className="ml-4">
                  <span className="absolute -left-[9px] w-4 h-4 rounded-full bg-indigo-100 border-2 border-white flex items-center justify-center"></span>
                  <p className="text-sm font-semibold text-slate-700"><i className={`${step.icon} text-slate-400 mr-1`}></i>{step.label}</p>
                  <p className="text-xs text-slate-400">{fmtDateTime(step.at)}</p>
                </li>
              ))}
            </ol>

            <DetailRow label="Customer" value={<>{viewTarget.customerName}{viewTarget.customerPhone && <> · <a className="text-indigo-600" href={`tel:${viewTarget.customerPhone}`}>{viewTarget.customerPhone}</a></>}</>} />
            <DetailRow label="Address" value={<>
              {viewTarget.address}
              {viewTarget.locationCode && <span className="block text-xs text-slate-500 mt-0.5">GhanaPost GPS: {viewTarget.locationCode}</span>}
            </>} />
            {viewTarget.latitude != null && viewTarget.longitude != null && (
              <div className="py-2.5 border-b border-slate-100">
                {GOOGLE_EMBED_KEY ? (
                  <iframe
                    title="Delivery location"
                    className="w-full h-48 rounded-xl border border-slate-200"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    src={`https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(GOOGLE_EMBED_KEY)}&q=${viewTarget.latitude},${viewTarget.longitude}&zoom=16`}
                  />
                ) : (
                  <Suspense fallback={<div className="h-48 rounded-xl border border-slate-200 bg-slate-50" />}>
                    <PinMap value={{ latitude: viewTarget.latitude, longitude: viewTarget.longitude }} className="h-48" />
                  </Suspense>
                )}
                <p className="text-[11px] text-slate-400 mt-1">{formatLatLng({ latitude: viewTarget.latitude, longitude: viewTarget.longitude })}</p>
              </div>
            )}
            {waitingForKitchen(viewTarget) ? (
              <p className="flex items-center gap-2 py-3 border-b border-slate-100 text-sm text-amber-700">
                <i className="ri-restaurant-line"></i>Waiting for the kitchen. Directions and WhatsApp open once the order is ready.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2 py-3 border-b border-slate-100">
                <a href={directionsLink(viewTarget)} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  <i className="ri-direction-line"></i>Directions
                </a>
                {hasRider(viewTarget) ? (
                  <button type="button" onClick={() => sendOnWhatsapp(viewTarget)} className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 py-2 text-sm font-semibold text-white cursor-pointer" title={whatsappNumber(viewTarget.riderPhone) ? undefined : 'No WhatsApp number for this rider: WhatsApp will ask who to send it to'}>
                    <i className="ri-whatsapp-line"></i>Send to rider
                  </button>
                ) : (
                  <span className="flex items-center justify-center text-center text-xs text-slate-400">
                    {waitingForKitchen(viewTarget) ? 'Waiting for the kitchen. Choose a rider once it is ready.' : 'Choose a rider to send the details on WhatsApp'}
                  </span>
                )}
              </div>
            )}
            <DetailRow label="Items" value={viewTarget.itemsSummary} />
            <DetailRow label="Amounts" value={`${money(viewTarget.orderAmount)} order · ${money(viewTarget.deliveryFee)} delivery fee`} />
            <DetailRow label="Delivered by" value={riderLabel(viewTarget) ? <>{riderLabel(viewTarget)} ({viewTarget.riderType === 'outside' ? 'outside service' : 'own rider'}){viewTarget.riderVehicle && <> · {viewTarget.riderVehicle}</>}{viewTarget.riderPhone && <> · <a className="text-indigo-600" href={`tel:${viewTarget.riderPhone}`}>{viewTarget.riderPhone}</a></>}</> : 'Not assigned yet'} />
            <DetailRow label="Notes" value={viewTarget.notes} />
          </div>
        </div>
      )}

      {reasonTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <h3 className="text-slate-800 font-bold text-base mb-1">
              {reasonTarget.status === 'failed' ? 'Mark as not delivered' : 'Cancel this delivery'}
            </h3>
            <p className="text-slate-500 text-sm mb-4">{ref(reasonTarget.delivery)}. What happened?</p>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={300}
              autoFocus
              placeholder={reasonTarget.status === 'failed' ? 'e.g. Customer not reachable, order returned to the shop' : 'e.g. Customer will pick it up instead'}
              className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-400 resize-none mb-4"
            />
            <div className="flex gap-3">
              <button onClick={() => setReasonTarget(null)} disabled={!!busyId} className="flex-1 rounded-lg border border-slate-200 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">Back</button>
              <button onClick={submitReason} disabled={!!busyId} className="flex-1 rounded-lg bg-red-600 hover:bg-red-700 py-2.5 text-sm font-bold text-white cursor-pointer">
                {reasonTarget.status === 'failed' ? 'Not delivered' : 'Cancel delivery'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <h3 className="text-slate-800 font-bold text-base mb-1">Delete this delivery record?</h3>
            <p className="text-slate-500 text-sm mb-5">{ref(deleteTarget)}. The sale itself is not affected. This can't be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} disabled={!!busyId} className="flex-1 rounded-lg border border-slate-200 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">Keep it</button>
              <button onClick={confirmDelete} disabled={!!busyId} className="flex-1 rounded-lg bg-red-600 hover:bg-red-700 py-2.5 text-sm font-bold text-white cursor-pointer">Delete</button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
