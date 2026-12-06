// Turns technical failures (database errors, network drops, server faults, browser exceptions)
// into short messages people can act on. The original text is kept for logs and for code that
// needs it (see ApiError.raw); it is never shown on screen.
//
// Messages GeoStella writes on purpose are shown as they are:
//   * database functions that `raise exception '...'` (Postgres code P0001), e.g.
//     "Only 16 of BABY WIPE left, so you can't record 100000 as waste."
//   * the Node API's own 4xx messages (it already hides its 5xx details).

export const GENERIC_ERROR = 'Something went wrong. Please try again.';
export const NETWORK_ERROR = 'The server could not be reached. Check your internet connection and try again.';
export const SESSION_ERROR = 'Your session has expired. Sign in again to continue.';
export const PERMISSION_ERROR = "You don't have permission to do this in the selected business.";
export const UNAVAILABLE_ERROR = 'GeoStella is busy or briefly unavailable. Please try again in a moment.';
export const TIMEOUT_ERROR = 'This is taking too long. Please try again.';

const DUPLICATE_ERROR = 'This already exists. Use a different name or code.';
const IN_USE_ERROR = "This is still used by other records, so it can't be changed or removed.";
const INVALID_ERROR = 'Some details are missing or not valid. Check them and try again.';
const NOT_FOUND_ERROR = 'This record could not be found. It may have been removed.';
const CONFLICT_ERROR = 'Someone else changed this at the same moment. Please try again.';

/** Text that is clearly not meant for people: SQL, stack traces, low-level network codes. */
const TECHNICAL = new RegExp(
  [
    'relation ', 'column ', 'syntax error', 'violates', 'constraint', 'null value', 'does not exist',
    'pg_', 'sqlstate', 'plpgsql', 'schema cache', 'pgrst', 'jwt', 'stack', 'undefined', 'is not a function',
    'cannot read propert', 'websocket', 'econn', 'etimedout', 'enotfound', 'eai_again', 'unexpected token',
    'json', 'permission denied for', 'row-level security', 'duplicate key', 'internal server error',
    'bad gateway', 'service unavailable', 'gateway time', 'status \\d{3}', 'failed to execute', 'typeerror',
    'referenceerror', 'networkerror', 'load failed', 'failed to fetch', '<html', 'smtp', 'invalid input syntax',
  ].join('|'),
  'i',
);

export function looksTechnical(message: string): boolean {
  return TECHNICAL.test(message);
}

function byPattern(message: string): string | null {
  if (/failed to fetch|networkerror|load failed|network ?error|err_internet|err_network|econn|enotfound|eai_again/i.test(message)) return NETWORK_ERROR;
  if (/jwt|token.*expired|invalid.*session|not authenticated/i.test(message)) return SESSION_ERROR;
  if (/row-level security|permission denied/i.test(message)) return PERMISSION_ERROR;
  if (/duplicate key|unique constraint/i.test(message)) return DUPLICATE_ERROR;
  if (/timeout|timed out|statement_timeout|canceling statement/i.test(message)) return TIMEOUT_ERROR;
  if (/too many connections|connection (refused|terminated)|server closed the connection|bad gateway|service unavailable|gateway time/i.test(message)) return UNAVAILABLE_ERROR;
  return null;
}

/** The message to show for a database (PostgREST) error. */
export function databaseErrorMessage(code: string, raw: string, status?: number): string {
  const text = (raw ?? '').trim();
  if (code === 'P0001' && text && text.length <= 300 && !looksTechnical(text)) return text;
  if (code === 'NETWORK') return NETWORK_ERROR;
  switch (code) {
    case '23505': return DUPLICATE_ERROR;
    case '23503': return IN_USE_ERROR;
    case '23502': case '23514': case '22P02': case '22001': case '22003': case '22007': case '22008': case '22023':
      return INVALID_ERROR;
    case '42501': return PERMISSION_ERROR;
    case 'PGRST301': case 'PGRST302': case 'PGRST303': return SESSION_ERROR;
    case 'PGRST116': return NOT_FOUND_ERROR;
    case '57014': return TIMEOUT_ERROR;
    case '40001': case '40P01': case '55P03': return CONFLICT_ERROR;
    case '53300': case '57P01': case '57P02': case '57P03': return UNAVAILABLE_ERROR;
    default: break;
  }
  if (code.startsWith('08')) return UNAVAILABLE_ERROR;
  // Missing tables, columns or functions (42xxx, PGRST2xx) are faults on our side, not "not found".
  if (code.startsWith('42') || code.startsWith('PGRST2')) return GENERIC_ERROR;
  if (status === 401) return SESSION_ERROR;
  if (status === 403) return PERMISSION_ERROR;
  if (status === 404) return NOT_FOUND_ERROR;
  if (status === 409) return DUPLICATE_ERROR;
  if (status === 429) return 'Too many attempts. Please wait a moment and try again.';
  if (status && status >= 502) return UNAVAILABLE_ERROR;
  return byPattern(text) ?? GENERIC_ERROR;
}

/** The message to show for a message from the Node API (sign-in, uploads, invites). */
export function serverErrorMessage(raw: string, status: number): string {
  const text = (raw ?? '').trim();
  if (status >= 500 || !text) return status >= 502 ? UNAVAILABLE_ERROR : GENERIC_ERROR;
  if (looksTechnical(text) || text.length > 300) return byPattern(text) ?? GENERIC_ERROR;
  return text;
}

/**
 * The message to show for anything that was thrown or returned as an error. Browser exceptions
 * (TypeError, DOMException, …) always become the general message.
 */
export function userErrorMessage(error: unknown, fallback = GENERIC_ERROR): string {
  if (error === null || error === undefined || error === '') return fallback;
  let message: string;
  if (typeof error === 'string') {
    message = error;
  } else if (error instanceof Error) {
    const pattern = byPattern(error.message);
    if (pattern) return pattern;
    // Plain Error and our own error classes carry messages we wrote; others are browser faults.
    const ours = error.name === 'Error' || error.name === 'AuthError' || error.name === 'AppError';
    if (!ours) return fallback;
    message = error.message;
  } else if (typeof error === 'object' && 'message' in error) {
    message = String((error as { message?: unknown }).message ?? '');
  } else {
    return fallback;
  }
  message = message.trim();
  if (!message) return fallback;
  if (looksTechnical(message)) return byPattern(message) ?? fallback;
  return message.length <= 300 ? message : fallback;
}
