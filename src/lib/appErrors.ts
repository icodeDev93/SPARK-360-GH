import { GENERIC_ERROR, userErrorMessage } from './api/errors';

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

/**
 * A clean, human message for any error. Database and server details, and browser exceptions,
 * never reach the screen; see lib/api/errors.ts for the rules.
 */
export function friendlyErrorMessage(error: unknown, fallback = GENERIC_ERROR) {
  return userErrorMessage(error, fallback);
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

