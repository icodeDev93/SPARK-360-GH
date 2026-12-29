import { createContext, useContext, useState, useEffect, useRef, useCallback, createElement, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { clearOpenBusinessLog, markLoginForLog, setActivityLogUser, writeLog } from '@/lib/activityLog';
import { sanitizeUrl } from '@/lib/sanitize';
import { isNetworkError } from '@/lib/localCache';
import { getStoredActiveBusinessId, setStoredActiveBusinessId } from '@/lib/businessScope';
import { reportAppError, friendlyErrorMessage } from '@/lib/appErrors';
import { setExportAllowed } from '@/lib/exportAccess';

export type UserRole = 'cashier' | 'manager' | 'owner';

export interface PermissionOverrides {
  granted: string[];
  revoked: string[];
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  initials: string;
  avatarColor: string;
  avatarUrl: string | null;
  primaryBusinessId: string | null;
  businessAccess: 'all' | 'assigned';
  permissionOverrides: PermissionOverrides;
  /** A custom role the owner gave this person in the open business; it replaces the level's permissions. */
  customRole?: { id: string; name: string; permissions: string[] } | null;
}

const ADMIN_PERMISSIONS = [
  'dashboard', 'pos', 'kitchen', 'deliveries', 'sales-history', 'customers', 'credit',
  'purchases', 'inventory', 'expenses', 'bank-deposit',
  'stock-transfer', 'reports', 'payroll', 'settings', 'users', 'logs',
  'inventory.edit', 'inventory.delete', 'customers.edit', 'customers.delete',
  'expenses.edit', 'expenses.delete', 'purchases.edit', 'purchases.delete',
  'deliveries.edit', 'deliveries.delete',
  'export', 'void-sales', 'approve',
];

/** Permissions attendants (cashiers) can never have, even if granted to them by mistake. Mirrors has_business_permission_key(). */
export const NEVER_FOR_CASHIER = [
  'payroll', 'inventory.edit', 'inventory.delete', 'customers.delete',
  'expenses.edit', 'expenses.delete', 'purchases.edit', 'purchases.delete', 'deliveries.delete',
  'void-sales', 'approve',
];

// Static fallback used while permissions load (and for display in users/page.tsx)
export const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  owner:   ADMIN_PERMISSIONS,
  manager: ['dashboard', 'pos', 'kitchen', 'deliveries', 'sales-history', 'customers', 'credit', 'purchases', 'inventory', 'expenses', 'bank-deposit', 'stock-transfer', 'reports',
    'inventory.edit', 'inventory.delete', 'customers.edit', 'customers.delete', 'expenses.edit', 'expenses.delete',
    'purchases.edit', 'purchases.delete', 'deliveries.edit', 'deliveries.delete', 'export', 'void-sales', 'approve'],
  cashier: ['pos', 'deliveries', 'deliveries.edit', 'sales-history', 'customers', 'customers.edit', 'credit', 'inventory'],
};

export const ROLE_LABELS: Record<UserRole, { label: string; color: string; bg: string }> = {
  owner:   { label: 'Owner', color: 'text-indigo-700',  bg: 'bg-indigo-100' },
  manager: { label: 'Manager',       color: 'text-emerald-700', bg: 'bg-emerald-100' },
  cashier: { label: 'Attendant',     color: 'text-amber-700',   bg: 'bg-amber-100' },
};

// All configurable permissions (used in Settings Role Permissions section)
export const ALL_PERMISSIONS = [
  { key: 'dashboard',     label: 'Dashboard',           icon: 'ri-dashboard-3-line' },
  { key: 'pos',           label: 'Sales (POS)',          icon: 'ri-shopping-cart-2-line' },
  { key: 'kitchen',       label: 'Kitchen Screen',       icon: 'ri-restaurant-line' },
  { key: 'deliveries',    label: 'Deliveries',           icon: 'ri-e-bike-2-line' },
  { key: 'sales-history', label: 'Sales History',        icon: 'ri-receipt-line' },
  { key: 'customers',     label: 'Customers',            icon: 'ri-group-line' },
  { key: 'credit',        label: 'Credit Invoices',      icon: 'ri-hand-coin-line' },
  { key: 'purchases',     label: 'Purchases & Supplies', icon: 'ri-store-3-line' },
  { key: 'inventory',     label: 'Inventory',            icon: 'ri-archive-drawer-line' },
  { key: 'expenses',      label: 'Expenses',             icon: 'ri-wallet-3-line' },
  { key: 'bank-deposit',  label: 'Bank Deposit',         icon: 'ri-bank-card-line' },
  { key: 'stock-transfer', label: 'Stock Transfer',       icon: 'ri-arrow-left-right-line' },
  { key: 'reports',       label: 'Analytics & Reports',  icon: 'ri-pie-chart-2-line' },
  { key: 'payroll',       label: 'Payroll',              icon: 'ri-money-dollar-box-line' },
  { key: 'users',         label: 'User Management',      icon: 'ri-user-settings-line' },
  { key: 'settings',      label: 'Settings',             icon: 'ri-settings-3-line' },
  { key: 'logs',          label: 'Activity Log',         icon: 'ri-file-list-3-line' },
] as const;

