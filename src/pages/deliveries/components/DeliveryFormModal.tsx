import { useMemo, useState } from 'react';
import type { Customer, DeliveryInput, DeliveryStatus, InvoiceRecord } from '@/types/erp';
import {
  DELIVERY_SERVICE_SUGGESTIONS,
  DELIVERY_STATUS_META,
  applyRider,
  hasRider,
  riderDisplayName,
  summarizeSaleItems,
  useDeliveryRiders,
} from '@/hooks/useDeliveries';
import { friendlyErrorMessage } from '@/lib/appErrors';
import { deliveryMessage, whatsappLink, whatsappNumber } from '@/lib/deliveryLocation';
import { useBusiness } from '@/contexts/BusinessContext';
import DeliveryLocationField from './DeliveryLocationField';

const OTHER = '__other';

export type DeliveryFormMode = 'new' | 'edit' | 'send';

interface DeliveryFormModalProps {
  mode: DeliveryFormMode;
  initial: DeliveryInput;
  currencySymbol: string;
  saving: boolean;
  error: string;
  onSave: (input: DeliveryInput) => void | Promise<void>;
  onClose: () => void;
  /** Lets the person fill in a registered customer's phone and address. */
  customers?: Customer[];
  /** Recent sales that can be linked (Deliveries page, new delivery only). */
  sales?: InvoiceRecord[];
  /** Text of the close button, e.g. "Skip for now" at the till. */
  closeLabel?: string;
  /** Short line under the title. */
  subtitle?: string;
  /** Text of the save button, e.g. "Save delivery & complete sale" at the till. */
  submitLabel?: string;
  /** Offer the "Send to the rider on WhatsApp" link (the till offers it after the sale instead). */
  showWhatsapp?: boolean;
  /**
   * Restaurants: the kitchen hasn't marked the order ready yet, so no rider can be chosen and it can't
   * be sent out (the database refuses it too). The rest of the details can still be filled in.
   */
  waitingForKitchen?: boolean;
}

const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-400 bg-white';
const labelCls = 'block text-xs font-semibold text-slate-500 mb-1.5';

/** A registered customer's remembered location, used when the delivery has none yet. */
function customerLocation(customer: Customer | undefined, current: Pick<DeliveryInput, 'latitude' | 'longitude' | 'locationCode'>) {
  const hasPin = current.latitude != null && current.longitude != null;
  const customerPin = customer?.latitude != null && customer?.longitude != null;
  return {
    latitude: hasPin ? current.latitude : customerPin ? customer!.latitude! : null,
    longitude: hasPin ? current.longitude : customerPin ? customer!.longitude! : null,
    locationCode: current.locationCode || customer?.locationCode || '',
  };
}

