import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AppLayout from '@/components/feature/AppLayout';
import { useSettings } from '@/hooks/useSettings';
import { useAuth } from '@/hooks/useAuth';
import StoreInfoSection from './components/StoreInfoSection';
import TaxSection from './components/TaxSection';
import ReceiptSection from './components/ReceiptSection';
import RolePermissionsSection from './components/RolePermissionsSection';
import CreditSection from './components/CreditSection';
import DeliveriesSection from './components/DeliveriesSection';
import KitchenSection from './components/KitchenSection';
import { useBusiness } from '@/contexts/BusinessContext';
import { useFeedbackModal } from '@/hooks/useFeedbackModal';

// SMS Templates is hidden for now (its section component and saved templates are kept for later).
type Tab = 'store' | 'tax' | 'receipt' | 'permissions' | 'credit' | 'deliveries' | 'kitchen';

const BASE_TABS: { key: Tab; label: string; icon: string; desc: string; adminOnly?: boolean; restaurantOnly?: boolean }[] = [
  { key: 'store',       label: 'Store Info',        icon: 'ri-store-2-line',          desc: 'Name, address, contact' },
  { key: 'tax',         label: 'Tax & Rates',        icon: 'ri-percent-line',          desc: 'Tax rates and labels' },
  { key: 'receipt',     label: 'Receipt',            icon: 'ri-receipt-line',          desc: 'Layout and content' },
  { key: 'credit',      label: 'Credit & Invoices',  icon: 'ri-hand-coin-line',        desc: 'Payment terms & due days', adminOnly: true },
  { key: 'deliveries',  label: 'Deliveries',         icon: 'ri-e-bike-2-line',         desc: 'Orders taken to customers', adminOnly: true },
  { key: 'kitchen',     label: 'Kitchen',            icon: 'ri-restaurant-line',       desc: 'Kitchen screen on or off', adminOnly: true, restaurantOnly: true },
  { key: 'permissions', label: 'Role Permissions',   icon: 'ri-shield-keyhole-line',   desc: 'Control access by role', adminOnly: true },
];

export default function SettingsPage() {
  const { settings, updateSettings, resetSettings } = useSettings();
  const { currentUser } = useAuth();
  const { showFeedback } = useFeedbackModal();
  const isOwner = currentUser?.role === 'owner';
  const { activeBusiness } = useBusiness();
  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  const tabs = BASE_TABS
    .filter((t) => isOwner || !t.adminOnly)
    .filter((t) => isRestaurant || !t.restaurantOnly);
  // The open tab lives in the address (?tab=deliveries), so saving or refreshing never jumps back to Store Info.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: Tab = tabs.some((t) => t.key === requestedTab) ? (requestedTab as Tab) : 'store';
  const setActiveTab = (tab: Tab) => setSearchParams(tab === 'store' ? {} : { tab }, { replace: true });
  const [saved, setSaved] = useState(false);
  const [showReset, setShowReset] = useState(false);

  const handleSave = () => {
    // Settings are auto-saved via localStorage in useSettings, just show feedback
    setSaved(true);
    showFeedback({
      title: 'Settings Saved',
      message: 'Your settings have been saved successfully.',
      buttonLabel: 'Continue',
    });
    setTimeout(() => setSaved(false), 2500);
  };

  const handleReset = () => {
    resetSettings();
    setShowReset(false);
    setSaved(true);
    showFeedback({
      title: 'Settings Reset',
      message: 'Settings have been reset to their default values.',
      buttonLabel: 'Continue',
    });
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <AppLayout>
          {/* Page Header */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-8">
            <div>
              <h1 className="text-2xl font-bold text-slate-800">Settings</h1>
              <p className="text-slate-400 text-sm mt-1">Manage your store configuration and preferences</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => setShowReset(true)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-100 transition-all cursor-pointer whitespace-nowrap"
              >
                <span className="w-4 h-4 flex items-center justify-center">
                  <i className="ri-refresh-line text-sm"></i>
                </span>
                Reset Defaults
              </button>
              <button
                onClick={handleSave}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  saved
                    ? 'bg-emerald-600 text-white'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
              >
                <span className="w-4 h-4 flex items-center justify-center">
                  <i className={saved ? 'ri-checkbox-circle-fill text-sm' : 'ri-save-line text-sm'}></i>
                </span>
                {saved ? 'Saved!' : 'Save Changes'}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-6 lg:flex-row">
            {/* Sidebar Tabs */}
            <div className="w-full lg:w-56 flex-shrink-0">
              <div className="bg-white rounded-xl border border-slate-100 overflow-hidden">
                {tabs.map((tab, idx) => (
                  <button
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className={`w-full flex items-start gap-3 px-4 py-4 text-left transition-all cursor-pointer ${
                      idx !== 0 ? 'border-t border-slate-100' : ''
                    } ${
                      activeTab === tab.key
                        ? 'bg-indigo-50 border-l-2 border-l-indigo-600'
                        : 'hover:bg-slate-50 border-l-2 border-l-transparent'
                    }`}
                  >
                    <span className={`w-8 h-8 flex items-center justify-center rounded-lg flex-shrink-0 mt-0.5 ${
                      activeTab === tab.key ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <i className={`${tab.icon} text-base`}></i>
                    </span>
                    <div>
                      <p className={`text-sm font-semibold ${activeTab === tab.key ? 'text-indigo-700' : 'text-slate-700'}`}>
                        {tab.label}
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5">{tab.desc}</p>
                    </div>
                  </button>
                ))}
              </div>

            </div>

            {/* Content Panel */}
            <div className="flex-1 bg-white rounded-xl border border-slate-100 p-6 lg:p-8">
              {activeTab === 'store' && (
                <StoreInfoSection settings={settings} onChange={updateSettings} />
              )}
              {activeTab === 'tax' && (
                <TaxSection settings={settings} onChange={updateSettings} />
              )}
              {activeTab === 'receipt' && (
                <ReceiptSection settings={settings} onChange={updateSettings} />
              )}
              {activeTab === 'credit' && isOwner && (
                <CreditSection settings={settings} onChange={updateSettings} />
              )}
              {activeTab === 'deliveries' && isOwner && (
                <DeliveriesSection />
              )}
              {activeTab === 'kitchen' && isOwner && isRestaurant && (
                <KitchenSection />
              )}
              {activeTab === 'permissions' && isOwner && (
                <RolePermissionsSection />
              )}
            </div>
          </div>
      {/* Reset Confirmation Modal */}
      {showReset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm mx-4">
            <div className="w-12 h-12 flex items-center justify-center bg-amber-100 rounded-xl mb-4">
              <i className="ri-alert-line text-amber-600 text-xl"></i>
            </div>
            <h3 className="text-slate-800 font-bold text-base mb-2">Reset to Defaults?</h3>
            <p className="text-slate-500 text-sm mb-6 leading-relaxed">
              This will reset all settings back to their default values. This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowReset(false)}
                className="flex-1 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-all cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                onClick={handleReset}
                className="flex-1 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
              >
                Yes, Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
