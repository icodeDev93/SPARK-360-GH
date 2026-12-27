import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { reportAppError } from '@/lib/appErrors';
import { sanitizeMultiline, sanitizeText } from '@/lib/sanitize';
import type { DeliveryInput, DeliveryRecord, DeliveryRider, DeliveryStatus, SaleLineItem } from '@/types/erp';

type Row = {
  id: string;
  sale_id: string | null;
  invoice_number: string | null;
  receipt_number: string | null;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  address: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  location_code?: string | null;
  whatsapp_sent_at?: string | null;
  items_summary: string;
  order_amount: number | string;
  delivery_fee: number | string;
  rider_type: string;
  rider_id?: string | null;
  rider_name: string;
  rider_phone: string;
  rider_vehicle?: string | null;
  delivery_service: string;
  status: string;
  sent_at: string | null;
  delivered_at: string | null;
  closed_at: string | null;
  notes: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
};

export const DELIVERY_STATUS_META: Record<DeliveryStatus, { label: string; icon: string; color: string; bg: string }> = {
  pending:    { label: 'Waiting to go', icon: 'ri-time-line',          color: 'text-amber-700',   bg: 'bg-amber-100' },
  on_the_way: { label: 'On the way',    icon: 'ri-e-bike-2-line',      color: 'text-indigo-700',  bg: 'bg-indigo-100' },
  delivered:  { label: 'Delivered',     icon: 'ri-checkbox-circle-line', color: 'text-emerald-700', bg: 'bg-emerald-100' },
  failed:     { label: 'Not delivered', icon: 'ri-error-warning-line', color: 'text-red-700',     bg: 'bg-red-100' },
  cancelled:  { label: 'Cancelled',     icon: 'ri-close-circle-line',  color: 'text-slate-600',   bg: 'bg-slate-100' },
};

/** Common outside services in Ghana, offered as suggestions (any name can be typed). */
export const DELIVERY_SERVICE_SUGGESTIONS = ['Bolt', 'Yango', 'Uber', 'Glovo', 'Dispatch rider'];

export const EMPTY_DELIVERY: DeliveryInput = {
  invoiceNo: '',
  receiptNo: '',
  customerId: null,
  customerName: '',
  customerPhone: '',
  address: '',
  latitude: null,
  longitude: null,
  locationCode: '',
  itemsSummary: '',
  orderAmount: 0,
  deliveryFee: 0,
  riderType: 'own',
  riderId: null,
  riderName: '',
  riderPhone: '',
  riderVehicle: '',
  deliveryService: '',
  status: 'pending',
  notes: '',
  whatsappSentAt: null,
};

const STATUSES: DeliveryStatus[] = ['pending', 'on_the_way', 'delivered', 'failed', 'cancelled'];

