import { useState, useEffect, useCallback } from 'react';
import { logActivity } from '@/lib/activityLog';
import type { InventoryItem } from '@/types/erp';
import { enrichInventoryItem } from '@/services/inventoryService';
import { api } from '@/lib/api';
import { sanitizeMultiline, sanitizeText, sanitizeUrl } from '@/lib/sanitize';
import { loadLocalCollection, queueLocalMutation, saveLocalCollection } from '@/lib/localCache';
import { useBusiness } from '@/contexts/BusinessContext';
import { reportAppError } from '@/lib/appErrors';

type Row = {
  id?: string; business_id?: string | null; product_code: string; product_name: string;
  category_name: string | null; supplier_name: string | null;
  cost_price: number; selling_price: number; current_stock: number;
  reorder_level: number; expiry_date: string | null; image_url: string | null;
  wholesale_cost_price?: number | null; single_cost_price?: number | null;
  wholesale_selling_price?: number | null; half_selling_price?: number | null;
  quarter_selling_price?: number | null; single_selling_price?: number | null;
  wholesale_quantity?: number | null; single_quantity?: number | null;
  quantity_per_box?: number | null; stock_limit?: number | null;
  description?: string | null; price_levels?: { label: string; price: number }[] | null;
  created_at?: string | null; updated_at?: string | null;
  track_stock?: boolean | null;
  item_kind?: string | null;
  min_amount?: number | null;
  quick_amounts?: number[] | null;
  send_to_kitchen?: boolean | null;
};

const toItem = (r: Row): InventoryItem => enrichInventoryItem({
  itemId: r.product_code, productName: r.product_name,
  category: r.category_name ?? '', supplier: r.supplier_name ?? '',
  costPrice: r.cost_price, sellingPrice: r.selling_price,
  wholesaleCostPrice: r.wholesale_cost_price ?? r.cost_price,
  singleCostPrice: r.single_cost_price ?? r.cost_price,
  wholesaleSellingPrice: r.wholesale_selling_price ?? r.selling_price,
  halfSellingPrice: r.half_selling_price ?? 0,
  quarterSellingPrice: r.quarter_selling_price ?? 0,
  singleSellingPrice: r.single_selling_price ?? r.selling_price,
  wholesaleQuantity: r.wholesale_quantity ?? 0,
  singleQuantity: r.single_quantity ?? r.current_stock,
  quantityPerBox: r.quantity_per_box ?? 0,
  stockLimit: r.stock_limit ?? r.reorder_level,
  description: r.description ?? '',
  priceLevels: r.price_levels ?? [],
  currentStock: r.current_stock, reorderLevel: r.reorder_level,
  expiryDate: r.expiry_date ?? '', image: r.image_url ?? '',
  trackStock: r.track_stock !== false,
  itemKind: r.item_kind === 'batch' || r.item_kind === 'made' || r.item_kind === 'amount' ? r.item_kind : (r.track_stock === false ? 'made' : 'goods'),
  minAmount: Number(r.min_amount) || 0,
  quickAmounts: Array.isArray(r.quick_amounts) ? r.quick_amounts.map(Number).filter((n) => n > 0) : [],
  sendToKitchen: r.send_to_kitchen === true,
  createdAt: r.created_at ?? '',
  updatedAt: r.updated_at ?? '',
} as InventoryItem);

const cleanItem = (item: InventoryItem): InventoryItem => ({
  ...item,
  itemId: sanitizeText(item.itemId),
  productName: sanitizeText(item.productName),
  category: sanitizeText(item.category),
  supplier: sanitizeText(item.supplier),
  description: sanitizeMultiline(item.description),
  expiryDate: sanitizeText(item.expiryDate),
  image: sanitizeUrl(item.image),
  priceLevels: item.priceLevels.map((level) => ({
    label: sanitizeText(level.label),
    price: Number(level.price) || 0,
  })),
});

const normalizeProductCode = (value: string) => sanitizeText(value).toUpperCase();

const toRow = (item: InventoryItem, businessId: string): Omit<Row, 'id'> => {
  const i = cleanItem(item);
  return ({
  business_id: businessId,
  product_code: normalizeProductCode(i.itemId),
  product_name: i.productName,
  category_name: i.category, supplier_name: i.supplier,
  cost_price: i.costPrice, selling_price: i.sellingPrice,
  current_stock: i.currentStock, reorder_level: i.reorderLevel,
  expiry_date: i.expiryDate || null, image_url: i.image,
  wholesale_cost_price: i.wholesaleCostPrice,
  single_cost_price: i.singleCostPrice,
  wholesale_selling_price: i.wholesaleSellingPrice,
  half_selling_price: i.halfSellingPrice,
  quarter_selling_price: i.quarterSellingPrice,
  single_selling_price: i.singleSellingPrice,
  wholesale_quantity: i.wholesaleQuantity,
  single_quantity: i.singleQuantity,
  quantity_per_box: i.quantityPerBox,
  stock_limit: i.stockLimit,
  description: i.description,
  price_levels: i.priceLevels,
  ...kindColumns(i),
})};

