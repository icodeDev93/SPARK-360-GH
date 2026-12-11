import { config } from './config.js';
import { one, query, transaction } from './db.js';
import { HttpError, clientIp, rateLimit, readJson, redirect, send } from './http.js';
import { sendConfirmationEmail, sendInviteEmail, sendPasswordResetEmail } from './mail.js';
import { requireUser, sha256 } from './tokens.js';
import {
  EMAIL_RE, checkPassword, createEmailToken, createSession, createUser, emailTokenProblem,
  findEmailToken, findUserByEmail, findUserById, sessionPayload, setPassword, toPublicUser, validatePassword,
} from './users.js';

/** Only allow redirects back to our own web origins. */
export function safeBase(candidate) {
  try {
    const url = new URL(candidate);
    const origin = url.origin;
    if (!/^https?:$/.test(url.protocol)) return config.publicUrl;
    if (origin === config.publicUrl || config.allowedOrigins.includes(origin)) return origin;
  } catch { /* fall through */ }
  return config.publicUrl;
}

function safeRedirect(candidate, fallbackPath) {
  if (candidate) {
    try {
      const url = new URL(candidate);
      if (safeBase(url.origin) === url.origin) return url.toString();
    } catch { /* ignore */ }
  }
  return `${config.publicUrl}${fallbackPath}`;
}

// ---------------------------------------------------------------- invite helper (also used by user management)
export async function sendInvite(user, { businessName, invitedBy, origin }) {
  const token = await createEmailToken(null, user.id, 'invite', null);
  const url = `${safeBase(origin ?? config.publicUrl)}/accept-invite?token=${encodeURIComponent(token)}`;
  await query('update auth.users set invited_at = now(), confirmation_sent_at = now() where id = $1', [user.id]);
  await sendInviteEmail({ email: user.email, name: user.raw_user_meta_data?.name, businessName, invitedBy, url });
}

// ---------------------------------------------------------------- handlers
async function token(req, res, url) {
  const body = await readJson(req);
  const grant = url.searchParams.get('grant_type') ?? body.grant_type;

  if (grant === 'password') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    rateLimit(`login:ip:${clientIp(req)}`, 30, 300);
    rateLimit(`login:email:${email}`, 10, 300);
    if (!email || !password) throw new HttpError(400, 'Please enter your email and password.', 'validation_failed');
    const user = await findUserByEmail(email);
    if (!user || !(await checkPassword(user, password))) {
      throw new HttpError(400, 'Invalid login credentials', 'invalid_credentials');
    }
    if (!user.email_confirmed_at) throw new HttpError(400, 'Email not confirmed', 'email_not_confirmed');
    if (user.banned_until && new Date(user.banned_until) > new Date()) throw new HttpError(400, 'User is banned', 'user_banned');
    return send(req, res, 200, await createSession(user, req.headers['user-agent']));
  }

  if (grant === 'refresh_token') {
    const refresh = String(body.refresh_token ?? '');
    rateLimit(`refresh:ip:${clientIp(req)}`, 120, 300);
    const row = refresh && await one(
      `update gs.refresh_tokens set last_used_at = now(), expires_at = now() + make_interval(days => $2)
        where token_hash = $1 and revoked_at is null and expires_at > now()
        returning user_id`,
      [sha256(refresh), config.refreshTokenDays],
    );
    if (!row) throw new HttpError(401, 'Your session has expired. Please sign in again.', 'refresh_token_not_found');
    const user = await findUserById(row.user_id);
    if (!user) throw new HttpError(401, 'Your session has expired. Please sign in again.', 'user_not_found');
    return send(req, res, 200, await sessionPayload(user, refresh));
  }

  throw new HttpError(400, 'Unsupported grant type.', 'validation_failed');
}

