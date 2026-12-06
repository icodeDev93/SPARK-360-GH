// Owner subscriptions: types, calls to the database functions in
// supabase/migrations/20261205120000_owner_subscriptions.sql, and the price rule.
import { api } from '@/lib/api';

export type SubscriptionState = 'none' | 'trial' | 'subscribed' | 'due' | 'read_only';
export type PaymentMethod = 'mobile_money' | 'bank_transfer';
export type MomoNetwork = 'mtn' | 'telecel' | 'airteltigo';
export type PaymentStatus = 'pending' | 'confirmed' | 'declined' | 'withdrawn';
export type BillingPeriod = 'monthly' | 'annual';

export interface SubscriptionPlan {
  id: string;
  name: string;
  description: string;
  monthly_price: number | null;
  annual_price: number | null;
  max_businesses: number | null;
  highlights: string[];
  visible: boolean;
  popular: boolean;
  sort_order: number;
  is_trial_plan: boolean;
}

export interface SubscriptionStatus {
  state: SubscriptionState;
  plan_id: string | null;
  plan_name: string | null;
  max_businesses: number | null;
  trial_starts_at: string | null;
  trial_ends_at: string | null;
  paid_from: string | null;
  paid_until: string | null;
  paid_plan_name: string | null;
  next_plan_id: string | null;
  next_plan_name: string | null;
  next_plan_from: string | null;
  ends_at: string | null;
  grace_ends_at: string | null;
  writable: boolean;
  trial_days_override: number | null;
  businesses_used: number;
  pending_payment: boolean;
}

export interface SubscriptionNotice {
  state: SubscriptionState;
  plan_name: string | null;
  max_businesses: number | null;
  trial_ends_at: string | null;
  paid_until: string | null;
  ends_at: string | null;
  grace_ends_at: string | null;
  writable: boolean;
  businesses_used: number;
  pending_payment: boolean;
  business_writable: boolean | null;
  read_only_reason: 'subscription_ended' | 'over_limit' | null;
  is_owner: boolean;
}

export interface SubscriptionPayment {
  id: string;
  owner_id: string;
  owner_name?: string | null;
  owner_email?: string | null;
  plan_id: string;
  plan_name: string;
  months: 1 | 12;
  amount: number;
  expected_amount: number | null;
  currency: string;
  method: PaymentMethod;
  momo_network: MomoNetwork | null;
  payer_name: string;
  payer_phone: string | null;
  transaction_id: string;
  note: string;
  proof_path: string | null;
  status: PaymentStatus;
  decline_reason: string | null;
  recorded_by_admin: boolean;
  submitted_by_name: string | null;
  submitted_at: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  period_start: string | null;
  period_end: string | null;
}

export interface OwnerBusinessSlot {
  id: string;
  name: string;
  status: 'active' | 'pending' | 'inactive' | 'archived';
  plan_priority: number | null;
  writable: boolean;
}

export interface SubscriptionOverview {
  status: SubscriptionStatus;
  settings: { payment_instructions: string; annual_discount_percent: number; grace_days: number };
  plans: SubscriptionPlan[];
  businesses: OwnerBusinessSlot[];
  payments: SubscriptionPayment[];
}

export interface PublicPricing {
  annual_discount_percent: number;
  default_trial_days: number;
  plans: SubscriptionPlan[];
}

export interface SubmitPaymentInput {
  planId: string;
  months: 1 | 12;
  amount: number;
  method: PaymentMethod;
  momoNetwork: MomoNetwork | null;
  payerName: string;
  payerPhone: string;
  transactionId: string;
  note: string;
  proofPath: string | null;
}

// ------------------------------------------------------------------ labels