const toRecord = (row: Row): DeliveryRecord => ({
  deliveryId: row.id,
  saleId: row.sale_id,
  invoiceNo: row.invoice_number ?? '',
  receiptNo: row.receipt_number ?? '',
  customerId: row.customer_id,
  customerName: row.customer_name,
  customerPhone: row.customer_phone ?? '',
  address: row.address,
  latitude: row.latitude == null ? null : Number(row.latitude),
  longitude: row.longitude == null ? null : Number(row.longitude),
  locationCode: row.location_code ?? '',
  itemsSummary: row.items_summary ?? '',
  orderAmount: Number(row.order_amount) || 0,
  deliveryFee: Number(row.delivery_fee) || 0,
  riderType: row.rider_type === 'outside' ? 'outside' : 'own',
  riderId: row.rider_id ?? null,
  riderName: row.rider_name ?? '',
  riderPhone: row.rider_phone ?? '',
  riderVehicle: row.rider_vehicle ?? '',
  deliveryService: row.delivery_service ?? '',
  status: (STATUSES as string[]).includes(row.status) ? row.status as DeliveryStatus : 'pending',
  sentAt: row.sent_at,
  deliveredAt: row.delivered_at,
  closedAt: row.closed_at,
  notes: row.notes ?? '',
  whatsappSentAt: row.whatsapp_sent_at ?? null,
  createdByName: row.created_by_name ?? '',
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const isUuid = (value: string | null | undefined) =>
  !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function cleanDeliveryInput(input: DeliveryInput): DeliveryInput {
  const riderType = input.riderType === 'outside' ? 'outside' : 'own';
  return {
    invoiceNo: sanitizeText(input.invoiceNo),
    receiptNo: sanitizeText(input.receiptNo),
    customerId: isUuid(input.customerId) ? input.customerId : null,
    customerName: sanitizeText(input.customerName),
    customerPhone: sanitizeText(input.customerPhone),
    address: sanitizeMultiline(input.address),
    ...cleanPoint(input.latitude, input.longitude),
    locationCode: sanitizeText(input.locationCode ?? '').toUpperCase().slice(0, 20),
    itemsSummary: sanitizeMultiline(input.itemsSummary),
    orderAmount: Math.max(0, Number(input.orderAmount) || 0),
    deliveryFee: Math.max(0, Number(input.deliveryFee) || 0),
    riderType,
    riderId: isUuid(input.riderId) ? input.riderId : null,
    riderName: sanitizeText(input.riderName),
    riderPhone: sanitizeText(input.riderPhone),
    riderVehicle: sanitizeText(input.riderVehicle ?? '').toUpperCase(),
    deliveryService: riderType === 'outside' ? sanitizeText(input.deliveryService) : '',
    status: (STATUSES as string[]).includes(input.status) ? input.status : 'pending',
    notes: sanitizeMultiline(input.notes),
    whatsappSentAt: input.whatsappSentAt ?? null,
  };
}

/** Both coordinates, in range, or neither. */
function cleanPoint(latitude: number | null | undefined, longitude: number | null | undefined) {
  const lat = latitude == null ? NaN : Number(latitude);
  const lng = longitude == null ? NaN : Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { latitude: null, longitude: null };
  }
  return { latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lng * 1e6) / 1e6 };
}

/** Whether someone has been named to take it (needed before it can leave). */
export function hasRider(input: Pick<DeliveryInput, 'riderName' | 'deliveryService'>) {
  return input.riderName.trim() !== '' || input.deliveryService.trim() !== '';
}

/** "Kofi (Bolt)", "Kofi", "Bolt", or "" */
export function riderLabel(d: Pick<DeliveryInput, 'riderType' | 'riderName' | 'deliveryService'>) {
  if (d.riderType === 'outside') {
    if (d.riderName && d.deliveryService) return `${d.riderName} (${d.deliveryService})`;
    return d.deliveryService || d.riderName;
  }
  return d.riderName;
}

/** "2 × Jollof rice, 1 × Malt" */
export function summarizeSaleItems(items: Pick<SaleLineItem, 'productName' | 'qty'>[]) {
  return items.map((item) => `${item.qty} × ${item.productName}`).join(', ');
}

const toRow = (input: DeliveryInput) => ({
  invoice_number: input.invoiceNo || null,
  receipt_number: input.receiptNo || null,
  customer_id: input.customerId,
  customer_name: input.customerName,
  customer_phone: input.customerPhone,
  address: input.address,
  latitude: input.latitude,
  longitude: input.longitude,
  location_code: input.locationCode,
  items_summary: input.itemsSummary,
  order_amount: input.orderAmount,
  delivery_fee: input.deliveryFee,
  rider_type: input.riderType,
  rider_id: input.riderId,
  rider_name: input.riderName,
  rider_phone: input.riderPhone,
  rider_vehicle: input.riderVehicle,
  delivery_service: input.deliveryService,
  status: input.status,
  notes: input.notes,
  whatsapp_sent_at: input.whatsappSentAt,
});

/** Records a delivery. Used by the Deliveries page and by the till. */
export async function createDelivery(businessId: string, rawInput: DeliveryInput): Promise<DeliveryRecord> {
  const input = cleanDeliveryInput(rawInput);
  const { data, error } = await api
    .from('deliveries')
    .insert({ business_id: businessId, ...toRow(input) })
    .select('*')
    .single();
  if (error) throw error;
  return toRecord(data as Row);
}

/** Saves changes to a delivery. Used by the Deliveries page and the till's "order ready" alert. */
export async function saveDelivery(businessId: string, deliveryId: string, rawInput: DeliveryInput): Promise<DeliveryRecord> {
  const input = cleanDeliveryInput(rawInput);
  const { data, error } = await api
    .from('deliveries')
    .update(toRow(input))
    .eq('business_id', businessId)
    .eq('id', deliveryId)
    .select('*')
    .single();
  if (error) throw error;
  return toRecord(data as Row);
}

