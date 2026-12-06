import { Link } from 'react-router-dom';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useAuth } from '@/hooks/useAuth';
import { useBusiness } from '@/contexts/BusinessContext';
import { daysUntil, formatDate, plural } from '@/lib/subscription';

type Tone = 'info' | 'warning' | 'danger';

const TONES: Record<Tone, string> = {
  info: 'border-indigo-200 bg-indigo-50 text-indigo-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  danger: 'border-red-200 bg-red-50 text-red-900',
};

const ICONS: Record<Tone, string> = {
  info: 'ri-gift-line text-indigo-600',
  warning: 'ri-error-warning-line text-amber-600',
  danger: 'ri-lock-line text-red-600',
};

/**
 * scope "app": inside a business (includes "this business is over the plan limit").
 * scope "owner": on the business list (the owner's subscription only).
 * Owners and managers see it, each with their own wording; only the owner gets the buttons, since
 * only the owner can pay. Cashiers don't see it.
 */
export default function SubscriptionBanner({ scope, className = '' }: { scope: 'app' | 'owner'; className?: string }) {
  const { notice } = useSubscription();
  const { currentUser } = useAuth();
  const { canChooseBusiness } = useBusiness();
  if (!notice) return null;

  const owner = notice.is_owner;
  // Inside a business: by the role there. On the business list: anyone allowed to use it.
  const manager = !owner && (scope === 'app' ? currentUser?.role === 'manager' : canChooseBusiness === true);
  if (!owner && !manager) return null;

  let tone: Tone | null = null;
  let text = '';
  let action = '';
  const ended = notice.paid_until ? 'subscription' : 'free trial';

  if (notice.state === 'read_only') {
    tone = 'danger';
    text = owner
      ? 'Your subscription has ended, so your businesses are read-only. Records can be viewed, but sales, changes, exports and printing are paused.'
      : 'The subscription has ended, so these businesses are read-only. Records can be viewed, but sales, changes, exports and printing are paused. Ask the business owner to renew.';
    if (owner) action = 'Renew now';
  } else if (scope === 'app' && notice.read_only_reason === 'over_limit') {
    tone = 'danger';
    const limit = plural(notice.max_businesses ?? 0, 'business', 'businesses');
    text = owner
      ? `This business is over your plan's limit of ${limit}, so it is read-only.`
      : `This business is over the plan's limit of ${limit}, so it is read-only. Ask the business owner to upgrade the plan.`;
    if (owner) action = 'Upgrade or choose businesses';
  } else if (notice.state === 'due') {
    tone = 'danger';
    text = owner
      ? `Payment due: your ${ended} ended on ${formatDate(notice.ends_at)}. Your businesses become read-only on ${formatDate(notice.grace_ends_at)}.`
      : `Payment due: the ${ended} ended on ${formatDate(notice.ends_at)}. These businesses become read-only on ${formatDate(notice.grace_ends_at)} unless the business owner renews.`;
    if (owner) action = 'Renew now';
  } else if (notice.state === 'trial' && !notice.paid_until) {
    const days = daysUntil(notice.trial_ends_at);
    tone = days <= 3 ? 'warning' : 'info';
    text = `Free trial: ${plural(days, 'day')} left, until ${formatDate(notice.trial_ends_at)}.`;
    if (owner) action = 'Choose a plan';
    else text += ' The business owner can choose a plan.';
  } else if (notice.state === 'subscribed' && notice.paid_until && daysUntil(notice.paid_until) <= 7) {
    tone = 'warning';
    text = owner
      ? `Your subscription ends on ${formatDate(notice.paid_until)}. Renew to keep everything running.`
      : `The subscription ends on ${formatDate(notice.paid_until)}. Ask the business owner to renew.`;
    if (owner) action = 'Renew now';
  }

  if (!tone) return null;
  if (notice.pending_payment && owner) {
    text += ' Your payment is waiting for confirmation.';
    if (notice.state !== 'read_only') action = 'View';
  }

  return (
    <div role="status" className={`flex flex-col gap-2 rounded-xl border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between ${TONES[tone]} ${className}`}>
      <div className="flex items-start gap-2.5">
        <i className={`${ICONS[tone]} mt-0.5 text-base`} aria-hidden="true"></i>
        <span className="font-medium leading-5">{text}</span>
      </div>
      {action && (
        <Link
          to="/subscription"
          className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-white/80 px-4 text-xs font-bold text-slate-900 ring-1 ring-black/10 hover:bg-white"
        >
          {action}
        </Link>
      )}
    </div>
  );
}
