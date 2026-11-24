import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

const defaultOrigins = [
  'https://operations.spark360gh.com',
  'http://localhost:3000', 'http://127.0.0.1:3000',
  'http://localhost:5173', 'http://127.0.0.1:5173',
];
const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? defaultOrigins.join(','))
  .split(',').map((origin) => origin.trim()).filter(Boolean);
const corsHeaders = (request: Request) => ({
  'Access-Control-Allow-Origin': allowedOrigins.includes(request.headers.get('Origin') ?? '') ? request.headers.get('Origin')! : allowedOrigins[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
});

type UserRole = 'owner' | 'manager' | 'cashier';

interface CreateUserRequest {
  name: string;
  email: string;
  // Omit to invite: the person gets an email link and sets their own password.
  password?: string;
  role: UserRole;
  status?: 'Active' | 'Inactive';
  permissionOverrides?: { granted?: string[]; revoked?: string[] };
  businessId?: string | null;
}

const json = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request), 'Content-Type': 'application/json' },
  });

// Where the invite link should land: the owner's own site when it's a normal web
// origin we trust, otherwise the public site (the desktop app's origin can't be
// opened from an email).
const inviteRedirect = (request: Request) => {
  const origin = request.headers.get('Origin') ?? '';
  const usableOrigin = allowedOrigins.includes(origin) && /^https?:\/\//.test(origin) && !origin.includes('tauri.localhost');
  const base = usableOrigin ? origin : (Deno.env.get('SUPABASE_PUBLIC_URL') ?? Deno.env.get('SITE_URL') ?? origin);
  return `${base.replace(/\/+$/, '')}/accept-invite`;
};

