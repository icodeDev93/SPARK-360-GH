import { useState } from 'react';
import { useBusiness } from '@/contexts/BusinessContext';
import { useAuth } from '@/hooks/useAuth';
import { writeLog } from '@/lib/activityLog';
import { friendlyErrorMessage } from '@/lib/appErrors';

/** Owner only: switch deliveries on or off for the open business. */
export default function DeliveriesSection() {
  const { activeBusiness, setBusinessDelivery } = useBusiness();
  const { currentUser } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const enabled = activeBusiness?.offersDelivery === true;

  const toggle = async () => {
    if (!activeBusiness || saving) return;
    setSaving(true);
    setError('');
    const result = await setBusinessDelivery(activeBusiness.id, !enabled);
    setSaving(false);
    if (!result.success) {
      setError(friendlyErrorMessage(result.error, 'The change could not be saved. Please try again.'));
      return;
    }
    if (currentUser) {
      writeLog(currentUser, {
        category: 'settings', action: 'edit',
        description: `${enabled ? 'Switched off' : 'Switched on'} deliveries`,
        changes: [{ field: 'We offer delivery', old: enabled ? 'On' : 'Off', new: enabled ? 'Off' : 'On' }],
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-slate-800 font-bold text-base mb-1">Deliveries</h3>
        <p className="text-slate-400 text-sm">
          Keep a record of orders taken to customers: who delivered what, and when.
        </p>
      </div>

      <div className="p-5 bg-slate-50 rounded-xl border border-slate-100">
        <div className="flex items-start justify-between gap-6">
          <div className="flex-1">
            <p className="text-slate-800 font-semibold text-sm">We offer delivery</p>
            <p className="text-slate-400 text-xs mt-0.5 leading-relaxed">
              Adds a Deliveries page to the menu and a Delivery switch at the till. Use your own riders or an
              outside service such as Bolt or Yango. You enter the rider's name; nothing is sent to those services.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={toggle}
            disabled={saving || !activeBusiness}
            className={`relative w-11 h-6 flex-shrink-0 rounded-full transition-colors cursor-pointer disabled:opacity-60 ${enabled ? 'bg-indigo-600' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${enabled ? 'left-[22px]' : 'left-0.5'}`}></span>
          </button>
        </div>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </div>

      <div className="p-5 rounded-xl border border-slate-100 space-y-2 text-sm text-slate-600">
        <p className="font-semibold text-slate-800">How it works</p>
        <ol className="list-decimal pl-5 space-y-1.5 text-slate-500">
          <li>At the till, switch on <b>Delivery</b> before completing the sale, then enter the customer's address.</li>
          <li>When the rider leaves, press <b>Send out</b> on the Deliveries page and enter who is taking it.</li>
          <li>When the customer has it, press <b>Delivered</b>. The time is saved automatically.</li>
        </ol>
        <p className="text-xs text-slate-400 pt-1">
          Owners, managers and attendants can record deliveries. You can change who sees the page under Role Permissions.
        </p>
      </div>
    </div>
  );
}
