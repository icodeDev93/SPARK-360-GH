import { useState, useEffect } from 'react';
import type { InventoryItem, ItemKind } from '@/types/erp';
import { sanitizeMultiline, sanitizeText } from '@/lib/sanitize';
import { calcCurrentStockUnits, calcStockValue, formatPackStock } from '@/services/inventoryService';
import { UPLOAD_LIMITS, validateUploadFile } from '@/lib/uploadLimits';
import { removeUploadedFile, uploadPublicFile, type UploadedFile } from '@/lib/storageUpload';
import { useBusiness, usesKitchenScreen } from '@/contexts/BusinessContext';
import { friendlyErrorMessage } from '@/lib/appErrors';

interface ItemDrawerProps {
  open: boolean;
  item: InventoryItem | null;
  categories: string[];
  suppliers: string[];
  /** Codes already used in this business, so a new item can't overwrite one. */
  existingCodes?: string[];
  /** Adds an item category, so a new business can create its first one from this form. */
  onAddCategory?: (name: string) => void | Promise<void>;
  onClose: () => void;
  onSave: (item: InventoryItem) => void | Promise<void>;
}

type FormState = Omit<InventoryItem, 'stockStatus' | 'marginPerUnit'>;
type NumberField = {
  [K in keyof FormState]: FormState[K] extends number ? K : never;
}[keyof FormState];

const today = new Date().toISOString().split('T')[0];

const EMPTY: FormState = {
  itemId: '',
  productName: '',
  category: '',
  supplier: '',
  costPrice: 0,
  sellingPrice: 0,
  wholesaleCostPrice: 0,
  singleCostPrice: 0,
  wholesaleSellingPrice: 0,
  halfSellingPrice: 0,
  quarterSellingPrice: 0,
  singleSellingPrice: 0,
  wholesaleQuantity: 0,
  singleQuantity: 0,
  quantityPerBox: 0,
  stockLimit: 0,
  description: '',
  priceLevels: [],
  currentStock: 0,
  reorderLevel: 0,
  expiryDate: today,
  image: '',
  trackStock: true,
  itemKind: 'goods',
};

function SectionHeader({ children }: { children: string }) {
  return (
    <div className="pt-2 border-t border-slate-100">
      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wide">{children}</h3>
    </div>
  );
}

const ITEM_KINDS: { value: ItemKind; label: string; examples: string; icon: string }[] = [
  { value: 'goods', label: 'Drink or packaged item', examples: 'Coke, water, biscuits', icon: 'ri-cup-line' },
  { value: 'batch', label: 'Food cooked in batches', examples: 'Jollof, waakye, meat pies', icon: 'ri-restaurant-2-line' },
  { value: 'made', label: 'Food made to order', examples: 'Fried rice, grilled tilapia', icon: 'ri-fire-line' },
  { value: 'amount', label: 'Food sold by amount', examples: 'Waakye of ₵10, fish of ₵5, shito', icon: 'ri-coins-line' },
];

/** "5, 10, 15" -> [5, 10, 15]; null when something typed isn't a number. */
function parseAmounts(text: string): number[] | null {
  const parts = text.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
  const values = parts.map(Number);
  if (values.some((value) => !Number.isFinite(value) || value <= 0)) return null;
  return [...new Set(values.map((value) => Math.round(value * 100) / 100))].sort((a, b) => a - b);
}

/** "Jollof Rice (Large)" -> "JOLLOF-RICE-LARGE" */
function codeFromName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

function RequiredMark() {
  return <span className="text-red-400">*</span>;
}

