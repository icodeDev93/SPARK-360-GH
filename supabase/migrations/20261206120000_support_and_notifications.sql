-- In-app notifications and owner support.
--
-- 1. public.app_notifications: one row per person per alert. A new row is announced at once over
--    the live-updates socket (pg_notify 'gs_changes', server/src/realtime.js), so the admin console
--    and the app can chime and pop up. Read only through the functions below.
--    - Platform admins are told when an owner sends a subscription payment, opens a support
--      conversation, or writes in one.
--    - Owners are told when a payment is confirmed or declined, and when an admin replies.
-- 2. support.tickets and support.messages: conversations between an owner and the platform admins.
--    Owners open them from the app's Support page; admins answer from the admin console.
--
-- Needs 20261205120000_owner_subscriptions.sql (billing schema).

-- ------------------------------------------------------------------ notifications

create table public.app_notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (char_length(kind) <= 40),
  title text not null check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 600),
  -- Where opening it goes: an app path (/support?ticket=...) or an admin console page (#support/...).
  link text not null default '' check (char_length(link) <= 300),
  -- The payment or conversation it is about, so dealing with that record clears it for everyone.
  ref text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index app_notifications_user on public.app_notifications (user_id, id desc);
create index app_notifications_unread on public.app_notifications (user_id) where read_at is null;
create index app_notifications_ref on public.app_notifications (ref) where read_at is null and ref is not null;
alter table public.app_notifications enable row level security;
revoke all on public.app_notifications from public, anon, authenticated;

create schema support;
revoke all on schema support from public, anon, authenticated;

-- Tells the live-updates server about a new notification; it sends it to that person's open tabs.
create function support.announce_notification() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_notify('gs_changes', json_build_object(
    't', 'app_notifications', 'op', 'INSERT', 'b', null, 'k', json_build_object('id', new.id))::text);
  return null;
end;
$$;
create trigger app_notifications_announce after insert on public.app_notifications
for each row execute function support.announce_notification();

create function support.notify_user(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_ref text)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.app_notifications (user_id, kind, title, body, link, ref)
  select p_user, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 600), coalesce(p_link, ''), p_ref
  where p_user is not null;
$$;

create function support.notify_admins(p_kind text, p_title text, p_body text, p_link text, p_ref text)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.app_notifications (user_id, kind, title, body, link, ref)
  select pa.user_id, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 600), coalesce(p_link, ''), p_ref
  from public.platform_admins pa
  join auth.users u on u.id = pa.user_id
  where pa.is_active;
$$;

-- Clears every unread notification about a record (a payment decided, for example).
create function support.clear_ref(p_ref text, p_user uuid default null) returns void
language sql security definer set search_path = ''
as $$
  update public.app_notifications set read_at = now()
  where ref = p_ref and read_at is null and (p_user is null or user_id = p_user);
$$;

create function support.money(p_amount numeric) returns text
language sql immutable set search_path = ''
as $$ select 'GH₵' || to_char(coalesce(p_amount, 0), 'FM999,999,999,990.00') $$;

create function support.person_name(p_user uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select nullif(p.name, '') from public.profiles p where p.id = p_user),
    (select u.email from auth.users u where u.id = p_user),
    'Someone');
$$;

-- The caller's notifications, newest first, with the unread count.
create function public.my_notifications(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Please sign in again.' using hint = 'forbidden';
  end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.app_notifications n where n.user_id = v_me and n.read_at is null),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'link', n.link, 'ref', n.ref,
        'created_at', n.created_at, 'read', n.read_at is not null) order by n.id desc)
      from (
        select * from public.app_notifications x
        where x.user_id = v_me
        order by x.id desc
        limit least(greatest(coalesce(p_limit, 30), 1), 100)
      ) n), '[]'::jsonb));
end;
$$;

