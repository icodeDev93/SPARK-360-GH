/* eslint-disable react-refresh/only-export-components */
// Where the signed-in person's owner stands (trial, subscribed, payment due, read-only), for the
// banners and the read-only gate on exports, downloads and printing.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useBusiness } from '@/contexts/BusinessContext';
import { subscriptionApi, type SubscriptionNotice } from '@/lib/subscription';
import { setReadOnlyAudience, setReadOnlyReason, setSubscriptionExpired } from '@/lib/readOnlyGate';

interface SubscriptionContextValue {
  notice: SubscriptionNotice | null;
  /** True while the open business can be viewed but not changed. */
  readOnly: boolean;
  refresh: () => Promise<void>;
}

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);
const REFRESH_MS = 5 * 60 * 1000;
// Pages outside a business: the notice describes the signed-in person's own account.
const OWNER_LEVEL_PATHS = new Set(['/businesses', '/subscription', '/pricing', '/support', '/login', '/register', '/accept-invite']);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { currentUser } = useAuth();
  const { activeBusiness } = useBusiness();
  const [notice, setNotice] = useState<SubscriptionNotice | null>(null);
  const { pathname } = useLocation();
  const inBusiness = !OWNER_LEVEL_PATHS.has(pathname.replace(/\/+$/, '') || '/');
  const businessId = inBusiness && activeBusiness?.status === 'active' ? activeBusiness.id : null;
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    if (!currentUser) {
      setNotice(null);
      return;
    }
    const id = ++requestId.current;
    try {
      const next = await subscriptionApi.notice(businessId);
      if (id === requestId.current) setNotice(next);
    } catch {
      // Keep the last known notice; the database still enforces read-only.
    }
  }, [businessId, currentUser]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const readOnly = notice?.business_writable === false;
  useEffect(() => {
    setReadOnlyReason(readOnly ? notice?.read_only_reason ?? 'subscription_ended' : null);
    setSubscriptionExpired(notice?.state === 'due' || notice?.state === 'read_only');
  }, [notice, readOnly]);

  useEffect(() => {
    setReadOnlyAudience(currentUser?.role === 'cashier');
  }, [currentUser?.role]);

  const value = useMemo(() => ({ notice, readOnly, refresh }), [notice, readOnly, refresh]);
  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}

export function useSubscription() {
  const context = useContext(SubscriptionContext);
  if (!context) throw new Error('useSubscription must be used within SubscriptionProvider');
  return context;
}
