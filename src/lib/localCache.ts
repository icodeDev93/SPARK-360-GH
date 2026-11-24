import {
  enqueueSyncOperation,
  isOfflineStoreAvailable,
  listLocalRecords,
  upsertLocalRecord,
  type SyncOperationType,
} from './offlineStore';
import { reportAppError } from './appErrors';

const COLLECTION_ID = '__collection__';
const ACTIVE_BUSINESS_KEY = 'bizzyapp:active-business-id';

function activeBusinessScope() {
  return sessionStorage.getItem(ACTIVE_BUSINESS_KEY) || 'platform';
}

function storageKey(entity: string) {
  return `bizzyapp:${activeBusinessScope()}:${entity}`;
}

function scopedEntity(entity: string) {
  return `${activeBusinessScope()}:${entity}`;
}

export function createLocalId(prefix = '') {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}${crypto.randomUUID()}`;
  }
  return `${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function loadLocalCollection<T>(entity: string): Promise<T[]> {
  try {
    if (isOfflineStoreAvailable()) {
      const records = await listLocalRecords<T[]>(scopedEntity(entity));
      const collection = records.find((record) => record.recordId === COLLECTION_ID);
      return Array.isArray(collection?.payload) ? collection.payload : [];
    }
  } catch (error) {
    console.warn(`Unable to read desktop cache for ${entity}`, error);
  }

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
    if (isOfflineStoreAvailable()) {
      await upsertLocalRecord(scopedEntity(entity), COLLECTION_ID, records);
    }
  } catch (error) {
    console.warn(`Unable to write local cache for ${entity}`, error);
    reportAppError(
      'Local cache is unavailable',
      error,
      { fallback: 'Recent data could not be cached on this device.', level: 'warning' },
    );
  }
}

export async function queueLocalMutation<T>(
  entity: string,
  recordId: string,
  operation: SyncOperationType,
  payload: T,
) {
  try {
    if (isOfflineStoreAvailable()) {
      await enqueueSyncOperation(scopedEntity(entity), recordId, operation, payload);
      return;
    }
    reportAppError('Changes were not saved', 'The server rejected this change and web offline storage is unavailable. Refresh to restore the live data.', { level: 'warning' });
  } catch (error) {
    console.warn(`Unable to queue offline mutation for ${entity}`, error);
    reportAppError('Changes could not be queued', error, { level: 'warning' });
  }
}

export function isNetworkError(error: unknown) {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|network|load failed|fetch/i.test(message);
}
