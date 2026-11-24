export type AppErrorLevel = 'error' | 'warning' | 'info';

export interface AppErrorNotice {
  id: string;
  title: string;
  message: string;
  level: AppErrorLevel;
}

const EVENT_NAME = 'bizzyapp:operational-error';
let lastKey = '';
let lastAt = 0;

export function friendlyErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.') {
  const raw = error instanceof Error
    ? error.message
    : typeof error === 'object' && error && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : String(error ?? '');
  const message = raw.trim();
  if (!message) return fallback;
  if (/jwt|token.*expired|invalid.*session|not authenticated/i.test(message)) {
    return 'Your session has expired. Sign in again to continue.';
  }
  if (/failed to fetch|network|load failed|fetch/i.test(message)) {
    return 'The server could not be reached. Check your internet connection and try again.';
  }
  if (/row-level security|permission denied|not allowed|unauthorized|forbidden/i.test(message)) {
    return 'You do not have permission to complete this action for the selected business.';
  }
  if (/duplicate key|already exists|unique constraint/i.test(message)) {
    return 'A record with these details already exists.';
  }
  if (/timeout|timed out/i.test(message)) {
    return 'The request took too long. Please try again.';
  }
  return message.length <= 220 ? message : fallback;
}

export function reportAppError(
  title: string,
  error: unknown,
  options: { fallback?: string; level?: AppErrorLevel } = {},
) {
  if (typeof window === 'undefined') return;
  const message = friendlyErrorMessage(error, options.fallback);
  const key = title + message;
  const now = Date.now();
  if (key === lastKey && now - lastAt < 5000) return;
  lastKey = key;
  lastAt = now;
  window.dispatchEvent(new CustomEvent<AppErrorNotice>(EVENT_NAME, {
    detail: {
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(now),
      title,
      message,
      level: options.level ?? 'error',
    },
  }));
}

export function subscribeToAppErrors(handler: (notice: AppErrorNotice) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<AppErrorNotice>).detail);
  window.addEventListener(EVENT_NAME, listener);
  return () => window.removeEventListener(EVENT_NAME, listener);
}

