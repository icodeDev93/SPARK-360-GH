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
  'Content-Type': 'application/json',
  'Vary': 'Origin',
});
const json = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders(request) });

interface AddExistingUserRequest {
  email: string;
  businessId: string;
  role: 'manager' | 'cashier';
  permissionOverrides?: { granted?: string[]; revoked?: string[] };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) });
  if (request.method !== 'POST') return json(request, { error: 'Method not allowed.' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json(request, { error: 'Existing-user assignment is not configured.' }, 500);

  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(request, { error: 'Missing authorization token.' }, 401);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return json(request, { error: 'Invalid user session.' }, 401);

  const payload = await request.json().catch(() => null) as AddExistingUserRequest | null;
  const email = payload?.email?.trim().toLowerCase() ?? '';
  const businessId = payload?.businessId?.trim() ?? '';
  const role = payload?.role;
  const overrides = {
    granted: payload?.permissionOverrides?.granted ?? [],
    revoked: payload?.permissionOverrides?.revoked ?? [],
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(request, { error: 'Enter a valid email address.' }, 400);
  if (!businessId) return json(request, { error: 'Select a business.' }, 400);
  if (role !== 'manager' && role !== 'cashier') return json(request, { error: 'Select Manager or Attendant.' }, 400);
  if (![...overrides.granted, ...overrides.revoked].every((value) => typeof value === 'string')) {
    return json(request, { error: 'Invalid permissions.' }, 400);
  }

  const { data: actorRows, error: actorError } = await admin.from('profiles')
    .select('id, role, status').eq('id', auth.user.id).limit(2);
  if (actorError) return json(request, { error: actorError.message }, 500);
  const actor = actorRows?.[0];
  if (!actor || actor.role !== 'owner' || actor.status !== 'Active') {
    return json(request, { error: 'Only an active owner can add an existing user.' }, 403);
  }

  const { data: businessRows } = await admin.from('businesses')
    .select('owner_id, status').eq('id', businessId).limit(1);
  const { data: ownerLinks } = await admin.from('business_users')
    .select('business_id').eq('business_id', businessId)
    .eq('user_id', actor.id).eq('role', 'owner').limit(1);
  const business = businessRows?.[0];
  if (!business || business.status !== 'active' || (business.owner_id !== actor.id && !ownerLinks?.length)) {
    return json(request, { error: 'Select one of your active businesses.' }, 403);
  }

  const { data: targetRows, error: targetError } = await admin.from('profiles')
    .select('*').eq('email', email).limit(2);
  if (targetError) return json(request, { error: targetError.message }, 500);
  const target = targetRows?.[0];
  if (!target) return json(request, { error: 'No user created by you was found with that email.' }, 404);
  if ((targetRows?.length ?? 0) > 1) return json(request, { error: 'Multiple profiles use that email.' }, 500);
  if (target.role === 'owner' || target.account_owner_id !== actor.id) {
    return json(request, { error: 'This user belongs to another owner and cannot be added.' }, 403);
  }
  if (target.status !== 'Active') return json(request, { error: 'This user account is inactive.' }, 400);

  const { data: existing } = await admin.from('business_users')
    .select('id').eq('business_id', businessId).eq('user_id', target.id).limit(1);
  if (existing?.length) return json(request, { error: 'This user already belongs to the selected business.' }, 409);

  const { error: rateError } = await admin.rpc('check_rate_limit_for_actor', {
    actor_id: actor.id, action_key: 'edge:add-existing-user', max_requests: 20,
    window_seconds: 600, target_business_id: businessId,
  });
  if (rateError) return json(request, { error: rateError.message }, 429);

  const { error: membershipError } = await admin.from('business_users').insert({
    business_id: businessId,
    user_id: target.id,
    role,
    permission_overrides: overrides,
  });
  if (membershipError) return json(request, { error: membershipError.message }, 400);

  return json(request, { profile: target, role, permissionOverrides: overrides });
});
