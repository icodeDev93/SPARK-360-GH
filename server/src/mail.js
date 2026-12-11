import nodemailer from 'nodemailer';
import { config } from './config.js';

const transport = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
    })
  : null;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout({ title, heading, body, buttonLabel, url, note, footer }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f5f6f9;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#1e293b;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6f9;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e5eb;border-radius:16px;overflow:hidden;">
<tr><td style="background:#2656de;padding:18px 28px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding-right:10px;vertical-align:middle;"><img src="${config.publicUrl}/brand/geostella-email-mark.png" width="40" height="40" alt="" style="display:block;border:0;"></td><td style="vertical-align:middle;"><span style="color:#ffffff;font-size:18px;font-weight:700;">GeoStella</span><span style="color:#c1d4fe;font-size:13px;"> &nbsp;Business Management System</span></td></tr></table></td></tr>
<tr><td style="padding:32px 28px 8px;">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#111827;">${heading}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#485468;">${body}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="background:#2656de;border-radius:10px;">
<a href="${esc(url)}" style="display:inline-block;padding:13px 24px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${esc(buttonLabel)}</a></td></tr></table>
${note ? `<p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#646f85;">${note}</p>` : ''}
<p style="margin:0 0 24px;font-size:13px;line-height:1.6;color:#646f85;">Button not working? Paste this into your browser:<br><a href="${esc(url)}" style="color:#2656de;word-break:break-all;">${esc(url)}</a></p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #eef0f4;font-size:12px;line-height:1.6;color:#96a0b2;">${footer}<br>GeoStella Business Management System &middot; Powered by MovidaTech</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendMail(to, subject, html) {
  if (!transport || !config.smtp.from) throw new Error('Email is not configured on the server.');
  await transport.sendMail({
    from: { name: config.smtp.fromName, address: config.smtp.from },
    to,
    subject,
    html,
  });
}

export async function sendConfirmationEmail({ email, name, url }) {
  const html = layout({
    title: 'Confirm your GeoStella account',
    heading: name ? `Welcome, ${esc(name)}` : 'Welcome to GeoStella',
    body: `Thanks for creating your GeoStella owner account. Confirm your email address (<strong style="color:#1e293b;">${esc(email)}</strong>) to activate it, then sign in to set up your business.`,
    buttonLabel: 'Confirm my email',
    url,
    note: `This link works once and expires in ${config.emailTokenHours} hours.`,
    footer: "Didn't sign up? You can ignore this email; the account won't be activated.",
  });
  await sendMail(email, 'Confirm your GeoStella account', html);
}

export async function sendInviteEmail({ email, name, businessName, invitedBy, url }) {
  const business = businessName && businessName !== 'GeoStella' ? businessName : 'GeoStella';
  const html = layout({
    title: "You've been invited to GeoStella",
    heading: `${name ? `Hi ${esc(name)}, you've` : "You've"} been invited to ${esc(business)}`,
    body: `${invitedBy ? `${esc(invitedBy)} has added you` : "You've been added"} to the team on GeoStella. Set your password to finish creating your account. You'll sign in with <strong style="color:#1e293b;">${esc(email)}</strong>.`,
    buttonLabel: 'Set your password',
    url,
    note: `This link works once and expires in ${config.emailTokenHours} hours. If it has expired, ask your business owner to resend the invite.`,
    footer: "Didn't expect this? You can ignore this email; no account will be activated.",
  });
  await sendMail(email, "You've been invited to GeoStella", html);
}

export const mailConfigured = () => Boolean(transport && config.smtp.from);

/** A branded email. heading, body and note are HTML: escape anything that came from a user. */
export async function sendPasswordResetEmail({ email, name, url, hours }) {
  const html = layout({
    title: 'Reset your GeoStella password',
    heading: `${name ? `Hi ${esc(name)}, reset` : 'Reset'} your password`,
    body: `We received a request to reset the password for <strong style="color:#1e293b;">${esc(email)}</strong>. Choose a new password using the button below.`,
    buttonLabel: 'Choose a new password',
    url,
    note: `This link works once and expires in ${hours === 1 ? '1 hour' : `${hours} hours`}. Resetting your password signs you out on all your devices.`,
    footer: "Didn't ask for this? You can ignore this email; your password stays the same.",
  });
  await sendMail(email, 'Reset your GeoStella password', html);
}

export async function sendBrandedEmail({ to, subject, heading, body, buttonLabel, url, note, footer }) {
  const html = layout({ title: subject, heading, body, buttonLabel, url, note, footer: footer ?? 'You are receiving this because you have a GeoStella account.' });
  await sendMail(to, subject, html);
}

export { esc as escapeHtml };

export async function verifyMailTransport() {
  if (!transport) return 'not configured';
  await transport.verify();
  return 'ok';
}
