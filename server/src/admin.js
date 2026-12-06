// User management (previously the create-user / update-user / add-existing-user /
// resend-invite server functions). Same rules, now in transactions.
import { one, query, transaction } from './db.js';
import { HttpError, readJson, send } from './http.js';
import { requireUser } from './tokens.js';
import { sendInvite } from './auth.js';
import { EMAIL_RE, createUser, findUserById, setPassword, validatePassword } from './users.js';

const initials = (name) =>
  name.trim().split(/\s+/).map((word) => word[0]).slice(0, 2).join('').toUpperCase() || 'US';

const validOverrides = (o) =>
  o && Array.isArray(o.granted) && Array.isArray(o.revoked) && [...o.granted, ...o.revoked].every((v) => typeof v === 'string');

async function activeOwner(req, notOwnerMessage) {
  const { id } = await requireUser(req);
  const actor = await one('select id, role, status, name from public.profiles where id = $1', [id]);
  if (!actor || actor.role !== 'owner' || actor.status !== 'Active') throw new HttpError(403, notOwnerMessage);
  return actor;
}

async function rateLimitActor(actorId, action, max, windowSeconds, businessId = null) {
  try {
    await query('select public.check_rate_limit_for_actor($1, $2, $3, $4, $5)', [actorId, action, max, windowSeconds, businessId]);
  } catch (error) {
    // Only the database's own "rate limit exceeded" message is shown; anything else is a fault.
    if (error.code !== 'P0001') throw error;
    throw new HttpError(429, 'Too many attempts. Please wait a moment and try again.');
  }
}

async function ownedBusinessIds(actorId) {
  const { rows } = await query(
    `select b.id from public.businesses b where b.owner_id = $1 and b.status = 'active'
     union
     select bu.business_id from public.business_users bu join public.businesses b on b.id = bu.business_id
      where bu.user_id = $1 and bu.role = 'owner' and b.status = 'active'`,
    [actorId],
  );
  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------- create-user (invite by default)
async function createUserHandler(req, res) {
  const actor = await activeOwner(req, 'Only an owner can create a user account.');
  await rateLimitActor(actor.id, 'edge:create-user', 10, 600);

  const p = await readJson(req);
  const name = String(p.name ?? '').trim();
  const email = String(p.email ?? '').trim().toLowerCase();
  const password = p.password ? String(p.password) : '';
  const role = p.role;
  const status = p.status === 'Inactive' ? 'Inactive' : 'Active';
  const businessId = typeof p.businessId === 'string' && p.businessId.trim() ? p.businessId.trim() : null;
  const overrides = role === 'owner'
    ? { granted: [], revoked: [] }
    : { granted: p.permissionOverrides?.granted ?? [], revoked: p.permissionOverrides?.revoked ?? [] };
  const inviteMode = !password;

  if (!name || name.length > 100) throw new HttpError(400, 'Name is required.');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'A valid email address is required.');
  if (!inviteMode) validatePassword(password);
  if (!['owner', 'manager', 'cashier'].includes(role)) throw new HttpError(400, 'Invalid user role.');
  if (role !== 'owner' && !businessId) throw new HttpError(400, 'Managers and attendants must be assigned to one business.');
  if (!validOverrides(overrides)) throw new HttpError(400, 'Invalid permissions.');
  if (await one('select 1 from auth.users where lower(email) = $1 and deleted_at is null', [email])) {
    throw new HttpError(400, 'A user with this email address has already been registered');
  }

  const accessible = await ownedBusinessIds(actor.id);
  if (role !== 'owner' && !accessible.includes(businessId)) throw new HttpError(403, 'You do not have access to the selected business.');
  const business = businessId ? await one('select business_name from public.businesses where id = $1', [businessId]) : null;

  const { user, profile } = await transaction(async (client) => {
    // Bootstrap as owner (the profile trigger needs no business), then set the real role below.
    const created = await createUser(client, {
      email, password: inviteMode ? null : password, metadata: { name, role: 'owner' },
      confirmed: !inviteMode, invited: inviteMode,
    });
    const { rows } = await client.query(
      `insert into public.profiles (id, name, email, role, initials, avatar_color, status, permission_overrides,
         primary_business_id, business_access, account_owner_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
       on conflict (id) do update set name = excluded.name, email = excluded.email, role = excluded.role,
         initials = excluded.initials, avatar_color = excluded.avatar_color, status = excluded.status,
         permission_overrides = excluded.permission_overrides, primary_business_id = excluded.primary_business_id,
         business_access = excluded.business_access, account_owner_id = excluded.account_owner_id
       returning *`,
      [created.id, name, email, role, initials(name),
        role === 'manager' ? 'bg-emerald-600' : role === 'cashier' ? 'bg-amber-600' : 'bg-indigo-600',
        status, JSON.stringify(overrides), role === 'owner' ? null : businessId,
        role === 'owner' ? 'all' : 'assigned', role === 'owner' ? null : actor.id],
    );
    const memberships = role === 'owner' ? accessible : [businessId];
    for (const bid of memberships) {
      await client.query(
        'insert into public.business_users (business_id, user_id, role, permission_overrides) values ($1, $2, $3, $4::jsonb)',
        [bid, created.id, role, JSON.stringify(overrides)],
      );
    }
    // business_name / invited_by are shown in the invite email and on the accept page
    await client.query(
      `update auth.users set raw_user_meta_data = $2::jsonb, updated_at = now() where id = $1`,
      [created.id, JSON.stringify({ name, role, business_name: business?.business_name ?? 'GeoStella', invited_by: actor.name ?? null })],
    );
    return { user: { ...created, raw_user_meta_data: { name } }, profile: rows[0] };
  });

  if (inviteMode) {
    try {
      await sendInvite(user, { businessName: business?.business_name, invitedBy: actor.name, origin: req.headers.origin });
    } catch (error) {
      await transaction(async (client) => {
        await client.query('delete from public.business_users where user_id = $1', [user.id]);
        await client.query('delete from public.profiles where id = $1', [user.id]);
        await client.query('delete from auth.users where id = $1', [user.id]);
      });
      console.error('[admin] invite email failed:', error.message);
      throw new HttpError(502, 'The invite email could not be sent. Please check the email address and try again shortly.', 'email_send_failed');
    }
  }
  return send(req, res, 200, { profile, invited: inviteMode });
}

