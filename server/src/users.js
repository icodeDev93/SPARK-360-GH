// Accounts live in auth.users (kept from the original setup so existing
// passwords - standard bcrypt hashes - keep working).
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { one, query, transaction } from './db.js';
import { HttpError } from './http.js';
import { randomToken, sha256, signAccessToken } from './tokens.js';

const INSTANCE_ID = '00000000-0000-0000-0000-000000000000';
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const hashPassword = (password) => bcrypt.hash(password, 10);

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 10) {
    throw new HttpError(400, 'Password must be at least 10 characters.', 'weak_password');
  }
  if (password.length > 72) throw new HttpError(400, 'Password must be at most 72 characters.', 'weak_password');
}

export function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    aud: 'authenticated',
    role: 'authenticated',
    email_confirmed_at: row.email_confirmed_at,
    confirmed_at: row.email_confirmed_at,
    invited_at: row.invited_at,
    last_sign_in_at: row.last_sign_in_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    user_metadata: row.raw_user_meta_data ?? {},
    app_metadata: row.raw_app_meta_data ?? {},
  };
}

const USER_COLUMNS = 'id, email, encrypted_password, email_confirmed_at, invited_at, last_sign_in_at, created_at, updated_at, raw_user_meta_data, raw_app_meta_data, banned_until';

export const findUserByEmail = (email) =>
  one(`select ${USER_COLUMNS} from auth.users where lower(email) = lower($1) and deleted_at is null limit 1`, [email]);

export const findUserById = (id) =>
  one(`select ${USER_COLUMNS} from auth.users where id = $1 and deleted_at is null`, [id]);

/**
 * Create an account. `password` may be null (invited users set it later).
 * The existing on_auth_user_created trigger creates the matching profile.
 */
export async function createUser(client, { email, password, metadata, confirmed, invited }) {
  const encrypted = password ? await hashPassword(password) : '';
  const { rows } = await client.query(
    `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
       invited_at, confirmation_sent_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
       is_sso_user, is_anonymous)
     values ($1, extensions.gen_random_uuid(), 'authenticated', 'authenticated', lower($2), $3,
       case when $4 then now() end, case when $5 then now() end, now(),
       '{"provider":"email","providers":["email"]}'::jsonb, $6::jsonb, now(), now(), false, false)
     returning ${USER_COLUMNS}`,
    [INSTANCE_ID, email, encrypted, Boolean(confirmed), Boolean(invited), JSON.stringify(metadata ?? {})],
  );
  return rows[0];
}

export async function setPassword(clientOrNull, userId, password) {
  const encrypted = await hashPassword(password);
  const runner = clientOrNull ?? { query };
  await runner.query('update auth.users set encrypted_password = $2, updated_at = now() where id = $1', [userId, encrypted]);
}

export async function checkPassword(user, password) {
  if (!user?.encrypted_password) return false;
  return bcrypt.compare(password, user.encrypted_password);
}

/** Issue an access token + refresh token pair (the "session" the app stores). */
export async function createSession(user, userAgent) {
  const refresh = randomToken();
  await query(
    `insert into gs.refresh_tokens (user_id, token_hash, user_agent, expires_at)
     values ($1, $2, $3, now() + make_interval(days => $4))`,
    [user.id, sha256(refresh), (userAgent ?? '').slice(0, 300), config.refreshTokenDays],
  );
  await query('update auth.users set last_sign_in_at = now() where id = $1', [user.id]);
  return sessionPayload(user, refresh);
}

export async function sessionPayload(user, refreshToken) {
  const publicUser = toPublicUser(user);
  const { token, exp } = await signAccessToken(publicUser);
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: config.accessTokenTtl,
    expires_at: exp,
    refresh_token: refreshToken,
    user: publicUser,
  };
}

/** One-time email link token (confirm sign-up or accept invite). Returns the raw token. */
export async function createEmailToken(client, userId, kind, redirectTo, hours = config.emailTokenHours) {
  const token = randomToken();
  const runner = client ?? { query };
  // Only the newest link of each kind works.
  await runner.query('update gs.email_tokens set used_at = now() where user_id = $1 and kind = $2 and used_at is null', [userId, kind]);
  await runner.query(
    `insert into gs.email_tokens (token_hash, user_id, kind, redirect_to, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(hours => $5))`,
    [sha256(token), userId, kind, redirectTo ?? null, hours],
  );
  return token;
}

export async function findEmailToken(token, kind) {
  if (typeof token !== 'string' || token.length < 20) return null;
  return one(
    `select t.token_hash, t.user_id, t.redirect_to, t.expires_at, t.used_at
       from gs.email_tokens t where t.token_hash = $1 and t.kind = $2`,
    [sha256(token), kind],
  );
}

export function emailTokenProblem(row) {
  if (!row) return 'This link is invalid.';
  if (row.used_at) return 'This link has already been used.';
  if (new Date(row.expires_at) < new Date()) return 'This link has expired.';
  return null;
}

export { transaction };