async function signup(req, res) {
  const body = await readJson(req);
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  rateLimit(`signup:ip:${clientIp(req)}`, 5, 3600);
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address.', 'validation_failed');
  validatePassword(password);
  const metadata = body.data && typeof body.data === 'object' ? body.data : {};

  if (await findUserByEmail(email)) throw new HttpError(422, 'User already registered', 'user_already_exists');

  const redirectTo = safeRedirect(body.redirect_to, '/login');
  const { user, confirmToken } = await transaction(async (client) => {
    const created = await createUser(client, { email, password, metadata, confirmed: config.autoConfirmSignups });
    const t = config.autoConfirmSignups ? null : await createEmailToken(client, created.id, 'confirm', redirectTo);
    return { user: created, confirmToken: t };
  });

  if (confirmToken) {
    // Link back to the site the person signed up on (only our own web origins are allowed).
    const verifyUrl = `${safeBase(req.headers.origin ?? config.publicUrl)}/api/auth/verify?token=${encodeURIComponent(confirmToken)}`;
    try {
      await sendConfirmationEmail({ email, name: metadata.name, url: verifyUrl });
    } catch (error) {
      console.error('[auth] confirmation email failed', error.message);
      await query('delete from auth.users where id = $1', [user.id]);
      throw new HttpError(502, 'We could not send the confirmation email. Please try again shortly.', 'email_send_failed');
    }
  }
  return send(req, res, 200, { user: toPublicUser(user), session: null });
}

async function verify(req, res, url) {
  const raw = url.searchParams.get('token') ?? '';
  const row = await findEmailToken(raw, 'confirm');
  const problem = emailTokenProblem(row);
  if (problem) return redirect(req, res, `${config.publicUrl}/login?confirm_error=${encodeURIComponent(problem)}`);
  await transaction(async (client) => {
    await client.query('update gs.email_tokens set used_at = now() where token_hash = $1', [row.token_hash]);
    await client.query('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = $1', [row.user_id]);
  });
  const target = new URL(safeRedirect(row.redirect_to, '/login'));
  target.searchParams.set('confirmed', '1');
  return redirect(req, res, target.toString());
}

async function logout(req, res) {
  const body = await readJson(req);
  if (body.refresh_token) {
    await query('update gs.refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null', [sha256(String(body.refresh_token))]);
  }
  return send(req, res, 204);
}

async function getUser(req, res) {
  const { id } = await requireUser(req);
  const user = await findUserById(id);
  if (!user) throw new HttpError(404, 'User not found.', 'user_not_found');
  return send(req, res, 200, toPublicUser(user));
}

async function updateUser(req, res) {
  const { id } = await requireUser(req);
  const body = await readJson(req);
  if (body.password !== undefined) {
    validatePassword(body.password);
    await setPassword(null, id, body.password);
  }
  if (body.data && typeof body.data === 'object') {
    await query('update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, \'{}\'::jsonb) || $2::jsonb, updated_at = now() where id = $1', [id, JSON.stringify(body.data)]);
  }
  return send(req, res, 200, toPublicUser(await findUserById(id)));
}

async function inviteInspect(req, res) {
  const body = await readJson(req);
  rateLimit(`invite:ip:${clientIp(req)}`, 30, 300);
  const row = await findEmailToken(String(body.token ?? ''), 'invite');
  const problem = emailTokenProblem(row);
  if (problem) throw new HttpError(400, problem, 'invite_invalid');
  const user = await findUserById(row.user_id);
  if (!user) throw new HttpError(400, 'This link is invalid.', 'invite_invalid');
  return send(req, res, 200, {
    email: user.email,
    name: user.raw_user_meta_data?.name ?? '',
    business_name: user.raw_user_meta_data?.business_name ?? '',
  });
}