-- Marks the caller's notifications read: the ones given, or all of them when none are given.
create function public.read_notifications(p_ids bigint[] default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in again.' using hint = 'forbidden';
  end if;
  update public.app_notifications n set read_at = now()
  where n.user_id = auth.uid() and n.read_at is null and (p_ids is null or n.id = any (p_ids));
end;
$$;

-- ------------------------------------------------------------------ payment alerts

create function support.payment_alerts() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_period text := case when new.months = 12 then 'annual' else 'monthly' end;
  v_method text := case
    when new.method = 'mobile_money' then case new.momo_network
      when 'mtn' then 'MTN MoMo' when 'telecel' then 'Telecel Cash' when 'airteltigo' then 'AirtelTigo Money'
      else 'Mobile Money' end
    else 'bank transfer' end;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform support.notify_admins('payment_submitted', 'Payment to confirm: ' || support.person_name(new.owner_id),
      support.person_name(new.owner_id) || ' sent ' || support.money(new.amount) || ' for ' || new.plan_name
        || ' (' || v_period || ') by ' || v_method || '. Transaction ID ' || new.transaction_id || '.',
      '#subscriptions', new.id::text);
  end if;

  if tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' then
    perform support.clear_ref(new.id::text);
  end if;

  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status <> 'confirmed') then
    perform support.notify_user(new.owner_id, 'payment_confirmed', 'Payment confirmed',
      'Your payment of ' || support.money(new.amount) || ' for ' || new.plan_name || ' (' || v_period || ') is confirmed'
        || coalesce('. Paid until ' || to_char(new.period_end at time zone 'Africa/Accra', 'FMDD Mon YYYY'), '') || '.',
      '/subscription', new.id::text);
  elsif tg_op = 'UPDATE' and new.status = 'declined' and old.status <> 'declined' then
    perform support.notify_user(new.owner_id, 'payment_declined', 'Payment not confirmed',
      'We couldn''t confirm transaction ' || new.transaction_id || '. Reason: ' || coalesce(new.decline_reason, '') || '.',
      '/subscription', new.id::text);
  end if;
  return null;
end;
$$;
create trigger payments_alerts after insert or update of status on billing.payments
for each row execute function support.payment_alerts();

-- ------------------------------------------------------------------ support conversations

create table support.tickets (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity unique,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  -- The business it is about, if the owner picked one.
  business_id uuid references public.businesses (id) on delete set null,
  subject text not null check (char_length(btrim(subject)) between 3 and 150),
  category text not null default 'other' check (category in ('billing', 'account', 'technical', 'feature', 'other')),
  -- open: waiting for an admin; answered: waiting for the owner; resolved: done (a new message reopens it).
  status text not null default 'open' check (status in ('open', 'answered', 'resolved')),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by_name text
);
create index tickets_owner on support.tickets (owner_id, last_message_at desc);
create index tickets_status on support.tickets (status, last_message_at desc);

create table support.messages (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references support.tickets (id) on delete cascade,
  author_id uuid,
  author_name text not null,
  from_admin boolean not null,
  -- 'message', or 'event' for a line like "Ama marked this resolved".
  kind text not null default 'message' check (kind in ('message', 'event')),
  body text not null check (char_length(body) between 1 and 4000),
  -- An optional file: { path, name, size, type } in the support-files storage bucket.
  attachment jsonb check (attachment is null or (jsonb_typeof(attachment) = 'object'
    and char_length(attachment ->> 'path') between 3 and 300
    and char_length(coalesce(attachment ->> 'name', '')) <= 200)),
  created_at timestamptz not null default now()
);
create index messages_ticket on support.messages (ticket_id, id);
create index messages_author_recent on support.messages (author_id, created_at desc);

-- How far each person has read each conversation, for unread markers.
create table support.reads (
  ticket_id uuid not null references support.tickets (id) on delete cascade,
  user_id uuid not null,
  last_read_id bigint not null default 0,
  primary key (ticket_id, user_id)
);

