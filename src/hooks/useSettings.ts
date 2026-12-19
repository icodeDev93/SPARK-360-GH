import { useState, useEffect, useCallback, useRef } from 'react';
import { logActivity } from '@/lib/activityLog';
import { api } from '@/lib/api';
import { sanitizeEmail, sanitizeMultiline, sanitizeText, sanitizeUrl } from '@/lib/sanitize';
import { isNetworkError, loadLocalCollection, queueLocalMutation, saveLocalCollection } from '@/lib/localCache';
import { useBusiness } from '@/contexts/BusinessContext';
import { reportAppError } from '@/lib/appErrors';

export interface StoreSettings {
  storeName: string; storeAddress: string; storePhone: string; storeEmail: string;
  storeSenderId: string;
  invoiceSmsTemplate: string; paymentSmsTemplate: string;
  storeLogo: string; currency: string; currencySymbol: string; taxRate: number;
  taxLabel: string; taxEnabled: boolean; receiptFooter: string; receiptShowLogo: boolean;
  receiptShowTax: boolean; receiptShowBarcode: boolean;
  receiptTheme: 'minimal' | 'classic' | 'modern'; timezone: string;
  invoiceDueDays: number;
}

const DEFAULT_SETTINGS: StoreSettings = {
  storeName: 'GeoStella Business Management System Store', storeAddress: '123 Market Street, Downtown, NY 10001',
  storePhone: '+1 (555) 234-5678', storeEmail: 'store@movidatech.com', storeSenderId: '',
  invoiceSmsTemplate: '', paymentSmsTemplate: '', storeLogo: '',
  currency: 'GHS', currencySymbol: '₵', taxRate: 10, taxLabel: 'VAT', taxEnabled: true,
  receiptFooter: 'Thank you for shopping with us! Returns accepted within 7 days with receipt.',
  receiptShowLogo: true, receiptShowTax: true, receiptShowBarcode: true,
  receiptTheme: 'minimal', timezone: 'Africa/Accra',
  invoiceDueDays: 30,
};

type Row = {
  id: string; settings_key: string; store_name: string; store_address: string; store_phone: string;
  store_email: string; store_sender_id: string | null; invoice_sms_template: string | null;
  payment_sms_template: string | null; store_logo: string; currency: string; currency_symbol: string;
  tax_rate: number; tax_label: string; tax_enabled: boolean; receipt_footer: string;
  receipt_show_logo: boolean; receipt_show_tax: boolean; receipt_show_barcode: boolean;
  receipt_theme: string; timezone: string; invoice_due_days: number | null;
};

const toSettings = (r: Row): StoreSettings => ({
  storeName: r.store_name, storeAddress: r.store_address, storePhone: r.store_phone,
  storeEmail: r.store_email, storeSenderId: r.store_sender_id ?? '',
  invoiceSmsTemplate: r.invoice_sms_template ?? '', paymentSmsTemplate: r.payment_sms_template ?? '',
  storeLogo: r.store_logo, currency: r.currency,
  currencySymbol: r.currency_symbol, taxRate: r.tax_rate, taxLabel: r.tax_label,
  taxEnabled: r.tax_enabled, receiptFooter: r.receipt_footer,
  receiptShowLogo: r.receipt_show_logo, receiptShowTax: r.receipt_show_tax,
  receiptShowBarcode: r.receipt_show_barcode,
  receiptTheme: r.receipt_theme as StoreSettings['receiptTheme'],
  timezone: r.timezone,
  invoiceDueDays: r.invoice_due_days ?? 30,
});

const cleanSettings = (settings: StoreSettings): StoreSettings => ({
  ...settings,
  storeName: sanitizeText(settings.storeName),
  storeAddress: sanitizeMultiline(settings.storeAddress),
  storePhone: sanitizeText(settings.storePhone),
  storeEmail: sanitizeEmail(settings.storeEmail),
  storeSenderId: sanitizeText(settings.storeSenderId).replace(/[^a-zA-Z0-9 ]/g, '').slice(0, 11),
  invoiceSmsTemplate: sanitizeMultiline(settings.invoiceSmsTemplate).slice(0, 320),
  paymentSmsTemplate: sanitizeMultiline(settings.paymentSmsTemplate).slice(0, 320),
  storeLogo: sanitizeUrl(settings.storeLogo),
  currency: sanitizeText(settings.currency),
  currencySymbol: sanitizeText(settings.currencySymbol),
  taxLabel: sanitizeText(settings.taxLabel),
  receiptFooter: sanitizeMultiline(settings.receiptFooter),
  timezone: sanitizeText(settings.timezone),
});

