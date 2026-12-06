// Support conversations between owners and the GeoStella platform admins.
// Shared by the app (owner side) and the admin console (admin side).
import { api } from '@/lib/api';

export type SupportStatus = 'open' | 'answered' | 'resolved';
export type SupportCategory = 'billing' | 'account' | 'technical' | 'feature' | 'other';

export interface SupportAttachment {
  path: string;
  name: string;
  size: number | null;
  type: string;
}

export interface SupportTicket {
  id: string;
  number: number;
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  business_id: string | null;
  business_name: string | null;
  created_at: string;
  last_message_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
  last_message: { body: string; from_admin: boolean; author_name: string; has_attachment: boolean } | null;
  unread: number;
  // Admin view only.
  owner_id?: string;
  owner_name?: string;
  owner_email?: string | null;
  owner_phone?: string | null;
}

export interface SupportMessage {
  id: number;
  author_name: string;
  from_admin: boolean;
  kind: 'message' | 'event';
  body: string;
  attachment: SupportAttachment | null;
  created_at: string;
  mine: boolean;
}

export interface SupportThread {
  ticket: SupportTicket;
  messages: SupportMessage[];
}

export const SUPPORT_CATEGORIES: { value: SupportCategory; label: string }[] = [
  { value: 'billing', label: 'Billing and subscription' },
  { value: 'technical', label: 'Something not working' },
  { value: 'account', label: 'Account and sign-in' },
  { value: 'feature', label: 'Suggestion' },
  { value: 'other', label: 'Other' },
];

export const categoryLabel = (value: string) => SUPPORT_CATEGORIES.find((c) => c.value === value)?.label ?? 'Other';

/** Labels from each side's point of view. */
export function statusLabel(status: SupportStatus, side: 'owner' | 'admin') {
  if (status === 'resolved') return 'Resolved';
  if (side === 'owner') return status === 'answered' ? 'Replied' : 'Waiting for support';
  return status === 'open' ? 'Needs reply' : 'Replied';
}

export const SUPPORT_MAX_MESSAGE = 4000;

/** Fired by the Support page after it marks a conversation read, so the Support badge catches up. */
export const SUPPORT_READ_EVENT = 'geostella:support-read';

export function attachmentUrl(attachment: SupportAttachment | null) {
  if (!attachment?.path) return null;
  return api.storage.from('support-files').getPublicUrl(attachment.path).data.publicUrl || null;
}

/** Uploads a file into the sender's own support-files folder; returns what to send with the message. */
export async function uploadSupportFile(userId: string, file: File): Promise<SupportAttachment> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (!allowed.includes(file.type)) throw new Error('Attach a JPEG, PNG, WebP or PDF file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Files can be up to 5 MB.');
  const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const base = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file';
  const path = `${userId}/${base}-${crypto.randomUUID()}.${ext}`;
  const { error } = await api.storage.from('support-files').upload(path, file, { contentType: file.type, upsert: false, cacheControl: '3600' });
  if (error) throw new Error(error.message || 'The file could not be uploaded. Please try again.');
  return { path, name: file.name.slice(0, 200), size: file.size, type: file.type };
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await api.rpc<T>(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.');
  return data as T;
}

export const supportApi = {
  myTickets: () => call<SupportTicket[]>('support_my_tickets'),
  unreadCount: () => call<number>('support_unread_count'),
  ticket: (id: string) => call<SupportThread>('support_ticket', { p_id: id }),
  create: (input: { subject: string; category: SupportCategory; body: string; businessId?: string | null; attachment?: SupportAttachment | null }) =>
    call<SupportThread>('support_create_ticket', {
      p_subject: input.subject,
      p_category: input.category,
      p_body: input.body,
      p_business: input.businessId ?? null,
      p_attachment: input.attachment ?? null,
    }),
  reply: (ticketId: string, body: string, attachment?: SupportAttachment | null) =>
    call<SupportThread>('support_reply', { p_ticket: ticketId, p_body: body, p_attachment: attachment ?? null }),
  setResolved: (ticketId: string, resolved: boolean) => call<SupportThread>('support_set_status', { p_ticket: ticketId, p_resolved: resolved }),
};

export const adminSupportApi = {
  tickets: (status: SupportStatus | null = null) =>
    call<{ waiting: number; items: SupportTicket[] }>('admin_support_tickets', { p_status: status }),
  ticket: (id: string) => call<SupportThread>('admin_support_ticket', { p_id: id }),
  reply: (ticketId: string, body: string, attachment?: SupportAttachment | null) =>
    call<SupportThread>('admin_support_reply', { p_ticket: ticketId, p_body: body, p_attachment: attachment ?? null }),
  setResolved: (ticketId: string, resolved: boolean) => call<SupportThread>('admin_support_set_status', { p_ticket: ticketId, p_resolved: resolved }),
};
