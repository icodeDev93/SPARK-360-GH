// Live updates over one shared WebSocket. Mirrors the channel API the app uses:
//   api.channel(name).on('postgres_changes', { event, schema, table, filter }, cb).subscribe()
//   api.removeChannel(channel)
import type { AuthClient } from './auth';

type ChangeEvent = '*' | 'INSERT' | 'UPDATE' | 'DELETE';
interface ChangeFilter { event: ChangeEvent; schema?: string; table: string; filter?: string }
export interface ChangePayload { schema: string; table: string; eventType: 'INSERT' | 'UPDATE' | 'DELETE'; new: any; old: any; commit_timestamp: string }
type StatusCallback = (status: 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'CLOSED' | 'TIMED_OUT', err?: Error) => void;

let counter = 0;

export class RealtimeChannel {
  readonly bindings = new Map<string, { filter: ChangeFilter; callback: (p: ChangePayload) => void }>();
  statusCallback: StatusCallback | null = null;
  readonly name: string;
  private hub: RealtimeHub;

  constructor(name: string, hub: RealtimeHub) {
    this.name = name;
    this.hub = hub;
  }

  on(_type: 'postgres_changes', filter: ChangeFilter, callback: (payload: ChangePayload) => void) {
    this.bindings.set(`${this.name}#${++counter}`, { filter, callback });
    return this;
  }

  subscribe(callback?: StatusCallback) {
    this.statusCallback = callback ?? null;
    this.hub.add(this);
    return this;
  }

  unsubscribe() {
    this.hub.remove(this);
    return Promise.resolve('ok' as const);
  }
}

export class RealtimeHub {
  private ws: WebSocket | null = null;
  private channels = new Set<RealtimeChannel>();
  private retry = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connecting = false;

  private wsUrl: string;
  private auth: AuthClient;

  constructor(wsUrl: string, auth: AuthClient) {
    this.wsUrl = wsUrl;
    this.auth = auth;
    auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) { this.disconnect(); return; }
      if (event === 'TOKEN_REFRESHED' && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'auth', token: session.access_token }));
      } else if (event === 'SIGNED_IN' && this.channels.size) {
        void this.connect();
      }
    });
  }

  add(channel: RealtimeChannel) {
    this.channels.add(channel);
    if (this.ws?.readyState === WebSocket.OPEN) this.sendSubscriptions(channel);
    else void this.connect();
  }

  remove(channel: RealtimeChannel) {
    if (!this.channels.delete(channel)) return;
    if (this.ws?.readyState === WebSocket.OPEN) {
      for (const id of channel.bindings.keys()) this.ws.send(JSON.stringify({ type: 'unsubscribe', id }));
    }
    channel.statusCallback?.('CLOSED');
    if (!this.channels.size) this.disconnect();
  }

  removeAll() {
    for (const channel of [...this.channels]) this.remove(channel);
  }

  /** Sends on the given socket only, and only once it is open. */
  private sendSubscriptions(channel: RealtimeChannel, ws: WebSocket | null = this.ws) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    for (const [id, { filter }] of channel.bindings) {
      ws.send(JSON.stringify({ type: 'subscribe', id, table: filter.table, event: filter.event ?? '*', filter: filter.filter ?? '' }));
    }
  }

  private async connect() {
    if (this.connecting || (this.ws && this.ws.readyState <= WebSocket.OPEN) || typeof WebSocket === 'undefined') return;
    // Claim the connection before waiting for the token: several channels subscribe in the same
    // moment when a page opens, and each would otherwise start its own socket.
    this.connecting = true;
    let token: string | null | undefined;
    try {
      token = await this.auth.accessToken();
    } catch {
      token = null;
    }
    if (!this.connecting) return; // signed out or disconnected while waiting
    if (!token || !this.channels.size) { this.connecting = false; return; } // connects after sign-in
    const ws = new WebSocket(`${this.wsUrl}?token=${encodeURIComponent(token)}`);
    this.ws = ws;
    const pending = new Map<string, RealtimeChannel>();

    ws.onopen = () => {
      if (this.ws !== ws) { ws.close(1000, 'replaced'); return; } // an older socket that was replaced
      this.connecting = false;
      this.retry = 0;
      for (const channel of this.channels) {
        for (const id of channel.bindings.keys()) pending.set(id, channel);
        this.sendSubscriptions(channel, ws);
      }
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      let msg: any;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (msg.type === 'subscribed') {
        const channel = pending.get(msg.id);
        pending.delete(msg.id);
        if (channel && ![...pending.values()].includes(channel)) channel.statusCallback?.('SUBSCRIBED');
      } else if (msg.type === 'change') {
        for (const channel of this.channels) {
          const binding = channel.bindings.get(msg.sub);
          if (binding) {
            try { binding.callback(msg.payload as ChangePayload); } catch (e) { console.error(e); }
          }
        }
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return; // an older socket closing changes nothing
      this.connecting = false;
      this.ws = null;
      if (this.channels.size && this.auth.currentSession()) this.scheduleReconnect();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private disconnect() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    const ws = this.ws;
    this.ws = null;
    this.connecting = false;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, 'bye');
  }
}