function missingOptionalStoreSettingsColumn(error: unknown, column: string) {
  // Uses the database's original text: the on-screen message is cleaned up.
  const message = typeof error === 'object' && error !== null && ('raw' in error || 'message' in error)
    ? String((error as { raw?: unknown; message?: unknown }).raw ?? (error as { message?: unknown }).message ?? '')
    : String(error ?? '');
  return new RegExp(column, 'i').test(message) && /schema cache|column/i.test(message);
}

const toSettingsRow = (next: StoreSettings): Partial<Row> => ({
  store_name: next.storeName,
  store_address: next.storeAddress,
  store_phone: next.storePhone,
  store_email: next.storeEmail,
  store_sender_id: next.storeSenderId,
  invoice_sms_template: next.invoiceSmsTemplate,
  payment_sms_template: next.paymentSmsTemplate,
  store_logo: next.storeLogo,
  currency: next.currency,
  currency_symbol: next.currencySymbol,
  tax_rate: next.taxRate,
  tax_label: next.taxLabel,
  tax_enabled: next.taxEnabled,
  receipt_footer: next.receiptFooter,
  receipt_show_logo: next.receiptShowLogo,
  receipt_show_tax: next.receiptShowTax,
  receipt_show_barcode: next.receiptShowBarcode,
  receipt_theme: next.receiptTheme,
  timezone: next.timezone,
  invoice_due_days: next.invoiceDueDays,
});

const withoutInvoiceDueDays = (row: Partial<Row>): Partial<Row> => {
  const { invoice_due_days: _invoiceDueDays, ...rest } = row;
  return rest;
};

const withoutStoreSenderId = (row: Partial<Row>): Partial<Row> => {
  const { store_sender_id: _storeSenderId, ...rest } = row;
  return rest;
};

const withoutSmsTemplates = (row: Partial<Row>): Partial<Row> => {
  const {
    invoice_sms_template: _invoiceSmsTemplate,
    payment_sms_template: _paymentSmsTemplate,
    ...rest
  } = row;
  return rest;
};

// Activity Log: which settings changed, with old and new values.
const SETTING_LABELS: Record<keyof StoreSettings, string> = {
  storeName: 'Business name', storeAddress: 'Address', storePhone: 'Phone', storeEmail: 'Email',
  storeSenderId: 'SMS sender ID', invoiceSmsTemplate: 'Invoice SMS message', paymentSmsTemplate: 'Payment SMS message',
  storeLogo: 'Logo', currency: 'Currency', currencySymbol: 'Currency symbol', taxRate: 'Tax rate',
  taxLabel: 'Tax label', taxEnabled: 'Tax', receiptFooter: 'Receipt footer', receiptShowLogo: 'Logo on receipts',
  receiptShowTax: 'Tax on receipts', receiptShowBarcode: 'Barcode on receipts', receiptTheme: 'Receipt style',
  timezone: 'Time zone', invoiceDueDays: 'Invoice due days',
};

function settingText(key: keyof StoreSettings, value: unknown) {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (key === 'storeLogo') return value ? 'Logo set' : 'No logo';
  if (key === 'taxRate') return `${value}%`;
  const text = String(value ?? '');
  return text.length > 120 ? `${text.slice(0, 117)}...` : text || '(empty)';
}

function logSettingsChange(before: StoreSettings, after: StoreSettings) {
  const changes = (Object.keys(SETTING_LABELS) as (keyof StoreSettings)[])
    .filter((key) => String(before[key] ?? '') !== String(after[key] ?? ''))
    .map((key) => ({ field: SETTING_LABELS[key], old: settingText(key, before[key]), new: settingText(key, after[key]) }));
  if (!changes.length) return;
  logActivity({
    category: 'settings', action: 'edit',
    description: `Changed business settings: ${changes.map((c) => c.field).join(', ')}`,
    changes,
  });
}

/** Waits between quiet retries when settings can't be fetched because of the connection. */
const SETTINGS_RETRY_MS = [2_000, 5_000, 15_000];

