import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { BrandMark } from '@/components/ui/BrandMark';

const features: { icon: string; title: string; text: string }[] = [
  { icon: 'ri-shield-check-line', title: 'Approve new businesses', text: 'Review sign-ups before they can trade.' },
  { icon: 'ri-building-4-line', title: 'Control business access', text: 'Deactivate, archive or restore in one click.' },
  { icon: 'ri-user-star-line', title: 'Oversee owners', text: 'See every owner, their businesses and staff.' },
];

type Mode = 'signin' | 'forgot' | 'sent' | 'reset' | 'reset-invalid';

const MIN_PASSWORD = 10;

/** Where reset links should land: this console, without any query string. */
const consoleUrl = () => `${window.location.origin}${window.location.pathname}`;

export function LoginScreen() {
  const params = new URLSearchParams(window.location.search);
  const resetToken = params.get('reset_token') ?? '';
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(Boolean(resetToken));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(params.get('reset') === 'done' ? 'Your password has been changed. Sign in with your new password.' : '');

  // A reset link: check it is still valid and show which account it is for.
  useEffect(() => {
    if (!resetToken) return;
    let cancelled = false;
    void api.auth.inspectPasswordReset(resetToken).then(({ data, error: linkError }) => {
      if (cancelled) return;
      if (linkError || !data) {
        setError(linkError?.message ?? 'This link is invalid.');
        setMode('reset-invalid');
      } else {
        setEmail(data.email);
      }
      setChecking(false);
    });
    return () => { cancelled = true; };
  }, [resetToken]);

  const go = (next: Mode) => {
    setError('');
    setNotice('');
    setPassword('');
    setConfirm('');
    if (next === 'signin' || next === 'forgot') {
      if (window.location.search) window.history.replaceState(null, '', consoleUrl());
    }
    setMode(next);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    const { error: loginError } = await api.auth.signInWithPassword({ email: email.trim(), password });
    if (loginError) setError(loginError.message === 'Invalid login credentials' ? 'That email and password combination is not correct.' : loginError.message);
    setLoading(false);
  };

  const sendReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    const { error: sendError } = await api.auth.requestPasswordReset(email.trim(), consoleUrl());
    setLoading(false);
    if (sendError) setError(sendError.message);
    else setMode('sent');
  };

  const saveNewPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD) return setError(`Your new password must be at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setLoading(true);
    const { error: resetError } = await api.auth.resetPassword(resetToken, password);
    setLoading(false);
    if (resetError) return setError(resetError.message);
    // Every session was signed out on the server; clear this one too, then start fresh at sign-in.
    await api.auth.signOut();
    window.location.replace(`${consoleUrl()}?reset=done`);
  };

  const errorBox = error && (
    <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3">
      <i className="ri-error-warning-line mt-px text-[17px] text-red-500" aria-hidden="true" />
      <p className="text-[13.5px] leading-snug text-red-700">{error}</p>
    </div>
  );

  const passwordField = (id: string, label: string, value: string, onChange: (v: string) => void, autoComplete: string, placeholder: string) => (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13.5px] font-semibold text-slate-700">{label}</label>
      <div className="relative">
        <i className="ri-lock-line pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[17px] text-slate-400" aria-hidden="true" />
        <input id={id} type={showPassword ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} required className="input h-11 pl-10 pr-11 text-[15px]" />
        <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <i className={`${showPassword ? 'ri-eye-off-line' : 'ri-eye-line'} text-[17px]`} aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  const emailField = (
    <div>
      <label htmlFor="admin-email" className="mb-1.5 block text-[13.5px] font-semibold text-slate-700">Email address</label>
      <div className="relative">
        <i className="ri-mail-line pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[17px] text-slate-400" aria-hidden="true" />
        <input id="admin-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@movidatech.com" autoComplete="email" autoFocus required className="input h-11 pl-10 text-[15px]" />
      </div>
    </div>
  );

  const backToSignIn = (
    <button type="button" onClick={() => go('signin')} className="mt-6 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand-600 hover:text-brand-700">
      <i className="ri-arrow-left-line" aria-hidden="true" /> Back to sign in
    </button>
  );

  let panel: React.ReactNode;
  if (mode === 'forgot') {
    panel = (
      <>
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-slate-900">Reset your password</h1>
        <p className="mb-8 mt-1.5 text-[15px] text-slate-500">Enter your administrator email and we&apos;ll send you a link to choose a new password.</p>
        <form onSubmit={sendReset} className="flex flex-col gap-5" noValidate>
          {emailField}
          {errorBox}
          <button type="submit" disabled={loading || !email.trim()} className="btn-primary mt-1 h-11 w-full text-[15px]">
            {loading ? <><i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" /> Sending…</> : 'Send reset link'}
          </button>
        </form>
        {backToSignIn}
      </>
    );
  } else if (mode === 'sent') {
    panel = (
      <>
        <span className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><i className="ri-mail-send-line text-[24px]" aria-hidden="true" /></span>
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-slate-900">Check your email</h1>
        <p className="mt-1.5 text-[15px] leading-relaxed text-slate-500">
          If <strong className="text-slate-700">{email.trim()}</strong> has a GeoStella account, a reset link is on its way. It works once and expires in 1 hour. Check your spam folder if it doesn&apos;t arrive in a few minutes.
        </p>
        {backToSignIn}
      </>
    );
  } else if (mode === 'reset' || mode === 'reset-invalid') {
    panel = checking ? (
      <p className="flex items-center gap-2 text-[15px] text-slate-500"><i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" /> Checking your link…</p>
    ) : mode === 'reset-invalid' ? (
      <>
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-slate-900">This link can&apos;t be used</h1>
        <p className="mb-6 mt-1.5 text-[15px] text-slate-500">{error} Request a new reset link to continue.</p>
        <button type="button" onClick={() => go('forgot')} className="btn-primary h-11 w-full text-[15px]">Send a new link</button>
        {backToSignIn}
      </>
    ) : (
      <>
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-slate-900">Choose a new password</h1>
        <p className="mb-8 mt-1.5 text-[15px] text-slate-500">For <strong className="text-slate-700">{email}</strong>. You&apos;ll be signed out everywhere and can sign in again with the new password.</p>
        <form onSubmit={saveNewPassword} className="flex flex-col gap-5" noValidate>
          {passwordField('admin-new-password', 'New password', password, setPassword, 'new-password', `At least ${MIN_PASSWORD} characters`)}
          {passwordField('admin-confirm-password', 'Confirm new password', confirm, setConfirm, 'new-password', 'Type it again')}
          {errorBox}
          <button type="submit" disabled={loading || !password || !confirm} className="btn-primary mt-1 h-11 w-full text-[15px]">
            {loading ? <><i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" /> Saving…</> : 'Save new password'}
          </button>
        </form>
        {backToSignIn}
      </>
    );
  } else {
    panel = (
      <>
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-slate-900">Admin sign in</h1>
        <p className="mb-8 mt-1.5 text-[15px] text-slate-500">Use your platform administrator account.</p>
        {notice && (
          <div role="status" className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3">
            <i className="ri-checkbox-circle-line mt-px text-[17px] text-emerald-600" aria-hidden="true" />
            <p className="text-[13.5px] leading-snug text-emerald-800">{notice}</p>
          </div>
        )}
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          {emailField}
          <div>
            {passwordField('admin-password', 'Password', password, setPassword, 'current-password', 'Enter your password')}
            <div className="mt-2 text-right">
              <button type="button" onClick={() => go('forgot')} className="text-[13px] font-semibold text-brand-600 hover:text-brand-700">Forgot password?</button>
            </div>
          </div>
          {errorBox}
          <button type="submit" disabled={loading || !email || !password} className="btn-primary h-11 w-full text-[15px]">
            {loading ? <><i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" /> Signing in…</> : 'Sign in'}
          </button>
        </form>
        <p className="mt-8 border-t border-slate-100 pt-6 text-center text-[13px] text-slate-500">
          Not an administrator? Sign in to GeoStella from the main app instead.
        </p>
      </>
    );
  }

  return (
    <div className="flex min-h-screen bg-white">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-slate-950 p-12 text-white lg:flex lg:w-[44%] xl:p-14">
        <div aria-hidden className="absolute inset-0" style={{ background: 'radial-gradient(70% 50% at 0% 0%, rgb(var(--brand-600) / 0.42), transparent 70%), radial-gradient(60% 40% at 100% 100%, rgb(var(--brand-800) / 0.45), transparent 70%)' }} />
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage: 'linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(ellipse 80% 60% at 20% 20%, black 10%, transparent 70%)',
            WebkitMaskImage: 'radial-gradient(ellipse 80% 60% at 20% 20%, black 10%, transparent 70%)',
          }}
        />

        <div className="relative flex items-center gap-3">
          <BrandMark className="h-10 w-10 shadow-lg shadow-black/40" />
          <div>
            <p className="font-display text-[17px] font-bold leading-tight">GeoStella</p>
            <p className="text-[12.5px] text-slate-400">Business Management System</p>
          </div>
        </div>

        <div className="relative max-w-md">
          <span className="mb-5 inline-flex items-center gap-1.5 rounded-md bg-white/[0.07] px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-indigo-300 ring-1 ring-inset ring-white/10">
            <i className="ri-shield-keyhole-line" aria-hidden="true" /> Platform administration
          </span>
          <h2 className="font-display text-[40px] font-bold leading-[1.08] tracking-[-0.03em]">
            Every business on GeoStella, in one place.
          </h2>
          <ul className="mt-10 space-y-5">
            {features.map(({ icon, title, text }) => (
              <li key={title} className="flex items-start gap-3.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] ring-1 ring-white/10">
                  <i className={`${icon} text-[17px] text-indigo-300`} aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[14px] font-semibold">{title}</p>
                  <p className="mt-0.5 text-[13px] text-slate-400">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-[12.5px] text-slate-400">
          Powered by{' '}
          <a href="https://movidatech.com" target="_blank" rel="noopener noreferrer" className="text-slate-200 hover:text-white">MovidaTech</a>
          {' '}&copy; {new Date().getFullYear()}
        </p>
      </aside>

      <main className="flex flex-1 flex-col">
        <div className="flex items-center gap-2.5 px-6 pt-6 lg:hidden">
          <BrandMark className="h-9 w-9" />
          <span className="font-display text-[16px] font-bold text-slate-900">GeoStella <span className="font-medium text-slate-500">Admin</span></span>
        </div>
        <div className="flex flex-1 items-center justify-center px-6 py-10 sm:px-10">
          <div key={mode} className="animate-fade-up w-full max-w-[400px]">
            {panel}
          </div>
        </div>
      </main>
    </div>
  );
}
