import { useState } from 'react';
import { api } from '@/lib/api';
import { BrandMark } from '@/components/ui/BrandMark';

const features: { icon: string; title: string; text: string }[] = [
  { icon: 'ri-shield-check-line', title: 'Approve new businesses', text: 'Review sign-ups before they can trade.' },
  { icon: 'ri-building-4-line', title: 'Control business access', text: 'Deactivate, archive or restore in one click.' },
  { icon: 'ri-user-star-line', title: 'Oversee owners', text: 'See every owner, their businesses and staff.' },
];

export function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    const { error: loginError } = await api.auth.signInWithPassword({ email: email.trim(), password });
    if (loginError) setError(loginError.message === 'Invalid login credentials' ? 'That email and password combination is not correct.' : loginError.message);
    setLoading(false);
  };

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
          <div className="animate-fade-up w-full max-w-[400px]">
            <h1 className="font-display text-[28px] font-bold tracking-[-0.02em] text-slate-900">Admin sign in</h1>
            <p className="mb-8 mt-1.5 text-[15px] text-slate-500">Use your platform administrator account.</p>

            <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
              <div>
                <label htmlFor="admin-email" className="mb-1.5 block text-[13.5px] font-semibold text-slate-700">Email address</label>
                <div className="relative">
                  <i className="ri-mail-line pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[17px] text-slate-400" aria-hidden="true" />
                  <input id="admin-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@movidatech.com" autoComplete="email" autoFocus required className="input h-11 pl-10 text-[15px]" />
                </div>
              </div>
              <div>
                <label htmlFor="admin-password" className="mb-1.5 block text-[13.5px] font-semibold text-slate-700">Password</label>
                <div className="relative">
                  <i className="ri-lock-line pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[17px] text-slate-400" aria-hidden="true" />
                  <input id="admin-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" required className="input h-11 pl-10 pr-11 text-[15px]" />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                    <i className={`${showPassword ? 'ri-eye-off-line' : 'ri-eye-line'} text-[17px]`} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {error && (
                <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3">
                  <i className="ri-error-warning-line mt-px text-[17px] text-red-500" aria-hidden="true" />
                  <p className="text-[13.5px] leading-snug text-red-700">{error}</p>
                </div>
              )}

              <button type="submit" disabled={loading || !email || !password} className="btn-primary mt-1 h-11 w-full text-[15px]">
                {loading ? <><i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" /> Signing in…</> : 'Sign in'}
              </button>
            </form>

            <p className="mt-8 border-t border-slate-100 pt-6 text-center text-[13px] text-slate-500">
              Not an administrator? Sign in to GeoStella from the main app instead.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
