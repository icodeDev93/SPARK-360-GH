import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import PasswordInput from '@/components/ui/PasswordInput';
import AuthShell from '@/components/feature/AuthShell';
import { authButton, authInput, authLabel } from '@/lib/authStyles';

type InviteState = 'checking' | 'ready' | 'invalid';

/**
 * Landing page for staff invite emails. The link carries a one-time token in the
 * URL; we use it only to let the person choose their password, then sign them in
 * through the normal login checks.
 */
export default function AcceptInvitePage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [state, setState] = useState<InviteState>('checking');
  const [invalidReason, setInvalidReason] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // The invite link carries a one-time token (?token=...). Keep it in memory only.
  const [inviteToken] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');

  useEffect(() => {
    // Keep the one-time token out of the address bar and browser history.
    window.history.replaceState(null, '', window.location.pathname);
    if (!inviteToken) {
      setState('invalid');
      return undefined;
    }
    let cancelled = false;
    api.auth.inspectInvite(inviteToken).then(({ data, error: inspectError }) => {
      if (cancelled) return;
      if (inspectError || !data) {
        setInvalidReason(inspectError?.message ?? '');
        setState('invalid');
        return;
      }
      setEmail(data.email);
      setName(data.name);
      setBusinessName(data.business_name && data.business_name !== 'GeoStella' ? data.business_name : '');
      setState('ready');
    });
    return () => { cancelled = true; };
  }, [inviteToken]);

  const handleSubmit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    setError('');
    if (password.length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      const { error: acceptError } = await api.auth.acceptInvite(inviteToken, password);
      if (acceptError) {
        setError(acceptError.message || 'Your password could not be saved. Please try again.');
        return;
      }
      const result = await login(email, password);
      if (result.success) {
        navigate('/businesses', { replace: true });
      } else {
        navigate('/login', { replace: true, state: { passwordSetEmail: email } });
      }
    } finally {
      setSaving(false);
    }
  };

  const firstName = name.trim().split(/\s+/)[0];

  return (
    <AuthShell
      eyebrow="Team invitation"
      headline={<>Welcome to<br />the team.</>}
      lede="Set a password to finish creating your GeoStella account, then sign in to start working."
    >
      {state === 'checking' && (
        <div className="flex items-center gap-3 text-slate-600 text-[15px]">
          <i className="ri-loader-4-line animate-spin text-indigo-600 text-xl"></i>
          Checking your invite…
        </div>
      )}

      {state === 'invalid' && (
        <div>
          <span className="w-12 h-12 rounded-full bg-amber-50 ring-1 ring-amber-200 flex items-center justify-center mb-5">
            <i className="ri-link-unlink text-amber-600 text-xl"></i>
          </span>
          <h1 className="text-slate-900 font-display font-bold text-[26px] tracking-[-0.02em]">This invite link has expired</h1>
          <p className="text-slate-600 text-[15px] mt-2 leading-relaxed">
            Invite links work once and expire after 24 hours. Ask the business owner to resend your invite from
            User Management, then use the new link in your email.
          </p>
          {invalidReason && <p className="text-slate-400 text-xs mt-3">Details: {invalidReason}</p>}
          <p className="text-slate-600 text-[14px] mt-6">
            Already set your password?{' '}
            <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-700">Sign in</Link>
          </p>
        </div>
      )}

      {state === 'ready' && (
        <>
          <h1 className="text-slate-900 font-display font-bold text-[28px] tracking-[-0.02em]">
            {firstName ? `Hi ${firstName}, set your password` : 'Set your password'}
          </h1>
          <p className="text-slate-500 text-[15px] mt-1.5 mb-8">
            {businessName ? <>You&apos;ve been invited to <span className="font-semibold text-slate-700">{businessName}</span>. </> : null}
            You&apos;ll sign in with <span className="font-semibold text-slate-700 break-all">{email}</span>.
          </p>

          <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
            <div>
              <label htmlFor="invite-password" className={authLabel}>New password</label>
              <PasswordInput
                id="invite-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 10 characters"
                autoComplete="new-password"
                autoFocus
                inputClassName={`${authInput} pr-11`}
              />
            </div>
            <div>
              <label htmlFor="invite-confirm" className={authLabel}>Confirm password</label>
              <PasswordInput
                id="invite-confirm"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                autoComplete="new-password"
                inputClassName={`${authInput} pr-11`}
              />
            </div>

            {error && (
              <div role="alert" className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-lg px-3.5 py-3">
                <i className="ri-error-warning-line text-red-500 text-[17px] flex-shrink-0 mt-px"></i>
                <p className="text-red-700 text-[13.5px] leading-snug">{error}</p>
              </div>
            )}

            <button type="submit" disabled={saving} className={`${authButton} mt-1`}>
              {saving ? (
                <>
                  <i className="ri-loader-4-line animate-spin text-lg"></i>
                  Setting up your account…
                </>
              ) : (
                <>
                  Set password and continue
                  <i className="ri-arrow-right-line text-base"></i>
                </>
              )}
            </button>
          </form>
        </>
      )}
    </AuthShell>
  );
}
