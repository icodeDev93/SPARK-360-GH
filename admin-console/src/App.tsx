import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@/lib/api';
import { api } from '@/lib/api';
import type { BusinessRow, BusinessStatus, BusinessUserRow, PlatformAdminRow, ProfileRow } from '@/types';
import { navItems, type PageKey } from '@/lib/nav';
import type { StatusAction, StatusFilter } from '@/lib/status';
import { Sidebar } from '@/components/layout/Sidebar';
import { MobileNav } from '@/components/layout/MobileNav';
import { Topbar } from '@/components/layout/Topbar';
import { Alert } from '@/components/ui/Alert';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { BusinessTypeDialog } from '@/components/business/BusinessTypeDialog';
import { businessTypeLabel } from '@/lib/businessType';
import { FullPageMessage } from '@/components/ui/FullPageMessage';
import { LoginScreen } from '@/pages/LoginScreen';
import { Dashboard } from '@/pages/Dashboard';
import { ApprovalsPage } from '@/pages/ApprovalsPage';
import { BusinessesPage } from '@/pages/BusinessesPage';
import { UsersPage } from '@/pages/UsersPage';
import { SubscriptionsPage } from '@/pages/SubscriptionsPage';
import { PlansPage } from '@/pages/PlansPage';
import { adminSubscriptionApi } from '@/lib/subscriptionAdmin';
import { NOTIFICATIONS_EVENT, adminSupportApi, type AppNotification } from '@/lib/alerts';
import { SupportPage } from '@/pages/SupportPage';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [admin, setAdmin] = useState<PlatformAdminRow | null>(null);
  const [accessError, setAccessError] = useState('');
  // Current page lives in the URL hash (#approvals, #support/<conversation id> …) so it can be
  // linked to (from notifications and emails) and the back button works.
  const routeFromHash = (): { page: PageKey; sub: string | null } => {
    const [key, sub] = window.location.hash.replace('#', '').split('/') as [PageKey, string | undefined];
    return navItems.some((item) => item.key === key) ? { page: key, sub: sub || null } : { page: 'dashboard', sub: null };
  };
  const [route, setRoute] = useState(routeFromHash);
  const page = route.page;
  const navigate = (next: PageKey, sub: string | null = null) => {
    const hash = sub ? `#${next}/${sub}` : `#${next}`;
    if (hash !== window.location.hash) window.history.pushState(null, '', hash);
    setRoute({ page: next, sub });
    window.scrollTo({ top: 0 });
  };
  const setPage = (next: PageKey) => navigate(next);
  /** Opens a notification's link: "#subscriptions", "#support/<id>". */
  const openLink = (link: string) => {
    const [key, sub] = link.replace('#', '').split('/');
    if (navItems.some((item) => item.key === key)) navigate(key as PageKey, sub || null);
  };
  useEffect(() => {
    const onPop = () => setRoute(routeFromHash());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [businesses, setBusinesses] = useState<BusinessRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [memberships, setMemberships] = useState<BusinessUserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionId, setActionId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);
  const [typeTarget, setTypeTarget] = useState<BusinessRow | null>(null);
  const [confirming, setConfirming] = useState<{ business: BusinessRow; action: StatusAction } | null>(null);
  const [paymentsWaiting, setPaymentsWaiting] = useState(0);
  const [supportWaiting, setSupportWaiting] = useState(0);
  const showNotice = useCallback((text: string) => { setError(''); setNotice(text); }, []);
  const showError = useCallback((text: string) => { setNotice(''); setError(text); }, []);

  useEffect(() => {
    api.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoading(false);
    });

    const { data: listener } = api.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAdmin(null);
      setAccessError('');
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  const profileById = useMemo(() => {
    const map = new Map<string, ProfileRow>();
    profiles.forEach((profile) => map.set(profile.id, profile));
    return map;
  }, [profiles]);

  const businessCountByOwner = useMemo(() => {
    const map = new Map<string, number>();
    businesses
      .filter((business) => business.status !== 'archived')
      .forEach((business) => map.set(business.owner_id, (map.get(business.owner_id) ?? 0) + 1));
    return map;
  }, [businesses]);

  const loadConsole = async () => {
    if (!session?.user) return;
    setLoading(true);
    setError('');
    setNotice('');

    const { data: adminRow, error: adminError } = await api
      .from('platform_admins')
      .select('*')
      .eq('user_id', session.user.id)
      .eq('is_active', true)
      .maybeSingle();

    if (adminError) {
      setAccessError(adminError.message);
      setLoading(false);
      return;
    }

    if (!adminRow) {
      setAccessError('Your account is not enabled as a platform admin.');
      setLoading(false);
      return;
    }

    setAdmin(adminRow as PlatformAdminRow);

    const [businessRes, profileRes, memberRes] = await Promise.all([
      api.from('businesses').select('*').order('created_at', { ascending: false }),
      api.from('profiles').select('id,name,email,role,phone,address,status,account_owner_id,created_at').order('created_at', { ascending: false }),
      api.from('business_users').select('*').order('created_at', { ascending: false }),
    ]);

    if (businessRes.error) setError(businessRes.error.message);
    else setBusinesses((businessRes.data ?? []) as BusinessRow[]);

    if (profileRes.error) setError(profileRes.error.message);
    else setProfiles((profileRes.data ?? []) as ProfileRow[]);

    if (memberRes.error) setError(memberRes.error.message);
    else setMemberships((memberRes.data ?? []) as BusinessUserRow[]);

    adminSubscriptionApi.payments('pending').then((rows) => setPaymentsWaiting(rows.length)).catch(() => undefined);
    adminSupportApi.tickets('open').then((data) => setSupportWaiting(data.waiting)).catch(() => undefined);

    setLastLoadedAt(Date.now());
    setLoading(false);
  };

  useEffect(() => {
    if (!sessionLoading && session) loadConsole();
  }, [sessionLoading, session?.user?.id]);

  // New payments and support messages arrive live (see NotificationBell): keep the badges up to date.
  useEffect(() => {
    if (!admin) return;
    const onAlert = (e: Event) => {
      const items = (e as CustomEvent<AppNotification[]>).detail;
      if (items.some((n) => n.kind === 'payment_submitted')) {
        adminSubscriptionApi.payments('pending').then((rows) => setPaymentsWaiting(rows.length)).catch(() => undefined);
      }
      if (items.some((n) => n.kind === 'support_message')) {
        adminSupportApi.tickets('open').then((data) => setSupportWaiting(data.waiting)).catch(() => undefined);
      }
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onAlert);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onAlert);
  }, [admin]);

  const statusCounts = useMemo(() => {
    const counts: Record<BusinessStatus, number> = { pending: 0, active: 0, inactive: 0, archived: 0 };
    businesses.forEach((business) => {
      counts[business.status] += 1;
    });
    return counts;
  }, [businesses]);

  const pendingBusinesses = useMemo(() => businesses.filter((business) => business.status === 'pending'), [businesses]);

  const filteredBusinesses = useMemo(() => {
    const q = search.toLowerCase().trim();
    return businesses.filter((business) => {
      const owner = profileById.get(business.owner_id);
      const matchesStatus = statusFilter === 'all' || business.status === statusFilter;
      const matchesSearch =
        !q ||
        business.business_name.toLowerCase().includes(q) ||
        (business.address ?? '').toLowerCase().includes(q) ||
        (owner?.name ?? '').toLowerCase().includes(q) ||
        (owner?.email ?? '').toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [businesses, profileById, search, statusFilter]);

  const owners = useMemo(() => profiles.filter((profile) => profile.role === 'owner'), [profiles]);

  const staffCountByOwner = useMemo(() => {
    const map = new Map<string, number>();
    profiles.forEach((p) => { if (p.role !== 'owner' && p.account_owner_id) map.set(p.account_owner_id, (map.get(p.account_owner_id) ?? 0) + 1); });
    return map;
  }, [profiles]);

  const updateBusinessStatus = async (business: BusinessRow, status: BusinessStatus) => {
    setActionId(`${business.id}:${status}`);
    setError('');
    setNotice('');

    const { error: updateError } = await api
      .from('businesses')
      .update({
        status,
        archived_at: status === 'archived' ? new Date().toISOString() : null,
      })
      .eq('id', business.id);

    if (updateError) {
      setError(updateError.message);
      setActionId('');
      return;
    }

    setBusinesses((prev) =>
      prev.map((item) =>
        item.id === business.id
          ? { ...item, status, archived_at: status === 'archived' ? new Date().toISOString() : null }
          : item,
      ),
    );
    const verb: Record<BusinessStatus, string> = { active: business.status === 'pending' ? 'approved' : 'reactivated', inactive: business.status === 'pending' ? 'declined' : 'deactivated', archived: 'archived', pending: 'moved back to pending' };
    setNotice(`${business.business_name} ${verb[status]}.`);
    setActionId('');
  };

  const handleAction = (business: BusinessRow, action: StatusAction) => {
    if (action.confirm) setConfirming({ business, action });
    else void updateBusinessStatus(business, action.to);
  };

  const openBusinesses = (filter: StatusFilter) => {
    setStatusFilter(filter);
    setSearch('');
    setPage('businesses');
  };

  const signOut = async () => {
    await api.auth.signOut();
    setSession(null);
    setAdmin(null);
    setBusinesses([]);
    setProfiles([]);
    setMemberships([]);
  };

  if (sessionLoading) {
    return <FullPageMessage icon="ri-loader-4-line animate-spin" title="Loading console" text="Checking your session." />;
  }

  // A password reset link always opens the reset form, even in a browser that is still signed in.
  if (!session || new URLSearchParams(window.location.search).has('reset_token')) return <LoginScreen />;

  if (accessError) {
    return (
      <FullPageMessage
        icon="ri-shield-user-line"
        title="Admin access required"
        text={accessError}
        actionLabel="Sign out"
        onAction={signOut}
      />
    );
  }

  if (!admin && loading) {
    return <FullPageMessage icon="ri-loader-4-line animate-spin" title="Loading console" text="Preparing platform data." />;
  }

  const email = session.user.email ?? '';

  return (
    <div className="min-h-screen bg-[rgb(var(--page-bg))]">
      <Sidebar page={page} pendingCount={pendingBusinesses.length} paymentsCount={paymentsWaiting} supportCount={supportWaiting} email={email} admin={admin} onNavigate={setPage} onSignOut={signOut} />

      <main className="lg:pl-64">
        <Topbar page={page} email={email} userId={session.user.id} onOpenLink={openLink} loading={loading} lastLoadedAt={lastLoadedAt} onRefresh={loadConsole} onSignOut={signOut} />

        <section className="mx-auto max-w-[1400px] p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8">
          {page === 'dashboard' && (
            <Dashboard
              businesses={businesses}
              profiles={profiles}
              memberships={memberships}
              statusCounts={statusCounts}
              profileById={profileById}
              actionId={actionId}
              onAction={handleAction}
              onOpenApprovals={() => setPage('approvals')}
              onOpenBusinesses={openBusinesses}
              onOpenOwners={() => setPage('users')}
            />
          )}

          {page === 'approvals' && (
            <ApprovalsPage businesses={pendingBusinesses} profileById={profileById} actionId={actionId} onAction={handleAction} onChangeType={setTypeTarget} />
          )}

          {page === 'businesses' && (
            <BusinessesPage
              businesses={filteredBusinesses}
              totalCount={businesses.length}
              statusCounts={statusCounts}
              profileById={profileById}
              actionId={actionId}
              search={search}
              statusFilter={statusFilter}
              onSearch={setSearch}
              onStatusFilter={setStatusFilter}
              onAction={handleAction}
              onChangeType={setTypeTarget}
            />
          )}

          {page === 'users' && <UsersPage owners={owners} businessCountByOwner={businessCountByOwner} staffCountByOwner={staffCountByOwner} />}

          {page === 'subscriptions' && <SubscriptionsPage onNotice={showNotice} onError={showError} onPendingCount={setPaymentsWaiting} />}

          {page === 'support' && (
            <SupportPage
              userId={session.user.id}
              ticketId={route.sub}
              onOpenTicket={(id) => navigate('support', id)}
              onError={showError}
              onWaitingCount={setSupportWaiting}
            />
          )}

          {page === 'plans' && <PlansPage onNotice={showNotice} onError={showError} />}
        </section>
      </main>

      <MobileNav page={page} pendingCount={pendingBusinesses.length} paymentsCount={paymentsWaiting} supportCount={supportWaiting} onNavigate={setPage} />

      {/* Toasts */}
      <div className="pointer-events-none fixed bottom-20 right-4 z-[1050] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 lg:bottom-6 lg:right-6">
        {notice && <Alert kind="success" text={notice} onClose={() => setNotice('')} />}
        {error && <Alert kind="error" text={error} onClose={() => setError('')} />}
      </div>

      {typeTarget && (
        <BusinessTypeDialog
          business={typeTarget}
          onClose={() => setTypeTarget(null)}
          onChanged={(business, type, converted) => {
            setBusinesses((current) => current.map((b) => (b.id === business.id ? { ...b, business_type: type } : b)));
            setTypeTarget(null);
            showNotice(
              `${business.business_name} is now ${businessTypeLabel(type)}.`
              + (converted > 0 ? ` ${converted} made-to-order item${converted === 1 ? ' is' : 's are'} counted as stock again.` : ''),
            );
          }}
        />
      )}

      {confirming?.action.confirm && (
        <ConfirmDialog
          title={confirming.action.confirm.title}
          text={`${confirming.business.business_name}: ${confirming.action.confirm.text}`}
          confirmLabel={confirming.action.confirm.confirmLabel}
          busy={actionId === `${confirming.business.id}:${confirming.action.to}`}
          onCancel={() => setConfirming(null)}
          onConfirm={async () => {
            await updateBusinessStatus(confirming.business, confirming.action.to);
            setConfirming(null);
          }}
        />
      )}
    </div>
  );
}
