import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useSidebar } from '@/contexts/SidebarContext';
import { useBusiness, usesKitchenScreen } from '@/contexts/BusinessContext';
import { pageLabel } from '@/lib/restaurantLabels';

interface NavItem {
  path: string;
  label: string;
  icon: string;
  exact?: boolean;
  badge?: string;
  permission?: string;
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Overview',
    items: [
      { path: '/', label: 'Dashboard', icon: 'ri-dashboard-3-line', exact: true, permission: 'dashboard' },
      { path: '/analytics', label: 'Analytics & Reports', icon: 'ri-pie-chart-2-line', permission: 'reports' },
    ],
  },
  {
    label: 'Sell',
    items: [
      { path: '/pos', label: 'Sales (POS)', icon: 'ri-shopping-cart-2-line', badge: 'Live', permission: 'pos' },
      { path: '/kitchen', label: 'Kitchen', icon: 'ri-restaurant-line', permission: 'kitchen' },
      { path: '/deliveries', label: 'Deliveries', icon: 'ri-e-bike-2-line', permission: 'deliveries' },
      { path: '/sales-history', label: 'Sales History', icon: 'ri-receipt-line', permission: 'sales-history' },
      { path: '/customers', label: 'Customers', icon: 'ri-group-line', permission: 'customers' },
      { path: '/credit', label: 'Credit Invoices', icon: 'ri-hand-coin-line', permission: 'credit' },
    ],
  },
  {
    label: 'Stock & money',
    items: [
      { path: '/inventory', label: 'Inventory', icon: 'ri-archive-drawer-line', permission: 'inventory' },
      { path: '/suppliers', label: 'Purchases & Supplies', icon: 'ri-store-3-line', permission: 'purchases' },
      { path: '/stock-transfer', label: 'Stock Transfer', icon: 'ri-arrow-left-right-line', permission: 'stock-transfer' },
      { path: '/expenses', label: 'Expenses', icon: 'ri-wallet-3-line', permission: 'expenses' },
      { path: '/payroll', label: 'Payroll', icon: 'ri-money-dollar-box-line', permission: 'payroll' },
      { path: '/bank-deposit', label: 'Bank Deposit', icon: 'ri-bank-card-line', permission: 'bank-deposit' },
    ],
  },
];

const SYSTEM_ITEMS: NavItem[] = [
  { path: '/users', label: 'User Management', icon: 'ri-user-settings-line', permission: 'users' },
  { path: '/settings', label: 'Settings', icon: 'ri-settings-3-line', permission: 'settings' },
];

