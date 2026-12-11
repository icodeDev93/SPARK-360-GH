import { AuthError, type AuthEvent, type AuthUser, type Session } from './types';
import { NETWORK_ERROR, serverErrorMessage } from './errors';

type Listener = (event: AuthEvent, session: Session | null) => void;

const STORAGE_KEY = 'geostella.auth.session';
// sessionStorage: the session is tied to the browser tab (closing it signs you out).
const storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined;

export class AuthClient {
  private session: Session | null = null;
  private listeners = new Set<Listener>();
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshing: Promise<Session | null> | null = null;

  private apiUrl: string;

  constructor(apiUrl: string) {
    this.apiUrl = apiUrl;
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (raw) this.session = JSON.parse(raw) as Session;
    } catch { this.session = null; }
    this.schedule();
  }

  // ------------------------------------------------------------- internals
  private async post<T>(path: string, body: unknown, method = 'POST', token?: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.apiUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      });
    } catch (error) {
      // Offline or the server can't be reached. "network" stays in the code for isNetworkError().
      throw new AuthError(NETWORK_ERROR, 0, 'NETWORK', error instanceof Error ? error.message : String(error));
    }
    const text = await response.text();
    let json: Record<string, any> = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { message: response.ok ? '' : 'The server could not be reached. Please try again.' }; }
    if (!response.ok) {
      const raw = String(json.message ?? json.error ?? response.statusText ?? '');
      throw new AuthError(serverErrorMessage(raw, response.status), response.status, json.code ?? '', raw);
    }
    return json as T;
  }

  private setSession(next: Session | null, event: AuthEvent) {
    this.session = next;
    try {
      if (next) storage?.setItem(STORAGE_KEY, JSON.stringify(next));
      else storage?.removeItem(STORAGE_KEY);
    } catch { /* storage unavailable */ }
    this.schedule();
    for (const listener of this.listeners) {
      try { listener(event, next); } catch (e) { console.error(e); }
    }
  }

  private schedule() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    if (!this.session || typeof window === 'undefined') return;
    const msUntilRefresh = Math.max(5_000, this.session.expires_at * 1000 - Date.now() - 90_000);
    this.refreshTimer = setTimeout(() => { void this.refresh(); }, msUntilRefresh);
  }

  /** Get a fresh access token (refreshes when close to expiry). */
  async refresh(): Promise<Session | null> {
    if (!this.session) return null;
    if (this.refreshing) return this.refreshing;
    const current = this.session;
    this.refreshing = (async () => {
      try {
        const next = await this.post<Session>('/auth/token', { grant_type: 'refresh_token', refresh_token: current.refresh_token });
        this.setSession(next, 'TOKEN_REFRESHED');
        return next;
      } catch (error) {
        if (error instanceof AuthError && (error.status === 401 || error.status === 400)) this.setSession(null, 'SIGNED_OUT');
        return this.session;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** Access token for API calls, or null when signed out. */
  async accessToken(): Promise<string | null> {
    if (!this.session) return null;
    if (this.session.expires_at * 1000 - Date.now() < 60_000) await this.refresh();
    return this.session?.access_token ?? null;
  }

  currentSession() { return this.session; }

  // ------------------------------------------------------------- public API (same shapes the app already uses)
  async getSession(): Promise<{ data: { session: Session | null }; error: null }> {
    if (this.session && this.session.expires_at * 1000 - Date.now() < 60_000) await this.refresh();
    return { data: { session: this.session }, error: null };
  }

  onAuthStateChange(listener: Listener) {
    this.listeners.add(listener);
    queueMicrotask(() => listener('INITIAL_SESSION', this.session));
    return { data: { subscription: { unsubscribe: () => { this.listeners.delete(listener); } } } };
  }

  async signInWithPassword({ email, password }: { email: string; password: string }) {
    try {
      const session = await this.post<Session>('/auth/token', { grant_type: 'password', email, password });
      this.setSession(session, 'SIGNED_IN');
      return { data: { user: session.user, session }, error: null };
    } catch (error) {
      return { data: { user: null, session: null }, error: error as AuthError };
    }
  }

  async signUp({ email, password, options }: { email: string; password: string; options?: { data?: Record<string, unknown>; emailRedirectTo?: string } }) {
    try {
      const result = await this.post<{ user: AuthUser; session: Session | null }>('/auth/signup', {
        email, password, data: options?.data ?? {}, redirect_to: options?.emailRedirectTo,
      });
      if (result.session) this.setSession(result.session, 'SIGNED_IN');
      return { data: result, error: null };
    } catch (error) {
      return { data: { user: null, session: null }, error: error as AuthError };
    }
  }

  async signOut() {
    const refreshToken = this.session?.refresh_token;
    this.setSession(null, 'SIGNED_OUT');
    if (refreshToken) {
      try { await this.post('/auth/logout', { refresh_token: refreshToken }); } catch { /* already signed out locally */ }
    }
    return { error: null };
  }

  async updateUser(attributes: { password?: string; data?: Record<string, unknown> }) {
    try {
      const token = await this.accessToken();
      if (!token) throw new AuthError('You are not signed in.', 401);
      const user = await this.post<AuthUser>('/auth/user', attributes, 'PUT', token);
      if (this.session) this.setSession({ ...this.session, user }, 'USER_UPDATED');
      return { data: { user }, error: null };
    } catch (error) {
      return { data: { user: null }, error: error as AuthError };
    }
  }

  /** Forgot password: email a reset link that opens `redirectTo` with ?reset_token=… */
  async requestPasswordReset(email: string, redirectTo: string) {
    try {
      await this.post('/auth/recover', { email, redirect_to: redirectTo });
      return { error: null };
    } catch (error) {
      return { error: error as AuthError };
    }
  }

  /** Password reset: look up which account a reset link is for. */
  async inspectPasswordReset(token: string) {
    try {
      const data = await this.post<{ email: string }>('/auth/reset/inspect', { token });
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as AuthError };
    }
  }

  /** Password reset: set the new password. Every device is signed out; sign in again afterwards. */
  async resetPassword(token: string, password: string) {
    try {
      await this.post('/auth/reset', { token, password });
      return { error: null };
    } catch (error) {
      return { error: error as AuthError };
    }
  }

  /** Staff invite: look up who the link is for. */
  async inspectInvite(token: string) {
    try {
      const data = await this.post<{ email: string; name: string; business_name: string }>('/auth/invite/inspect', { token });
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as AuthError };
    }
  }

  /** Staff invite: set the password and sign in. */
  async acceptInvite(token: string, password: string) {
    try {
      const session = await this.post<Session>('/auth/invite/accept', { token, password });
      this.setSession(session, 'SIGNED_IN');
      return { data: { session }, error: null };
    } catch (error) {
      return { data: { session: null }, error: error as AuthError };
    }
  }
}
