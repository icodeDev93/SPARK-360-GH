import { useState } from 'react';
import { useBusiness } from '@/contexts/BusinessContext';
import { useAuth } from '@/hooks/useAuth';
import { writeLog } from '@/lib/activityLog';
import { friendlyErrorMessage } from '@/lib/appErrors';

/** Owner only, restaurants only: switch the kitchen screen on or off for the open business. */
export default function KitchenSection() {
  const { activeBusiness, setBusinessKitchen } = useBusiness();
  const { currentUser } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const enabled = activeBusiness?.usesKitchen === true;

  const toggle = async () => {
    if (!activeBusiness || saving) return;
    setSaving(true);
    setError('');
    const result = await setBusinessKitchen(activeBusiness.id, !enabled);
    setSaving(false);
    if (!result.success) {
      setError(friendlyErrorMessage(result.error, 'The change could not be saved. Please try again.'));
      return;
    }
    if (currentUser) {
      writeLog(currentUser, {
        category: 'settings', action: 'edit',
        description: `${enabled ? 'Switched off' : 'Switched on'} the kitchen screen`,
        changes: [{ field: 'Use the kitchen screen', old: enabled ? 'On' : 'Off', new: enabled ? 'Off' : 'On' }],
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-slate-800 font-bold text-base mb-1">Kitchen</h3>
        <p className="text-slate-400 text-sm">
          Send food orders from the till to a screen in the kitchen. Switch it on when you need it, and off when you don't.
        </p>
      </div>

      <div className="p-5 bg-slate-50 rounded-xl border border-slate-100">
        <div className="flex items-start justify-between gap-6">
          <div className="flex-1">
            <p className="text-slate-800 font-semibold text-sm">Use the kitchen screen</p>
            <p className="text-slate-400 text-xs mt-0.5 leading-relaxed">
              Adds a Kitchen page to the menu. Each order gets a number, the till asks Eat in or Takeaway, and everyone at
              the till is told when an order is ready. When it's off, you sell as usual and nothing goes to the kitchen.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Use the kitchen screen"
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
          <li>On each dish, tick <b>Send to kitchen when sold</b> (it's already on for food you make). Drinks stay at the counter.</li>
          <li>When you sell, the order appears on the Kitchen page. The kitchen marks it <b>Preparing</b>, then <b>Ready</b>.</li>
          <li>The till is told the order is ready, and the counter marks it <b>Collected</b> when the customer has it.</li>
        </ol>
        <p className="text-xs text-slate-400 pt-1">
          To switch it off, first finish or cancel the orders still open in the kitchen. Your dishes keep their kitchen
          setting, so switching it back on works straight away. Choose who sees the Kitchen page under Role Permissions.
        </p>
      </div>
    </div>
  );
}
