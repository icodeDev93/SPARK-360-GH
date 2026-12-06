// GeoStella API client: data (PostgREST), auth, uploads, live updates and
// server functions, all served by geostella's own backend.
import { AuthClient } from './auth';
import { QueryBuilder, type FetchInit, type RequestContext } from './query';
import { RealtimeChannel, RealtimeHub } from './realtime';
import { StorageClient } from './storage';
import { databaseErrorMessage, NETWORK_ERROR } from './errors';

const baseUrl = String(import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
if (!baseUrl) console.error('VITE_API_URL is not set; the app cannot reach its server.');

const apiUrl = `${baseUrl}/api`;
const restUrl = `${baseUrl}/rest/v1`;
const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/realtime/ws`;
const publicFilesUrl = `${baseUrl}/storage/v1/object/public`;

const auth = new AuthClient(apiUrl);

async function authorizedFetch(input: string, init: FetchInit, retried = false): Promise<Response> {
  const token = await auth.accessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(input, { ...init, headers });
  // Token expired mid-flight: refresh once and retry.
  if (response.status === 401 && token && !retried) {
    const refreshed = await auth.refresh();
    if (refreshed && refreshed.access_token !== token) return authorizedFetch(input, init, true);
  }
  return response;
}

const ctx: RequestContext = { restUrl, authorizedFetch };
const hub = new RealtimeHub(wsUrl, auth);

/** Error shaped like the one the app already inspects (error.context is the Response). */
export class FunctionsHttpError extends Error {
  context: Response;

  constructor(context: Response) {
    // A clean message by status; the server's own explanation, if any, is in the response body.
    super(databaseErrorMessage('', '', context.status));
    this.context = context;
    this.name = 'FunctionsHttpError';
  }
}

export const api = {
  auth,
  from: <T = any>(table: string) => new QueryBuilder<T>(ctx, table),
  rpc: <T = any>(fn: string, args?: Record<string, unknown>, options?: { head?: boolean; count?: 'exact' }) =>
    new QueryBuilder<T>(ctx, `rpc/${fn}`).asRpc(args, options),
  storage: new StorageClient(apiUrl, publicFilesUrl, auth),
  channel: (name: string) => new RealtimeChannel(name, hub),
  removeChannel: (channel: RealtimeChannel) => { hub.remove(channel); return Promise.resolve('ok' as const); },
  removeAllChannels: () => { hub.removeAll(); return Promise.resolve([] as const); },
  functions: {
    async invoke<T = any>(name: string, options: { body?: unknown } = {}): Promise<{ data: T | null; error: FunctionsHttpError | Error | null }> {
      try {
        const response = await authorizedFetch(`${apiUrl}/functions/${name}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(options.body ?? {}),
        });
        if (!response.ok) return { data: null, error: new FunctionsHttpError(response) };
        const text = await response.text();
        return { data: (text ? JSON.parse(text) : null) as T, error: null };
      } catch (e) {
        console.warn('[api] function call failed:', name, e);
        return { data: null, error: new Error(NETWORK_ERROR) };
      }
    },
  },
};

export type { RealtimeChannel } from './realtime';
export type { ChangePayload } from './realtime';
export type { Session, AuthUser, ApiError, ApiResult } from './types';
