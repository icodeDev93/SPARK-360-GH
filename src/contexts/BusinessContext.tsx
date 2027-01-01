/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { sanitizeEmail, sanitizeText, sanitizeUrl } from '@/lib/sanitize';
import { getStoredActiveBusinessId, setStoredActiveBusinessId } from '@/lib/businessScope';
import { reportAppError } from '@/lib/appErrors';
import { logBusinessOpened } from '@/lib/activityLog';

export interface BusinessRecord {
  id: string;
  ownerId: string;
  businessName: string;
  legalName: string;
  phone: string;
  email: string;
  address: string;
  logoUrl: string;
  status: 'pending' | 'active' | 'inactive' | 'archived';
  archivedAt: string | null;
  createdAt: string;
  businessType: BusinessType;
  /** Switched on in Settings: shows the Deliveries page and the till's delivery option. */
  offersDelivery: boolean;
  /** Restaurants: switched on in Settings to use the kitchen screen and kitchen tickets. */
  usesKitchen: boolean;
}

/** True when the open business is a restaurant that has switched the kitchen screen on. */
export function usesKitchenScreen(business: Pick<BusinessRecord, 'businessType' | 'usesKitchen'> | null | undefined): boolean {
  return business?.businessType === 'restaurant' && business.usesKitchen === true;
}

/** Restaurant / Food, or Shop / General business. Chosen when the business is added. */
export type BusinessType = 'general' | 'restaurant';

export const BUSINESS_TYPES: { value: BusinessType; label: string; examples: string }[] = [
  { value: 'restaurant', label: 'Restaurant / Food', examples: 'Restaurants, chop bars, fast food, cafés, bakeries' },
  { value: 'general', label: 'Shop / General business', examples: 'Shops, supermarkets, pharmacies, wholesale and everything else' },
];

export function businessTypeLabel(type: BusinessType | undefined | null): string {
  return type === 'restaurant' ? 'Restaurant / Food' : 'Shop / General business';
}

