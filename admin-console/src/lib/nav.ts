export type PageKey = 'dashboard' | 'approvals' | 'businesses' | 'users' | 'subscriptions' | 'plans' | 'support';

export const navItems: { key: PageKey; label: string; icon: string; description: string }[] = [
  { key: 'dashboard', label: 'Overview', icon: 'ri-dashboard-3-line', description: 'Platform health at a glance.' },
  { key: 'approvals', label: 'Approvals', icon: 'ri-shield-check-line', description: 'New businesses waiting for a decision.' },
  { key: 'businesses', label: 'Businesses', icon: 'ri-building-4-line', description: 'Every business on GeoStella and its status.' },
  { key: 'users', label: 'Owners', icon: 'ri-user-star-line', description: 'Business owner accounts across the platform.' },
  { key: 'subscriptions', label: 'Subscriptions', icon: 'ri-bank-card-line', description: 'Payments to confirm, free trials, and every owner subscription.' },
  { key: 'support', label: 'Support', icon: 'ri-customer-service-2-line', description: 'Conversations with business owners.' },
  { key: 'plans', label: 'Plans', icon: 'ri-price-tag-3-line', description: 'Plans, business limits, free trial and payment settings.' },
];
