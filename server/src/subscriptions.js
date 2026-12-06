// Subscription and support emails. The database queues them in billing.email_outbox (launch trial, trial started,
// payment sent, confirmed, declined, trial changed, support request, support reply); this sends
// them. Reminders before and after a trial or paid period ends are worked out here, once per kind
// per period (billing.reminders_sent).
import { config } from './config.js';
import { query } from './db.js';
import { escapeHtml as esc, mailConfigured, sendBrandedEmail } from './mail.js';

const OUTBOX_EVERY_MS = 60 * 1000;
const REMINDERS_EVERY_MS = 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const subscriptionUrl = () => `${config.publicUrl}/subscription`;
const adminPaymentsUrl = () => `${config.adminUrl}#subscriptions`;
const adminSupportUrl = (id) => `${config.adminUrl}#support/${id}`;
const supportUrl = (id) => `${config.publicUrl}/support?ticket=${id}`;
const CATEGORIES = { billing: 'Billing and subscription', account: 'Account and sign-in', technical: 'Something not working', feature: 'Suggestion', other: 'Other' };
const quote = (text) => `<span style="display:block;margin:12px 0;padding:12px 14px;border-left:3px solid #cbd5e1;background:#f8fafc;color:#334155;white-space:pre-wrap;">${esc(text)}</span>`;

const date = (value) =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Accra' }) : '';
const cedis = (value) => `GH₵${Number(value ?? 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const period = (months) => (Number(months) === 12 ? 'annual (12 months)' : 'monthly');
const strong = (value) => `<strong style="color:#1e293b;">${esc(value)}</strong>`;
const NETWORKS = { mtn: 'MTN MoMo', telecel: 'Telecel Cash', airteltigo: 'AirtelTigo Money' };

async function ownerContact(ownerId) {
  const { rows } = await query('select name, email from public.profiles where id = $1', [ownerId]);
  return rows[0] ?? null;
}

async function adminEmails() {
  const { rows } = await query(
    `select u.email from public.platform_admins pa join auth.users u on u.id = pa.user_id
     where pa.is_active and u.email is not null`,
  );
  return rows.map((r) => r.email);
}

/** The email for one outbox row: { to: string[], subject, heading, body, buttonLabel, url, note }. */
async function buildOutboxEmail(row) {
  const p = row.payload ?? {};
  const owner = row.owner_id ? await ownerContact(row.owner_id) : null;
  const hi = owner?.name ? `Hi ${esc(owner.name.split(' ')[0])},` : 'Hello,';

  switch (row.kind) {
    case 'trial_started':
      return {
        to: [owner?.email],
        subject: 'Your GeoStella free trial has started',
        heading: 'Your free trial has started',
        body: `${hi} your first business has been approved, so your ${esc(p.days)}-day free trial is now running until ${strong(date(p.trial_ends_at))}. Choose a plan any time from your Subscription page. Paying early doesn't cost you any trial days: your paid time starts when the trial ends.`,
        buttonLabel: 'View plans',
        url: subscriptionUrl(),
      };
    case 'launch_trial':
      // Sent once to owners who were already using GeoStella when plans were introduced.
      return {
        to: [owner?.email],
        subject: 'GeoStella plans are here, and your free trial has started',
        heading: 'Your free trial has started',
        body: `${hi} GeoStella now offers subscription plans. As a customer who was already with us, you get a free trial until ${strong(date(p.trial_ends_at))}, and everything keeps working exactly as it does today. Choose a plan any time from your Subscription page. Paying early doesn't cost you any trial days: your paid time starts when the trial ends.<br><br>You can also now message the GeoStella team directly from the app. Use the support button at the top of any page.`,
        buttonLabel: 'View plans',
        url: subscriptionUrl(),
        note: 'Thank you for using GeoStella.',
      };
    case 'trial_changed':
      return {
        to: [owner?.email],
        subject: 'Your GeoStella free trial has been updated',
        heading: 'Your free trial has been updated',
        body: `${hi} your free trial now runs until ${strong(date(p.trial_ends_at))}.`,
        buttonLabel: 'Open GeoStella',
        url: subscriptionUrl(),
      };
    case 'payment_submitted': {
      const method = p.method === 'mobile_money' ? `Mobile Money${p.momo_network ? ` (${NETWORKS[p.momo_network] ?? p.momo_network})` : ''}` : 'bank transfer';
      return {
        to: await adminEmails(),
        subject: `Subscription payment to confirm: ${owner?.name ?? 'an owner'}`,
        heading: 'A subscription payment is waiting',
        body: `${strong(owner?.name ?? 'An owner')} (${esc(owner?.email ?? '')}) says they paid ${strong(cedis(p.amount))} for ${esc(p.plan)}, ${period(p.months)}, by ${esc(method)}. Transaction ID: ${strong(p.transaction_id)}. Check it has arrived, then confirm or decline it.`,
        note: p.custom_price ? 'This plan has a custom price: check the amount against what was agreed.' : '',
        buttonLabel: 'Review payment',
        url: adminPaymentsUrl(),
        footer: 'You are receiving this because you are a GeoStella platform admin.',
      };
    }
    case 'payment_confirmed': {
      const later = p.paid_from && new Date(p.paid_from) > new Date(Date.now() + 60_000);
      return {
        to: [owner?.email],
        subject: 'Your GeoStella payment is confirmed',
        heading: 'Payment received, thank you',
        body: `${hi} we've confirmed your payment of ${strong(cedis(p.amount))}. You're subscribed to ${strong(p.plan)}, ${period(p.months)}, paid until ${strong(date(p.paid_until))}.${later ? ` Your paid time starts on ${esc(date(p.paid_from))}, when your current trial or plan ends.` : ''}`,
        buttonLabel: 'Open GeoStella',
        url: subscriptionUrl(),
      };
    }
    case 'payment_declined':
      return {
        to: [owner?.email],
        subject: "We couldn't confirm your GeoStella payment",
        heading: "Your payment wasn't confirmed",
        body: `${hi} we couldn't confirm the payment with transaction ID ${strong(p.transaction_id)}. Reason: ${esc(p.reason)}. You can send the payment details again from your Subscription page.`,
        buttonLabel: 'Go to Subscription',
        url: subscriptionUrl(),
      };
    case 'support_ticket':
      return {
        to: await adminEmails(),
        subject: `Support request #${p.number}: ${p.subject}`,
        heading: 'A new support request',
        body: `${strong(owner?.name ?? 'An owner')} (${esc(owner?.email ?? '')}) opened a conversation: ${strong(p.subject)} (${esc(CATEGORIES[p.category] ?? 'Other')}).${p.message ? quote(p.message) : ''}`,
        buttonLabel: 'Reply',
        url: adminSupportUrl(p.ticket_id),
        footer: 'You are receiving this because you are a GeoStella platform admin.',
      };
    case 'support_reply':
      return {
        to: [owner?.email],
        subject: `Re: ${p.subject} [#${p.number}]`,
        heading: 'GeoStella support replied',
        body: `${hi} ${esc(p.admin ?? 'GeoStella support')} replied to your conversation ${strong(p.subject)}:${quote(p.message ?? '')}`,
        buttonLabel: 'Open the conversation',
        url: supportUrl(p.ticket_id),
      };
    default:
      return null;
  }
}