async function inviteAccept(req, res) {
  const body = await readJson(req);
  rateLimit(`invite:ip:${clientIp(req)}`, 30, 300);
  validatePassword(body.password);
  const row = await findEmailToken(String(body.token ?? ''), 'invite');
  const problem = emailTokenProblem(row);
  if (problem) throw new HttpError(400, problem, 'invite_invalid');
  await transaction(async (client) => {
    const { rowCount } = await client.query('update gs.email_tokens set used_at = now() where token_hash = $1 and used_at is null', [row.token_hash]);
    if (!rowCount) throw new HttpError(400, 'This link has already been used.', 'invite_invalid');
    await setPassword(client, row.user_id, body.password);
    await client.query('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = $1', [row.user_id]);
  });
  const user = await findUserById(row.user_id);
  return send(req, res, 200, await createSession(user, req.headers['user-agent']));
}

// ---------------------------------------------------------------- password reset
const RESET_TOKEN_HOURS = 1;

/** Sends a reset link. The reply is the same whether or not the email has an account. */
async function recover(req, res) {
  const body = await readJson(req);
  const email = String(body.email ?? '').trim().toLowerCase();
  rateLimit(`recover:ip:${clientIp(req)}`, 10, 900);
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address.', 'validation_failed');
  rateLimit(`recover:email:${email}`, 3, 3600);

  const user = await findUserByEmail(email);
  const banned = user?.banned_until && new Date(user.banned_until) > new Date();
  if (user && !banned) {
    // The link opens the page the request came from (only our own web origins are allowed).
    const target = new URL(safeRedirect(body.redirect_to, '/login'));
    const token = await createEmailToken(null, user.id, 'reset', null, RESET_TOKEN_HOURS);
    target.search = '';
    target.hash = '';
    target.searchParams.set('reset_token', token);
    try {
      await query('update auth.users set recovery_sent_at = now() where id = $1', [user.id]);
      await sendPasswordResetEmail({ email: user.email, name: user.raw_user_meta_data?.name, url: target.toString(), hours: RESET_TOKEN_HOURS });
    } catch (error) {
      console.error('[auth] password reset email failed', error.message);
      throw new HttpError(502, 'We could not send the reset email. Please try again shortly.', 'email_send_failed');
    }
  }
  return send(req, res, 200, { sent: true });
}

async function resetInspect(req, res) {
  const body = await readJson(req);
  rateLimit(`reset:ip:${clientIp(req)}`, 30, 300);
  const row = await findEmailToken(String(body.token ?? ''), 'reset');
  const problem = emailTokenProblem(row);
  if (problem) throw new HttpError(400, problem, 'reset_invalid');
  const user = await findUserById(row.user_id);
  if (!user) throw new HttpError(400, 'This link is invalid.', 'reset_invalid');
  return send(req, res, 200, { email: user.email });
}

async function resetPassword(req, res) {
  const body = await readJson(req);
  rateLimit(`reset:ip:${clientIp(req)}`, 30, 300);
  validatePassword(body.password);
  const row = await findEmailToken(String(body.token ?? ''), 'reset');
  const problem = emailTokenProblem(row);
  if (problem) throw new HttpError(400, problem, 'reset_invalid');
  await transaction(async (client) => {
    const { rowCount } = await client.query('update gs.email_tokens set used_at = now() where token_hash = $1 and used_at is null', [row.token_hash]);
    if (!rowCount) throw new HttpError(400, 'This link has already been used.', 'reset_invalid');
    await setPassword(client, row.user_id, body.password);
    // The link proves the person owns the inbox; sign every device out.
    await client.query('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = $1', [row.user_id]);
    await client.query('update gs.refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null', [row.user_id]);
  });
  return send(req, res, 200, { reset: true });
}

export const authRoutes = {
  'POST /api/auth/recover': recover,
  'POST /api/auth/reset/inspect': resetInspect,
  'POST /api/auth/reset': resetPassword,
  'POST /api/auth/token': token,
  'POST /api/auth/signup': signup,
  'GET /api/auth/verify': verify,
  'POST /api/auth/logout': logout,
  'GET /api/auth/user': getUser,
  'PUT /api/auth/user': updateUser,
  'POST /api/auth/invite/inspect': inviteInspect,
  'POST /api/auth/invite/accept': inviteAccept,
};