// ---------------------------------------------------------------- update-user
async function updateUserHandler(req, res) {
  const actor = await activeOwner(req, 'Only an active business owner can edit users.');
  const p = await readJson(req);
  if (typeof p.userId !== 'string') throw new HttpError(400, 'User ID is required.');
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  if (!name || name.length > 100) throw new HttpError(400, 'A valid name is required.');
  if (!['owner', 'manager', 'cashier'].includes(p.role)) throw new HttpError(400, 'Invalid user role.');
  if (!['Active', 'Inactive'].includes(p.status)) throw new HttpError(400, 'Invalid user status.');
  if (p.password !== undefined) validatePassword(p.password);

  const target = await one('select * from public.profiles where id = $1', [p.userId]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.id === actor.id) throw new HttpError(403, 'Edit your own account in account settings.');
  if (target.role === 'owner' || p.role === 'owner') throw new HttpError(403, 'Owner accounts cannot be changed here.');
  if (target.account_owner_id !== actor.id) throw new HttpError(403, 'This user belongs to another owner.');

  const ownedIds = new Set(await ownedBusinessIds(actor.id));
  // include inactive businesses the owner owns (matches previous behaviour)
  for (const r of (await query('select id from public.businesses where owner_id = $1', [actor.id])).rows) ownedIds.add(r.id);
  const { rows: links } = await query('select business_id from public.business_users where user_id = $1', [target.id]);
  const linkedIds = links.map((l) => l.business_id);
  if (!(target.primary_business_id && ownedIds.has(target.primary_business_id)) && !linkedIds.some((id) => ownedIds.has(id))) {
    throw new HttpError(403, 'This user does not belong to your business.');
  }
  if (linkedIds.some((id) => !ownedIds.has(id))) throw new HttpError(403, 'This user also belongs to another owner.');

  const businessId = p.businessId;
  if (!businessId || !ownedIds.has(businessId)) throw new HttpError(400, 'Select one of your active businesses.');
  const business = await one('select status from public.businesses where id = $1', [businessId]);
  if (business?.status !== 'active') throw new HttpError(400, 'The assigned business must be active.');
  const overrides = p.permissionOverrides;
  if (!validOverrides(overrides)) throw new HttpError(400, 'Invalid permissions.');

  await rateLimitActor(actor.id, 'edge:update-user', 10, 600);

  const profile = await transaction(async (client) => {
    await client.query(
      `insert into public.business_users (business_id, user_id, role, permission_overrides) values ($1, $2, $3, $4::jsonb)
       on conflict (business_id, user_id) do update set role = excluded.role, permission_overrides = excluded.permission_overrides`,
      [businessId, target.id, p.role, JSON.stringify(overrides)],
    );
    // The membership owns the role; profiles.role only mirrors the primary business.
    const isPrimary = target.primary_business_id === businessId;
    const { rows } = await client.query(
      `update public.profiles set name = $2, role = $3, status = $4, initials = $5, permission_overrides = $6::jsonb,
         primary_business_id = $7, business_access = 'assigned' where id = $1 returning *`,
      [target.id, name, isPrimary ? p.role : target.role, p.status, initials(name),
        JSON.stringify(isPrimary ? overrides : target.permission_overrides), target.primary_business_id ?? businessId],
    );
    if (!rows[0]) throw new HttpError(500, 'The profile update returned no row and was rolled back.');
    if (p.password) await setPassword(client, target.id, p.password);
    return rows[0];
  });
  return send(req, res, 200, { profile });
}