let outboxRunning = false;

/** Sends queued emails. Each row is claimed first, so two servers never send the same email. */
export async function processOutbox() {
  if (outboxRunning || !mailConfigured()) return;
  outboxRunning = true;
  try {
    const { rows } = await query(
      `update billing.email_outbox o set attempts = o.attempts + 1
       where o.id in (
         select id from billing.email_outbox
         where sent_at is null and attempts < $1
         order by created_at
         limit 20
         for update skip locked)
       returning o.*`,
      [MAX_ATTEMPTS],
    );
    for (const row of rows) {
      try {
        const email = await buildOutboxEmail(row);
        const recipients = (email?.to ?? []).filter(Boolean);
        if (email && recipients.length) {
          for (const to of recipients) {
            await sendBrandedEmail({ ...email, to });
          }
        }
        await query('update billing.email_outbox set sent_at = now(), last_error = null where id = $1', [row.id]);
      } catch (error) {
        console.error(`[subscriptions] email ${row.kind} ${row.id} failed:`, error.message);
        await query('update billing.email_outbox set last_error = $2 where id = $1', [row.id, String(error.message).slice(0, 500)]);
      }
    }
  } catch (error) {
    console.error('[subscriptions] outbox run failed:', error.message);
  } finally {
    outboxRunning = false;
  }
}

