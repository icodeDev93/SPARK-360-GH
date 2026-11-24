export type PageKey = 'dashboard' | 'approvals' | 'businesses' | 'users';

export const navItems: { key: PageKey; label: string; icon: string; description: string }[] = [
  { key: 'dashboard', label: 'Overview', icon: 'ri-dashboard-3-line', description: 'Platform health at a glance.' },
  { key: 'approvals', label: 'Approvals', icon: 'ri-shield-check-line', description: 'New businesses waiting for a decision.' },
  { key: 'businesses', label: 'Businesses', icon: 'ri-building-4-line', description: 'Every business on GeoStella and its status.' },
  { key: 'users', label: 'Owners', icon: 'ri-user-star-line', description: 'Business owner accounts across the platform.' },
];
