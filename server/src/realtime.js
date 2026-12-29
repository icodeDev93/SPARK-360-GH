// Live updates over WebSocket (/realtime/ws). Table triggers call pg_notify
// ('gs_changes'); we fetch the changed row and forward it only to signed-in
// users who may see that business (or, for profiles, their own row).
import pg from 'pg';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { pool, withUser } from './db.js';
import { verifyAccessToken } from './tokens.js';

const WATCHED = new Set(['bank_deposits', 'banks', 'business_role_permissions', 'business_custom_roles', 'credit_payments', 'customers',
  'expense_categories', 'expenses', 'inventory', 'inventory_categories', 'profiles', 'purchases', 'receipts',
  'sale_items', 'sales', 'suppliers', 'user_logs', 'deliveries', 'delivery_riders',
  'kitchen_tickets', 'kitchen_ticket_items', 'approval_requests',
  'payroll_settings', 'payroll_employees', 'payroll_employee_items', 'payroll_runs', 'payroll_run_lines',
  'payroll_advances', 'payroll_advance_repayments',
  // In-app notifications (admin alerts, support replies): each goes only to the person it is for.
  'app_notifications']);

const clients = new Set(); // { ws, userId, exp, subs: Map<id, {table, event, filter}>, businesses: Set, loadedAt }

async function accessibleBusinesses(userId) {
  return withUser(userId, async (client) => {
    const { rows } = await client.query('select id from public.businesses where public.can_access_business(id)');
    return new Set(rows.map((r) => r.id));
  });
}

async function refreshAccess(c, force = false) {
  if (!force && Date.now() - c.loadedAt < 60_000) return;
  c.businesses = await accessibleBusinesses(c.userId);
  c.loadedAt = Date.now();
}

/** Supports the filters the app uses: "column=eq.value". */
function matchesFilter(filter, row) {
  if (!filter) return true;
  const m = /^(\w+)=eq\.(.+)$/.exec(filter);
  if (!m) return false;
  return row && String(row[m[1]]) === m[2];
}

async function fetchRow(table, keys) {
  const cols = Object.keys(keys);
  if (!cols.length || cols.some((c) => !/^\w+$/.test(c))) return null;
  const where = cols.map((c, i) => `${c}::text = $${i + 1}`).join(' and ');
  const { rows } = await pool.query(`select to_jsonb(t) as row from public.${table} t where ${where} limit 1`,
    cols.map((c) => String(keys[c])));
  return rows[0]?.row ?? null;
}

async function dispatch(note) {
  const { t: table, op, b: businessId, k: keys } = note;
  if (!WATCHED.has(table)) return;
  const row = op === 'DELETE' ? null : await fetchRow(table, keys ?? {});
  if (op !== 'DELETE' && !row) return;
  const oldRow = op === 'DELETE' ? { ...keys, ...(businessId ? { business_id: businessId } : {}) } : {};
  const subject = row ?? oldRow;

  for (const c of clients) {
    if (c.ws.readyState !== c.ws.OPEN) continue;
    if (c.exp * 1000 < Date.now()) continue; // token expired; client will re-auth
    let interested = false;
    for (const s of c.subs.values()) {
      if (s.table === table && (s.event === '*' || s.event === op) && matchesFilter(s.filter, subject)) { interested = true; break; }
    }
    if (!interested) continue;

    // Access check
    if (table === 'profiles') {
      if (subject.id !== c.userId) continue;
    } else if (table === 'app_notifications') {
      if (subject.user_id !== c.userId) continue;
    } else {
      if (!businessId) continue;
      try { await refreshAccess(c); } catch { continue; }
      if (!c.businesses.has(businessId)) continue;
    }
    for (const [subId, s] of c.subs) {
      if (s.table === table && (s.event === '*' || s.event === op) && matchesFilter(s.filter, subject)) {
        c.ws.send(JSON.stringify({
          type: 'change',
          sub: subId,
          payload: { schema: 'public', table, eventType: op, new: row ?? {}, old: oldRow, commit_timestamp: new Date().toISOString() },
        }));
      }
    }
  }
}

async function startListener() {
  let client;
  const connect = async () => {
    try {
      client = new pg.Client({ connectionString: config.databaseUrl });
      client.on('notification', (msg) => {
        try { dispatch(JSON.parse(msg.payload)).catch((e) => console.error('[realtime] dispatch', e.message)); }
        catch { /* ignore malformed */ }
      });
      client.on('error', (e) => { console.error('[realtime] listener error', e.message); });
      client.on('end', () => { console.warn('[realtime] listener disconnected, reconnecting'); setTimeout(connect, 2000); });
      await client.connect();
      await client.query('listen gs_changes');
      console.log('[realtime] listening for changes');
    } catch (error) {
      console.error('[realtime] listener connect failed', error.message);
      setTimeout(connect, 5000);
    }
  };
  await connect();
}

export function attachRealtime(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/realtime/ws') { socket.destroy(); return; }
    const origin = req.headers.origin;
    if (origin && !config.allowedOrigins.includes(origin) && origin !== config.publicUrl) { socket.destroy(); return; }
    let claims;
    try { claims = await verifyAccessToken(url.searchParams.get('token') ?? ''); }
    catch { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, claims));
  });

  wss.on('connection', (ws, claims) => {
    const c = { ws, userId: claims.sub, exp: claims.exp, subs: new Map(), businesses: new Set(), loadedAt: 0, alive: true };
    clients.add(c);
    refreshAccess(c, true).catch(() => {});
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', async (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.type === 'subscribe' && typeof msg.id === 'string' && WATCHED.has(msg.table) && c.subs.size < 100) {
        c.subs.set(msg.id, { table: msg.table, event: msg.event ?? '*', filter: typeof msg.filter === 'string' ? msg.filter : '' });
        ws.send(JSON.stringify({ type: 'subscribed', id: msg.id }));
      } else if (msg.type === 'unsubscribe' && typeof msg.id === 'string') {
        c.subs.delete(msg.id);
      } else if (msg.type === 'auth' && typeof msg.token === 'string') {
        try {
          const next = await verifyAccessToken(msg.token);
          if (next.sub !== c.userId) { ws.close(4001, 'user changed'); return; }
          c.exp = next.exp;
          await refreshAccess(c, true);
        } catch { ws.close(4001, 'invalid token'); }
      } else if (msg.type === 'refresh-access') {
        refreshAccess(c, true).catch(() => {});
      }
    });
    ws.on('close', () => clients.delete(c));
    ws.send(JSON.stringify({ type: 'ready' }));
  });

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) { c.ws.terminate(); clients.delete(c); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, 25_000);
  heartbeat.unref();

  startListener();
}

export const realtimeStats = () => ({ connections: clients.size });