interface BusinessContextValue {
  businesses: BusinessRecord[];
  activeBusiness: BusinessRecord | null;
  activeBusinessId: string | null;
  loading: boolean;
  loadError: string;
  selectBusiness: (businessId: string) => Promise<void>;
  refreshBusinesses: (showLoading?: boolean) => Promise<void>;
  createBusiness: (input: BusinessInput) => Promise<{ success: boolean; error?: string }>;
  updateBusiness: (businessId: string, input: BusinessInput) => Promise<{ success: boolean; error?: string }>;
  archiveBusiness: (businessId: string) => Promise<{ success: boolean; error?: string }>;
  /** Owner only: switch deliveries on or off for a business. */
  setBusinessDelivery: (businessId: string, enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  /** Owner only: switch the kitchen screen on or off for a restaurant. */
  setBusinessKitchen: (businessId: string, enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  /**
   * Whether this person may use the business list (and the "All businesses" way back): owners
   * always; staff only when they belong to 2 or more active businesses and are a manager in at least
   * one of them (a person can be a manager in one business and a cashier in another). A manager
   * with one business, and cashiers, go straight into their business. Null while being worked out.
   */
  canChooseBusiness: boolean | null;
}

export interface BusinessInput {
  businessName: string;
  legalName?: string;
  phone?: string;
  email?: string;
  address?: string;
  logoUrl?: string;
  /** Only used while the business is waiting for approval; locked after that. */
  businessType?: BusinessType;
}

type BusinessRow = {
  id: string;
  owner_id: string;
  business_name: string;
  legal_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  logo_url: string | null;
  status: 'pending' | 'active' | 'inactive' | 'archived';
  archived_at: string | null;
  created_at: string;
  business_type?: string | null;
  offers_delivery?: boolean | null;
  uses_kitchen?: boolean | null;
};

const BusinessContext = createContext<BusinessContextValue | null>(null);
const BUSINESS_CACHE_PREFIX = 'bizzyapp:businesses:';
const visibleBusinessStatuses = new Set<BusinessRecord['status']>(['active', 'pending', 'inactive']);

const mapBusiness = (row: BusinessRow): BusinessRecord => ({
  id: row.id,
  ownerId: row.owner_id,
  businessName: row.business_name,
  legalName: row.legal_name ?? '',
  phone: row.phone ?? '',
  email: row.email ?? '',
  address: row.address ?? '',
  logoUrl: row.logo_url ?? '',
  status: row.status,
  archivedAt: row.archived_at,
  createdAt: row.created_at,
  businessType: row.business_type === 'restaurant' ? 'restaurant' : 'general',
  offersDelivery: row.offers_delivery === true,
  usesKitchen: row.uses_kitchen === true,
});

const cleanBusiness = (input: BusinessInput) => ({
  business_name: sanitizeText(input.businessName),
  legal_name: sanitizeText(input.legalName ?? ''),
  phone: sanitizeText(input.phone ?? ''),
  email: sanitizeEmail(input.email ?? ''),
  address: sanitizeText(input.address ?? ''),
  logo_url: sanitizeUrl(input.logoUrl ?? ''),
});

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function isUserBusy(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

function businessCacheKey(userId: string) {
  return `${BUSINESS_CACHE_PREFIX}${userId}`;
}

function loadCachedBusinesses(userId: string): BusinessRecord[] {
  try {
    const raw = sessionStorage.getItem(businessCacheKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedBusinesses(userId: string, records: BusinessRecord[]) {
  sessionStorage.setItem(businessCacheKey(userId), JSON.stringify(records));
}

export function BusinessProvider({ children }: { children: ReactNode }) {
  const { currentUser, sessionLoading, logout, activateBusiness } = useAuth();
  const navigate = useNavigate();
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(() => getStoredActiveBusinessId());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const refreshBusinesses = useCallback(async (showLoading = true) => {
    if (!currentUser) {
      setBusinesses([]);
      setActiveBusinessId(null);
      setStoredActiveBusinessId(null);
      setLoadError('');
      setLoading(false);
      return;
    }

    const cachedBusinesses = loadCachedBusinesses(currentUser.id)
      .filter((business) => visibleBusinessStatuses.has(business.status));
    if (cachedBusinesses.length) {
      setBusinesses(cachedBusinesses);
    }

    if (showLoading) setLoading(true);
    setLoadError('');

    let data: unknown[] | null = null;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const response = await api.rpc('get_accessible_businesses');

      if (!response.error) {
        data = response.data ?? [];
        const assignedBusinessVisible = currentUser.role === 'owner'
          || data.some((row) => (row as BusinessRow).id === currentUser.primaryBusinessId);
        if ((data.length > 0 && assignedBusinessVisible) || attempt === 3) break;
      } else {
        lastError = response.error;
      }

      if (attempt < 3) await wait(attempt * 450);
    }

    if (lastError && data === null) {
      console.error(lastError);
      // A background refresh (after a save, or the periodic one) keeps what is on screen instead of
      // dropping the person out of their business over a brief network problem.
      if (!showLoading) return;
      if (cachedBusinesses.length && !navigator.onLine) {
        setBusinesses(cachedBusinesses);
        setLoadError('Showing the last saved business list because the live database could not be reached.');
        const stored = getStoredActiveBusinessId();
        const nextActive = stored && cachedBusinesses.some((business) => business.id === stored && business.status === 'active') ? stored : null;
        setActiveBusinessId(nextActive);
        setStoredActiveBusinessId(nextActive);
      } else {
        setBusinesses([]);
        setActiveBusinessId(null);
        setStoredActiveBusinessId(null);
        setLoadError('Unable to load businesses from the live database. Check your connection and try again.');
      }
      setLoading(false);
      return;
    }

    const nextBusinesses = (data ?? [])
      .map((row) => mapBusiness(row as BusinessRow))
      .filter((business) => visibleBusinessStatuses.has(business.status));

    setBusinesses(nextBusinesses);
    saveCachedBusinesses(currentUser.id, nextBusinesses);

    const activeBusinesses = nextBusinesses.filter((business) => business.status === 'active');

    if (
      currentUser.role !== 'owner'
      && currentUser.primaryBusinessId
      && !activeBusinesses.some((business) => business.id === currentUser.primaryBusinessId)
    ) {
      setLoading(false);
      await logout();
      navigate('/login', { replace: true, state: { reason: 'business-deactivated' } });
      return;
    }

    const stored = getStoredActiveBusinessId();
    const assignedBusiness = currentUser.role !== 'owner' && currentUser.primaryBusinessId
      && activeBusinesses.some((business) => business.id === currentUser.primaryBusinessId)
      ? currentUser.primaryBusinessId
      : null;
    const storedBusiness = stored && activeBusinesses.some((business) => business.id === stored) ? stored : null;
    const nextActive = currentUser.role === 'owner'
      ? storedBusiness
      : storedBusiness || assignedBusiness || activeBusinesses[0]?.id || null;
    setActiveBusinessId(nextActive);
    setStoredActiveBusinessId(nextActive);
    setLoading(false);
  }, [currentUser, logout, navigate]);

  useEffect(() => {
    if (sessionLoading) return;
    refreshBusinesses();
  }, [refreshBusinesses, sessionLoading]);

  useEffect(() => {
    if (sessionLoading || !currentUser) return undefined;

    const refreshVisibleBusinesses = () => {
      if (!document.hidden && !isUserBusy()) void refreshBusinesses(false);
    };

    window.addEventListener('focus', refreshVisibleBusinesses);
    window.addEventListener('online', refreshVisibleBusinesses);
    document.addEventListener('visibilitychange', refreshVisibleBusinesses);
    const intervalId = window.setInterval(refreshVisibleBusinesses, 30_000);

    return () => {
      window.removeEventListener('focus', refreshVisibleBusinesses);
      window.removeEventListener('online', refreshVisibleBusinesses);
      document.removeEventListener('visibilitychange', refreshVisibleBusinesses);
      window.clearInterval(intervalId);
    };
  }, [currentUser, refreshBusinesses, sessionLoading]);

  const selectBusiness = useCallback(async (businessId: string) => {
    const business = businesses.find((item) => item.id === businessId);
    if (!business || business.status !== 'active') return;
    const activated = await activateBusiness(businessId);
    if (!activated) {
      const message = 'Your membership for this business could not be verified. Refresh the business list or ask the owner to check your access.';
      setLoadError(message);
      reportAppError('Unable to switch business', message);
      return;
    }
    setLoadError('');
    setActiveBusinessId(businessId);
    setStoredActiveBusinessId(businessId);
    navigate('/', { replace: true });
  }, [activateBusiness, businesses, navigate]);

  const createBusiness = async (input: BusinessInput) => {
    if (!currentUser || currentUser.role !== 'owner') return { success: false, error: 'Only owner can create businesses.' };
    const row = cleanBusiness(input);
    if (!row.business_name) return { success: false, error: 'Business name is required.' };
    if (!row.address) return { success: false, error: 'Business address is required.' };
    const { error } = await api.from('businesses').insert({
      owner_id: currentUser.id,
      ...row,
      business_type: input.businessType === 'restaurant' ? 'restaurant' : 'general',
    });
    if (error) return { success: false, error: error.message };
    await refreshBusinesses(false);
    return { success: true };
  };

  const updateBusiness = async (businessId: string, input: BusinessInput) => {
    if (!currentUser || currentUser.role !== 'owner') return { success: false, error: 'Only owner can update businesses.' };
    const row = cleanBusiness(input);
    if (!row.business_name) return { success: false, error: 'Business name is required.' };
    if (!row.address) return { success: false, error: 'Business address is required.' };
    const existing = businesses.find((business) => business.id === businessId);
    if (input.businessType && existing && input.businessType !== existing.businessType) {
      // The database only allows this while the business is waiting for approval.
      const typeResult = await api.rpc('set_business_type', { p_business: businessId, p_type: input.businessType });
      if (typeResult.error) return { success: false, error: typeResult.error.message };
    }
    // Owners can edit the other details only once the business is active.
    if (existing?.status === 'pending') {
      await refreshBusinesses(false);
      if (row.business_name !== existing.businessName || row.address !== existing.address) {
        return { success: false, error: 'The name and address can be changed after the business is approved.' };
      }
      return { success: true };
    }
    const { error } = await api.from('businesses').update(row).eq('id', businessId);
    if (error) return { success: false, error: error.message };
    await refreshBusinesses(false);
    return { success: true };
  };

  const archiveBusiness = async (businessId: string) => {
    if (!currentUser || currentUser.role !== 'owner') return { success: false, error: 'Only owner can archive businesses.' };
    const { error } = await api
      .from('businesses')
      .update({ status: 'archived', archived_at: new Date().toISOString() })
      .eq('id', businessId);
    if (error) return { success: false, error: error.message };
    if (activeBusinessId === businessId) {
      setActiveBusinessId(null);
      setStoredActiveBusinessId(null);
    }
    await refreshBusinesses(false);
    return { success: true };
  };

  const setBusinessDelivery = async (businessId: string, enabled: boolean) => {
    const { error } = await api.rpc('set_business_delivery', { p_business: businessId, p_enabled: enabled });
    if (error) return { success: false, error: error.message };
    await refreshBusinesses(false);
    return { success: true };
  };

  const setBusinessKitchen = async (businessId: string, enabled: boolean) => {
    const { error } = await api.rpc('set_business_kitchen', { p_business: businessId, p_enabled: enabled });
    if (error) return { success: false, error: error.message };
    await refreshBusinesses(false);
    return { success: true };
  };

  // Roles are per business, so look at every membership rather than the open business's role.
  const [managerBusinessIds, setManagerBusinessIds] = useState<string[] | null>(null);
  const userId = currentUser?.id;
  const isAccountOwner = currentUser?.role === 'owner' || currentUser?.businessAccess === 'all';
  useEffect(() => {
    if (!userId) { setManagerBusinessIds(null); return; }
    if (isAccountOwner) { setManagerBusinessIds([]); return; }
    let cancelled = false;
    void api.from('business_users').select('business_id').eq('user_id', userId).eq('role', 'manager')
      .then(({ data, error }) => {
        if (cancelled) return;
        // On error, fall back to the open business's role (decided below) rather than locking anyone out.
        setManagerBusinessIds(error ? [] : (data ?? []).map((row: { business_id: string }) => row.business_id));
      });
    return () => { cancelled = true; };
  }, [userId, isAccountOwner, businesses]);
  const activeIds = businesses.filter((business) => business.status === 'active').map((business) => business.id);
  const canChooseBusiness = !currentUser ? null
    : isAccountOwner ? true
    : activeIds.length < 2 ? (loading ? null : false)
    : managerBusinessIds === null ? null
    : managerBusinessIds.some((id) => activeIds.includes(id));

  const activeBusiness = useMemo(
    () => businesses.find((business) => business.id === activeBusinessId) ?? null,
    [activeBusinessId, businesses],
  );

  // Activity Log: "logged in and opened Accra Mart", then "opened Kumasi Mart" on each switch.
  useEffect(() => {
    if (currentUser && activeBusiness?.status === 'active') {
      logBusinessOpened(currentUser, activeBusiness.id, activeBusiness.businessName);
    }
  }, [currentUser, activeBusiness]);

  return (
    <BusinessContext.Provider
      value={{
        businesses,
        activeBusiness,
        activeBusinessId,
        loading,
        loadError,
        selectBusiness,
        refreshBusinesses,
        createBusiness,
        updateBusiness,
        archiveBusiness,
        setBusinessDelivery,
        setBusinessKitchen,
        canChooseBusiness,
      }}
    >
      {children}
    </BusinessContext.Provider>
  );
}

export function useBusiness() {
  const context = useContext(BusinessContext);
  if (!context) throw new Error('useBusiness must be used within BusinessProvider');
  return context;
}
