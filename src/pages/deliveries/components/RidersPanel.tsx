import { useMemo, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { writeLog } from '@/lib/activityLog';
import { friendlyErrorMessage } from '@/lib/appErrors';
import type { DeliveryRecord, DeliveryRider } from '@/types/erp';
import { DELIVERY_SERVICE_SUGGESTIONS, riderDisplayName, useDeliveryRiders, type RiderInput } from '@/hooks/useDeliveries';

const EMPTY_RIDER: RiderInput = { riderType: 'own', name: '', phone: '', vehicleNumber: '', serviceName: '', active: true, notes: '' };
const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-400 bg-white';
const labelCls = 'block text-xs font-semibold text-slate-500 mb-1.5';

const localDay = (iso: string | Date) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface Props {
  deliveries: DeliveryRecord[];
  readOnly: boolean;
}

/** The business's own riders and the outside services it uses, picked from a list when sending out. */
export default function RidersPanel({ deliveries, readOnly }: Props) {
  const { riders, loading, addRider, updateRider, deleteRider } = useDeliveryRiders();
  const { currentUser } = useAuth();
  const canDelete = currentUser?.role === 'owner' || currentUser?.role === 'manager';

  const [editing, setEditing] = useState<DeliveryRider | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<RiderInput>(EMPTY_RIDER);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DeliveryRider | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  // Deliveries made by each listed rider: today and in total.
  const stats = useMemo(() => {
    const today = localDay(new Date());
    const map = new Map<string, { today: number; total: number; open: number }>();
    deliveries.forEach((d) => {
      if (!d.riderId) return;
      const s = map.get(d.riderId) ?? { today: 0, total: 0, open: 0 };
      if (d.status === 'delivered') {
        s.total += 1;
        if (d.deliveredAt && localDay(d.deliveredAt) === today) s.today += 1;
      }
      if (d.status === 'on_the_way') s.open += 1;
      map.set(d.riderId, s);
    });
    return map;
  }, [deliveries]);

  const shown = riders.filter((r) => showInactive || r.active);
  const inactiveCount = riders.filter((r) => !r.active).length;

  const log = (action: 'create' | 'edit' | 'delete', description: string) => {
    if (currentUser) writeLog(currentUser, { category: 'deliveries', action, description });
  };

  const openNew = () => { setEditing(null); setForm(EMPTY_RIDER); setError(''); setFormOpen(true); };
  const openEdit = (r: DeliveryRider) => {
    setEditing(r);
    setForm({ riderType: r.riderType, name: r.name, phone: r.phone, vehicleNumber: r.vehicleNumber, serviceName: r.serviceName, active: r.active, notes: r.notes });
    setError('');
    setFormOpen(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (form.riderType === 'own' && !form.name.trim()) { setError('Enter the rider\'s name.'); return; }
    if (form.riderType === 'outside' && !form.serviceName.trim() && !form.name.trim()) { setError('Enter the service name.'); return; }
    setSaving(true);
    setError('');
    try {
      if (editing) {
        const saved = await updateRider(editing.riderId, form);
        log('edit', `Updated rider ${riderDisplayName(saved)}${saved.active !== editing.active ? (saved.active ? ' (active again)' : ' (marked inactive)') : ''}`);
      } else {
        const saved = await addRider(form);
        log('create', `Added rider ${riderDisplayName(saved)}${saved.phone ? ` (${saved.phone})` : ''}`);
      }
      setFormOpen(false);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The rider could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (r: DeliveryRider) => {
    try {
      await updateRider(r.riderId, { ...r, active: !r.active });
      log('edit', `${r.active ? 'Marked inactive' : 'Made active'}: rider ${riderDisplayName(r)}`);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The rider could not be updated.'));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || saving) return;
    setSaving(true);
    try {
      await deleteRider(deleteTarget.riderId);
      log('delete', `Removed rider ${riderDisplayName(deleteTarget)}`);
      setDeleteTarget(null);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'The rider could not be removed.'));
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <p className="text-slate-500 text-sm">
          Riders listed here can be picked at the till and when sending out a delivery.
        </p>
        <div className="flex items-center gap-2">
          {inactiveCount > 0 && (
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-500 cursor-pointer select-none">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="accent-indigo-600" />
              Show inactive ({inactiveCount})
            </label>
          )}
          <button
            onClick={openNew}
            disabled={readOnly}
            className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-lg text-sm font-bold cursor-pointer whitespace-nowrap"
          >
            <i className="ri-user-add-line"></i>Add rider
          </button>
        </div>
      </div>

      {error && !formOpen && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {loading && riders.length === 0 ? (
        <div className="py-16 text-center text-slate-400 text-sm bg-white rounded-xl border border-slate-100"><i className="ri-loader-4-line animate-spin mr-2"></i>Loading riders...</div>
      ) : shown.length === 0 ? (
        <div className="py-16 text-center bg-white rounded-xl border border-slate-100">
          <i className="ri-team-line text-4xl text-slate-200"></i>
          <p className="text-slate-500 text-sm mt-2">No riders yet.</p>
          <p className="text-slate-400 text-xs mt-1">Add your own riders, and outside services such as Bolt or Yango.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {shown.map((r) => {
            const s = stats.get(r.riderId) ?? { today: 0, total: 0, open: 0 };
            return (
              <div key={r.riderId} className={`bg-white rounded-xl border border-slate-100 p-4 flex flex-col ${r.active ? '' : 'opacity-60'}`}>
                <div className="flex items-start gap-3">
                  <div className={`w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-xl ${r.riderType === 'outside' ? 'bg-sky-50 text-sky-600' : 'bg-indigo-50 text-indigo-600'}`}>
                    <i className={r.riderType === 'outside' ? 'ri-building-line text-lg' : 'ri-e-bike-2-line text-lg'}></i>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-800 truncate">{riderDisplayName(r)}</p>
                    <p className="text-xs text-slate-400">
                      {r.riderType === 'outside' ? 'Outside service' : 'Own rider'}
                      {!r.active && ' · Inactive'}
                    </p>
                    {r.phone && <a href={`tel:${r.phone}`} className="text-xs text-indigo-600 hover:underline">{r.phone}</a>}
                    {r.vehicleNumber && (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[11px] font-mono font-bold text-amber-800">
                        <i className="ri-motorbike-line"></i>{r.vehicleNumber}
                      </p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                  {[
                    { label: 'Out now', value: s.open },
                    { label: 'Today', value: s.today },
                    { label: 'Delivered', value: s.total },
                  ].map((x) => (
                    <div key={x.label} className="rounded-lg bg-slate-50 py-1.5">
                      <p className="text-sm font-bold text-slate-800">{x.value}</p>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{x.label}</p>
                    </div>
                  ))}
                </div>
                {r.notes && <p className="text-xs text-slate-500 mt-2 line-clamp-2">{r.notes}</p>}
                {!readOnly && (
                  <div className="flex items-center gap-1.5 mt-3 pt-3 border-t border-slate-100">
                    <button onClick={() => openEdit(r)} className="flex-1 flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
                      <i className="ri-pencil-line"></i>Edit
                    </button>
                    <button onClick={() => toggleActive(r)} className="flex-1 flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
                      <i className={r.active ? 'ri-pause-circle-line' : 'ri-play-circle-line'}></i>{r.active ? 'Inactive' : 'Active'}
                    </button>
                    {canDelete && (
                      <button onClick={() => setDeleteTarget(r)} title="Remove" className="w-8 h-8 flex items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer">
                        <i className="ri-delete-bin-6-line"></i>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <form onSubmit={save} className="bg-white rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="text-slate-800 font-bold text-base">{editing ? 'Edit rider' : 'Add rider'}</h3>
              <button type="button" onClick={() => !saving && setFormOpen(false)} className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer" aria-label="Close">
                <i className="ri-close-line text-xl"></i>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {([
                { key: 'own', label: 'Our own rider', icon: 'ri-user-line' },
                { key: 'outside', label: 'Outside service', icon: 'ri-building-line' },
              ] as const).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, riderType: opt.key }))}
                  className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-sm font-semibold cursor-pointer transition-all ${
                    form.riderType === opt.key ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                  }`}
                >
                  <i className={opt.icon}></i>{opt.label}
                </button>
              ))}
            </div>
            {form.riderType === 'outside' && (
              <div>
                <label className={labelCls}>Service name *</label>
                <input list="rider-services" value={form.serviceName} onChange={(e) => setForm((f) => ({ ...f, serviceName: e.target.value }))} className={inputCls} placeholder="e.g. Bolt, Yango, a dispatch company" maxLength={80} />
                <datalist id="rider-services">
                  {DELIVERY_SERVICE_SUGGESTIONS.map((name) => <option key={name} value={name} />)}
                </datalist>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>{form.riderType === 'outside' ? 'Contact / rider name' : 'Rider\'s name *'}</label>
                <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className={inputCls} placeholder="Name" maxLength={80} autoFocus />
              </div>
              <div>
                <label className={labelCls}>Phone</label>
                <input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} className={inputCls} placeholder="055 000 0000" inputMode="tel" maxLength={40} />
              </div>
            </div>
            <div>
              <label className={labelCls}>Vehicle number</label>
              <input value={form.vehicleNumber} onChange={(e) => setForm((f) => ({ ...f, vehicleNumber: e.target.value.toUpperCase() }))} className={`${inputCls} uppercase`} placeholder="e.g. GR 1234-24" maxLength={20} />
            </div>
            <div>
              <label className={labelCls}>Notes</label>
              <input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} className={inputCls} placeholder="e.g. Red motorbike, works mornings" maxLength={300} />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={() => setFormOpen(false)} disabled={saving} className="flex-1 rounded-lg border border-slate-200 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">Cancel</button>
              <button type="submit" disabled={saving} className="flex-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 py-2.5 text-sm font-bold text-white cursor-pointer flex items-center justify-center gap-2">
                {saving ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-check-line"></i>}
                {editing ? 'Save changes' : 'Add rider'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <h3 className="text-slate-800 font-bold text-base mb-1">Remove {riderDisplayName(deleteTarget)}?</h3>
            <p className="text-slate-500 text-sm mb-5">
              Past deliveries keep the rider's name. If they may come back, mark them inactive instead.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} disabled={saving} className="flex-1 rounded-lg border border-slate-200 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">Keep</button>
              <button onClick={confirmDelete} disabled={saving} className="flex-1 rounded-lg bg-red-600 hover:bg-red-700 py-2.5 text-sm font-bold text-white cursor-pointer">Remove</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
