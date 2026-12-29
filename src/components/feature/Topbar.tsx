import { useState, useRef, useEffect, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth, ROLE_LABELS } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import { useSidebar } from '@/contexts/SidebarContext';
import { useBusiness } from '@/contexts/BusinessContext';
import { UPLOAD_LIMITS, validateUploadFile } from '@/lib/uploadLimits';
import { removeUploadedFile, uploadPublicFile } from '@/lib/storageUpload';
import PasswordInput from '@/components/ui/PasswordInput';
import GlobalSearch from '@/components/feature/GlobalSearch';
import NotificationsDropdown from '@/components/feature/NotificationsDropdown';
import SupportButton from '@/components/feature/SupportButton';
import KitchenReadyAlerts from '@/components/feature/KitchenReadyAlerts';
import ApprovalAlerts from '@/components/feature/ApprovalAlerts';
import { pageLabel } from '@/lib/restaurantLabels';
import { friendlyErrorMessage } from '@/lib/appErrors';

const pageTitles: Record<string, string> = {
  '/': 'Dashboard',
  '/pos': 'Sales (POS)',
  '/sales-history': 'Sales History',
  '/kitchen': 'Kitchen',
  '/deliveries': 'Deliveries',
  '/payroll': 'Payroll',
  '/customers': 'Customers',
  '/credit': 'Credit Invoices',
  '/suppliers': 'Purchases & Supplies',
  '/inventory': 'Inventory',
  '/expenses': 'Expenses',
  '/bank-deposit': 'Bank Deposit',
  '/stock-transfer': 'Stock Transfer',
  '/reports': 'Reports',
  '/analytics': 'Analytics & Reports',
  '/settings': 'Settings',
  '/users': 'User Management',
  '/logs': 'Activity Log',
  '/businesses': 'Your Businesses',
};