export default function DeliveryFormModal({
  mode, initial, currencySymbol, saving, error, onSave, onClose, customers, sales, closeLabel, subtitle, submitLabel, showWhatsapp = true, waitingForKitchen = false,
}: DeliveryFormModalProps) {
  const { activeBusiness } = useBusiness();
  const { riders, activeRiders, addRider } = useDeliveryRiders();
  const [form, setForm] = useState<DeliveryInput>(() => (
    mode === 'send' ? { ...initial, status: 'on_the_way' } : initial
  ));
  // New deliveries: tick when the rider has already left with the order.
  const [leftNow, setLeftNow] = useState(false);
  const [localError, setLocalError] = useState('');
  // Typing in someone who isn't on the Riders list (shown when the record already has such a rider).
  const [manualRider, setManualRider] = useState(() => !initial.riderId && hasRider(initial));
  const [saveToList, setSaveToList] = useState(true);
  const [addingRider, setAddingRider] = useState(false);

  const set = <K extends keyof DeliveryInput>(key: K, value: DeliveryInput[K]) => {
    setLocalError('');
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const ownRiders = useMemo(() => activeRiders.filter((r) => r.riderType === 'own'), [activeRiders]);
  const outsideRiders = useMemo(() => activeRiders.filter((r) => r.riderType === 'outside'), [activeRiders]);
  // The chosen rider may since have been marked inactive: still show them.
  const chosenInactive = form.riderId ? riders.find((r) => r.riderId === form.riderId && !r.active) : undefined;
  const services = useMemo(() => {
    const used = riders.filter((r) => r.riderType === 'outside' && r.serviceName).map((r) => r.serviceName);
    return Array.from(new Set([...used, ...DELIVERY_SERVICE_SUGGESTIONS]));
  }, [riders]);

  const pickRider = (value: string) => {
    setLocalError('');
    if (value === OTHER) {
      setManualRider(true);
      setForm((prev) => ({ ...prev, riderId: null, riderName: '', riderPhone: '', riderVehicle: '', deliveryService: '' }));
      return;
    }
    setManualRider(false);
    const rider = riders.find((r) => r.riderId === value) ?? null;
    setForm((prev) => (rider
      ? applyRider(prev, rider)
      : { ...prev, riderId: null, riderName: '', riderPhone: '', riderVehicle: '', deliveryService: '' }));
  };

  const linkableSales = useMemo(() => (sales ?? [])
    .filter((s) => s.status !== 'refunded')
    .slice(0, 60), [sales]);

  const pickSale = (invoiceNo: string) => {
    const sale = linkableSales.find((s) => s.invoiceNo === invoiceNo);
    if (!sale) {
      setForm((prev) => ({ ...prev, invoiceNo: '', receiptNo: '' }));
      return;
    }
    const customer = customers?.find((c) => c.customerId === sale.customerId);
    const walkIn = !customer;
    setForm((prev) => ({
      ...prev,
      invoiceNo: sale.invoiceNo,
      receiptNo: sale.receiptNo ?? '',
      customerId: customer?.customerId ?? null,
      customerName: walkIn ? (prev.customerName || '') : customer.fullName,
      customerPhone: customer?.phone || prev.customerPhone,
      address: customer?.address || prev.address,
      ...customerLocation(customer, prev),
      itemsSummary: summarizeSaleItems(sale.items),
      orderAmount: sale.netSales,
    }));
  };

  const pickCustomer = (customerId: string) => {
    const customer = customers?.find((c) => c.customerId === customerId);
    if (!customer) return;
    setForm((prev) => ({
      ...prev,
      customerId: customer.customerId,
      customerName: customer.fullName,
      customerPhone: customer.phone || prev.customerPhone,
      address: customer.address || prev.address,
      ...customerLocation(customer, prev),
    }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || addingRider) return;
    let next: DeliveryInput = { ...form };
    if (mode === 'new' && leftNow && !waitingForKitchen) next.status = 'on_the_way';
    if (!next.customerName.trim()) { setLocalError('Enter the customer\'s name.'); return; }
    if (!next.address.trim()) { setLocalError('Enter where the order is going.'); return; }
    if (next.status !== 'pending' && next.status !== 'cancelled' && !hasRider(next)) {
      setLocalError(next.riderType === 'outside' ? 'Enter the delivery service or the rider\'s name.' : 'Enter the rider\'s name.');
      return;
    }
    // A new rider typed in: add them to the Riders list so they can be picked next time.
    if (manualRider && saveToList && hasRider(next) && !next.riderId) {
      try {
        setAddingRider(true);
        const saved = await addRider({
          riderType: next.riderType, name: next.riderName, phone: next.riderPhone, vehicleNumber: next.riderVehicle,
          serviceName: next.deliveryService, active: true, notes: '',
        });
        next = applyRider(next, saved);
      } catch (err) {
        setLocalError(friendlyErrorMessage(err, 'The rider could not be added to the list.'));
        return;
      } finally {
        setAddingRider(false);
      }
    }
    onSave(next);
  };

  const title = mode === 'edit' ? 'Edit delivery' : mode === 'send' ? 'Send out for delivery' : 'Record a delivery';
  const shownError = localError || error;
  const canWhatsapp = showWhatsapp && !waitingForKitchen && form.customerName.trim() !== '' && form.address.trim() !== '' && hasRider(form);
  const riderHasNumber = whatsappNumber(form.riderPhone) !== '';
  const whatsappHref = canWhatsapp
    ? whatsappLink(form.riderPhone, deliveryMessage({ ...form, businessName: activeBusiness?.businessName }))
    : '';
  const customerOptions = customers ?? [];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <form onSubmit={submit} className="relative bg-white rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-xl">
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <i className="ri-e-bike-2-line text-xl"></i>
            </div>
            <div className="min-w-0">
              <h3 className="text-slate-800 font-bold text-base">{title}</h3>
              <p className="text-slate-400 text-xs truncate">
                {subtitle ?? (form.receiptNo || form.invoiceNo ? `For ${form.receiptNo || form.invoiceNo}` : 'Who is it for, and who is taking it?')}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer" aria-label="Close">
            <i className="ri-close-line text-xl"></i>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {mode !== 'send' && (
            <>
              {mode === 'new' && linkableSales.length > 0 && (
                <div>
                  <label className={labelCls}>Sale being delivered</label>
                  <select value={form.invoiceNo} onChange={(e) => pickSale(e.target.value)} className={inputCls}>
                    <option value="">Not linked to a sale</option>
                    {linkableSales.map((s) => (
                      <option key={s.invoiceNo} value={s.invoiceNo}>
                        {(s.receiptNo || s.invoiceNo)} · {s.customerName} · {currencySymbol}{s.netSales.toFixed(2)} · {s.date}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <section className="space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Customer</p>
                {customerOptions.length > 0 && (
                  <select value={form.customerId ?? ''} onChange={(e) => pickCustomer(e.target.value)} className={inputCls}>
                    <option value="">Choose a registered customer (optional)</option>
                    {customerOptions.map((c) => (
                      <option key={c.customerId} value={c.customerId}>{c.fullName}{c.phone ? ` · ${c.phone}` : ''}</option>
                    ))}
                  </select>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Name *</label>
                    <input value={form.customerName} onChange={(e) => set('customerName', e.target.value)} className={inputCls} placeholder="Customer's name" maxLength={120} />
                  </div>
                  <div>
                    <label className={labelCls}>Phone</label>
                    <input value={form.customerPhone} onChange={(e) => set('customerPhone', e.target.value)} className={inputCls} placeholder="024 000 0000" inputMode="tel" maxLength={40} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Delivery address *</label>
                  <textarea value={form.address} onChange={(e) => set('address', e.target.value)} rows={2} className={`${inputCls} resize-none`} placeholder="Area, street, house number and a landmark, e.g. behind the Shell filling station" maxLength={500} />
                </div>
                <div>
                  <label className={labelCls}>Map location <span className="font-medium text-slate-400">(optional, helps the rider find it)</span></label>
                  <DeliveryLocationField
                    value={{ latitude: form.latitude, longitude: form.longitude, locationCode: form.locationCode }}
                    address={form.address}
                    customerPhone={form.customerPhone}
                    onChange={(next) => { setLocalError(''); setForm((prev) => ({ ...prev, ...next })); }}
                  />
                </div>
              </section>

              <section className="space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Order</p>
                <div>
                  <label className={labelCls}>What is being delivered</label>
                  <textarea value={form.itemsSummary} onChange={(e) => set('itemsSummary', e.target.value)} rows={2} className={`${inputCls} resize-none`} placeholder="e.g. 2 × Jollof rice, 1 × Malt" maxLength={1000} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Order amount ({currencySymbol})</label>
                    <input type="number" min={0} step="0.01" value={form.orderAmount || ''} onChange={(e) => set('orderAmount', parseFloat(e.target.value) || 0)} className={inputCls} placeholder="0.00" />
                  </div>
                  <div>
                    <label className={labelCls}>Delivery fee ({currencySymbol})</label>
                    <input type="number" min={0} step="0.01" value={form.deliveryFee || ''} onChange={(e) => set('deliveryFee', parseFloat(e.target.value) || 0)} className={inputCls} placeholder="0.00" />
                  </div>
                </div>
              </section>
            </>
          )}

          {waitingForKitchen ? (
          <section className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Who is delivering</p>
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
              <i className="ri-restaurant-line text-base mt-0.5"></i>
              <span>
                <span className="font-semibold">Waiting for the kitchen.</span> Choose the rider once the kitchen marks this order ready.
                The till will show an alert for it.
              </span>
            </div>
            {mode === 'edit' && (
              <div>
                <label className={labelCls}>Status</label>
                <select value={form.status} onChange={(e) => set('status', e.target.value as DeliveryStatus)} className={inputCls}>
                  {(['pending', 'cancelled'] as DeliveryStatus[]).concat(form.status !== 'pending' && form.status !== 'cancelled' ? [form.status] : []).map((s) => (
                    <option key={s} value={s}>{DELIVERY_STATUS_META[s].label}</option>
                  ))}
                </select>
              </div>
            )}
          </section>
          ) : (
          <section className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Who is delivering {mode === 'new' && <span className="normal-case font-medium text-slate-400">(you can add this later)</span>}
            </p>
            <select
              value={manualRider ? OTHER : (form.riderId ?? '')}
              onChange={(e) => pickRider(e.target.value)}
              className={inputCls}
            >
              <option value="">{mode === 'send' ? 'Choose a rider' : 'Not chosen yet'}</option>
              {ownRiders.length > 0 && (
                <optgroup label="Our riders">
                  {ownRiders.map((r) => <option key={r.riderId} value={r.riderId}>{riderDisplayName(r)}{r.vehicleNumber ? ` · ${r.vehicleNumber}` : ''}{r.phone ? ` · ${r.phone}` : ''}</option>)}
                </optgroup>
              )}
              {outsideRiders.length > 0 && (
                <optgroup label="Outside services">
                  {outsideRiders.map((r) => <option key={r.riderId} value={r.riderId}>{riderDisplayName(r)}{r.vehicleNumber ? ` · ${r.vehicleNumber}` : ''}{r.phone ? ` · ${r.phone}` : ''}</option>)}
                </optgroup>
              )}
              {chosenInactive && <option value={chosenInactive.riderId}>{riderDisplayName(chosenInactive)} (inactive)</option>}
              <option value={OTHER}>Someone not on the list…</option>
            </select>
            {activeRiders.length === 0 && !manualRider && (
              <p className="text-xs text-slate-400">No riders listed yet. Add them under Deliveries → Riders, or choose "Someone not on the list".</p>
            )}

            {manualRider && (
              <div className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { key: 'own', label: 'Our own rider', icon: 'ri-user-line' },
                    { key: 'outside', label: 'Outside service', icon: 'ri-building-line' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => set('riderType', opt.key)}
                      className={`flex items-center justify-center gap-2 py-2 rounded-lg border text-sm font-semibold cursor-pointer transition-all ${
                        form.riderType === opt.key ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                      }`}
                    >
                      <i className={opt.icon}></i>{opt.label}
                    </button>
                  ))}
                </div>

                {form.riderType === 'outside' && (
                  <div>
                    <label className={labelCls}>Delivery service</label>
                    <input list="delivery-services" value={form.deliveryService} onChange={(e) => set('deliveryService', e.target.value)} className={inputCls} placeholder="e.g. Bolt, Yango, a dispatch company" maxLength={80} />
                    <datalist id="delivery-services">
                      {services.map((name) => <option key={name} value={name} />)}
                    </datalist>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Rider's name{form.riderType === 'outside' ? ' (if known)' : ''}</label>
                    <input value={form.riderName} onChange={(e) => set('riderName', e.target.value)} className={inputCls} placeholder="Rider's name" maxLength={80} />
                  </div>
                  <div>
                    <label className={labelCls}>Rider's phone</label>
                    <input value={form.riderPhone} onChange={(e) => set('riderPhone', e.target.value)} className={inputCls} placeholder="055 000 0000" inputMode="tel" maxLength={40} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Vehicle number</label>
                  <input value={form.riderVehicle} onChange={(e) => set('riderVehicle', e.target.value.toUpperCase())} className={`${inputCls} uppercase`} placeholder="e.g. GR 1234-24" maxLength={20} />
                </div>

                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                  <input type="checkbox" checked={saveToList} onChange={(e) => setSaveToList(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
                  Add to the Riders list for next time
                </label>
              </div>
            )}

            {canWhatsapp && (
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setForm((prev) => ({ ...prev, whatsappSentAt: new Date().toISOString() }))}
                  className="flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white"
                >
                  <i className="ri-whatsapp-line text-base leading-none"></i>
                  Send details to {form.riderName || form.deliveryService || 'the rider'} on WhatsApp
                </a>
                <p className="mt-1.5 text-[11px] text-emerald-800/80">
                  {riderHasNumber
                    ? 'Opens WhatsApp with the customer, items, address and map link written out. Press Send there.'
                    : 'No WhatsApp number for this rider, so WhatsApp will ask who to send it to.'}
                  {form.whatsappSentAt && !initial.whatsappSentAt && ' Noted as sent when you save.'}
                </p>
              </div>
            )}

            {mode === 'new' && (
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                <input type="checkbox" checked={leftNow} onChange={(e) => setLeftNow(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
                The rider has already left with the order
              </label>
            )}

            {mode === 'edit' && (
              <div>
                <label className={labelCls}>Status</label>
                <select value={form.status} onChange={(e) => set('status', e.target.value as DeliveryStatus)} className={inputCls}>
                  {(Object.keys(DELIVERY_STATUS_META) as DeliveryStatus[]).map((s) => (
                    <option key={s} value={s}>{DELIVERY_STATUS_META[s].label}</option>
                  ))}
                </select>
              </div>
            )}
          </section>
          )}

          <div>
            <label className={labelCls}>Notes</label>
            <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} className={`${inputCls} resize-none`} placeholder="Anything the rider should know" maxLength={1000} />
          </div>

          {shownError && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 border border-red-100 px-3 py-2.5 text-sm text-red-700">
              <i className="ri-error-warning-line mt-0.5"></i>
              <span>{shownError}</span>
            </div>
          )}
        </div>

        {/* Side by side on wider screens (Cancel sized to its text, Save takes the rest); stacked on phones. */}
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 px-6 py-4 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={saving} className="sm:flex-none rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap">
            {closeLabel ?? 'Cancel'}
          </button>
          <button type="submit" disabled={saving || addingRider} className="sm:flex-1 min-w-0 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
            {saving || addingRider ? <i className="ri-loader-4-line animate-spin text-base leading-none"></i> : <i className={`${mode === 'send' ? 'ri-send-plane-line' : 'ri-check-line'} text-base leading-none`}></i>}
            <span className="truncate">{submitLabel ?? (mode === 'send' ? 'Send out' : mode === 'edit' ? 'Save changes' : 'Save delivery')}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
