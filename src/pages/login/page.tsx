import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import PasswordInput from '@/components/ui/PasswordInput';
import { sanitizeEmail } from '@/lib/sanitize';
import AuthShell from '@/components/feature/AuthShell';
import { authButton, authInput, authLabel } from '@/lib/authStyles';

export default function LoginPage() {
  const { login, authLoading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const navState = location.state as { registeredEmail?: string; passwordSetEmail?: string } | null;
  // Returning from the email confirmation link (?confirmed=1 or ?confirm_error=...)
  const query = new URLSearchParams(location.search);
  const justConfirmed = query.get('confirmed') === '1';
  const confirmError = query.get('confirm_error') ?? '';
  const registeredEmail = navState?.registeredEmail ?? '';
  const passwordSetEmail = navState?.passwordSetEmail ?? '';
  const [email, setEmail] = useState(registeredEmail || passwordSetEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState(() => {
    const reason = (location.state as { reason?: string } | null)?.reason;
    return reason === 'business-deactivated'
      ? 'You were signed out because this business is no longer active. Contact your business owner for access.'
      : '';
  });

  const handleSubmit = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    setError('');

    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }

    const result = await login(sanitizeEmail(email), password);
    if (result.success) {
      navigate('/businesses', { replace: true });
    } else {
      setError(result.error ?? 'Login failed.');
    }
  };

  return (
    <AuthShell
      eyebrow="Retail, simplified"
      headline={<>Run all businesses<br />from one screen.</>}
      lede="Sales, stock, credit and expenses for each of your businesses, always in sync."
    >
      <h1 className="text-slate-900 font-display font-bold text-[28px] tracking-[-0.02em]">Welcome back</h1>
      <p className="text-slate-500 text-[15px] mt-1.5 mb-8">Sign in to your account to continue.</p>

      {justConfirmed && (
        <div role="status" className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-3 mb-6">
          <i className="ri-checkbox-circle-line text-emerald-600 text-[18px] flex-shrink-0 mt-px"></i>
          <p className="text-[13.5px] leading-snug text-slate-700">
            <span className="font-semibold text-slate-900">Email confirmed.</span> You can sign in now.
          </p>
        </div>
      )}

      {confirmError && (
        <div role="alert" className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-3 mb-6">
          <i className="ri-error-warning-line text-amber-600 text-[18px] flex-shrink-0 mt-px"></i>
          <p className="text-[13.5px] leading-snug text-slate-700">
            <span className="font-semibold text-slate-900">{confirmError}</span> If you already confirmed, just sign in. Otherwise register again to get a new link.
          </p>
        </div>
      )}

      {passwordSetEmail && (
        <div role="status" className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-3 mb-6">
          <i className="ri-checkbox-circle-line text-emerald-600 text-[18px] flex-shrink-0 mt-px"></i>
          <p className="text-[13.5px] leading-snug text-slate-700">
            <span className="font-semibold text-slate-900">Your password is set.</span> Sign in with it below.
          </p>
        </div>
      )}

      {registeredEmail && (
        <div role="status" className="flex items-start gap-3 bg-indigo-50 border border-indigo-200 rounded-lg px-3.5 py-3 mb-6">
          <i className="ri-mail-check-line text-indigo-600 text-[18px] flex-shrink-0 mt-px"></i>
          <div className="text-[13.5px] leading-snug">
            <p className="font-semibold text-slate-900">Check your email to finish signing up</p>
            <p className="text-slate-600 mt-0.5">
              We sent a confirmation link to <span className="font-semibold text-slate-800 break-all">{registeredEmail}</span>.
              Open it, then sign in here. It can take a minute to arrive; check your spam folder too.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <div>
          <label htmlFor="login-email" className={authLabel}>Email address</label>
          <div className="relative">
            <i className="ri-mail-line absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-[17px] pointer-events-none"></i>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              autoFocus
              className={`${authInput} pl-10`}
            />
          </div>
        </div>

        <div>
          <label htmlFor="login-password" className={authLabel}>Password</label>
          <PasswordInput
            id="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            autoComplete="current-password"
            leftIcon="ri-lock-line"
            iconClassName="text-[17px]"
            inputClassName={`${authInput} pl-10 pr-11`}
          />
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-lg px-3.5 py-3">
            <i className="ri-error-warning-line text-red-500 text-[17px] flex-shrink-0 mt-px"></i>
            <p className="text-red-700 text-[13.5px] leading-snug">{error}</p>
          </div>
        )}

        <button type="submit" disabled={authLoading} className={`${authButton} mt-1`}>
          {authLoading ? (
            <>
              <i className="ri-loader-4-line animate-spin text-lg"></i>
              Signing in…
            </>
          ) : (
            'Sign in'
          )}
        </button>
      </form>

      <div className="mt-8 pt-6 border-t border-slate-100 text-center">
        <p className="text-slate-500 text-[13.5px]">
          New to GeoStella?{' '}
          <Link to="/register" className="font-semibold text-indigo-600 hover:text-indigo-700">
            Register as an owner
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