/** item_kind decides; track_stock follows it (made-to-order and by-amount food aren't counted). */
const kindColumns = (i: InventoryItem) => {
  const kind = i.itemKind ?? (i.trackStock === false ? 'made' : 'goods');
  const byAmount = kind === 'amount';
  return {
    item_kind: kind,
    track_stock: kind !== 'made' && !byAmount,
    min_amount: byAmount ? Math.max(0, Number(i.minAmount) || 0) : 0,
    quick_amounts: byAmount ? (i.quickAmounts ?? []).filter((n) => n > 0).slice(0, 8) : [],
    send_to_kitchen: i.sendToKitchen ?? kind === 'made',
  };
};

export function useInventory() {
  const { activeBusinessId } = useBusiness();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchInventory = useCallback(async (useCache = true) => {
    if (!activeBusinessId) {
      setItems([]);
      setCategories([]);
      setLoading(false);
      return;
    }

    if (useCache) {
      const [cachedItems, cachedCategories] = await Promise.all([
        loadLocalCollection<InventoryItem>('inventory'),
        loadLocalCollection<string>('inventory_categories'),
      ]);
      if (cachedItems.length) setItems(cachedItems);
      if (cachedCategories.length) setCategories(cachedCategories);
    }

    const [itemsRes, catsRes] = await Promise.all([
      api.from('inventory').select('*').eq('business_id', activeBusinessId).order('product_name'),
      api.from('inventory_categories').select('name').eq('business_id', activeBusinessId).order('name'),
    ]);
    if (itemsRes.error) { console.error(itemsRes.error); reportAppError('Inventory could not be loaded', itemsRes.error); }
    if (catsRes.error) { console.error(catsRes.error); reportAppError('Inventory categories could not be loaded', catsRes.error); }
    if (!itemsRes.error && itemsRes.data) {
      const nextItems = itemsRes.data.map(toItem);
      setItems(nextItems);
      saveLocalCollection('inventory', nextItems);
    }
    if (!catsRes.error && catsRes.data) {
      const nextCategories = catsRes.data.map((r: { name: string }) => r.name);
      setCategories(nextCategories);
      saveLocalCollection('inventory_categories', nextCategories);
    }
    setLoading(false);
  }, [activeBusinessId]);

  useEffect(() => {
    fetchInventory();

    const channel = api
      .channel('inventory-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory', filter: `business_id=eq.${activeBusinessId}` }, () => { fetchInventory(false); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_categories', filter: `business_id=eq.${activeBusinessId}` }, () => { fetchInventory(false); })
      .subscribe();

    return () => { api.removeChannel(channel); };
  }, [activeBusinessId, fetchInventory]);

  useEffect(() => {
    const handleStockAdjusted = (event: Event) => {
      const detail = (event as CustomEvent<{
        businessId?: string | null;
        items?: { productId: string; stockUnitsDeducted: number }[];
      }>).detail;
      if (!detail?.items?.length || detail.businessId !== activeBusinessId) return;

      setItems((current) => {
        const deductions = new Map(
          detail.items?.map((item) => [normalizeProductCode(item.productId), Math.max(0, Number(item.stockUnitsDeducted) || 0)]) ?? []
        );
        const nextItems = current.map((item) => {
          const deducted = deductions.get(normalizeProductCode(item.itemId)) ?? 0;
          if (deducted <= 0 || item.trackStock === false) return item;
          return enrichInventoryItem({ ...item, currentStock: Math.max(0, item.currentStock - deducted) });
        });
        saveLocalCollection('inventory', nextItems);
        return nextItems;
      });
    };

    const handleInventoryRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ businessId?: string | null }>).detail;
      if (!detail?.businessId || detail.businessId === activeBusinessId) fetchInventory(false);
    };

    window.addEventListener('bizzyapp:inventory-stock-adjusted', handleStockAdjusted);
    window.addEventListener('bizzyapp:inventory-refresh', handleInventoryRefresh);
    return () => {
      window.removeEventListener('bizzyapp:inventory-stock-adjusted', handleStockAdjusted);
      window.removeEventListener('bizzyapp:inventory-refresh', handleInventoryRefresh);
    };
  }, [activeBusinessId, fetchInventory]);

  /**
   * keepStock: the person didn't change the stock, so don't send it. Sales, "Cooked today" and
   * waste may have changed it since the form was opened, and sending the old number would undo them.
   */
  const saveItem = async (item: InventoryItem, options: { keepStock?: boolean } = {}) => {
    if (!activeBusinessId) return;
    const existing = items.find((i) => i.itemId === normalizeProductCode(item.itemId));
    const keepStock = Boolean(options.keepStock && existing);
    const enriched = enrichInventoryItem({
      ...cleanItem(item),
      itemId: normalizeProductCode(item.itemId),
      ...(keepStock && existing ? {
        currentStock: existing.currentStock,
        wholesaleQuantity: existing.wholesaleQuantity,
        singleQuantity: existing.singleQuantity,
      } : {}),
    });
    const optimisticItems = existing
      ? items.map((i) => i.itemId === enriched.itemId ? enriched : i)
      : [...items, enriched];
    setItems(optimisticItems);
    saveLocalCollection('inventory', optimisticItems);
    const updateRow: Partial<Omit<Row, 'id'>> = toRow(enriched, activeBusinessId);
    if (keepStock) {
      delete updateRow.current_stock;
      delete updateRow.wholesale_quantity;
      delete updateRow.single_quantity;
    }
    const request = existing
      ? api.from('inventory').update(updateRow).eq('business_id', activeBusinessId).eq('product_code', enriched.itemId).select('*').single()
      : api.from('inventory').insert(toRow(enriched, activeBusinessId)).select('*').single();

    const { data, error } = await request;
    if (error) {
      console.error(error);
      queueLocalMutation('inventory', enriched.itemId, existing ? 'update' : 'create', enriched);
      throw new Error(error.message || 'Inventory item could not be saved to the database.');
    }
    if (data) {
      const saved = toItem(data);
      const syncedItems = optimisticItems.map((i) => i.itemId === enriched.itemId ? saved : i);
      setItems(syncedItems);
      saveLocalCollection('inventory', syncedItems);
    }
  };

  const deleteItem = async (itemId: string) => {
    if (!activeBusinessId) return;
    const nextItems = items.filter((i) => i.itemId !== itemId);
    setItems(nextItems);
    saveLocalCollection('inventory', nextItems);
    const { error } = await api.from('inventory').delete().eq('business_id', activeBusinessId).eq('product_code', itemId);
    if (error) {
      console.error(error);
      queueLocalMutation('inventory', itemId, 'delete', { itemId });
    }
  };

  const addCategory = async (name: string) => {
    if (!activeBusinessId) return;
    const cleanName = sanitizeText(name);
    if (!cleanName || categories.includes(cleanName)) return;
    const nextCategories = [...categories, cleanName];
    setCategories(nextCategories);
    saveLocalCollection('inventory_categories', nextCategories);
    const { error } = await api.from('inventory_categories').insert({ business_id: activeBusinessId, name: cleanName });
    if (error) {
      console.error(error);
      queueLocalMutation('inventory_categories', cleanName, 'create', { name: cleanName });
    }
    logActivity({ category: 'inventory', action: 'create', description: `Added inventory category "${cleanName}"` });
  };

  const renameCategory = async (original: string, newName: string) => {
    if (!activeBusinessId) return;
    const cleanOriginal = sanitizeText(original);
    const cleanNewName = sanitizeText(newName);
    if (!cleanNewName) return;
    const nextCategories = categories.map((c) => c === cleanOriginal ? cleanNewName : c);
    const nextItems = items.map((i) =>
      i.category === cleanOriginal ? { ...i, category: cleanNewName } : i
    );
    setCategories(nextCategories);
    setItems(nextItems);
    saveLocalCollection('inventory_categories', nextCategories);
    saveLocalCollection('inventory', nextItems);
    await api.from('inventory_categories')
      .update({ name: cleanNewName }).eq('business_id', activeBusinessId).eq('name', cleanOriginal);
    const { error } = await api.from('inventory')
      .update({ category_name: cleanNewName }).eq('business_id', activeBusinessId).eq('category_name', cleanOriginal);
    if (error) queueLocalMutation('inventory_categories', cleanOriginal, 'update', { original: cleanOriginal, name: cleanNewName });
    const moved = items.filter((i) => i.category === cleanOriginal).length;
    logActivity({
      category: 'inventory', action: 'edit',
      description: `Renamed inventory category "${cleanOriginal}" to "${cleanNewName}" (${moved} ${moved === 1 ? 'item' : 'items'} updated)`,
      changes: [{ field: 'Category name', old: cleanOriginal, new: cleanNewName }],
    });
  };

  const deleteCategory = async (name: string) => {
    if (!activeBusinessId) return;
    const cleanName = sanitizeText(name);
    const nextCategories = categories.filter((c) => c !== cleanName);
    setCategories(nextCategories);
    saveLocalCollection('inventory_categories', nextCategories);
    const { error } = await api.from('inventory_categories').delete().eq('business_id', activeBusinessId).eq('name', cleanName);
    if (error) {
      console.error(error);
      queueLocalMutation('inventory_categories', cleanName, 'delete', { name: cleanName });
    }
    logActivity({ category: 'inventory', action: 'delete', description: `Deleted inventory category "${cleanName}"` });
  };

  return { items, categories, loading, saveItem, deleteItem, addCategory, renameCategory, deleteCategory };
}