export const MOMO_NETWORKS: { value: MomoNetwork; label: string }[] = [
  { value: 'mtn', label: 'MTN MoMo' },
  { value: 'telecel', label: 'Telecel Cash' },
  { value: 'airteltigo', label: 'AirtelTigo Money' },
];

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  mobile_money: 'Mobile Money',
  bank_transfer: 'Bank transfer',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, { label: string; cls: string }> = {
  pending: { label: 'Waiting for confirmation', cls: 'bg-amber-50 text-amber-700' },
  confirmed: { label: 'Confirmed', cls: 'bg-emerald-50 text-emerald-700' },
  declined: { label: 'Declined', cls: 'bg-red-50 text-red-700' },
  withdrawn: { label: 'Withdrawn', cls: 'bg-slate-100 text-slate-600' },
};

export const STATE_LABELS: Record<SubscriptionState, { label: string; cls: string }> = {
  none: { label: 'Not started', cls: 'bg-slate-100 text-slate-600' },
  trial: { label: 'Free trial', cls: 'bg-indigo-50 text-indigo-700' },
  subscribed: { label: 'Subscribed', cls: 'bg-emerald-50 text-emerald-700' },
  due: { label: 'Payment due', cls: 'bg-red-50 text-red-700' },
  read_only: { label: 'Read-only', cls: 'bg-red-100 text-red-800' },
};

export const networkLabel = (value: MomoNetwork | null) =>
  MOMO_NETWORKS.find((network) => network.value === value)?.label ?? '';

// ------------------------------------------------------------------ money and dates

const roundCedis = (amount: number) => Math.round(amount * 100) / 100;

/**
 * What a period costs, to the pesewa. Monthly is the monthly price; annual (12 months) is
 * 12 x the monthly price less the annual discount. Must match billing.amount_for in the
 * migration, which refuses any other amount.
 */
export function subscriptionAmount(monthlyPrice: number, months: number, annualDiscountPercent: number): number {
  if (months !== 12) return roundCedis(monthlyPrice * months);
  // Whole numbers (pesewas x hundredths of a percent) so halves round up exactly as Postgres does.
  const scaled = Math.round(monthlyPrice * 100) * 12 * Math.round((100 - annualDiscountPercent) * 100);
  return Math.round(scaled / 10000) / 100;
}

export const periodMonths = (period: BillingPeriod): 1 | 12 => (period === 'annual' ? 12 : 1);

export const formatCedis = (amount: number | null | undefined) =>
  amount == null
    ? ''
    : `GH₵${Number(amount).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const formatPercent = (value: number) => Number(value).toLocaleString('en-GH', { maximumFractionDigits: 2 });

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GH', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export const formatDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GH', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

/** Whole days left until a date, rounded up (0 once it has passed). */
export function daysUntil(iso: string | null | undefined): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const businessLimitLabel = (max: number | null) =>
  max == null ? 'Unlimited businesses' : plural(max, 'business', 'businesses');

export function proofUrl(path: string | null): string | null {
  if (!path) return null;
  return api.storage.from('payment-proofs').getPublicUrl(path).data.publicUrl || null;
}

// ------------------------------------------------------------------ calls

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await api.rpc<T>(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.');
  return data as T;
}

export const subscriptionApi = {
  pricing: () => call<PublicPricing>('subscription_pricing'),
  notice: (businessId: string | null) => call<SubscriptionNotice | null>('subscription_notice', { p_business: businessId }),
  overview: () => call<SubscriptionOverview>('subscription_overview'),
  submitPayment: (input: SubmitPaymentInput) =>
    call<SubscriptionPayment>('subscription_submit_payment', {
      p_plan_id: input.planId,
      p_months: input.months,
      p_amount: input.amount,
      p_method: input.method,
      p_momo_network: input.momoNetwork,
      p_payer_name: input.payerName,
      p_payer_phone: input.payerPhone,
      p_transaction_id: input.transactionId,
      p_note: input.note,
      p_proof_path: input.proofPath,
    }),
  withdrawPayment: (id: string) => call<null>('subscription_withdraw_payment', { p_id: id }),
  setBusinessPriority: (ids: string[]) => call<null>('subscription_set_business_priority', { p_business_ids: ids }),
};