export default function ItemDrawer({ open, item, categories, suppliers, existingCodes = [], onAddCategory, onClose, onSave }: ItemDrawerProps) {
  const { activeBusinessId, activeBusiness } = useBusiness();
  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  // The "Send to kitchen" choice only shows while the kitchen screen is on; it's kept either way.
  const kitchenOn = usesKitchenScreen(activeBusiness);
  const [codeTouched, setCodeTouched] = useState(false);
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState<FormState>(EMPTY);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierError, setSupplierError] = useState('');
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [imageError, setImageError] = useState('');
  const [saving, setSaving] = useState(false);
  const [quickText, setQuickText] = useState('');
  const [amountError, setAmountError] = useState('');

  useEffect(() => {
    if (item) {
      const { stockStatus: _s, marginPerUnit: _m, ...rest } = item;
      setForm({ ...EMPTY, ...rest, itemKind: rest.itemKind ?? (rest.trackStock === false ? 'made' : 'goods') });
      setQuickText((rest.quickAmounts ?? []).join(', '));
      setSupplierSearch(rest.supplier);
      setPreviewUrl(rest.image);
    } else {
      setForm(EMPTY);
      setQuickText('');
      setSupplierSearch('');
      setPreviewUrl('');
    }

    setSupplierError('');
    setSupplierOpen(false);
    setCodeTouched(false);
    setFormError('');
    setAmountError('');
    setSelectedImage(null);
    setImageError('');
    setNewCategory(null);
  }, [item, open]);

  // Pick the first category for a new item once categories are known. Not part of the reset
  // above, so adding a category from this form doesn't wipe what has been typed.
  useEffect(() => {
    setForm((prev) => (prev.category || !categories.length ? prev : { ...prev, category: categories[0] }));
  }, [categories, open]);

  useEffect(() => {
    if (!selectedImage) return;
    const url = URL.createObjectURL(selectedImage);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedImage]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const kind: ItemKind = isRestaurant ? (form.itemKind ?? 'goods') : 'goods';
  const isFood = kind !== 'goods';
  // Restaurants: whether a sale of this item goes to the kitchen screen (made-to-order food by default).
  const sendToKitchen = isRestaurant ? (form.sendToKitchen ?? kind === 'made') : false;

  const chooseKind = (next: ItemKind) => {
    setFormError('');
    setForm((prev) => {
      const wasGoods = (prev.itemKind ?? 'goods') === 'goods';
      // Food is counted in single portions, so fold any packs into one number.
      const portions = wasGoods && next !== 'goods'
        ? { wholesaleQuantity: 0, quantityPerBox: 0, singleQuantity: calcCurrentStockUnits(prev) }
        : {};
      return {
        ...prev,
        ...portions,
        itemKind: next,
        trackStock: next !== 'made' && next !== 'amount',
        // A new item follows the usual choice for its kind; an existing one keeps what was set.
        ...(item ? {} : { sendToKitchen: next === 'made' }),
        itemId: !item && !codeTouched && next !== 'goods' ? codeFromName(prev.productName) : prev.itemId,
      };
    });
  };

  const saveNewCategory = async () => {
    const name = sanitizeText(newCategory ?? '');
    if (!name || !onAddCategory || addingCategory) return;
    const existing = categories.find((category) => category.toLowerCase() === name.toLowerCase());
    if (!existing) {
      setAddingCategory(true);
      try { await onAddCategory(name); } finally { setAddingCategory(false); }
    }
    set('category', existing ?? name);
    setNewCategory(null);
  };

  // Batch-cooked stock changes only through "Cooked today" and "Leftover / waste" once the item exists.
  const portionsLocked = !!item && kind === 'batch';

  const setName = (value: string) =>
    setForm((prev) => ({
      ...prev,
      productName: value,
      // Food codes are filled in from the name until the owner types their own.
      itemId: !item && !codeTouched && isFood ? codeFromName(value) : prev.itemId,
    }));

  const setNumber = (key: NumberField, value: string) =>
    setForm((prev) => ({ ...prev, [key]: parseFloat(value) || 0 }));

  const setWholesaleSellingPrice = (value: string) => {
    const wholesaleSellingPrice = parseFloat(value) || 0;
    setForm((prev) => ({
      ...prev,
      wholesaleSellingPrice,
      halfSellingPrice: Number((wholesaleSellingPrice / 2).toFixed(2)),
      quarterSellingPrice: Number((wholesaleSellingPrice / 4).toFixed(2)),
    }));
  };

  const setPackNumber = (key: NumberField, value: string) =>
    setForm((prev) => {
      const next = { ...prev, [key]: parseFloat(value) || 0 };
      return {
        ...next,
        currentStock: calcCurrentStockUnits(next),
        reorderLevel: next.stockLimit,
      };
    });

  const uploadImage = async () => {
    if (!selectedImage) return null;
    if (!activeBusinessId) throw new Error('Select a business before uploading a product image.');
    return uploadPublicFile({
      bucket: 'product-images',
      file: selectedImage,
      limitKey: 'productImage',
      pathPrefix: `businesses/${activeBusinessId}/products`,
      baseName: form.itemId || form.productName || 'product',
      rateLimitKey: 'upload:product-image',
      rateLimitScope: `${activeBusinessId}:${form.itemId || form.productName || 'product'}`,
    });
  };

  const handleImageChange = (file: File | undefined) => {
    setImageError('');
    if (!file) return;

    const validationError = validateUploadFile(file, 'productImage');
    if (validationError) {
      setSelectedImage(null);
      setImageError(validationError);
      return;
    }

    setSelectedImage(file);
  };

  const removeImage = () => {
    setSelectedImage(null);
    setPreviewUrl('');
    set('image', '');
    setImageError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!form.category.trim()) { setFormError('Choose or add a category.'); return; }
    if (!form.itemId.trim() || !form.productName.trim()) return;
    if (!isFood && !form.expiryDate.trim()) return;
    const code = sanitizeText(form.itemId).toUpperCase();
    if (!item && existingCodes.some((existing) => existing.toUpperCase() === code)) {
      setFormError(`Another item already uses the code ${code}. Change the code to save this one.`);
      return;
    }
    setFormError('');

    let minAmount = 0;
    let quickAmounts: number[] = [];
    if (kind === 'amount') {
      minAmount = Math.round(Math.max(0, form.minAmount ?? 0) * 100) / 100;
      if (minAmount <= 0) { setAmountError('Enter the lowest amount a customer can buy, e.g. 5.'); return; }
      if (minAmount > 10000) { setAmountError('The lowest amount can be up to ₵10,000.'); return; }
      const parsed = parseAmounts(quickText);
      if (parsed === null) { setAmountError('Quick amounts must be numbers separated by commas, e.g. 5, 10, 15, 20.'); return; }
      if (parsed.some((value) => value < minAmount)) { setAmountError(`Quick amounts can't be below the lowest amount (₵${minAmount.toFixed(2)}).`); return; }
      if (parsed.some((value) => value > 10000)) { setAmountError('Quick amounts can be up to ₵10,000.'); return; }
      if (parsed.length > 8) { setAmountError('Add up to 8 quick amounts.'); return; }
      quickAmounts = parsed;
    }

    if (isFood) {
      let uploadedFood: UploadedFile | null = null;
      try {
        setSaving(true);
        uploadedFood = await uploadImage();
        const price = kind === 'amount' ? minAmount : Math.max(0, form.singleSellingPrice);
        const portions = kind === 'batch' ? Math.max(0, Math.floor(form.singleQuantity)) : 0;
        const alertBelow = kind === 'batch' ? Math.max(0, Math.floor(form.stockLimit)) : 0;
        // Food is sold per portion. Ingredients are recorded as expenses, so cost price stays 0.
        await onSave({
          ...form,
          itemKind: kind,
          trackStock: kind !== 'made' && kind !== 'amount',
          sendToKitchen,
          minAmount,
          quickAmounts,
          itemId: code,
          productName: sanitizeText(form.productName),
          description: sanitizeMultiline(form.description),
          image: uploadedFood?.publicUrl ?? form.image,
          supplier: '',
          costPrice: 0,
          wholesaleCostPrice: 0,
          singleCostPrice: 0,
          sellingPrice: price,
          singleSellingPrice: price,
          wholesaleSellingPrice: 0,
          halfSellingPrice: 0,
          quarterSellingPrice: 0,
          wholesaleQuantity: 0,
          quantityPerBox: 0,
          singleQuantity: portions,
          currentStock: portions,
          stockLimit: alertBelow,
          reorderLevel: alertBelow,
          expiryDate: '',
          priceLevels: [],
        } as InventoryItem);
      } catch (error) {
        console.error(error);
        await removeUploadedFile(uploadedFood);
        setImageError(friendlyErrorMessage(error, 'Image upload failed. Please try again.'));
      } finally {
        setSaving(false);
      }
      return;
    }

    const typedSupplier = supplierSearch.trim();
    let itemToSave: FormState = { ...form, itemKind: 'goods', trackStock: true, sendToKitchen };
    if (typedSupplier && !form.supplier) {
      const exactSupplier = suppliers.find((supplier) =>
        supplier.toLowerCase() === typedSupplier.toLowerCase()
      );
      if (exactSupplier) {
        itemToSave = { ...itemToSave, supplier: exactSupplier };
      } else {
        setSupplierError('Choose a supplier from the list.');
        setSupplierOpen(true);
        return;
      }
    }
    let uploadedImage: UploadedFile | null = null;
    try {
      setSaving(true);
      uploadedImage = await uploadImage();
      const image = uploadedImage?.publicUrl ?? itemToSave.image;
      const wholesaleSellingPrice = Math.max(0, itemToSave.wholesaleSellingPrice);
      const halfSellingPrice = Number((wholesaleSellingPrice / 2).toFixed(2));
      const quarterSellingPrice = Number((wholesaleSellingPrice / 4).toFixed(2));
      const currentStock = calcCurrentStockUnits(itemToSave);

      await onSave({
        ...itemToSave,
        itemId: sanitizeText(itemToSave.itemId).toUpperCase(),
        productName: sanitizeText(itemToSave.productName),
        description: sanitizeMultiline(itemToSave.description),
        image,
        costPrice: itemToSave.wholesaleCostPrice,
        sellingPrice: itemToSave.singleSellingPrice,
        wholesaleSellingPrice,
        halfSellingPrice,
        quarterSellingPrice,
        currentStock,
        reorderLevel: itemToSave.stockLimit,
        priceLevels: itemToSave.priceLevels
          .map((level) => ({ label: sanitizeText(level.label), price: Number(level.price) || 0 }))
          .filter((level) => level.label),
      } as InventoryItem);
    } catch (error) {
      console.error(error);
      await removeUploadedFile(uploadedImage);
      setImageError(friendlyErrorMessage(error, 'Image upload failed. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const margin = form.singleSellingPrice - form.singleCostPrice;
  const marginPct = form.singleSellingPrice > 0 ? (margin / form.singleSellingPrice) * 100 : 0;
  const currentStockPreview = calcCurrentStockUnits(form);
  const stockValuePreview = calcStockValue(form);
  const supplierQuery = supplierSearch.trim().toLowerCase();
  const filteredSuppliers = suppliers.filter((supplier) =>
    supplier.toLowerCase().includes(supplierQuery)
  );

  const selectSupplier = (supplier: string) => {
    set('supplier', supplier);
    setSupplierSearch(supplier);
    setSupplierError('');
    setSupplierOpen(false);
  };

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose}></div>
      <div className="fixed right-0 top-0 h-full w-full max-w-xl bg-white z-50 shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
          <h2 className="text-slate-800 font-bold text-lg">{item ? 'Edit Item' : 'Add New Item'}</h2>
          <button aria-label="Close" type="button" onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer">
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <form id="inventory-item-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {isRestaurant && (
            <div>
              <p className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">What are you adding?</p>
              <div role="radiogroup" aria-label="Kind of item" className="grid gap-2">
                {ITEM_KINDS.map((option) => {
                  const selected = kind === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => chooseKind(option.value)}
                      className={`flex items-center gap-3 text-left rounded-lg border px-4 py-2.5 cursor-pointer transition-colors ${selected ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:border-slate-300'}`}
                    >
                      <i className={`${option.icon} text-lg ${selected ? 'text-indigo-600' : 'text-slate-400'}`}></i>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">{option.label}</span>
                        <span className="block text-xs text-slate-500">{option.examples}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {kitchenOn && (
            <label className="flex items-start gap-3 rounded-lg border border-slate-200 px-4 py-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sendToKitchen}
                onChange={(e) => set('sendToKitchen', e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-indigo-600"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-800"><i className="ri-restaurant-line text-slate-400 mr-1"></i>Send to kitchen when sold</span>
                <span className="block text-xs text-slate-500">
                  The kitchen screen shows it as an order to prepare. Leave off for drinks and things handed over from the counter.
                </span>
              </span>
            </label>
          )}

          {formError && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2" role="alert">{formError}</p>}

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">{isFood ? 'Item Code' : 'Product Code'} <RequiredMark /></label>
            <input
              required
              value={form.itemId}
              onChange={(e) => { setCodeTouched(true); setFormError(''); set('itemId', e.target.value.toUpperCase()); }}
              readOnly={!!item}
              className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono read-only:bg-slate-50 read-only:text-slate-500"
              placeholder={isFood ? 'Filled in from the name' : 'e.g. COKE500'}
              maxLength={60}
            />
            {isFood && !item && <p className="mt-1 text-xs text-slate-400">Filled in from the name. You can change it.</p>}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">{isFood ? 'Name' : 'Product Name'} <RequiredMark /></label>
            <input
              required
              value={form.productName}
              onChange={(e) => setName(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all"
              placeholder={isFood ? 'e.g. Jollof Rice (Large)' : 'e.g. Pringles Original (165g)'}
              maxLength={150}
            />
          </div>

          <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="item-category" className="block text-xs font-semibold text-slate-500 uppercase tracking-wide">Category <RequiredMark /></label>
                {onAddCategory && newCategory === null && categories.length > 0 && (
                  <button type="button" onClick={() => setNewCategory('')} className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer">
                    + New category
                  </button>
                )}
              </div>
              {onAddCategory && (newCategory !== null || categories.length === 0) ? (
                <div>
                  {categories.length === 0 && (
                    <p className="text-xs text-slate-500 mb-1.5">No categories yet. Add your first one, e.g. {isRestaurant ? '“Rice dishes” or “Drinks”' : '“Beverages” or “Toiletries”'}.</p>
                  )}
                  <div className="flex gap-2">
                    <input
                      id="item-category"
                      autoFocus={categories.length > 0}
                      value={newCategory ?? ''}
                      maxLength={60}
                      onChange={(e) => setNewCategory(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void saveNewCategory(); } }}
                      placeholder="Category name"
                      className="flex-1 min-w-0 border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => void saveNewCategory()}
                      disabled={addingCategory || !(newCategory ?? '').trim()}
                      className="px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                    >
                      {addingCategory ? 'Adding…' : 'Add'}
                    </button>
                    {categories.length > 0 && (
                      <button type="button" onClick={() => setNewCategory(null)} className="px-3 rounded-lg border border-slate-200 text-sm text-slate-600 cursor-pointer">
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <select
                  id="item-category"
                  required
                  value={form.category}
                  onChange={(e) => set('category', e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all cursor-pointer"
                >
                  {form.category && !categories.includes(form.category) && (
                    <option value={form.category}>{form.category}</option>
                  )}
                  {categories.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              )}
          </div>

          {!isFood && (
          <div className="relative">
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Supplier</label>
            <div className="relative">
              <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>
              <input
                value={supplierSearch}
                onFocus={() => setSupplierOpen(true)}
                onChange={(e) => {
                  setSupplierSearch(e.target.value);
                  set('supplier', '');
                  setSupplierError('');
                  setSupplierOpen(true);
                }}
                className={`w-full border rounded-lg pl-9 pr-10 py-2.5 text-sm text-slate-700 outline-none transition-all ${
                  supplierError ? 'border-red-400' : 'border-slate-200 focus:border-indigo-400'
                }`}
                placeholder="Search suppliers..."
                autoComplete="off"
              />
              <button aria-label="Show suppliers"
                type="button"
                onClick={() => setSupplierOpen((value) => !value)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <i className={`ri-arrow-down-s-line text-base transition-transform ${supplierOpen ? 'rotate-180' : ''}`}></i>
              </button>
            </div>
            {supplierOpen && (
              <div className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                {filteredSuppliers.length > 0 ? (
                  filteredSuppliers.map((supplier) => (
                    <button
                      type="button"
                      key={supplier}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectSupplier(supplier)}
                      className={`w-full px-4 py-2.5 text-left text-sm transition-all cursor-pointer ${
                        form.supplier === supplier
                          ? 'bg-indigo-50 text-indigo-700 font-semibold'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {supplier}
                    </button>
                  ))
                ) : (
                  <div className="px-4 py-3 text-sm text-slate-400">No suppliers found</div>
                )}
              </div>
            )}
            {form.supplier && (
              <p className="mt-1.5 text-xs text-slate-400">Selected: {form.supplier}</p>
            )}
            {supplierError && (
              <p className="mt-1.5 text-xs text-red-500">{supplierError}</p>
            )}
          </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">{isFood ? 'Picture' : 'Product Picture'}</label>
            <div className="flex gap-3">
              <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-50 border border-slate-200 flex items-center justify-center flex-shrink-0">
                {previewUrl ? (
                  <img src={previewUrl} alt={form.productName || 'Product preview'} className="w-full h-full object-cover" />
                ) : (
                  <i className="ri-image-add-line text-3xl text-slate-300"></i>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer transition-all">
                  <i className="ri-upload-2-line text-base"></i>
                  Upload Picture
                  <input
                    type="file"
                    accept={UPLOAD_LIMITS.productImage.acceptInput}
                    className="hidden"
                    onChange={(e) => handleImageChange(e.target.files?.[0])}
                  />
                </label>
                {previewUrl && (
                  <button aria-label="Remove picture"
                    type="button"
                    onClick={removeImage}
                    className="ml-2 inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-500 transition-all cursor-pointer"
                  >
                    <i className="ri-delete-bin-line text-base"></i>
                  </button>
                )}
                <p className="mt-2 text-xs text-slate-400">{UPLOAD_LIMITS.productImage.description}</p>
                {imageError && <p className="mt-1 text-xs text-red-500">{imageError}</p>}
              </div>
            </div>
          </div>

          {isFood ? (
          <>
          <SectionHeader>Price</SectionHeader>
          {kind === 'amount' ? (
            <>
              <div>
                <label htmlFor="item-min-amount" className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Lowest Amount a Customer Can Buy (₵) <RequiredMark /></label>
                <input id="item-min-amount" required type="number" min={0.01} step={0.01} value={form.minAmount || ''} onChange={(e) => { set('minAmount', parseFloat(e.target.value) || 0); setAmountError(''); }} placeholder="e.g. 5" className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
                <p className="mt-1 text-xs text-slate-400">The till won't accept less than this.</p>
              </div>
              <div>
                <label htmlFor="item-quick-amounts" className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Quick Amounts at the Till (₵)</label>
                <input id="item-quick-amounts" value={quickText} onChange={(e) => { setQuickText(e.target.value); setAmountError(''); }} placeholder="e.g. 5, 10, 15, 20" maxLength={80} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
                <p className="mt-1 text-xs text-slate-400">One-tap buttons for the amounts customers ask for most. Up to 8, separated by commas. Leave empty to use multiples of the lowest amount.</p>
              </div>
              {amountError && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2" role="alert">{amountError}</p>}
            </>
          ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Selling Price per Portion (₵) <RequiredMark /></label>
            <input required type="number" min={0} step={0.01} value={form.singleSellingPrice} onChange={(e) => setNumber('singleSellingPrice', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            <p className="mt-1 text-xs text-slate-400">Selling more than one size? Add each size as its own item, e.g. “Jollof Rice (Small)” and “Jollof Rice (Large)”.</p>
          </div>
          )}
          <p className="text-xs text-slate-500 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
            <i className="ri-lightbulb-line text-amber-500 mr-1"></i>
            No cost price is needed. Record what you buy for cooking (rice, oil, meat…) under Expenses as “Food ingredients”, so food cost is counted once.
          </p>

          {kind === 'batch' ? (
            <>
              <SectionHeader>Portions</SectionHeader>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Portions in Stock Now {!portionsLocked && <RequiredMark />}</label>
                  <input
                    required={!portionsLocked}
                    readOnly={portionsLocked}
                    type="number"
                    min={0}
                    step={1}
                    value={form.singleQuantity}
                    onChange={(e) => setNumber('singleQuantity', e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono read-only:bg-slate-50 read-only:text-slate-500"
                  />
                  <p className="mt-1 text-xs text-slate-400">
                    {portionsLocked
                      ? 'Use “Cooked today” or “Leftover / waste” on the Cooked food tab to change this.'
                      : 'Usually 0. Each day, use “Cooked today” on the Cooked food tab.'}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Alert Me When Fewer Than</label>
                  <input type="number" min={0} step={1} value={form.stockLimit} onChange={(e) => setNumber('stockLimit', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
                  <p className="mt-1 text-xs text-slate-400">e.g. 5 portions, so the kitchen knows to cook more.</p>
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
              {kind === 'amount'
                ? 'The customer says how much they want to spend, e.g. waakye of ₵10, and the cashier enters that amount. No stock is counted.'
                : 'Cooked when a customer orders, so it can always be sold and no stock is counted.'}
            </p>
          )}
          </>
          ) : (
          <>
          <SectionHeader>Cost Prices</SectionHeader>
          {isRestaurant && (
            <p className="text-xs text-slate-500 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
              <i className="ri-lightbulb-line text-amber-500 mr-1"></i>
              Enter the real cost price for drinks and items you resell, and buy them through Purchases. Don’t also record them
              under “Food ingredients”, or their cost is counted twice.
            </p>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Wholesale Cost Price (₵)</label>
              <input type="number" min={0} step={0.01} value={form.wholesaleCostPrice} onChange={(e) => setNumber('wholesaleCostPrice', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Single Cost Price (₵)</label>
              <input type="number" min={0} step={0.01} value={form.singleCostPrice} onChange={(e) => setNumber('singleCostPrice', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
          </div>

          <SectionHeader>Selling Prices</SectionHeader>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Wholesale SP (₵)</label>
              <input type="number" min={0} step={0.01} value={form.wholesaleSellingPrice} onChange={(e) => setWholesaleSellingPrice(e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Half SP (₵)</label>
              <input readOnly type="number" min={0} step={0.01} value={form.halfSellingPrice} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-500 outline-none bg-slate-50 font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Quarter SP (₵)</label>
              <input readOnly type="number" min={0} step={0.01} value={form.quarterSellingPrice} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-500 outline-none bg-slate-50 font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Single SP (₵)</label>
              <input type="number" min={0} step={0.01} value={form.singleSellingPrice} onChange={(e) => setNumber('singleSellingPrice', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
          </div>

          {form.singleCostPrice > 0 && form.singleSellingPrice > 0 && (
            <div className={`rounded-lg p-3 border ${margin >= 0 ? 'bg-emerald-50 border-emerald-100' : 'bg-red-50 border-red-100'}`}>
              <p className={`text-xs font-semibold ${margin >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                Single-unit margin: {marginPct.toFixed(1)}% ({margin >= 0 ? '+' : ''}₵{margin.toFixed(2)} per unit)
              </p>
            </div>
          )}

          <SectionHeader>Quantity Available</SectionHeader>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Wholesale Quantity</label>
              <input type="number" min={0} step={0.01} value={form.wholesaleQuantity} onChange={(e) => setPackNumber('wholesaleQuantity', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Single Quantity</label>
              <input type="number" min={0} value={form.singleQuantity} onChange={(e) => setPackNumber('singleQuantity', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Units Per Pack</label>
              <input type="number" min={0} value={form.quantityPerBox} onChange={(e) => setPackNumber('quantityPerBox', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Stock Limit</label>
              <input type="number" min={0} value={form.stockLimit} onChange={(e) => setPackNumber('stockLimit', e.target.value)} className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all font-mono" />
            </div>
          </div>

          <div className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase text-indigo-500">Calculated Stock</p>
                <p className="text-sm font-bold text-slate-800">{formatPackStock({ ...form, currentStock: currentStockPreview })}</p>
                <p className="text-xs text-slate-500">{currentStockPreview} total units</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-indigo-500">Stock Value</p>
                <p className="text-sm font-bold text-slate-800">₵{stockValuePreview.toFixed(2)}</p>
                <p className="text-xs text-slate-500">Packs CP + loose unit CP</p>
              </div>
            </div>
          </div>

          </>
          )}

          <SectionHeader>Additional Details</SectionHeader>

          {!isFood && (
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Expiry Date <RequiredMark /></label>
            <input
              required
              type="date"
              value={form.expiryDate}
              onChange={(e) => set('expiryDate', e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all"
            />
          </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Description</label>
            <textarea
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              rows={3}
              className="w-full border border-slate-200 rounded-lg px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 transition-all resize-none"
              placeholder="Optional product notes"
              maxLength={500}
            />
          </div>
        </form>

        <div className="flex items-center gap-3 px-6 py-4 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-all cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="inventory-item-form"
            disabled={saving}
            className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-2"
          >
            {saving && <i className="ri-loader-4-line animate-spin text-base"></i>}
            {saving ? 'Saving...' : 'Save Details'}
          </button>
        </div>
      </div>
    </>
  );
}