create function support.mark_read(p_ticket uuid) returns void
language sql security definer set search_path = ''
as $$
  insert into support.reads (ticket_id, user_id, last_read_id)
  select p_ticket, auth.uid(), coalesce(max(m.id), 0) from support.messages m where m.ticket_id = p_ticket
  on conflict (ticket_id, user_id) do update set last_read_id = excluded.last_read_id;
  update public.app_notifications set read_at = now()
  where user_id = auth.uid() and ref = 'ticket:' || p_ticket::text and read_at is null;
$$;

-- An attachment as sent by the app, checked: it must be in the sender's own folder of support-files.
create function support.clean_attachment(p_file jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_path text := p_file ->> 'path';
begin
  if p_file is null or jsonb_typeof(p_file) <> 'object' or coalesce(v_path, '') = '' then
    return null;
  end if;
  if v_path !~ ('^' || auth.uid()::text || '/[A-Za-z0-9._-]{1,200}$') then
    raise exception 'That file can''t be attached. Please upload it again.' using hint = 'invalid_attachment';
  end if;
  return jsonb_build_object(
    'path', v_path,
    'name', left(coalesce(nullif(btrim(p_file ->> 'name'), ''), 'Attachment'), 200),
    'size', case when (p_file ->> 'size') ~ '^[0-9]{1,9}$' then (p_file ->> 'size')::integer end,
    'type', left(coalesce(p_file ->> 'type', ''), 100));
end;
$$;

-- Support is for account owners; their staff ask the owner.
create function support.require_owner() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.status = 'Active'
  ) then
    raise exception 'Only the account owner can contact GeoStella support. Please ask your business owner.' using hint = 'forbidden';
  end if;
  return auth.uid();
end;
$$;

-- Owners: at most 30 messages an hour, 10 new conversations a day and 5 waiting at once.
create function support.check_limits(p_new_ticket boolean) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select count(*) from support.messages m
      where m.author_id = auth.uid() and m.kind = 'message' and m.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'You''ve sent a lot of messages in the last hour. Please wait a little before sending more.'
      using hint = 'rate_limited';
  end if;
  if p_new_ticket then
    if (select count(*) from support.tickets t
        where t.owner_id = auth.uid() and t.created_at > now() - interval '1 day') >= 10 then
      raise exception 'You''ve opened 10 conversations today. Please add to an existing one instead.'
        using hint = 'rate_limited';
    end if;
    if (select count(*) from support.tickets t where t.owner_id = auth.uid() and t.status <> 'resolved') >= 5 then
      raise exception 'You already have 5 open conversations. Please continue in one of those, or mark one resolved.'
        using hint = 'too_many_open';
    end if;
  end if;
end;
$$;

create function support.message_json(m support.messages) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id, 'author_name', m.author_name, 'from_admin', m.from_admin, 'kind', m.kind,
    'body', m.body, 'attachment', m.attachment, 'created_at', m.created_at,
    'mine', m.author_id is not distinct from auth.uid());
$$;

-- A conversation as listed, for the person asking (unread counts are theirs).
create function support.ticket_json(t support.tickets, p_admin boolean) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'number', t.number, 'subject', t.subject, 'category', t.category, 'status', t.status,
    'business_id', t.business_id,
    'business_name', (select b.business_name from public.businesses b where b.id = t.business_id),
    'created_at', t.created_at, 'last_message_at', t.last_message_at,
    'resolved_at', t.resolved_at, 'resolved_by_name', t.resolved_by_name,
    'last_message', (
      select jsonb_build_object('body', left(m.body, 160), 'from_admin', m.from_admin, 'author_name', m.author_name,
        'has_attachment', m.attachment is not null)
      from support.messages m where m.ticket_id = t.id and m.kind = 'message' order by m.id desc limit 1),
    'unread', (
      select count(*) from support.messages m
      where m.ticket_id = t.id and m.kind = 'message' and m.from_admin <> p_admin
        and m.id > coalesce((select r.last_read_id from support.reads r where r.ticket_id = t.id and r.user_id = auth.uid()), 0)))
  || case when p_admin then jsonb_build_object(
       'owner_id', t.owner_id,
       'owner_name', support.person_name(t.owner_id),
       'owner_email', (select p.email from public.profiles p where p.id = t.owner_id),
       'owner_phone', (select p.phone from public.profiles p where p.id = t.owner_id))
     else '{}'::jsonb end;