export const ROLE_USERS: AuthUser[] = [];

export type DynamicPermissions = Record<'manager' | 'cashier', string[]>;

const DEFAULT_DYNAMIC: DynamicPermissions = {
  manager: ROLE_PERMISSIONS.manager,
  cashier: ROLE_PERMISSIONS.cashier,
};

function mapRow(r: Record<string, unknown>): AuthUser {
  const raw = r.permission_overrides as PermissionOverrides | null | undefined;
  return {
    id:                  r.id as string,
    name:                r.name as string,
    email:               r.email as string,
    role:                (r.role === 'admin' ? 'owner' : r.role) as UserRole,
    initials:            r.initials as string,
    avatarColor:         r.avatar_color as string,
    avatarUrl:           (r.avatar_url as string | null | undefined) ?? null,
    primaryBusinessId:   (r.primary_business_id as string | null | undefined) ?? null,
    businessAccess:      ((r.business_access as string | null | undefined) === 'all' ? 'all' : 'assigned'),
    permissionOverrides: { granted: raw?.granted ?? [], revoked: raw?.revoked ?? [] },
  };
}

interface AuthContextValue {
  currentUser: AuthUser | null;
  isAuthenticated: boolean;
  sessionLoading: boolean;
  authLoading: boolean;
  rolePermissions: DynamicPermissions;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: (reason?: unknown) => Promise<void>;
  updateAvatar: (avatarUrl: string) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (nextPassword: string) => Promise<{ success: boolean; error?: string }>;
  activateBusiness: (businessId: string) => Promise<boolean>;
  hasPermission: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser]       = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading]       = useState(false);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [rolePermissions, setRolePermissions] = useState<DynamicPermissions>(DEFAULT_DYNAMIC);
  const [permissionBusinessId, setPermissionBusinessId] = useState<string | null>(() => getStoredActiveBusinessId());
  const currentUserId = currentUser?.id;
  const hasAllBusinessAccess = currentUser?.businessAccess === 'all';

  const activateBusiness = useCallback(async (businessId: string): Promise<boolean> => {
    if (!currentUserId) return false;
    const permissionsRequest = api
      .from('business_role_permissions')
      .select('role, permissions')
      .eq('business_id', businessId);
    if (hasAllBusinessAccess) {
      const { data } = await permissionsRequest;
      const perms = { ...DEFAULT_DYNAMIC };
      (data ?? []).forEach((row: { role: string; permissions: string[] }) => {
        if (row.role === 'manager' || row.role === 'cashier') perms[row.role] = row.permissions;
      });
      setRolePermissions(perms);
      return true;
    }
    const [membershipResult, permissionsResult] = await Promise.all([
      api.from('business_users').select('role, permission_overrides, custom_role_id')
        .eq('business_id', businessId).eq('user_id', currentUserId).limit(1),
      permissionsRequest,
    ]);
    const membership = membershipResult.data?.[0];
    if (membershipResult.error || (membership?.role !== 'manager' && membership?.role !== 'cashier')) return false;
    const overrides = membership.permission_overrides as PermissionOverrides | null | undefined;
    let customRole: AuthUser['customRole'] = null;
    if (membership.custom_role_id) {
      const { data: roleRow } = await api.from('business_custom_roles')
        .select('id, name, base_role, permissions').eq('id', membership.custom_role_id).maybeSingle();
      if (roleRow && roleRow.base_role === membership.role) {
        customRole = { id: roleRow.id as string, name: roleRow.name as string, permissions: (roleRow.permissions as string[] | null) ?? [] };
      }
    }
    setCurrentUser((user) => user ? {
      ...user,
      role: membership.role as UserRole,
      permissionOverrides: { granted: overrides?.granted ?? [], revoked: overrides?.revoked ?? [] },
      customRole,
    } : user);
    const perms = { ...DEFAULT_DYNAMIC };
    (permissionsResult.data ?? []).forEach((row: { role: string; permissions: string[] }) => {
      if (row.role === 'manager' || row.role === 'cashier') perms[row.role] = row.permissions;
    });
    setRolePermissions(perms);
    return true;
  }, [currentUserId, hasAllBusinessAccess]);

  useEffect(() => {
    const onBusinessChanged = (event: Event) => {
      setPermissionBusinessId((event as CustomEvent<string | null>).detail ?? null);
    };
    window.addEventListener('bizzyapp:business-changed', onBusinessChanged);
    return () => window.removeEventListener('bizzyapp:business-changed', onBusinessChanged);
  }, []);

  useEffect(() => {
    const { data: listener } = api.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || (!session && event === 'TOKEN_REFRESHED')) {
        setStoredActiveBusinessId(null);
        setCurrentUser(null);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  // For non-owners, the selected business membership determines the effective role.
  useEffect(() => {
    if (!currentUser?.id || !permissionBusinessId || currentUser.businessAccess === 'all') return;
    void activateBusiness(permissionBusinessId);
  }, [activateBusiness, currentUser?.id, currentUser?.businessAccess, permissionBusinessId]);

  // Load permissions for the selected business and subscribe only to that tenant.
  useEffect(() => {
    if (!currentUser || !permissionBusinessId) {
      setRolePermissions(DEFAULT_DYNAMIC);
      return undefined;
    }
    (async () => {
      try {
        const { data } = await api
          .from('business_role_permissions')
          .select('role, permissions')
          .eq('business_id', permissionBusinessId);
        if (data?.length) {
          const perms = { ...DEFAULT_DYNAMIC };
          data.forEach((row: { role: string; permissions: string[] }) => {
            if (row.role === 'manager' || row.role === 'cashier') {
              perms[row.role] = row.permissions;
            }
          });
          setRolePermissions(perms);
        }
      } catch (error) {
        console.warn('Unable to load role permissions from the server.', error);
        reportAppError('Permissions could not be refreshed', error, { level: 'warning' });
      }
    })();

    const channel = api
      .channel(`role_permissions_${permissionBusinessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'business_role_permissions', filter: `business_id=eq.${permissionBusinessId}` },
        (payload) => {
          const row = payload.new as { role: string; permissions: string[] };
          if (row?.role === 'manager' || row?.role === 'cashier') {
            setRolePermissions((prev) => ({ ...prev, [row.role]: row.permissions }));
          }
        },
      )
      .subscribe();

    return () => { api.removeChannel(channel); };
  }, [currentUser, permissionBusinessId]);

  // The owner edits or deletes the custom role this person holds: apply it straight away.
  const customRoleId = currentUser?.customRole?.id;
  useEffect(() => {
    if (!customRoleId) return undefined;
    const channel = api
      .channel(`my_custom_role_${customRoleId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'business_custom_roles', filter: `id=eq.${customRoleId}` },
        (payload) => {
          const row = payload.new as { id?: string; name?: string; permissions?: string[] } | null;
          setCurrentUser((user) => {
            if (!user?.customRole || user.customRole.id !== customRoleId) return user;
            if (payload.eventType === 'DELETE' || !row?.id) return { ...user, customRole: null };
            return { ...user, customRole: { id: row.id, name: row.name ?? user.customRole.name, permissions: row.permissions ?? [] } };
          });
        },
      )
      .subscribe();
    return () => { api.removeChannel(channel); };
  }, [customRoleId]);

  // Subscribe to own profile changes (e.g. owner updates permission overrides)
  useEffect(() => {
    if (!currentUser?.id) return;
    const channel = api
      .channel(`profile_${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${currentUser.id}` },
        (payload) => {
          const updated = mapRow(payload.new as Record<string, unknown>);
          setCurrentUser((existing) => updated.businessAccess === 'assigned' && existing
            ? { ...updated, role: existing.role, customRole: existing.customRole }
            : updated);
        },
      )
      .subscribe();
    return () => { api.removeChannel(channel); };
  }, [currentUser?.id]);

  // Restore session on mount
  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await api.auth.getSession();
        if (session?.user?.id) {
          const { data: profile } = await api
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .single();
          if (profile) {
            const user = mapRow(profile);
            setCurrentUser(user);
          }
        }
      } catch (error) {
        console.warn('Using cached auth profile because session restore failed.', error);
      } finally {
        setSessionLoading(false);
      }
    })();
  }, []);

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    const normalizedEmail = email.toLowerCase().trim();
    setAuthLoading(true);
    try {
      const { data: authData, error: authError } = await api.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (authError || !authData.user) {
        const msg = authError?.message ?? '';
        if (msg.toLowerCase().includes('not confirmed') || msg.toLowerCase().includes('email_not_confirmed')) {
          return { success: false, error: 'Please confirm your email first. Open the confirmation link we emailed you, then sign in.' };
        }
        return { success: false, error: msg || 'Invalid email or password.' };
      }

      const { data: profile, error: profileError } = await api
        .from('profiles')
        .select('*')
        .eq('id', authData.user.id)
        .single();

      if (profileError || !profile) {
        await api.auth.signOut();
        return { success: false, error: 'No profile found for this account. Ask the owner to create one in the profiles table.' };
      }

      const user = mapRow(profile);

      if (user.role !== 'owner') {
        let hasActiveBusiness = false;
        let accessFailed = false;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const { data: accessible, error: accessError } = await api.rpc('get_accessible_businesses');
          accessFailed = Boolean(accessError);
          hasActiveBusiness = !accessError && Boolean(user.primaryBusinessId)
            && Array.isArray(accessible)
            && accessible.some((row: { id: string; status: string }) => row.id === user.primaryBusinessId && row.status === 'active');
          if (hasActiveBusiness) break;
          if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 450));
        }
        if (!hasActiveBusiness) {
          await api.auth.signOut();
          return { success: false, error: accessFailed
            ? 'Unable to verify business access right now. Check your connection and try again.'
            : 'You are not assigned to an active business. Ask your business owner to check your Assigned Business in Edit User.' };
        }
      }

      setCurrentUser(user);
      if (user.role === 'owner') setStoredActiveBusinessId(null);
      // Recorded when the first business is opened (see logBusinessOpened).
      markLoginForLog();
      return { success: true };
    } catch (error) {
      return { success: false, error: isNetworkError(error) ? 'No internet connection. Connect to the internet and try again.' : friendlyErrorMessage(error, 'Login failed.') };
    } finally {
      setAuthLoading(false);
    }
  };

  // reason 'inactivity' for the automatic sign-out; anything else (e.g. a click event) is a normal sign-out.
  const logout = async (reason?: unknown) => {
    if (currentUser) {
      const how = reason === 'inactivity' ? 'was signed out after 30 minutes of inactivity' : 'logged out';
      await writeLog(currentUser, { category: 'auth', action: 'logout', description: `${currentUser.name} (${ROLE_LABELS[currentUser.role].label}) ${how}` });
    }
    clearOpenBusinessLog();
    await api.auth.signOut().catch((error) => {
      console.warn('Unable to sign out on the server. Local session was cleared.', error);
    });
    setStoredActiveBusinessId(null);
    setCurrentUser(null);
  };

  // Lets exports, printing and settings record who did them.
  useEffect(() => { setActivityLogUser(currentUser); }, [currentUser]);

  // 30-minute inactivity auto-logout
  const logoutRef = useRef(logout);
  useEffect(() => { logoutRef.current = logout; });

  useEffect(() => {
    if (!currentUser) return;
    const TIMEOUT = 30 * 60 * 1000;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => logoutRef.current('inactivity'), TIMEOUT);
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [currentUser]);

  const updateAvatar = async (avatarUrl: string): Promise<{ success: boolean; error?: string }> => {
    const { data, error } = await api.rpc('update_own_profile_avatar', {
      next_avatar_url: sanitizeUrl(avatarUrl),
    });
    if (error) return { success: false, error: error.message };
    if (data) {
      const user = mapRow(data as Record<string, unknown>);
      setCurrentUser((existing) => user.businessAccess === 'assigned' && existing
        ? { ...user, role: existing.role, customRole: existing.customRole }
        : user);
    }
    return { success: true };
  };

  const updatePassword = async (nextPassword: string): Promise<{ success: boolean; error?: string }> => {
    if (!currentUser) return { success: false, error: 'No active user session.' };
    if (nextPassword.length < 10) return { success: false, error: 'Password must be at least 10 characters.' };
    const { error } = await api.auth.updateUser({ password: nextPassword });
    if (error) return { success: false, error: error.message };
    return { success: true };
  };

  const hasPermission = (permission: string): boolean => {
    // An access level ('inventory.edit') only counts while the page itself is allowed.
    const dot = permission.indexOf('.');
    if (dot > 0 && !hasPermissionKey(permission.slice(0, dot))) return false;
    return hasPermissionKey(permission);
  };

  const hasPermissionKey = (permission: string): boolean => {
    if (!currentUser) return false;
    if (currentUser.role === 'owner') return true;
    if (currentUser.role === 'cashier' && NEVER_FOR_CASHIER.includes(permission)) return false;
    const { granted, revoked } = currentUser.permissionOverrides;
    if (revoked.includes(permission)) return false;
    if (granted.includes(permission)) return true;
    if (currentUser.customRole) return currentUser.customRole.permissions.includes(permission);
    return rolePermissions[currentUser.role as 'manager' | 'cashier']?.includes(permission) ?? false;
  };

  // Export helpers outside React check this before downloading or printing data.
  const canExport = hasPermission('export');
  useEffect(() => { setExportAllowed(canExport); }, [canExport]);

  return createElement(
    AuthContext.Provider,
    {
      value: {
        currentUser,
        isAuthenticated: currentUser !== null,
        sessionLoading,
        authLoading,
        rolePermissions,
        login,
        logout,
        updateAvatar,
        updatePassword,
        activateBusiness,
        hasPermission,
      },
    },
    children,
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
