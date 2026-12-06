// Platform-admin calls for subscriptions (database functions in
// supabase/migrations/20261205120000_owner_subscriptions.sql). Shared types and formatting come
// from the main app's subscription library.
import { api } from '@/lib/api';
import type { MomoNetwork, PaymentMethod, SubscriptionPayment, SubscriptionPlan, SubscriptionStatus } from '../../../src/lib/subscription';

export * from '../../../src/lib/subscription';

export interface SubscriptionSettings {
  default_trial_days: number;
  grace_days: number;
  annual_discount_percent: number;
  payment_instructions: string;
  trial_plan_id: string;
  updated_at: string;
}

export interface AdminPlan extends SubscriptionPlan {
  subscribers: number;
  used: boolean;
}

export type OwnerSubscriptionRow = SubscriptionStatus & {
  owner_id: string;
  name: string;
  email: string;
  status: string;
  created_at: string;
};

export interface SubscriptionEvent {
  id: string;
  owner_id: string | null;
  owner_name?: string | null;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface OwnerSubscriptionDetail {
  owner: { id: string; name: string; email: string; phone: string | null; status: string };
  status: SubscriptionStatus;
  default_trial_days: number;
  businesses: { id: string; name: string; status: string; plan_priority: number | null; writable: boolean }[];
  payments: SubscriptionPayment[];
  events: SubscriptionEvent[];
}

export type TrialMode = 'length' | 'add_days' | 'end_date';

export interface PlanInput {
  id: string | null;
  name: string;
  description: string;
  monthlyPrice: number | null;
  maxBusinesses: number | null;
  highlights: string[];
  visible: boolean;
  popular: boolean;
  sortOrder: number;
}

export interface RecordPaymentInput {
  ownerId: string;
  planId: string;
  months: 1 | 12;
  amount: number;
  method: PaymentMethod;
  momoNetwork: MomoNetwork | null;
  payerPhone: string;
  transactionId: string;
  note: string;
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await api.rpc<T>(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.');
  return data as T;
}

export const adminSubscriptionApi = {
  settings: () => call<SubscriptionSettings>('admin_subscription_settings'),
  updateSettings: (s: Omit<SubscriptionSettings, 'updated_at'>) =>
    call<null>('admin_update_subscription_settings', {
      p_default_trial_days: s.default_trial_days,
      p_grace_days: s.grace_days,
      p_annual_discount_percent: s.annual_discount_percent,
      p_payment_instructions: s.payment_instructions,
      p_trial_plan_id: s.trial_plan_id,
    }),
  plans: () => call<AdminPlan[]>('admin_subscription_plans'),
  savePlan: (p: PlanInput) =>
    call<SubscriptionPlan>('admin_save_subscription_plan', {
      p_id: p.id,
      p_name: p.name,
      p_description: p.description,
      p_monthly_price: p.monthlyPrice,
      p_max_businesses: p.maxBusinesses,
      p_highlights: p.highlights,
      p_visible: p.visible,
      p_popular: p.popular,
      p_sort_order: p.sortOrder,
    }),
  deletePlan: (id: string) => call<null>('admin_delete_subscription_plan', { p_id: id }),
  payments: (status: 'pending' | 'all') => call<SubscriptionPayment[]>('admin_subscription_payments', { p_status: status }),
  review: (id: string, confirm: boolean, reason?: string) =>
    call<SubscriptionPayment>('admin_review_subscription_payment', { p_id: id, p_confirm: confirm, p_reason: reason ?? null }),
  recordPayment: (r: RecordPaymentInput) =>
    call<SubscriptionPayment>('admin_record_subscription_payment', {
      p_owner: r.ownerId,
      p_plan_id: r.planId,
      p_months: r.months,
      p_amount: r.amount,
      p_method: r.method,
      p_momo_network: r.momoNetwork,
      p_payer_phone: r.payerPhone,
      p_transaction_id: r.transactionId,
      p_note: r.note,
    }),
  owners: () => call<OwnerSubscriptionRow[]>('admin_owner_subscriptions'),
  owner: (ownerId: string) => call<OwnerSubscriptionDetail>('admin_owner_subscription', { p_owner: ownerId }),
  setTrial: (ownerId: string, mode: TrialMode, days: number | null, endDate: string | null, reason: string) =>
    call<SubscriptionStatus>('admin_set_owner_trial', {
      p_owner: ownerId, p_mode: mode, p_days: days, p_end_date: endDate, p_reason: reason,
    }),
  events: (limit = 200) => call<SubscriptionEvent[]>('admin_subscription_events', { p_limit: limit }),
};

const ACTION_LABELS: Record<string, string> = {
  'trial.started': 'Free trial started',
  'trial.changed': 'Free trial changed',
  'payment.submitted': 'Payment sent',
  'payment.withdrawn': 'Payment withdrawn',
  'payment.confirmed': 'Payment confirmed',
  'payment.declined': 'Payment declined',
  'businesses.priority_set': 'Active businesses chosen',
  'settings.updated': 'Subscription settings changed',
  'plan.created': 'Plan created',
  'plan.updated': 'Plan changed',
  'plan.deleted': 'Plan deleted',
};

export const eventLabel = (action: string) => ACTION_LABELS[action] ?? action;

/** A short, readable line for an event's details. */
export function eventSummary(event: SubscriptionEvent): string {
  const d = event.details ?? {};
  const str = (v: unknown) => (v == null ? '' : String(v));
  switch (event.action) {
    case 'trial.started':
      return d.launch ? 'Given at launch to existing owners' : `${str(d.days)} days`;
    case 'trial.changed':
      return [str(d.reason), d.trial_ends_at ? `ends ${new Date(str(d.trial_ends_at)).toLocaleDateString('en-GB')}` : d.days ? `${str(d.days)} days` : '']
        .filter(Boolean).join(' · ');
    case 'payment.submitted':
    case 'payment.confirmed':
      return [str(d.plan), d.months === 12 ? 'annual' : d.months ? 'monthly' : '', d.amount != null ? `GH₵${Number(d.amount).toFixed(2)}` : '', str(d.transaction_id)]
        .filter(Boolean).join(' · ');
    case 'payment.declined':
      return [str(d.transaction_id), str(d.reason)].filter(Boolean).join(' · ');
    case 'settings.updated':
      return Object.keys(d).map((k) => k.replace(/_/g, ' ')).join(', ');
    case 'plan.created':
    case 'plan.deleted':
      return str(d.name);
    case 'plan.updated':
      return str((d.after as Record<string, unknown> | undefined)?.name);
    default:
      return '';
  }
}