/** The delivery recorded for a sale (the newest one that isn't cancelled), or null. */
export async function fetchDeliveryForSale(businessId: string, saleId: string): Promise<DeliveryRecord | null> {
  const { data, error } = await api
    .from('deliveries')
    .select('*')
    .eq('business_id', businessId)
    .eq('sale_id', saleId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = (data as Row[] | null)?.[0];
  return row ? toRecord(row) : null;
}

/** Notes that the details were sent to the rider on WhatsApp (the server stamps the time). */
export async function markDeliveryWhatsappSent(businessId: string, deliveryId: string): Promise<DeliveryRecord> {
  const { data, error } = await api
    .from('deliveries')
    .update({ whatsapp_sent_at: new Date().toISOString() })
    .eq('business_id', businessId)
    .eq('id', deliveryId)
    .select('*')
    .single();
  if (error) throw error;
  return toRecord(data as Row);
}

export function useDeliveries() {
  const { activeBusinessId } = useBusiness();
  const [deliveries, setDeliveries] = useState<DeliveryRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchDeliveries = useCallback(async () => {
    if (!activeBusinessId) {
      setDeliveries([]);
      setLoading(false);
      return;
    }
    const { data, error } = await api
      .from('deliveries')
      .select('*')
      .eq('business_id', activeBusinessId)
      .order('created_at', { ascending: false })
      .limit(2000);
    if (error) {
      reportAppError('Deliveries could not be loaded', error);
      setLoading(false);
      return;
    }
    setDeliveries((data as Row[] | null ?? []).map(toRecord));
    setLoading(false);
  }, [activeBusinessId]);

  useEffect(() => {
    setLoading(true);
    fetchDeliveries();
    if (!activeBusinessId) return undefined;
    const channel = api
      .channel(`deliveries-${activeBusinessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `business_id=eq.${activeBusinessId}` }, fetchDeliveries)
      .subscribe();
    return () => { api.removeChannel(channel); };
  }, [activeBusinessId, fetchDeliveries]);

  const replace = (saved: DeliveryRecord) => {
    setDeliveries((prev) => {
      const exists = prev.some((d) => d.deliveryId === saved.deliveryId);
      return exists ? prev.map((d) => (d.deliveryId === saved.deliveryId ? saved : d)) : [saved, ...prev];
    });
  };

  const addDelivery = async (input: DeliveryInput) => {
    if (!activeBusinessId) throw new Error('Select a business first.');
    const saved = await createDelivery(activeBusinessId, input);
    replace(saved);
    return saved;
  };

  const updateDelivery = async (deliveryId: string, rawInput: DeliveryInput) => {
    if (!activeBusinessId) throw new Error('Select a business first.');
    const saved = await saveDelivery(activeBusinessId, deliveryId, rawInput);
    replace(saved);
    return saved;
  };

  const markWhatsappSent = async (deliveryId: string) => {
    if (!activeBusinessId) throw new Error('Select a business first.');
    const saved = await markDeliveryWhatsappSent(activeBusinessId, deliveryId);
    replace(saved);
    return saved;
  };

  const deleteDelivery = async (deliveryId: string) => {
    const { error } = await api
      .from('deliveries')
      .delete()
      .eq('business_id', activeBusinessId)
      .eq('id', deliveryId);
    if (error) throw error;
    setDeliveries((prev) => prev.filter((d) => d.deliveryId !== deliveryId));
  };

  const counts = useMemo(() => {
    const c: Record<DeliveryStatus, number> = { pending: 0, on_the_way: 0, delivered: 0, failed: 0, cancelled: 0 };
    deliveries.forEach((d) => { c[d.status] += 1; });
    return c;
  }, [deliveries]);

  return { deliveries, loading, counts, addDelivery, updateDelivery, markWhatsappSent, deleteDelivery, refresh: fetchDeliveries };
}

// ─── Riders list ──────────────────────────────────────────────────────────────

type RiderRow = {
  id: string; rider_type: string; name: string; phone: string; vehicle_number?: string | null; service_name: string;
  active: boolean; notes: string; created_at: string;
};

const toRider = (r: RiderRow): DeliveryRider => ({
  riderId: r.id,
  riderType: r.rider_type === 'outside' ? 'outside' : 'own',
  name: r.name ?? '',
  phone: r.phone ?? '',
  vehicleNumber: r.vehicle_number ?? '',
  serviceName: r.service_name ?? '',
  active: r.active !== false,
  notes: r.notes ?? '',
  createdAt: r.created_at,
});

export type RiderInput = Omit<DeliveryRider, 'riderId' | 'createdAt'>;

const cleanRider = (input: RiderInput) => {
  const riderType = input.riderType === 'outside' ? 'outside' : 'own';
  return {
    rider_type: riderType,
    name: sanitizeText(input.name),
    phone: sanitizeText(input.phone),
    vehicle_number: sanitizeText(input.vehicleNumber ?? '').toUpperCase(),
    service_name: riderType === 'outside' ? sanitizeText(input.serviceName) : '',
    active: input.active !== false,
    notes: sanitizeMultiline(input.notes),
  };
};

/** "Kofi", "Bolt", or "Ama (Yango)" */
export function riderDisplayName(r: Pick<DeliveryRider, 'riderType' | 'name' | 'serviceName'>) {
  if (r.riderType === 'outside') {
    if (r.name && r.serviceName) return `${r.name} (${r.serviceName})`;
    return r.serviceName || r.name;
  }
  return r.name;
}

/** Copies a listed rider onto a delivery. */
export function applyRider(input: DeliveryInput, rider: DeliveryRider | null): DeliveryInput {
  if (!rider) return { ...input, riderId: null };
  return {
    ...input,
    riderId: rider.riderId,
    riderType: rider.riderType,
    riderName: rider.name,
    riderPhone: rider.phone,
    riderVehicle: rider.vehicleNumber,
    deliveryService: rider.riderType === 'outside' ? rider.serviceName : '',
  };
}

export function useDeliveryRiders() {
  const { activeBusinessId } = useBusiness();
  const [riders, setRiders] = useState<DeliveryRider[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchRiders = useCallback(async () => {
    if (!activeBusinessId) { setRiders([]); setLoading(false); return; }
    const { data, error } = await api
      .from('delivery_riders')
      .select('*')
      .eq('business_id', activeBusinessId)
      .order('name', { ascending: true });
    if (error) {
      reportAppError('Riders could not be loaded', error);
      setLoading(false);
      return;
    }
    setRiders((data as RiderRow[] | null ?? []).map(toRider));
    setLoading(false);
  }, [activeBusinessId]);

  useEffect(() => {
    fetchRiders();
    if (!activeBusinessId) return undefined;
    const channel = api
      .channel(`delivery-riders-${activeBusinessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_riders', filter: `business_id=eq.${activeBusinessId}` }, fetchRiders)
      .subscribe();
    return () => { api.removeChannel(channel); };
  }, [activeBusinessId, fetchRiders]);

  const addRider = async (input: RiderInput) => {
    if (!activeBusinessId) throw new Error('Select a business first.');
    const { data, error } = await api
      .from('delivery_riders')
      .insert({ business_id: activeBusinessId, ...cleanRider(input) })
      .select('*')
      .single();
    if (error) throw error;
    const saved = toRider(data as RiderRow);
    setRiders((prev) => [...prev, saved].sort((a, b) => riderDisplayName(a).localeCompare(riderDisplayName(b))));
    return saved;
  };

  const updateRider = async (riderId: string, input: RiderInput) => {
    const { data, error } = await api
      .from('delivery_riders')
      .update(cleanRider(input))
      .eq('business_id', activeBusinessId)
      .eq('id', riderId)
      .select('*')
      .single();
    if (error) throw error;
    const saved = toRider(data as RiderRow);
    setRiders((prev) => prev.map((r) => (r.riderId === riderId ? saved : r)));
    return saved;
  };

  const deleteRider = async (riderId: string) => {
    const { error } = await api
      .from('delivery_riders')
      .delete()
      .eq('business_id', activeBusinessId)
      .eq('id', riderId);
    if (error) throw error;
    setRiders((prev) => prev.filter((r) => r.riderId !== riderId));
  };

  const activeRiders = useMemo(() => riders.filter((r) => r.active), [riders]);

  return { riders, activeRiders, loading, addRider, updateRider, deleteRider };
}
