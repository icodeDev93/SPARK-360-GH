// User management (previously the create-user / update-user / add-existing-user /
// resend-invite server functions). Same rules, now in transactions.
import { rm } from 'node:fs/promises';
import { one, query, transaction } from './db.js';
import { uploadPath } from './storage.js';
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

// A custom role named in a request: it must belong to the business and sit on the chosen level.
// Returns { keep: true } when the request doesn't mention one (older screens), so it is left as it is.
async function customRoleFor(p, businessId, role) {
  if (p.customRoleId === undefined) return { keep: true, id: null };
  const id = typeof p.customRoleId === 'string' && p.customRoleId.trim() ? p.customRoleId.trim() : null;
  if (!id || role === 'owner') return { keep: false, id: null };
  const r = await one('select business_id, base_role, name from public.business_custom_roles where id = $1', [id]);
  if (!r || r.business_id !== businessId) throw new HttpError(400, 'That role is no longer available. Pick another role.');
  if (r.base_role !== role) {
    throw new HttpError(400, `The ${r.name} role is for ${r.base_role === 'manager' ? 'managers' : 'attendants'}. Pick another role.`);
  }
  return { keep: false, id };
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
  const customRole = role === 'owner' ? { id: null } : await customRoleFor(p, businessId, role);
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
        'insert into public.business_users (business_id, user_id, role, permission_overrides, custom_role_id) values ($1, $2, $3, $4::jsonb, $5)',
        [bid, created.id, role, JSON.stringify(overrides), role === 'owner' ? null : customRole.id],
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
// Changes a person's name, status, permissions and role in one business. Role changes:
//   manager <-> attendant  in the business being edited (they can also be moved to another business)
//   staff   -> owner       co-owner of all the main owner's active businesses, as when adding an owner
//   owner   -> staff       a co-owner goes back to staff, assigned to one business
async function updateUserHandler(req, res) {
  const actor = await activeOwner(req, 'Only an active business owner can edit users.');
  const p = await readJson(req);
  if (typeof p.userId !== 'string') throw new HttpError(400, 'User ID is required.');
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  if (!name || name.length > 100) throw new HttpError(400, 'A valid name is required.');
  const role = p.role;
  if (!['owner', 'manager', 'cashier'].includes(role)) throw new HttpError(400, 'Invalid user role.');
  if (!['Active', 'Inactive'].includes(p.status)) throw new HttpError(400, 'Invalid user status.');
  if (p.password !== undefined) validatePassword(p.password);
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const targetBusinessId = str(p.businessId);
  const fromBusinessId = str(p.fromBusinessId);

  const target = await one('select * from public.profiles where id = $1', [p.userId]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.id === actor.id) throw new HttpError(403, 'Edit your own account in account settings.');

  // The business the edit is made from decides whose team this is.
  const contextId = fromBusinessId ?? targetBusinessId ?? target.primary_business_id;
  const context = contextId ? await one('select id, owner_id from public.businesses where id = $1', [contextId]) : null;
  if (!context) throw new HttpError(400, 'Select one of your active businesses.');
  const actorOwnsContext = context.owner_id === actor.id || Boolean(await one(
    `select 1 from public.business_users where business_id = $1 and user_id = $2 and role = 'owner'`, [context.id, actor.id]));
  if (!actorOwnsContext) throw new HttpError(403, 'You do not have access to this business.');
  const mainOwner = context.owner_id;
  const isMainOwner = actor.id === mainOwner;

  const { rows: links } = await query(
    `select bu.business_id, bu.role, b.owner_id from public.business_users bu
       join public.businesses b on b.id = bu.business_id where bu.user_id = $1`, [target.id]);
  if (links.some((l) => l.owner_id !== mainOwner)) {
    throw new HttpError(403, `${target.name} also works for another business owner, so their role can't be changed here.`);
  }

  if (target.role === 'owner') {
    if (await one('select 1 from public.businesses where owner_id = $1 limit 1', [target.id])) {
      throw new HttpError(403, `${target.name} runs their own business on GeoStella, so their role can't be changed here.`);
    }
    if (!links.some((l) => l.role === 'owner')) throw new HttpError(403, 'This user does not belong to your business.');
    if (!isMainOwner) throw new HttpError(403, "Only the business's main owner can change another owner.");
  } else {
    if (target.account_owner_id !== mainOwner && target.account_owner_id !== actor.id) {
      throw new HttpError(403, 'This user belongs to another owner.');
    }
    const primaryOwner = target.primary_business_id
      ? (await one('select owner_id from public.businesses where id = $1', [target.primary_business_id]))?.owner_id
      : null;
    if (!links.length && primaryOwner !== mainOwner) throw new HttpError(403, 'This user does not belong to your business.');
  }
  if (role === 'owner' && target.role !== 'owner' && !isMainOwner) {
    throw new HttpError(403, "Only the business's main owner can make someone an owner.");
  }

  const overrides = role === 'owner' ? { granted: [], revoked: [] } : p.permissionOverrides;
  if (!validOverrides(overrides)) throw new HttpError(400, 'Invalid permissions.');

  const { rows: ownerBusinesses } = await query(
    `select id from public.businesses where owner_id = $1 and status = 'active'`, [mainOwner]);
  const activeIds = new Set(ownerBusinesses.map((b) => b.id));
  if (role !== 'owner' && (!targetBusinessId || !activeIds.has(targetBusinessId))) {
    throw new HttpError(400, 'Select one of your active businesses.');
  }
  const customRole = role === 'owner' ? { keep: false, id: null } : await customRoleFor(p, targetBusinessId, role);
  // Keep the current custom role only when the screen didn't say and the person stays in this business.
  const membershipUpsert =
    `insert into public.business_users (business_id, user_id, role, permission_overrides, custom_role_id)
     values ($1, $2, $3, $4::jsonb, $5)
     on conflict (business_id, user_id) do update set role = excluded.role, permission_overrides = excluded.permission_overrides,
       custom_role_id = case when $6::boolean then public.business_users.custom_role_id else excluded.custom_role_id end`;
  const membershipArgs = [targetBusinessId, target.id, role, JSON.stringify(overrides), customRole.id, customRole.keep];

  await rateLimitActor(actor.id, 'edge:update-user', 60, 600);

  const color = role === 'manager' ? 'bg-emerald-600' : role === 'cashier' ? 'bg-amber-600' : 'bg-indigo-600';
  const profile = await transaction(async (client) => {
    let row;
    if (role === 'owner') {
      // Existing links first, so the one-shop rule for attendants never sees a half-changed person.
      await client.query(
        `update public.business_users set role = 'owner', permission_overrides = '{"granted":[],"revoked":[]}'::jsonb, custom_role_id = null where user_id = $1`,
        [target.id]);
      for (const { id } of ownerBusinesses) {
        await client.query(
          `insert into public.business_users (business_id, user_id, role, permission_overrides)
           values ($1, $2, 'owner', '{"granted":[],"revoked":[]}'::jsonb) on conflict (business_id, user_id) do nothing`,
          [id, target.id]);
      }
      ({ rows: [row] } = await client.query(
        `update public.profiles set name = $2, role = 'owner', status = $3, initials = $4,
           permission_overrides = '{"granted":[],"revoked":[]}'::jsonb, primary_business_id = null,
           account_owner_id = null, avatar_color = $5 where id = $1 returning *`,
        [target.id, name, p.status, initials(name), color]));
    } else if (target.role === 'owner') {
      // A co-owner goes back to staff: tied to the main owner and to one business.
      ({ rows: [row] } = await client.query(
        `update public.profiles set name = $2, role = $3, status = $4, initials = $5, permission_overrides = $6::jsonb,
           primary_business_id = $7, account_owner_id = $8, business_access = 'assigned', avatar_color = $9
         where id = $1 returning *`,
        [target.id, name, role, p.status, initials(name), JSON.stringify(overrides), targetBusinessId, mainOwner, color]));
      await client.query('delete from public.business_users where user_id = $1 and business_id <> $2', [target.id, targetBusinessId]);
      await client.query(membershipUpsert, membershipArgs);
    } else {
      // Moving to another business: leave the one being edited first.
      const moving = Boolean(fromBusinessId && fromBusinessId !== targetBusinessId && links.some((l) => l.business_id === fromBusinessId));
      if (moving) await client.query('delete from public.business_users where user_id = $1 and business_id = $2', [target.id, fromBusinessId]);
      await client.query(membershipUpsert, membershipArgs);
      // The membership owns the role; profiles.role only mirrors the primary business.
      const primary = !target.primary_business_id || (moving && target.primary_business_id === fromBusinessId)
        ? targetBusinessId : target.primary_business_id;
      const isPrimary = primary === targetBusinessId;
      ({ rows: [row] } = await client.query(
        `update public.profiles set name = $2, role = $3, status = $4, initials = $5, permission_overrides = $6::jsonb,
           primary_business_id = $7, business_access = 'assigned', avatar_color = $8 where id = $1 returning *`,
        [target.id, name, isPrimary ? role : target.role, p.status, initials(name),
          JSON.stringify(isPrimary ? overrides : target.permission_overrides), primary,
          isPrimary ? color : target.avatar_color]));
    }
    if (!row) throw new HttpError(500, 'The profile update returned no row and was rolled back.');
    if (p.password) await setPassword(client, target.id, p.password);
    return row;
  });
  return send(req, res, 200, { profile, role });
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
  const customRole = await customRoleFor(p, businessId, role);
  await rateLimitActor(actor.id, 'edge:add-existing-user', 20, 600, businessId);
  await query(
    'insert into public.business_users (business_id, user_id, role, permission_overrides, custom_role_id) values ($1, $2, $3, $4::jsonb, $5)',
    [businessId, target.id, role, JSON.stringify(overrides), customRole.id],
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

// ---------------------------------------------------------------- remove-user
// scope 'business': take away access to one business (they keep their other businesses).
// scope 'account': delete the staff login completely, which frees the email. Sales, receipts and
// activity entries keep the person's name, so history and reports are unchanged.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function removeUserHandler(req, res) {
  const actor = await activeOwner(req, 'Only an active business owner can remove users.');
  const p = await readJson(req);
  const userId = String(p.userId ?? '').trim();
  const businessId = String(p.businessId ?? '').trim();
  const scope = p.scope === 'account' ? 'account' : 'business';
  if (!UUID_RE.test(userId) || !UUID_RE.test(businessId)) throw new HttpError(400, 'Choose the user and the business.');

  const target = await one('select id, name, role, account_owner_id, primary_business_id from public.profiles where id = $1', [userId]);
  if (!target) throw new HttpError(404, 'This user no longer exists. Refresh the page.');
  if (target.id === actor.id) throw new HttpError(403, "You can't remove your own account.");
  if (target.role === 'owner') throw new HttpError(403, 'Owner accounts cannot be removed here.');

  // Every business this owner owns, whatever its status, so staff of archived businesses can be removed too.
  const ownedIds = new Set(await ownedBusinessIds(actor.id));
  for (const r of (await query('select id from public.businesses where owner_id = $1', [actor.id])).rows) ownedIds.add(r.id);
  if (!ownedIds.has(businessId)) throw new HttpError(403, 'Select one of your businesses.');

  const { rows: links } = await query('select business_id from public.business_users where user_id = $1', [target.id]);
  const linkedIds = links.map((l) => l.business_id);
  if (!linkedIds.includes(businessId)) throw new HttpError(404, `${target.name} is not part of this business any more. Refresh the page.`);
  const others = linkedIds.filter((id) => id !== businessId);

  await rateLimitActor(actor.id, 'edge:remove-user', 20, 600);

  if (scope === 'business') {
    if (!others.length) {
      throw new HttpError(409, `This is ${target.name}'s only business. Remove them completely instead.`, 'only_business');
    }
    await transaction(async (client) => {
      // Move their main business first: managers and attendants must always have one.
      if (target.primary_business_id === businessId) {
        await client.query('update public.profiles set primary_business_id = $2 where id = $1', [target.id, others[0]]);
      }
      await client.query('delete from public.business_users where business_id = $1 and user_id = $2', [businessId, target.id]);
    });
    return send(req, res, 200, { removed: 'business' });
  }

  if (target.account_owner_id !== actor.id) {
    throw new HttpError(403, `${target.name} was added by another owner, so only that owner can delete the login. You can still remove them from this business.`);
  }
  if (others.some((id) => !ownedIds.has(id))) {
    throw new HttpError(403, `${target.name} also works for another owner. You can remove them from this business only.`);
  }

  await transaction(async (client) => {
    // Their profile picture records; the files themselves are removed from disk below.
    await client.query("select set_config('storage.allow_delete_query', 'true', true)");
    await client.query("delete from storage.objects where bucket_id = 'profile-images' and name like $1 || '/%'", [target.id]);
    // Deleting the login removes the profile, memberships, sessions and email links with it.
    await client.query('delete from auth.users where id = $1', [target.id]);
  });
  await rm(uploadPath('profile-images', target.id), { recursive: true, force: true })
    .catch((error) => console.error('[admin] profile picture cleanup failed:', error.message));
  return send(req, res, 200, { removed: 'account' });
}

export const adminRoutes = {
  'POST /api/functions/create-user': createUserHandler,
  'POST /api/functions/update-user': updateUserHandler,
  'POST /api/functions/add-existing-user': addExistingUserHandler,
  'POST /api/functions/resend-invite': resendInviteHandler,
  'POST /api/functions/remove-user': removeUserHandler,
};