export default function Sidebar() {
  const { hasPermission, currentUser } = useAuth();
  const { businesses, activeBusinessId, activeBusiness, selectBusiness, canChooseBusiness } = useBusiness();
  const { isOpen, isCollapsed, close, toggleCollapsed } = useSidebar();
  const navigate = useNavigate();

  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  const groups = NAV_GROUPS
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => !item.permission || hasPermission(item.permission))
        // Deliveries only show once the business has switched them on in Settings.
        .filter((item) => item.path !== '/deliveries' || activeBusiness?.offersDelivery === true)
        // The kitchen screen is for restaurants that have switched it on in Settings.
        .filter((item) => item.path !== '/kitchen' || usesKitchenScreen(activeBusiness))
        // Restaurants use their own names for some pages (e.g. Orders, Menu & Stock).
        .map((item) => ({
          ...item,
          label: pageLabel(item.path, item.label, isRestaurant),
          ...(isRestaurant && item.path === '/inventory' ? { icon: 'ri-restaurant-2-line' } : {}),
        })),
    }))
    .filter((group) => group.items.length > 0);
  const systemItems: NavItem[] = [
    ...SYSTEM_ITEMS.filter((item) => !item.permission || hasPermission(item.permission)),
    ...(hasPermission('logs') ? [{ path: '/logs', label: 'Activity Log', icon: 'ri-file-list-3-line' }] : []),
  ];
  if (systemItems.length > 0) groups.push({ label: 'System', items: systemItems });

  const activeMemberships = businesses.filter((business) => business.status === 'active');
  // Owners and managers (in any of their businesses) can always go back to the business list;
  // people who are only cashiers stay in their business.
  const canReturnToBusinessSelection = canChooseBusiness === true;
  const canSwitchHere = canReturnToBusinessSelection && activeMemberships.length > 1;
  const businessName = activeBusiness?.businessName ?? 'Select Business';
  const businessInitials = businessName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('');

  const handleViewBusinesses = () => {
    navigate('/businesses');
    close();
  };

  const hideWhenCollapsed = isCollapsed ? 'lg:hidden' : '';

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] z-[25] lg:hidden" onClick={close} />
      )}

      <aside
        className={`fixed left-0 top-0 h-screen bg-gradient-to-b from-indigo-600 to-indigo-700 border-r border-indigo-700 flex flex-col z-30 transition-[width,transform] duration-200 ease-out ${isCollapsed ? 'lg:w-[76px]' : 'lg:w-64'} w-64 ${isOpen ? 'translate-x-0 shadow-2xl lg:shadow-none' : '-translate-x-full'} lg:translate-x-0`}
      >
        {/* Brand / active business */}
        <div className={`relative h-16 flex items-center gap-3 ${isCollapsed ? 'lg:justify-center lg:px-0' : ''} px-4`}>
          <div className="w-9 h-9 flex-shrink-0 rounded-[10px] overflow-hidden flex items-center justify-center bg-white shadow-md shadow-indigo-950/20 ring-1 ring-white/30">
            {activeBusiness?.logoUrl ? (
              <img src={activeBusiness.logoUrl} alt={businessName} className="w-full h-full object-contain p-1" />
            ) : (
              <span className="w-full h-full flex items-center justify-center bg-white text-indigo-700 text-[13px] font-bold font-display">
                {businessInitials || 'B'}
              </span>
            )}
          </div>
          <div className={`min-w-0 flex-1 ${hideWhenCollapsed}`}>
            <span className="block truncate text-white font-display font-bold text-[14px] leading-tight">
              {businessName}
            </span>
            <span className="block truncate text-indigo-100 text-[11.5px] mt-0.5">
              {activeBusiness?.address || 'GeoStella Business Management System'}
            </span>
          </div>
          <button
            type="button"
            onClick={toggleCollapsed}
            className={`hidden lg:flex w-7 h-7 items-center justify-center rounded-md cursor-pointer ${isCollapsed ? 'absolute -right-3.5 top-[18px] bg-white border border-indigo-200 shadow-sm text-indigo-600 hover:text-indigo-800' : 'text-indigo-100 hover:bg-white/15 hover:text-white'}`}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <i className={`${isCollapsed ? 'ri-arrow-right-s-line' : 'ri-side-bar-line'} text-base`}></i>
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 pt-2 pb-4 overflow-y-auto overflow-x-hidden" aria-label="Main">
          {groups.map((group, index) => (
            <div key={group.label} className={index === 0 ? '' : 'mt-5'}>
              <p className={`eyebrow px-3 mb-2 !text-[12px] !font-bold !text-white/90 ${hideWhenCollapsed}`}>{group.label}</p>
              {isCollapsed && index > 0 && <div className="hidden lg:block mx-3 mb-3 h-px bg-white/15" />}
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.path}>
                    <NavLink
                      to={item.path}
                      end={item.exact}
                      onClick={close}
                      className={({ isActive }) =>
                        `nav-item ${isActive ? 'is-active' : ''} ${isCollapsed ? 'lg:justify-center lg:px-0' : ''}`
                      }
                      title={isCollapsed ? item.label : undefined}
                    >
                      <span className="nav-icon">
                        <i className={item.icon}></i>
                      </span>
                      <span className={`flex-1 truncate ${hideWhenCollapsed}`}>{item.label}</span>
                      {item.badge && (
                        <span className={`flex items-center gap-1 text-emerald-800 bg-emerald-100 ring-1 ring-emerald-300/60 text-[10.5px] px-1.5 py-0.5 rounded-md font-semibold ${hideWhenCollapsed}`}>
                          <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></span>
                          {item.badge}
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {canReturnToBusinessSelection && isCollapsed && (
          <div className="hidden lg:flex justify-center p-3 border-t border-white/15">
            <button
              type="button"
              onClick={handleViewBusinesses}
              title="Back to all businesses"
              aria-label="Back to all businesses"
              className="w-10 h-10 flex items-center justify-center rounded-lg text-indigo-50 hover:bg-white/15 hover:text-white cursor-pointer"
            >
              <i className="ri-building-4-line text-lg"></i>
            </button>
          </div>
        )}

        {canReturnToBusinessSelection && (
          <div className={`p-3 border-t border-white/15 ${hideWhenCollapsed}`}>
            <div className="rounded-xl bg-white/10 ring-1 ring-inset ring-white/15 p-2.5">
              {canSwitchHere && <>
              <label htmlFor="sidebar-business" className="eyebrow block px-1 mb-1.5 !text-indigo-100/90">Business</label>
              <div className="relative">
                <select
                  id="sidebar-business"
                  value={activeBusinessId ?? ''}
                  onChange={(event) => selectBusiness(event.target.value)}
                  className="w-full appearance-none bg-white/10 border border-white/20 rounded-lg pl-3 pr-8 h-9 text-[13px] font-semibold text-white outline-none cursor-pointer [&>option]:text-slate-900"
                >
                  {activeMemberships.map((business) => (
                    <option key={business.id} value={business.id}>{business.businessName}</option>
                  ))}
                </select>
                <i className="ri-expand-up-down-line absolute right-2.5 top-1/2 -translate-y-1/2 text-indigo-100 text-sm pointer-events-none"></i>
              </div>
              </>}
              <button
                type="button"
                onClick={handleViewBusinesses}
                className={`${canSwitchHere ? 'mt-2' : ''} w-full flex items-center justify-center gap-1.5 rounded-lg h-8 text-[12.5px] font-semibold text-indigo-50 hover:bg-white/10 hover:text-white cursor-pointer`}
              >
                <i className="ri-arrow-left-line text-sm"></i>
                All businesses
              </button>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
