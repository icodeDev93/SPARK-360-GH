import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { config } from './config.js';
import { HttpError } from './http.js';

const secret = new TextEncoder().encode(config.jwtSecret);

export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/**
 * Access token understood by PostgREST: `role` selects the database role and
 * `sub` is what auth.uid() returns, so the existing row-security rules apply.
 */
export async function signAccessToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + config.accessTokenTtl;
  const token = await new SignJWT({
    role: 'authenticated',
    aud: 'authenticated',
    email: user.email,
    user_metadata: user.user_metadata ?? {},
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .setIssuer('geostella')
    .sign(secret);
  return { token, exp };
}

export async function verifyAccessToken(token) {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: 'geostella', algorithms: ['HS256'] });
    if (payload.role !== 'authenticated' || typeof payload.sub !== 'string') throw new Error('bad claims');
    return payload;
  } catch {
    throw new HttpError(401, 'Invalid or expired session.', 'bad_jwt');
  }
}

export function bearer(req) {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

export async function requireUser(req) {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'Missing authorization token.', 'no_authorization');
  const claims = await verifyAccessToken(token);
  return { id: claims.sub, email: claims.email };
}