$$;

create function support.add_message(p_ticket support.tickets, p_body text, p_file jsonb, p_from_admin boolean)
returns support.messages
language plpgsql security definer set search_path = ''
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_file jsonb := support.clean_attachment(p_file);
  v_msg support.messages;
  v_name text := support.person_name(auth.uid());
  v_preview text;
begin
  if v_body = '' and v_file is not null then
    v_body := 'Sent a file: ' || (v_file ->> 'name');
  end if;
  if v_body = '' then
    raise exception 'Please write a message.' using hint = 'invalid_message';
  end if;
  if char_length(v_body) > 4000 then
    raise exception 'Messages can be up to 4,000 characters.' using hint = 'invalid_message';
  end if;

  insert into support.messages (ticket_id, author_id, author_name, from_admin, body, attachment)
  values (p_ticket.id, auth.uid(), v_name, p_from_admin, v_body, v_file)
  returning * into v_msg;

  update support.tickets set
    last_message_at = v_msg.created_at,
    status = case when p_from_admin then 'answered' else 'open' end,
    resolved_at = null, resolved_by_name = null
  where id = p_ticket.id;
  perform support.mark_read(p_ticket.id);

  v_preview := left(v_body, 180);
  if p_from_admin then
    perform support.notify_user(p_ticket.owner_id, 'support_reply', 'GeoStella support replied: ' || p_ticket.subject,
      v_preview, '/support?ticket=' || p_ticket.id, 'ticket:' || p_ticket.id);
    -- Also by email, in case they aren't in the app.
    perform billing.queue_email('support_reply', p_ticket.owner_id, jsonb_build_object(
      'ticket_id', p_ticket.id, 'number', p_ticket.number, 'subject', p_ticket.subject,
      'admin', v_name, 'message', left(v_body, 1000)));
  else
    perform support.notify_admins('support_message', v_name || ': ' || p_ticket.subject,
      v_preview, '#support/' || p_ticket.id, 'ticket:' || p_ticket.id);
  end if;
  return v_msg;
end;
$$;

create function support.add_event(p_ticket uuid, p_body text, p_from_admin boolean) returns void
language sql security definer set search_path = ''
as $$
  insert into support.messages (ticket_id, author_id, author_name, from_admin, kind, body)
  values (p_ticket, auth.uid(), support.person_name(auth.uid()), p_from_admin, 'event', p_body);
$$;

create function support.owner_ticket(p_id uuid) returns support.tickets
language plpgsql stable security definer set search_path = ''
as $$
declare
  t support.tickets;
begin
  select * into t from support.tickets x where x.id = p_id and x.owner_id = auth.uid();
  if t.id is null then
    raise exception 'That conversation wasn''t found.' using hint = 'not_found';
  end if;
  return t;
end;
$$;

create function support.admin_ticket(p_id uuid) returns support.tickets
language plpgsql stable security definer set search_path = ''
as $$
declare
  t support.tickets;
begin
  perform billing.require_admin();
  select * into t from support.tickets x where x.id = p_id;
  if t.id is null then
    raise exception 'That conversation wasn''t found.' using hint = 'not_found';
  end if;
  return t;
end;
$$;

create function support.thread_json(t support.tickets, p_admin boolean) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'ticket', support.ticket_json(t, p_admin),
    'messages', coalesce((select jsonb_agg(support.message_json(m) order by m.id)
                          from support.messages m where m.ticket_id = t.id), '[]'::jsonb));
