-- Allow one-time password reset links alongside sign-up confirmations and staff invites
alter table gs.email_tokens drop constraint if exists email_tokens_kind_check;
alter table gs.email_tokens add constraint email_tokens_kind_check check (kind in ('confirm', 'invite', 'reset'));