export function useSettings() {
  const { activeBusiness, activeBusinessId, refreshBusinesses } = useBusiness();
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);

  const businessDefaults = useCallback((): StoreSettings => cleanSettings({
    ...DEFAULT_SETTINGS,
    storeName: activeBusiness?.businessName || DEFAULT_SETTINGS.storeName,
    storeAddress: activeBusiness?.address || DEFAULT_SETTINGS.storeAddress,
    storePhone: activeBusiness?.phone || DEFAULT_SETTINGS.storePhone,
    storeEmail: activeBusiness?.email || DEFAULT_SETTINGS.storeEmail,
    storeLogo: activeBusiness?.logoUrl || '',
  }), [activeBusiness]);

  const saveSettingsRow = useCallback(async (next: StoreSettings) => {
    const row = toSettingsRow(next);
    const payload = { business_id: activeBusinessId, settings_key: 'default', ...row };
    const result = await api
      .from('store_settings')
      .upsert(payload, { onConflict: 'business_id,settings_key' });
    if (!result.error) return result;

    const optionalColumnMissing =
      missingOptionalStoreSettingsColumn(result.error, 'invoice_due_days') ||
      missingOptionalStoreSettingsColumn(result.error, 'store_sender_id') ||
      missingOptionalStoreSettingsColumn(result.error, 'invoice_sms_template') ||
      missingOptionalStoreSettingsColumn(result.error, 'payment_sms_template');

    if (!optionalColumnMissing) {
      return result;
    }

    const firstFallback = await api
      .from('store_settings')
      .upsert({
        business_id: activeBusinessId,
        settings_key: 'default',
        ...withoutSmsTemplates(withoutStoreSenderId(withoutInvoiceDueDays(row))),
      }, { onConflict: 'business_id,settings_key' });

    return firstFallback;
  }, [activeBusinessId]);

  // The latest business details, read when settings load, so a background refresh of the
  // business list (every 30 seconds and on returning to the tab) doesn't reload settings.
  const businessDefaultsRef = useRef(businessDefaults);
  useEffect(() => { businessDefaultsRef.current = businessDefaults; }, [businessDefaults]);

  // Settings load when the screen opens or the business changes. A dropped connection is retried
  // quietly; the error is shown only if it isn't a connection problem or no settings are on screen.
  useEffect(() => {
    if (!activeBusinessId) return undefined;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const load = async (attempt: number, haveCached: boolean) => {
      const { data, error } = await api
        .from('store_settings')
        .select('*')
        .eq('business_id', activeBusinessId)
        .eq('settings_key', 'default')
        .maybeSingle();
      if (cancelled) return;
      if (data) {
        const defaults = businessDefaultsRef.current();
        const loaded = toSettings(data as Row);
        const shouldUseBusinessName = !loaded.storeName || loaded.storeName === DEFAULT_SETTINGS.storeName;
        const shouldUseBusinessAddress = !loaded.storeAddress || loaded.storeAddress === DEFAULT_SETTINGS.storeAddress;
        const next = cleanSettings({
          ...loaded,
          storeName: shouldUseBusinessName ? defaults.storeName : loaded.storeName,
          storeAddress: shouldUseBusinessAddress ? defaults.storeAddress : loaded.storeAddress,
        });
        setSettings(next);
        saveLocalCollection('store_settings', [next]);
      }
      else if (error) {
        const offline = isNetworkError(error);
        if (offline && attempt < SETTINGS_RETRY_MS.length) {
          retryTimer = setTimeout(() => { void load(attempt + 1, haveCached); }, SETTINGS_RETRY_MS[attempt]);
          return;
        }
        console.error(error);
        if (!offline || !haveCached) reportAppError('Settings could not be loaded', error);
      }
      else {
        const next = businessDefaultsRef.current();
        setSettings(next);
        saveLocalCollection('store_settings', [next]);
      }
    };

    void (async () => {
      const cached = await loadLocalCollection<StoreSettings>('store_settings');
      if (cancelled) return;
      if (cached[0]) setSettings(cached[0]);
      await load(0, Boolean(cached[0]));
    })();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [activeBusinessId]);

  const updateSettings = async (updates: Partial<StoreSettings>) => {
    if (!activeBusinessId) return;
    const before = settings;
    const next = cleanSettings({ ...settings, ...updates });
    setSettings(next);
    const { error } = await saveSettingsRow(next);
    saveLocalCollection('store_settings', [next]);
    if (error) {
      console.error(error);
      queueLocalMutation('store_settings', 'default', 'update', next);
      throw new Error(error.message || 'Store settings could not be saved to the database.');
    }
    logSettingsChange(before, next);

    const shouldSyncBusiness =
      'storeName' in updates || 'storeAddress' in updates || 'storePhone' in updates ||
      'storeEmail' in updates || 'storeLogo' in updates;
    if (shouldSyncBusiness && next.storeName) {
      const { error: businessError } = await api
        .from('businesses')
        .update({
          business_name: next.storeName,
          address: next.storeAddress,
          phone: next.storePhone,
          email: next.storeEmail,
          logo_url: next.storeLogo,
        })
        .eq('id', activeBusinessId);
      if (businessError) {
        console.error(businessError);
        reportAppError('Business details could not be synchronized', businessError, { level: 'warning' });
      } else {
        await refreshBusinesses(false);
      }
    }
  };

  const resetSettings = async () => {
    if (!activeBusinessId) return;
    const before = settings;
    const next = businessDefaults();
    setSettings(next);
    saveLocalCollection('store_settings', [next]);
    const { error } = await saveSettingsRow(next);
    if (error) queueLocalMutation('store_settings', 'default', 'update', next);
    logSettingsChange(before, next);
  };

  return { settings, updateSettings, resetSettings };
}