const REMINDERS = {
  trial_ending: (s) => ({
    subject: `Your GeoStella free trial ends on ${date(s.ends_at)}`,
    heading: 'Your free trial is ending soon',
    body: `Your free trial ends on ${strong(date(s.ends_at))}. Choose a plan and send your payment to keep selling without a break. You won't lose the days you have left.`,
    buttonLabel: 'Choose a plan',
  }),
  paid_ending: (s) => ({
    subject: `Your GeoStella subscription ends on ${date(s.ends_at)}`,
    heading: 'Your subscription is ending soon',
    body: `Your subscription is paid until ${strong(date(s.ends_at))}. Renew now to keep everything running. The new period starts when the current one ends.`,
    buttonLabel: 'Renew now',
  }),
  ended: (s) => ({
    subject: 'Payment due for GeoStella',
    heading: 'Payment due',
    body: `Your ${s.paid_until ? 'subscription' : 'free trial'} ended on ${strong(date(s.ends_at))}. Your businesses keep working until ${strong(date(s.grace_ends_at))}; after that they become read-only (you can view records, but not sell, make changes, export or print) until a payment is confirmed.`,
    buttonLabel: 'Pay now',
  }),
  read_only: (s) => ({
    subject: 'Your GeoStella businesses are now read-only',
    heading: 'Your businesses are now read-only',
    body: `Your ${s.paid_until ? 'subscription' : 'free trial'} ended on ${strong(date(s.ends_at))} and the grace period is over. Your records are safe, but sales, changes, exports and printing are paused until a payment is confirmed.`,
    buttonLabel: 'Renew now',
  }),
};

let remindersRunning = false;

/** Emails owners whose trial or paid period ends within 3 days, has ended, or has gone read-only. */
export async function sendReminders() {
  if (remindersRunning || !mailConfigured()) return;
  remindersRunning = true;
  try {
    const { rows } = await query(
      `select o.owner_id, p.email, p.name, st.*
       from billing.owner_subscriptions o
       join public.profiles p on p.id = o.owner_id and p.status = 'Active'
       cross join lateral billing.owner_status(o.owner_id) st
       where st.ends_at is not null
         and st.ends_at > now() - interval '30 days'`,
    );
    const now = Date.now();
    for (const s of rows) {
      const ends = new Date(s.ends_at).getTime();
      const queuedAfterTrial = s.state === 'trial' && s.paid_until; // already paid for what comes next
      let kind = null;
      if (s.state === 'trial' && !queuedAfterTrial && ends - now <= 3 * 86_400_000) kind = 'trial_ending';
      else if (s.state === 'subscribed' && ends - now <= 3 * 86_400_000) kind = 'paid_ending';
      else if (s.state === 'due') kind = 'ended';
      else if (s.state === 'read_only' && now - new Date(s.grace_ends_at).getTime() <= 7 * 86_400_000) kind = 'read_only';
      if (!kind || !s.email) continue;

      const already = await query(
        'select 1 from billing.reminders_sent where owner_id = $1 and kind = $2 and period_end = $3',
        [s.owner_id, kind, s.ends_at],
      );
      if (already.rowCount) continue;
      try {
        const content = REMINDERS[kind](s);
        const hi = s.name ? `Hi ${esc(String(s.name).split(' ')[0])}, ` : '';
        await sendBrandedEmail({ to: s.email, ...content, body: hi + content.body, url: subscriptionUrl() });
        await query(
          'insert into billing.reminders_sent (owner_id, kind, period_end) values ($1, $2, $3) on conflict do nothing',
          [s.owner_id, kind, s.ends_at],
        );
      } catch (error) {
        console.error(`[subscriptions] reminder ${kind} for ${s.owner_id} failed:`, error.message);
      }
    }
  } catch (error) {
    console.error('[subscriptions] reminder run failed:', error.message);
  } finally {
    remindersRunning = false;
  }
}

export function startSubscriptionJobs() {
  const outbox = setInterval(processOutbox, OUTBOX_EVERY_MS);
  const reminders = setInterval(sendReminders, REMINDERS_EVERY_MS);
  outbox.unref();
  reminders.unref();
  setTimeout(() => { void processOutbox(); void sendReminders(); }, 10_000).unref();
  return () => { clearInterval(outbox); clearInterval(reminders); };
}

// For tests.
export const _internal = { buildOutboxEmail };