$$;

-- ---------------- owner functions

create function public.support_my_tickets() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform support.require_owner();
  return coalesce((select jsonb_agg(support.ticket_json(t, false) order by t.last_message_at desc)
                   from support.tickets t where t.owner_id = auth.uid()), '[]'::jsonb);
end;
$$;

-- Conversations with replies the owner hasn't read yet (for the Support badge).
create function public.support_unread_count() returns integer
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    return 0;
  end if;
  return (
    select count(*)::integer from support.tickets t
    where t.owner_id = auth.uid() and exists (
      select 1 from support.messages m
      where m.ticket_id = t.id and m.from_admin and m.kind = 'message'
        and m.id > coalesce((select r.last_read_id from support.reads r where r.ticket_id = t.id and r.user_id = auth.uid()), 0)));
end;
$$;

-- One conversation with all its messages. Opening it marks it read.
create function public.support_ticket(p_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t support.tickets;
begin
  perform support.require_owner();
  t := support.owner_ticket(p_id);
  perform support.mark_read(t.id);
  return support.thread_json(t, false);
end;
$$;

create function public.support_create_ticket(p_subject text, p_category text, p_body text,
  p_business uuid default null, p_attachment jsonb default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := support.require_owner();
  t support.tickets;
begin
  perform support.check_limits(true);
  if char_length(btrim(coalesce(p_subject, ''))) not between 3 and 150 then
    raise exception 'Please give the conversation a short subject (3 to 150 characters).' using hint = 'invalid_subject';
  end if;
  if coalesce(p_category, 'other') not in ('billing', 'account', 'technical', 'feature', 'other') then
    raise exception 'Please choose what this is about.' using hint = 'invalid_category';
  end if;
  if p_business is not null and not exists (
    select 1 from public.businesses b where b.id = p_business and b.owner_id = v_owner) then
    raise exception 'That business wasn''t found.' using hint = 'not_found';
  end if;
  if btrim(coalesce(p_body, '')) = '' and p_attachment is null then
    raise exception 'Please write a message.' using hint = 'invalid_message';
  end if;

  insert into support.tickets (owner_id, business_id, subject, category)
  values (v_owner, p_business, btrim(p_subject), coalesce(p_category, 'other'))
  returning * into t;
  perform support.add_message(t, p_body, p_attachment, false);
  perform billing.queue_email('support_ticket', v_owner, jsonb_build_object(
    'ticket_id', t.id, 'number', t.number, 'subject', t.subject, 'category', t.category,
    'message', left(btrim(coalesce(p_body, '')), 1000)));

  select * into t from support.tickets x where x.id = t.id;
  return support.thread_json(t, false);
end;
$$;

create function public.support_reply(p_ticket uuid, p_body text, p_attachment jsonb default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t support.tickets;
begin
  perform support.require_owner();
  t := support.owner_ticket(p_ticket);
  perform support.check_limits(false);
  perform support.add_message(t, p_body, p_attachment, false);
  select * into t from support.tickets x where x.id = t.id;
  return support.thread_json(t, false);
end;
$$;

-- The owner marks a conversation resolved, or opens it again.
create function public.support_set_status(p_ticket uuid, p_resolved boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t support.tickets;
begin
  perform support.require_owner();
  t := support.owner_ticket(p_ticket);
  if p_resolved and t.status <> 'resolved' then
    update support.tickets set status = 'resolved', resolved_at = now(), resolved_by_name = support.person_name(auth.uid())
    where id = t.id;
    perform support.add_event(t.id, support.person_name(auth.uid()) || ' marked this resolved.', false);
  elsif not p_resolved and t.status = 'resolved' then
    if (select count(*) from support.tickets x where x.owner_id = auth.uid() and x.status <> 'resolved') >= 5 then
      raise exception 'You already have 5 open conversations. Please mark one resolved first.' using hint = 'too_many_open';
    end if;
    update support.tickets set status = 'open', resolved_at = null, resolved_by_name = null where id = t.id;
    perform support.add_event(t.id, support.person_name(auth.uid()) || ' opened this again.', false);
  end if;
  perform support.mark_read(t.id);
  select * into t from support.tickets x where x.id = t.id;
  return support.thread_json(t, false);
end;
$$;

-- ---------------- admin functions

-- Conversations, newest activity first. p_status: open, answered, resolved, or null for all.
create function public.admin_support_tickets(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform billing.require_admin();
  return jsonb_build_object(
    'waiting', (select count(*) from support.tickets t where t.status = 'open'),
    'items', coalesce((
      select jsonb_agg(support.ticket_json(t, true) order by t.last_message_at desc)
      from (select * from support.tickets x
            where p_status is null or x.status = p_status
            order by x.last_message_at desc limit 300) t), '[]'::jsonb));
end;
$$;

create function public.admin_support_ticket(p_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t support.tickets := support.admin_ticket(p_id);
begin
  perform support.mark_read(t.id);
  return support.thread_json(t, true);
end;
$$;

create function public.admin_support_reply(p_ticket uuid, p_body text, p_attachment jsonb default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t support.tickets := support.admin_ticket(p_ticket);
begin
  perform support.add_message(t, p_body, p_attachment, true);
  select * into t from support.tickets x where x.id = t.id;
  return support.thread_json(t, true);
end;
$$;

create function public.admin_support_set_status(p_ticket uuid, p_resolved boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t support.tickets := support.admin_ticket(p_ticket);
  v_name text := support.person_name(auth.uid());
begin
  if p_resolved and t.status <> 'resolved' then
    update support.tickets set status = 'resolved', resolved_at = now(), resolved_by_name = v_name where id = t.id;
    perform support.add_event(t.id, v_name || ' (GeoStella support) marked this resolved.', true);
    perform support.clear_ref('ticket:' || t.id::text);
  elsif not p_resolved and t.status = 'resolved' then
    update support.tickets set status = 'open', resolved_at = null, resolved_by_name = null where id = t.id;
    perform support.add_event(t.id, v_name || ' (GeoStella support) opened this again.', true);
  end if;
  perform support.mark_read(t.id);
  select * into t from support.tickets x where x.id = t.id;
  return support.thread_json(t, true);
end;
$$;

-- ------------------------------------------------------------------ access

revoke all on all tables in schema support from public, anon, authenticated;
revoke all on all functions in schema support from public, anon, authenticated;
revoke all on function
  public.my_notifications(integer), public.read_notifications(bigint[]),
  public.support_my_tickets(), public.support_unread_count(), public.support_ticket(uuid),
  public.support_create_ticket(text, text, text, uuid, jsonb), public.support_reply(uuid, text, jsonb),
  public.support_set_status(uuid, boolean),
  public.admin_support_tickets(text), public.admin_support_ticket(uuid),
  public.admin_support_reply(uuid, text, jsonb), public.admin_support_set_status(uuid, boolean)
from public, anon;
grant execute on function
  public.my_notifications(integer), public.read_notifications(bigint[]),
  public.support_my_tickets(), public.support_unread_count(), public.support_ticket(uuid),
  public.support_create_ticket(text, text, text, uuid, jsonb), public.support_reply(uuid, text, jsonb),
  public.support_set_status(uuid, boolean),
  public.admin_support_tickets(text), public.admin_support_ticket(uuid),
  public.admin_support_reply(uuid, text, jsonb), public.admin_support_set_status(uuid, boolean)
to authenticated;

-- The API server reads new notifications to forward them, and support tickets for emails.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'gs_admin') then
    grant select on public.app_notifications to gs_admin;
    grant usage on schema support to gs_admin;
    grant select on all tables in schema support to gs_admin;
  end if;
end;
$$;
