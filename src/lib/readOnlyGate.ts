// While the open business is read-only (subscription ended, or over the plan's business limit),
// records can be viewed but not exported, downloaded or printed. The database already refuses
// every change; this covers the downloads, which happen in the browser.
//
// SubscriptionProvider keeps the state up to date. Export, download and print helpers call
// downloadsAllowed() before producing a file.
import { reportAppError } from './appErrors';

type ReadOnlyReason = 'subscription_ended' | 'over_limit' | null;

let reason: ReadOnlyReason = null;
// Cashiers aren't told about the subscription; they're asked to speak to their manager.
let cashier = false;

export function setReadOnlyReason(next: ReadOnlyReason) {
  reason = next;
}

export function setReadOnlyAudience(isCashier: boolean) {
  cashier = isCashier;
}

export function readOnlyMessage(value: ReadOnlyReason = reason): string {
  if (cashier) return 'This business is read-only for now. Please speak to your manager.';
  if (value === 'over_limit') {
    return 'This business is over your plan\'s business limit, so it is read-only. Upgrade your plan or choose which businesses to keep active.';
  }
  return 'Your subscription has ended, so this business is read-only. Exports, downloads and printing are paused until it is renewed.';
}

/** False (and tells the user why) while the open business is read-only. */
export function downloadsAllowed(): boolean {
  if (!reason) return true;
  reportAppError('Read-only', readOnlyMessage(), { level: 'warning' });
  return false;
}
