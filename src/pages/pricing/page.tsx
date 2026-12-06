import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '@/components/feature/AuthShell';
import {
  businessLimitLabel,
  formatCedis,
  formatPercent,
  subscriptionAmount,
  subscriptionApi,
  type BillingPeriod,
  type PublicPricing,
} from '@/lib/subscription';

export default function PricingPage() {
  const [pricing, setPricing] = useState<PublicPricing | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<BillingPeriod>('monthly');

  useEffect(() => {
    subscriptionApi.pricing().then(setPricing).catch(() => setError('Prices could not be loaded right now. Please try again shortly.'));
  }, []);

  const discount = Number(pricing?.annual_discount_percent ?? 0);
  const months = period === 'annual' ? 12 : 1;
  const trialDays = pricing?.default_trial_days ?? 14;

  return (
    <div className="min-h-screen bg-[rgb(var(--page-bg))]">
      <header className="h-16 bg-white/85 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between px-4 sm:px-8">
        <Link to="/login" className="flex items-center gap-2.5">
          <BrandMark className="w-8 h-8" />
          <span className="text-slate-950 font-display text-[16px] font-bold">GeoStella</span>
        </Link>
        <div className="flex items-center gap-2">
          <Link to="/login" className="h-10 inline-flex items-center px-3 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Sign in</Link>
          <Link to="/register" className="h-10 inline-flex items-center px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-sm font-bold text-white">Start free trial</Link>
        </div>
      </header>

      <main className="px-4 py-14 sm:px-8">
        <div className="mx-auto max-w-[1080px]">
          <div className="text-center max-w-2xl mx-auto">
            <h1 className="text-slate-950 font-display text-3xl sm:text-4xl font-bold leading-tight">One plan for all your businesses</h1>
            <p className="text-slate-600 mt-3">
              Every plan includes sales, stock, credit, expenses, reports and your whole team.
              Start with a {trialDays}-day free trial once your first business is approved. No payment needed to start.
            </p>
            <div role="radiogroup" aria-label="Billing period" className="mt-6 inline-flex rounded-lg border border-slate-200 bg-white p-1">
              {(['monthly', 'annual'] as BillingPeriod[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={period === value}
                  onClick={() => setPeriod(value)}
                  className={`h-9 px-4 rounded-md text-sm font-bold ${period === value ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}
                >
                  {value === 'monthly' ? 'Monthly' : `Annual${discount > 0 ? ` · save ${formatPercent(discount)}%` : ''}`}
                </button>
              ))}
            </div>
          </div>

          {error && <p className="mt-10 text-center text-sm text-slate-600">{error}</p>}
          {pricing && pricing.plans.length === 0 && (
            <p className="mt-10 text-center text-sm text-slate-600">Plans are being finalised. Start your free trial today and choose a plan later.</p>
          )}

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {pricing?.plans.map((plan) => {
              const price = plan.monthly_price == null ? null : subscriptionAmount(Number(plan.monthly_price), months, discount);
              return (
                <div key={plan.id} className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-xs ${plan.popular ? 'border-indigo-400 ring-1 ring-indigo-400' : 'border-slate-200'}`}>
                  {plan.popular && <span className="absolute -top-3 left-6 rounded-full bg-indigo-600 px-3 py-1 text-[11px] font-bold text-white">Most popular</span>}
                  <h2 className="text-slate-900 font-bold text-lg">{plan.name}</h2>
                  {plan.description && <p className="text-slate-500 text-sm mt-1 min-h-[40px]">{plan.description}</p>}
                  <p className="mt-4 text-slate-950 font-display font-bold text-3xl">
                    {price == null ? 'Custom' : formatCedis(price)}
                  </p>
                  <p className="text-slate-500 text-xs mt-1">
                    {price == null ? 'Priced with you' : months === 12 ? 'per year' : 'per month'}
                  </p>
                  <ul className="mt-5 space-y-2 text-sm text-slate-700 flex-1">
                    <li className="flex gap-2"><i className="ri-check-line text-indigo-600" aria-hidden="true"></i>{businessLimitLabel(plan.max_businesses)}</li>
                    <li className="flex gap-2"><i className="ri-check-line text-indigo-600" aria-hidden="true"></i>Unlimited staff accounts</li>
                    {plan.highlights.map((line) => (
                      <li key={line} className="flex gap-2"><i className="ri-check-line text-indigo-600" aria-hidden="true"></i>{line}</li>
                    ))}
                  </ul>
                  <Link
                    to="/register"
                    className={`mt-6 h-11 inline-flex items-center justify-center rounded-lg text-sm font-bold ${plan.popular ? 'bg-indigo-600 hover:bg-indigo-700 text-white' : 'border border-slate-200 text-slate-800 hover:bg-slate-50'}`}
                  >
                    {price == null ? 'Start free trial, then talk to us' : 'Start free trial'}
                  </Link>
                </div>
              );
            })}
          </div>

          <p className="mt-10 text-center text-xs text-slate-500">
            Prices in Ghana cedis. Pay by Mobile Money or bank transfer from your Subscription page.
          </p>
        </div>
      </main>
    </div>
  );
}
