import { api } from '@/lib/api';
import type { AuthUser } from '@/hooks/useAuth';
import { sanitizeText } from '@/lib/sanitize';
import { getStoredActiveBusinessId } from '@/lib/businessScope';
import { createLocalId, isNetworkError, loadLocalCollection, queueLocalMutation, saveLocalCollection } from './localCache';

export interface LogChange {
  field: string;
  old: string;
  new: string;
}

export type LogCategory =
  | 'sales' | 'inventory' | 'expenses' | 'customers'
  | 'credit' | 'bank-deposit' | 'purchases' | 'suppliers' | 'deliveries' | 'payroll'
  | 'users' | 'settings' | 'auth' | 'reports';

export type LogAction =
  | 'create' | 'edit' | 'delete' | 'login' | 'logout' | 'refund' | 'complete'
  | 'open' | 'export' | 'print';

export interface LogEntry {
  category: LogCategory;
  action: LogAction;
  description: string;
  changes?: LogChange[];
}

export function cleanLogText(value: unknown) {
  return sanitizeText(String(value ?? ''))
    .replace(/Ã¢â€šÂµ|â‚µ/g, '₵')
    .replace(/â€”|â€“/g, '-')
    .replace(/â€¦/g, '...')
    .replace(/â€˜|â€™/g, "'")
    .replace(/â€œ|â€�/g, '"')
    .replace(/Â·/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Records an activity for the business open in this tab (or options.businessId). With no business
 * open (the business list), nothing is saved to the server.
 *
 * When: the server stamps created_at with its own clock (a database trigger), so the time can't be
 * wrong or faked. occurred_at is the device's time when it was done; it only differs for entries
 * made offline and sent later (or a device with a wrong clock), and the Activity Log shows both then.
 */
export async function writeLog(user: AuthUser, entry: LogEntry, options: { businessId?: string | null } = {}): Promise<void> {
  const businessId = options.businessId ?? getStoredActiveBusinessId();
  const now = new Date().toISOString();
  const localLog = {
    id: createLocalId(),
    business_id: businessId,
    user_id: user.id,
    user_name: cleanLogText(user.name),
    user_role: user.role,
    category: cleanLogText(entry.category),
    action: cleanLogText(entry.action),
    description: cleanLogText(entry.description),
    changes: entry.changes?.length ? entry.changes.map((change) => ({
      field: cleanLogText(change.field),
      old: cleanLogText(change.old),
      new: cleanLogText(change.new),
    })) : null,
    created_at: now,
    occurred_at: now,
  };
  try {
    const current = await loadLocalCollection<typeof localLog>('user_logs');
    await saveLocalCollection('user_logs', [localLog, ...current].slice(0, 1000));
    if (!businessId) return;
    const { error } = await api.from('user_logs').insert(localLog);
    if (error && isNetworkError(error)) await queueLocalMutation('user_logs', localLog.id, 'create', localLog);
  } catch {
    // Logging failures never block the main action
  }
}

// Logins happen before any business is open, so the entry is written when the first business is
// opened ("logged in and opened Accra Mart"); after that, opening another business is recorded too.
const PENDING_LOGIN_KEY = 'bizzyapp:pending-login-log';
const LOGGED_OPEN_KEY = 'bizzyapp:logged-open-business';

export function markLoginForLog() {
  try {
    sessionStorage.setItem(PENDING_LOGIN_KEY, '1');
    sessionStorage.removeItem(LOGGED_OPEN_KEY);
  } catch { /* storage unavailable */ }
}

export function clearOpenBusinessLog() {
  try {
    sessionStorage.removeItem(PENDING_LOGIN_KEY);
    sessionStorage.removeItem(LOGGED_OPEN_KEY);
  } catch { /* storage unavailable */ }
}

/** Records opening a business once per tab and business (a page reload doesn't repeat it). */
export function logBusinessOpened(user: AuthUser, businessId: string, businessName: string) {
  try {
    if (sessionStorage.getItem(LOGGED_OPEN_KEY) === businessId) return;
    sessionStorage.setItem(LOGGED_OPEN_KEY, businessId);
    const justLoggedIn = sessionStorage.getItem(PENDING_LOGIN_KEY) === '1';
    sessionStorage.removeItem(PENDING_LOGIN_KEY);
    void writeLog(user, {
      category: 'auth',
      action: justLoggedIn ? 'login' : 'open',
      description: justLoggedIn ? `${user.name} logged in and opened ${businessName}` : `${user.name} opened ${businessName}`,
    }, { businessId });
  } catch { /* storage unavailable */ }
}

// The signed-in person, kept up to date by AuthProvider, so code without the user at hand (exports,
// printing, settings, categories) can record what was done.
let logUser: AuthUser | null = null;

export function setActivityLogUser(user: AuthUser | null) {
  logUser = user;
}

/** writeLog for the signed-in person; does nothing when signed out. */
export function logActivity(entry: LogEntry, options: { businessId?: string | null } = {}) {
  if (logUser) void writeLog(logUser, entry, options);
}

/** "1 Dec 2026" for a date-only value (YYYY-MM-DD) or a timestamp, in Ghana time. */
export function logDate(value: string | null | undefined) {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Accra' });
}

// Compares two plain objects and returns only the fields that changed.
// `labels` maps object keys → human-readable field names.
// `formatters` optionally format values for display (e.g. currency).
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labels: Record<string, string>,
  formatters?: Record<string, (v: unknown) => string>,
): LogChange[] {
  const changes: LogChange[] = [];
  for (const key of Object.keys(labels)) {
    const oldVal = before[key];
    const newVal = after[key];
    if (String(oldVal ?? '') !== String(newVal ?? '')) {
      const fmt = formatters?.[key] ?? ((v: unknown) => String(v ?? ''));
      changes.push({ field: labels[key], old: fmt(oldVal), new: fmt(newVal) });
    }
  }
  return changes;
}
