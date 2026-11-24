import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

// Re-sends the "set your password" invite email to a staff member who hasn't
// accepted yet. Only the owner who created them (or an owner of a business they
// belong to) can do this.

const defaultOrigins = [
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

const json = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(request), 'Content-Type': 'application/json' } });

const inviteRedirect = (request: Request) => {
  const origin = request.headers.get('Origin') ?? '';
  const usableOrigin = allowedOrigins.includes(origin) && /^https?:\/\//.test(origin) && !origin.includes('tauri.localhost');
  const base = usableOrigin ? origin : (Deno.env.get('SUPABASE_PUBLIC_URL') ?? Deno.env.get('SITE_URL') ?? origin);
  return `${base.replace(/\/+$/, '')}/accept-invite`;
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) });
  if (request.method !== 'POST') return json(request, { error: 'Method not allowed.' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json(request, { error: 'Invite service is not configured.' }, 500);

  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(request, { error: 'Missing authorization token.' }, 401);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return json(request, { error: 'Invalid user session.' }, 401);

  const payload = await request.json().catch(() => null) as { userId?: string } | null;
  const userId = payload?.userId?.trim() ?? '';
  if (!userId) return json(request, { error: 'User ID is required.' }, 400);

  const { data: actor } = await admin.from('profiles').select('id, role, status').eq('id', auth.user.id).maybeSingle();
  if (!actor || actor.role !== 'owner' || actor.status !== 'Active') {
    return json(request, { error: 'Only an active owner can resend invites.' }, 403);
  }

  const { data: target } = await admin.from('profiles').select('id, email, name, account_owner_id, status').eq('id', userId).maybeSingle();
  if (!target) return json(request, { error: 'User not found.' }, 404);

  let allowed = target.account_owner_id === actor.id;
  if (!allowed) {
    const { data: actorBusinesses } = await admin.from('businesses').select('id').eq('owner_id', actor.id);
    const ownedIds = (actorBusinesses ?? []).map((business) => business.id);
    if (ownedIds.length) {
      const { data: shared } = await admin.from('business_users').select('business_id').eq('user_id', target.id).in('business_id', ownedIds).limit(1);
      allowed = Boolean(shared?.length);
    }
  }
  if (!allowed) return json(request, { error: 'This user belongs to another owner.' }, 403);
  if (target.status !== 'Active') return json(request, { error: 'This user is inactive. Reactivate them before resending the invite.' }, 400);

  const { data: authUser, error: lookupError } = await admin.auth.admin.getUserById(target.id);
  if (lookupError || !authUser.user) return json(request, { error: 'Sign-in account not found for this user.' }, 404);
  if (authUser.user.email_confirmed_at) {
    return json(request, { error: `${target.name} has already accepted their invite and can sign in.` }, 409);
  }

  const { error: rateLimitError } = await admin.rpc('check_rate_limit_for_actor', {
    actor_id: actor.id,
    action_key: 'edge:resend-invite',
    max_requests: 10,
    window_seconds: 600,
    target_business_id: null,
  });
  if (rateLimitError) return json(request, { error: rateLimitError.message }, 429);

  const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(target.email, { redirectTo: inviteRedirect(request) });
  if (inviteError) return json(request, { error: `The invite email could not be sent: ${inviteError.message}` }, 502);

  return json(request, { sent: true, email: target.email });
});