export default function Topbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeBusiness, canChooseBusiness } = useBusiness();
  const title = pageTitles[location.pathname]
    ? pageLabel(location.pathname, pageTitles[location.pathname], activeBusiness?.businessType === 'restaurant')
    : 'GeoStella Business Management System';
  const [showNotif, setShowNotif] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showAccountSettings, setShowAccountSettings] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const notifRef    = useRef<HTMLDivElement>(null);
  const { currentUser, logout } = useAuth();
  const roleInfo = currentUser ? ROLE_LABELS[currentUser.role] : ROLE_LABELS['cashier'];

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotif(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);
  const { notifications, dismiss, dismissCategory, markRead, unreadCount, criticalCount } = useNotifications();
  const { isCollapsed, toggle } = useSidebar();

  return (
    <>
    <header className={`fixed top-0 left-0 right-0 h-16 bg-white/85 backdrop-blur-md supports-[backdrop-filter]:bg-white/75 border-b border-slate-200/80 flex items-center gap-2 px-4 lg:px-8 z-20 transition-[left] duration-200 ease-out ${isCollapsed ? 'lg:left-[76px]' : 'lg:left-64'}`}>
      {/* Hamburger — mobile only */}
      <button
        onClick={toggle}
        aria-label="Open menu"
        className="lg:hidden mr-1 w-10 h-10 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer flex-shrink-0"
      >
        <i className="ri-menu-2-line text-xl"></i>
      </button>

      {/* Title */}
      <div className="flex-1 min-w-0">
        <h1 className="text-slate-900 font-display font-bold text-[17px] leading-tight truncate">{title}</h1>
        <p className="text-slate-500 text-[12px] hidden sm:block mt-0.5">
          {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
      </div>

      {/* Search */}
      <GlobalSearch />

      {/* Actions */}
      <div className="flex items-center gap-2">
        {/* Owners: contact GeoStella support (and live alerts for replies and payments) */}
        <SupportButton compact />

        {/* Stock Alert Bell */}
        <div className="relative" ref={notifRef}>
          <button
            onClick={() => {
              setShowNotif((open) => {
                const next = !open;
                if (next) markRead();
                return next;
              });
            }}
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            className={`w-10 h-10 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer relative ${showNotif ? 'bg-slate-100 text-slate-800' : ''}`}
          >
            <i className="ri-notification-3-line text-[19px]"></i>
            {unreadCount > 0 && (
              <span className={`absolute top-1 right-1 min-w-[18px] h-[18px] flex items-center justify-center rounded-full text-white text-[10.5px] font-bold px-1 ring-2 ring-white tabular-nums ${criticalCount > 0 ? 'bg-red-500' : 'bg-amber-500'}`}>
                {unreadCount}
              </span>
            )}
          </button>

          {showNotif && (
            <NotificationsDropdown
              notifications={notifications}
              onDismiss={dismiss}
              onDismissCategory={dismissCategory}
              onClose={() => setShowNotif(false)}
            />
          )}
        </div>

        <div className="w-px h-6 bg-slate-200 mx-1"></div>

        {/* User menu */}
        <div className="relative" ref={userMenuRef}>
          <button
            onClick={() => setShowUserMenu((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={showUserMenu}
            className={`flex items-center gap-2.5 cursor-pointer hover:bg-slate-100 rounded-lg pl-1.5 pr-2 h-10 ${showUserMenu ? 'bg-slate-100' : ''}`}
          >
            <div className={`w-8 h-8 rounded-full ${currentUser?.avatarColor ?? 'bg-slate-400'} flex items-center justify-center text-white text-xs font-bold overflow-hidden ring-2 ring-white shadow-xs`}>
              {currentUser?.avatarUrl ? (
                <img src={currentUser.avatarUrl} alt={currentUser.name} className="w-full h-full object-cover" />
              ) : (
                currentUser?.initials ?? '?'
              )}
            </div>
            <div className="hidden lg:block text-left">
              <p className="text-slate-800 text-sm font-semibold leading-none">{currentUser?.name ?? 'User'}</p>
              <p className={`text-xs mt-0.5 font-semibold ${roleInfo.color}`}>{roleInfo.label}</p>
            </div>
            <span className="w-4 h-4 flex items-center justify-center text-slate-400">
              <i className={`ri-arrow-${showUserMenu ? 'up' : 'down'}-s-line text-sm`}></i>
            </span>
          </button>

          {showUserMenu && (
            <div role="menu" className="popover absolute right-0 top-12 w-60 p-1.5 z-50">
              <div className="px-2.5 pt-2 pb-2.5 mb-1 border-b border-slate-100">
                <p className="text-slate-900 text-sm font-semibold truncate">{currentUser?.name}</p>
                <p className="text-slate-500 text-xs truncate mt-0.5">{currentUser?.email}</p>
              </div>
              <button
                role="menuitem"
                onClick={() => { setShowUserMenu(false); setShowAccountSettings(true); }}
                className="w-full flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <i className="ri-user-settings-line text-base text-slate-400"></i>
                Account settings
              </button>
              {canChooseBusiness && (
                <button
                  role="menuitem"
                  onClick={() => { setShowUserMenu(false); navigate('/businesses'); }}
                  className="w-full flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <i className="ri-building-4-line text-base text-slate-400"></i>
                  All businesses
                </button>
              )}
              <button
                role="menuitem"
                onClick={() => { setShowUserMenu(false); logout().then(() => navigate('/login')); }}
                className="w-full flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-[13.5px] font-medium text-red-600 hover:bg-red-50 cursor-pointer"
              >
                <i className="ri-logout-box-r-line text-base"></i>
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      {showAccountSettings && (
        <AccountSettingsModal onClose={() => setShowAccountSettings(false)} />
      )}
    </header>
    {/* Restaurants: "order ready" alerts for the till, on every page. */}
    <KitchenReadyAlerts />
    <ApprovalAlerts />
    </>
  );
}

function AccountSettingsModal({ onClose }: { onClose: () => void }) {
  const { currentUser, updateAvatar, updatePassword } = useAuth();
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState(currentUser?.avatarUrl ?? '');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    return () => {
      if (avatarPreview.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
    };
  }, [avatarPreview]);

  function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setError('');
    setAvatarMessage('');

    if (!file) return;
    const validationError = validateUploadFile(file, 'avatar');
    if (validationError) {
      setError(validationError);
      return;
    }

    if (avatarPreview.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  async function handleAvatarSave() {
    if (!currentUser || !avatarFile) return;

    setSavingAvatar(true);
    setError('');
    setAvatarMessage('');

    try {
      const uploadedAvatar = await uploadPublicFile({
        bucket: 'profile-images',
        file: avatarFile,
        limitKey: 'avatar',
        pathPrefix: currentUser.id,
        baseName: 'avatar',
        rateLimitKey: 'upload:avatar',
        rateLimitScope: currentUser.id,
        upsert: true,
      });

      const result = await updateAvatar(uploadedAvatar.publicUrl);
      if (!result.success) {
        await removeUploadedFile(uploadedAvatar);
        setError(result.error ?? 'Unable to update avatar.');
        return;
      }

      setAvatarFile(null);
      setAvatarPreview(uploadedAvatar.publicUrl);
      setAvatarMessage('Avatar updated.');
    } catch (error) {
      console.error(error);
      setError(friendlyErrorMessage(error, 'Avatar upload failed. Please try again.'));
    } finally {
      setSavingAvatar(false);
    }
  }

  async function handlePasswordSave(e: { preventDefault(): void }) {
    e.preventDefault();
    setError('');
    setPasswordMessage('');

    if (!nextPassword || !confirmPassword) {
      setError('Fill in both password fields.');
      return;
    }
    if (nextPassword.length < 10) {
      setError('New password must be at least 10 characters.');
      return;
    }
    if (nextPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const result = await updatePassword(nextPassword);
      if (!result.success) {
        setError(result.error ?? 'Unable to update password.');
        return;
      }

      setNextPassword('');
      setConfirmPassword('');
      setPasswordMessage('Password updated.');
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-slate-900 text-lg font-bold">Account settings</h2>
            <p className="text-slate-400 text-xs mt-0.5">{currentUser?.email}</p>
          </div>
          <button aria-label="Close"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
          >
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="p-6 space-y-6">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">
              <i className="ri-error-warning-line text-base mt-0.5"></i>
              <span>{error}</span>
            </div>
          )}

          <section className="space-y-3">
            <div>
              <h3 className="text-slate-800 text-sm font-bold">Avatar</h3>
              <p className="text-slate-400 text-xs">{UPLOAD_LIMITS.avatar.description}</p>
            </div>

            <div className="flex items-center gap-4">
              <div className={`w-16 h-16 rounded-full ${currentUser?.avatarColor ?? 'bg-slate-400'} overflow-hidden flex items-center justify-center text-white text-lg font-bold flex-shrink-0`}>
                {avatarPreview ? (
                  <img src={avatarPreview} alt="Avatar preview" className="w-full h-full object-cover" />
                ) : (
                  currentUser?.initials ?? '?'
                )}
              </div>

              <div className="flex-1 min-w-0">
                <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-indigo-300 hover:text-indigo-600 cursor-pointer">
                  <i className="ri-image-add-line text-base"></i>
                  Choose image
                  <input type="file" accept={UPLOAD_LIMITS.avatar.acceptInput} onChange={handleAvatarChange} className="hidden" />
                </label>
                {avatarFile && <p className="text-slate-400 text-xs mt-1 truncate">{avatarFile.name}</p>}
                {avatarMessage && <p className="text-emerald-600 text-xs mt-1 font-semibold">{avatarMessage}</p>}
              </div>

              <button
                onClick={handleAvatarSave}
                disabled={!avatarFile || savingAvatar}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {savingAvatar ? 'Saving...' : 'Save'}
              </button>
            </div>
          </section>

          <form onSubmit={handlePasswordSave} className="space-y-3 border-t border-slate-100 pt-5">
            <div>
              <h3 className="text-slate-800 text-sm font-bold">Password</h3>
              <p className="text-slate-400 text-xs">Set a new password for your account.</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <PasswordInput
                value={nextPassword}
                onChange={(e) => setNextPassword(e.target.value)}
                placeholder="New password"
                autoComplete="new-password"
                iconClassName="text-sm"
                inputClassName="w-full rounded-lg border border-slate-200 px-3 py-2.5 pr-10 text-sm text-slate-700 outline-none focus:border-indigo-400"
              />
              <PasswordInput
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm password"
                autoComplete="new-password"
                iconClassName="text-sm"
                inputClassName="w-full rounded-lg border border-slate-200 px-3 py-2.5 pr-10 text-sm text-slate-700 outline-none focus:border-indigo-400"
              />
            </div>

            <div className="flex items-center justify-between">
              <div>{passwordMessage && <p className="text-emerald-600 text-xs font-semibold">{passwordMessage}</p>}</div>
              <button
                type="submit"
                disabled={savingPassword}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {savingPassword ? 'Updating...' : 'Update password'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