const initials = (name: string) =>
  name.trim().split(/\s+/).map((word) => word[0]).slice(0, 2).join('').toUpperCase() || 'US';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) });
  if (request.method !== 'POST') return json(request, { error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return json(request, { error: 'User creation service is not configured.' }, 500);
  }

  const authHeader = request.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(request, { error: 'Missing authorization token.' }, 401);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: 'Invalid user session.' }, 401);

  const { data: actor, error: actorError } = await supabase
    .from('profiles')
    .select('id, role, status, business_access')
    .eq('id', authData.user.id)
    .single();

  if (actorError || !actor) return json(request, { error: 'Current user profile was not found.' }, 403);
  if (actor.status !== 'Active') return json(request, { error: 'Only active users can create users.' }, 403);
  if (actor.role !== 'owner') return json(request, { error: 'Only an owner can create a user account.' }, 403);

  const { error: rateLimitError } = await supabase.rpc('check_rate_limit_for_actor', {
    actor_id: actor.id,
    action_key: 'edge:create-user',
    max_requests: 10,
    window_seconds: 600,
    target_business_id: null,
  });
  if (rateLimitError) {
    return json(request, { error: rateLimitError.message }, 429);
  }

  const payload = await request.json().catch(() => null) as CreateUserRequest | null;
  const name = payload?.name?.trim() ?? '';
  const email = payload?.email?.trim().toLowerCase() ?? '';
  const password = payload?.password ?? '';
  const role = payload?.role;
  const status = payload?.status === 'Inactive' ? 'Inactive' : 'Active';
  const businessId = payload?.businessId?.trim() || null;
  const permissionOverrides = role === 'owner'
    ? { granted: [], revoked: [] }
    : {
        granted: payload?.permissionOverrides?.granted ?? [],
        revoked: payload?.permissionOverrides?.revoked ?? [],
      };

  if (!name) return json(request, { error: 'Name is required.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(request, { error: 'A valid email address is required.' }, 400);
  const inviteMode = !password;
  if (!inviteMode && password.length < 10) return json(request, { error: 'Password must be at least 10 characters.' }, 400);
  if (!['owner', 'manager', 'cashier'].includes(role)) return json(request, { error: 'Invalid user role.' }, 400);
  if (role === 'owner' && actor.role !== 'owner') return json(request, { error: 'Only an owner can create another owner.' }, 403);
  if (role !== 'owner' && !businessId) return json(request, { error: 'Managers and attendants must be assigned to one business.' }, 400);

  const actorIsOwner = true;

  let accessibleBusinessIds: string[] = [];
  if (actorIsOwner) {
    const { data: canonical, error } = await supabase
      .from('businesses')
      .select('id')
      .eq('owner_id', actor.id)
      .eq('status', 'active');
    if (error) return json(request, { error: error.message }, 400);
    const { data: additional, error: additionalError } = await supabase
      .from('business_users')
      .select('business_id, businesses!inner(status)')
      .eq('user_id', actor.id)
      .eq('role', 'owner')
      .eq('businesses.status', 'active');
    if (additionalError) return json(request, { error: additionalError.message }, 400);
    accessibleBusinessIds = [...new Set([
      ...(canonical ?? []).map((business) => business.id),
      ...(additional ?? []).map((membership) => membership.business_id),
    ])];
  } else {
    const { data, error } = await supabase
      .from('business_users')
      .select('business_id')
      .eq('user_id', actor.id);
    if (error) return json(request, { error: error.message }, 400);
    accessibleBusinessIds = (data ?? []).map((business) => business.business_id);
  }

  if (role !== 'owner' && businessId && !accessibleBusinessIds.includes(businessId)) {
    return json(request, { error: 'You do not have access to the selected business.' }, 403);
  }

  // Invite mode: create the account unconfirmed and without a password (no email
  // is sent by this call). The invite email goes out only after the profile and
  // business membership are in place, so nobody receives a dead link.
  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email,
    ...(inviteMode ? {} : { password }),
    email_confirm: !inviteMode,
    // The auth trigger creates a profile before this function can attach the
    // business. Bootstrap it as owner, then immediately replace the profile
    // with the validated business-scoped role below.
    user_metadata: { name, role: 'owner' },
  });

  if (createError || !created.user) {
    return json(request, { error: createError?.message ?? 'Unable to create sign-in account.' }, 400);
  }

  const profileRow = {
    id: created.user.id,
    name,
    email,
    role,
    initials: initials(name),
    avatar_color: role === 'manager' ? 'bg-emerald-600' : role === 'cashier' ? 'bg-amber-600' : 'bg-indigo-600',
    status,
    permission_overrides: permissionOverrides,
    primary_business_id: role === 'owner' ? null : businessId,
    business_access: role === 'owner' ? 'all' : 'assigned',
    account_owner_id: role === 'owner' ? null : actor.id,
  };

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .upsert(profileRow, { onConflict: 'id' })
    .select('*')
    .single();

  if (profileError) {
    await supabase.auth.admin.deleteUser(created.user.id);
    return json(request, { error: profileError.message }, 400);
  }

  const membershipBusinessIds = role === 'owner' ? accessibleBusinessIds : [businessId];

  const membershipRows = membershipBusinessIds
    .filter((id): id is string => Boolean(id))
    .map((id) => ({ business_id: id, user_id: created.user.id, role, permission_overrides: permissionOverrides }));

  if (membershipRows.length) {
    const { error: membershipError } = await supabase.from('business_users').insert(membershipRows);
    if (membershipError) {
      await supabase.from('profiles').delete().eq('id', created.user.id);
      await supabase.auth.admin.deleteUser(created.user.id);
      return json(request, { error: membershipError.message }, 400);
    }
  }

  let businessName: string | null = null;
  if (businessId) {
    const { data: business } = await supabase.from('businesses').select('business_name').eq('id', businessId).maybeSingle();
    businessName = business?.business_name ?? null;
  }
  const { data: inviter } = await supabase.from('profiles').select('name').eq('id', actor.id).maybeSingle();

  const rollback = async () => {
    await supabase.from('business_users').delete().eq('user_id', created.user.id);
    await supabase.from('profiles').delete().eq('id', created.user.id);
    await supabase.auth.admin.deleteUser(created.user.id);
  };

  // business_name / invited_by are used by the branded invite email template.
  const { error: metadataError } = await supabase.auth.admin.updateUserById(created.user.id, {
    user_metadata: { name, role, business_name: businessName ?? 'GeoStella', invited_by: inviter?.name ?? null },
  });
  if (metadataError) {
    await rollback();
    return json(request, { error: metadataError.message }, 400);
  }

  if (inviteMode) {
    const { error: inviteError } = await supabase.auth.admin.inviteUserByEmail(email, { redirectTo: inviteRedirect(request) });
    if (inviteError) {
      await rollback();
      return json(request, { error: `The invite email could not be sent: ${inviteError.message}` }, 502);
    }
  }

  return json(request, { profile, invited: inviteMode });
});