// ---------------------------------------------------------------- add-existing-user
async function addExistingUserHandler(req, res) {
  const actor = await activeOwner(req, 'Only an active owner can add an existing user.');
  const p = await readJson(req);
  const email = String(p.email ?? '').trim().toLowerCase();
  const businessId = String(p.businessId ?? '').trim();
  const role = p.role;
  const overrides = { granted: p.permissionOverrides?.granted ?? [], revoked: p.permissionOverrides?.revoked ?? [] };
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (!businessId) throw new HttpError(400, 'Select a business.');
  if (role !== 'manager' && role !== 'cashier') throw new HttpError(400, 'Select Manager or Attendant.');
  if (!validOverrides(overrides)) throw new HttpError(400, 'Invalid permissions.');

  const business = await one('select owner_id, status from public.businesses where id = $1', [businessId]);
  const ownerLink = await one(`select 1 from public.business_users where business_id = $1 and user_id = $2 and role = 'owner'`, [businessId, actor.id]);
  if (!business || business.status !== 'active' || (business.owner_id !== actor.id && !ownerLink)) {
    throw new HttpError(403, 'Select one of your active businesses.');
  }
  const { rows: targets } = await query('select * from public.profiles where email = $1 limit 2', [email]);
  const target = targets[0];
  if (!target) throw new HttpError(404, 'No user created by you was found with that email.');
  if (targets.length > 1) throw new HttpError(500, 'Multiple profiles use that email.');
  if (target.role === 'owner' || target.account_owner_id !== actor.id) {
    throw new HttpError(403, 'This user belongs to another owner and cannot be added.');
  }
  if (target.status !== 'Active') throw new HttpError(400, 'This user account is inactive.');
  if (await one('select 1 from public.business_users where business_id = $1 and user_id = $2', [businessId, target.id])) {
    throw new HttpError(409, 'This user already belongs to the selected business.');
  }
  await rateLimitActor(actor.id, 'edge:add-existing-user', 20, 600, businessId);
  await query(
    'insert into public.business_users (business_id, user_id, role, permission_overrides) values ($1, $2, $3, $4::jsonb)',
    [businessId, target.id, role, JSON.stringify(overrides)],
  );
  return send(req, res, 200, { profile: target, role, permissionOverrides: overrides });
}

// ---------------------------------------------------------------- resend-invite
async function resendInviteHandler(req, res) {
  const actor = await activeOwner(req, 'Only an active owner can resend invites.');
  const p = await readJson(req);
  const userId = String(p.userId ?? '').trim();
  if (!userId) throw new HttpError(400, 'User ID is required.');
  const target = await one('select id, email, name, account_owner_id, status, primary_business_id from public.profiles where id = $1', [userId]);
  if (!target) throw new HttpError(404, 'User not found.');

  let allowed = target.account_owner_id === actor.id;
  if (!allowed) {
    allowed = Boolean(await one(
      `select 1 from public.business_users bu join public.businesses b on b.id = bu.business_id
        where bu.user_id = $1 and b.owner_id = $2 limit 1`, [target.id, actor.id]));
  }
  if (!allowed) throw new HttpError(403, 'This user belongs to another owner.');
  if (target.status !== 'Active') throw new HttpError(400, 'This user is inactive. Reactivate them before resending the invite.');

  const user = await findUserById(target.id);
  if (!user) throw new HttpError(404, 'Sign-in account not found for this user.');
  if (user.email_confirmed_at) throw new HttpError(409, `${target.name} has already accepted their invite and can sign in.`);

  await rateLimitActor(actor.id, 'edge:resend-invite', 10, 600);
  const business = target.primary_business_id
    ? await one('select business_name from public.businesses where id = $1', [target.primary_business_id]) : null;
  try {
    await sendInvite(user, { businessName: business?.business_name, invitedBy: actor.name, origin: req.headers.origin });
  } catch (error) {
    console.error('[admin] invite email failed:', error.message);
    throw new HttpError(502, 'The invite email could not be sent. Please check the email address and try again shortly.', 'email_send_failed');
  }
  return send(req, res, 200, { sent: true, email: target.email });
}

export const adminRoutes = {
  'POST /api/functions/create-user': createUserHandler,
  'POST /api/functions/update-user': updateUserHandler,
  'POST /api/functions/add-existing-user': addExistingUserHandler,
  'POST /api/functions/resend-invite': resendInviteHandler,
};
