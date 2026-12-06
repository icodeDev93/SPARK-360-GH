import { reportAppError } from './appErrors';

export type SyncOperationType = 'create' | 'update' | 'delete';

const ACTIVE_BUSINESS_KEY = 'bizzyapp:active-business-id';

function activeBusinessScope() {
  return sessionStorage.getItem(ACTIVE_BUSINESS_KEY) || 'platform';
}

function storageKey(entity: string) {
  return `bizzyapp:${activeBusinessScope()}:${entity}`;
}

export function createLocalId(prefix = '') {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}${crypto.randomUUID()}`;
  }
  return `${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function loadLocalCollection<T>(entity: string): Promise<T[]> {
  try {
    const raw = sessionStorage.getItem(storageKey(entity));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function saveLocalCollection<T>(entity: string, records: T[]) {
  try {
    sessionStorage.setItem(storageKey(entity), JSON.stringify(records));
  } catch (error) {
    console.warn(`Unable to write local cache for ${entity}`, error);
    reportAppError(
      'Local cache is unavailable',
      error,
      { fallback: 'Recent data could not be cached on this device.', level: 'warning' },
    );
  }
}

/** The server rejected a change and there is no offline queue on the web: tell the user. */
export async function queueLocalMutation<T>(
  entity: string,
  _recordId: string,
  _operation: SyncOperationType,
  _payload: T,
) {
  console.warn(`Change to ${entity} was not saved`);
  reportAppError('Changes were not saved', 'The server rejected this change. Refresh to restore the live data.', { level: 'warning' });
}

export function isNetworkError(error: unknown) {
  if (!error) return false;
  if (typeof error === 'object' && (error as { code?: unknown }).code === 'NETWORK') return true;
  const message = typeof error === 'object'
    ? String((error as { raw?: unknown }).raw ?? (error as { message?: unknown }).message ?? '')
    : String(error);
  return /failed to fetch|network|load failed|fetch|server could not be reached/i.test(message);
}
