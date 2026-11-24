-- Lets an owner see which of their staff haven't accepted their email invite yet
-- (account created, password not set). Only returns users the caller created or
-- who belong to a business the caller owns.

create or replace function public.pending_invite_user_ids(user_ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.id
  from auth.users u
  join public.profiles p on p.id = u.id
  where u.id = any(user_ids)
    and u.email_confirmed_at is null
    and u.invited_at is not null
    and (
      p.account_owner_id = auth.uid()
      or exists (
        select 1
        from public.business_users bu
        join public.businesses b on b.id = bu.business_id
        where bu.user_id = u.id
          and b.owner_id = auth.uid()
      )
    );
$$;

revoke all on function public.pending_invite_user_ids(uuid[]) from public, anon;
grant execute on function public.pending_invite_user_ids(uuid[]) to authenticated;
