import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PasswordInput from '@/components/ui/PasswordInput';
import { api } from '@/lib/api';
import { sanitizeEmail, sanitizeText } from '@/lib/sanitize';
import { checkClientRateLimit, rateLimitErrorMessage } from '@/lib/rateLimit';
import AuthShell from '@/components/feature/AuthShell';
import { authButton, authInput, authLabel } from '@/lib/authStyles';

export default function RegisterPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    setError('');

    const cleanName = sanitizeText(name);
    const cleanEmail = sanitizeEmail(email);
    const cleanPhone = sanitizeText(phone).replace(/\s+/g, ' ').trim();
    const cleanAddress = sanitizeText(address);
    const phoneDigits = cleanPhone.replace(/\D/g, '');

    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!/^\+\d[\d\s-]{7,18}$/.test(cleanPhone) || phoneDigits.length < 8 || phoneDigits.length > 15) {
      setError('Please enter the phone number with country code, e.g. +233 24 123 4567.');
      return;
    }
    if (!cleanAddress) {
      setError('Please enter your address.');
      return;
    }
    if (password.length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    const rateError = checkClientRateLimit('auth:register', cleanEmail || 'unknown');
    if (rateError) {
      setError(rateError);
      return;
    }

    setSaving(true);
    const { error: signUpError } = await api.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        // Bring people back to this site's login page after they confirm.
        // The desktop app's own origin can't be opened from an email, so it falls back to the server's Site URL.
        emailRedirectTo: /^https?:\/\//.test(window.location.origin) && !window.location.hostname.endsWith('tauri.localhost')
          ? `${window.location.origin}/login`
          : undefined,
        data: {
          name: cleanName,
          phone: cleanPhone,
          address: cleanAddress,
          role: 'owner',
        },
      },
    });
    setSaving(false);

    if (signUpError) {
      setError(rateLimitErrorMessage(signUpError));
      return;
    }

    navigate('/login', {
      replace: true,
      state: { registeredEmail: cleanEmail },
    });
  };

  return (
    <AuthShell
      eyebrow="Owner registration"
      headline={<>Start with your<br />own business space.</>}
      lede="Register as an owner, create your businesses, and manage each one separately."
    >
      <h1 className="text-slate-900 font-display font-bold text-[28px] tracking-[-0.02em]">Create owner account</h1>
      <p className="text-slate-500 text-[15px] mt-1.5 mb-8">Your account will only manage businesses you own.</p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div>
          <label htmlFor="reg-name" className={authLabel}>Full name</label>
          <input
            id="reg-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Your full name"
            autoComplete="name"
            maxLength={100}
            className={authInput}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="reg-email" className={authLabel}>Email address</label>
          <input
            id="reg-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            className={authInput}
          />
        </div>
        <div>
          <label htmlFor="reg-phone" className={authLabel}>Phone number</label>
          <input
            id="reg-phone"
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="+233 24 123 4567"
            autoComplete="tel"
            inputMode="tel"
            maxLength={20}
            className={authInput}
          />
        </div>
        </div>
        <div>
          <label htmlFor="reg-address" className={authLabel}>Address</label>
          <textarea
            id="reg-address"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="Shop or office address"
            autoComplete="street-address"
            maxLength={240}
            rows={2}
            className={`${authInput} h-auto min-h-[76px] py-2.5 resize-none`}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="reg-password" className={authLabel}>Password</label>
          <PasswordInput
            id="reg-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Create password"
            autoComplete="new-password"
            inputClassName={`${authInput} pr-11`}
          />
        </div>
        <div>
          <label htmlFor="reg-confirm" className={authLabel}>Confirm password</label>
          <PasswordInput
            id="reg-confirm"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="Repeat password"
            autoComplete="new-password"
            inputClassName={`${authInput} pr-11`}
          />
        </div>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-lg px-3.5 py-3">
            <i className="ri-error-warning-line text-red-500 text-[17px] flex-shrink-0 mt-px"></i>
            <p className="text-red-700 text-[13.5px] leading-snug">{error}</p>
          </div>
        )}

        <button type="submit" disabled={saving} className={`${authButton} mt-2`}>
          {saving ? (
            <>
              <i className="ri-loader-4-line animate-spin text-lg"></i>
              Creating account…
            </>
          ) : (
            'Create owner account'
          )}
        </button>
      </form>

      <div className="mt-8 pt-6 border-t border-slate-100 text-center">
        <p className="text-slate-500 text-[13.5px]">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-700">
            Sign in
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
