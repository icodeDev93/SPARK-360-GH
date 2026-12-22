import http from 'node:http';
import { config } from './config.js';
import { pool } from './db.js';
import { HttpError, corsHeaders, send } from './http.js';
import { authRoutes } from './auth.js';
import { storageRoutes } from './storage.js';
import { adminRoutes } from './admin.js';
import { mapsRoutes } from './maps.js';
import { attachRealtime, realtimeStats } from './realtime.js';
import { verifyMailTransport } from './mail.js';
import { startSubscriptionJobs } from './subscriptions.js';

const exact = new Map();
const prefixes = [];
for (const [key, handler] of Object.entries({ ...authRoutes, ...storageRoutes, ...adminRoutes, ...mapsRoutes })) {
  const [method, path] = key.split(' ');
  if (path.endsWith('/*')) prefixes.push({ method, prefix: path.slice(0, -1), handler });
  else exact.set(`${method} ${path}`, handler);
}

async function health(req, res) {
  // Public endpoint: say whether the database is reachable, never why not.
  const db = await pool.query('select 1').then(() => 'ok', (e) => { console.error('[health] database check failed:', e.message); return 'error'; });
  return send(req, res, db === 'ok' ? 200 : 503, { status: db === 'ok' ? 'ok' : 'degraded', db, ...realtimeStats() });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return await health(req, res);

    let handler = exact.get(`${req.method} ${url.pathname}`);
    if (!handler) handler = prefixes.find((r) => r.method === req.method && url.pathname.startsWith(r.prefix))?.handler;
    if (!handler) throw new HttpError(404, 'Not found.');
    await handler(req, res, url);
  } catch (error) {
    if (res.headersSent) { res.end(); return; }
    // 4xx messages are written for people. 5xx are faults: log them, send a general message,
    // except the few written on purpose for people (they carry a code, e.g. email_send_failed).
    if (error instanceof HttpError && (error.status < 500 || error.code)) {
      return send(req, res, error.status, { error: error.message, message: error.message, code: error.code });
    }
    // A database rule written for people (raise exception ..., code P0001), e.g. "A cashier can
    // work in only one shop". Shown as it is; every other database error stays hidden.
    if (error && error.code === 'P0001' && typeof error.message === 'string' && error.message.length <= 300) {
      return send(req, res, 400, { error: error.message, message: error.message, code: 'rule' });
    }
    if (error instanceof HttpError) {
      console.error(`[api] ${req.method} ${url.pathname} failed:`, error.message);
      return send(req, res, error.status, { error: 'Something went wrong. Please try again.', message: 'Something went wrong. Please try again.' });
    }
    console.error(`[api] ${req.method} ${url.pathname} failed:`, error);
    return send(req, res, 500, { error: 'Something went wrong. Please try again.', message: 'Something went wrong. Please try again.' });
  }
});

attachRealtime(server);

server.listen(config.port, config.host, async () => {
  console.log(`[api] GeoStella API listening on http://${config.host}:${config.port}`);
  try { console.log(`[api] email: ${await verifyMailTransport()}`); }
  catch (error) { console.error('[api] email check failed:', error.message); }
  // Staging holds copies of real owners, so it sets SUBSCRIPTION_EMAILS=off to never email them reminders or queued mail.
  if (process.env.SUBSCRIPTION_EMAILS === 'off') console.log('[api] subscription emails: off');
  else startSubscriptionJobs();
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
