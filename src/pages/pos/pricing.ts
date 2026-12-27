import type { InventoryItem, SalePriceLevel } from '@/types/erp';

export const PRICE_LEVELS: SalePriceLevel[] = ['Single', 'Quarter', 'Half', 'Wholesale'];

export interface CartItem {
  id: string;
  name: string;
  price: number;
  costPrice: number;
  qty: number;
  stock: number;
  image: string;
  priceLevel: SalePriceLevel;
  stockUnitsPerQty: number;
  prices: Record<SalePriceLevel, { price: number; costPrice: number; stockUnitsPerQty: number }>;
  /** A restaurant dish cooked when ordered: no stock limit. */
  madeToOrder?: boolean;
  /** Food sold by amount: the price is what the customer asked for ("waakye of 10"). */
  byAmount?: boolean;
  minAmount?: number;
  /** The item's code when it differs from the cart line id (by-amount lines are one per amount). */
  productCode?: string;
  /** Restaurants: this item goes to the kitchen screen when sold. */
  sendToKitchen?: boolean;
}

/** Highest amount the till accepts for one by-amount line. */
export const MAX_AMOUNT = 10000;

export const roundMoney = (value: number) => Math.round(value * 100) / 100;

/** Problem with an amount typed at the till, or null when it can be sold. */
export function amountProblem(item: InventoryItem, amount: number, currency: string): string | null {
  const min = item.minAmount ?? 0;
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter the amount the customer wants.';
  if (amount < min) return `The lowest amount for ${item.productName} is ${currency}${min.toFixed(2)}.`;
  if (amount > MAX_AMOUNT) return `Enter an amount up to ${currency}${MAX_AMOUNT.toLocaleString()}.`;
  return null;
}

/** Quick amounts for the till: the owner's list, or a few multiples of the minimum. */
export function quickAmountsFor(item: InventoryItem): number[] {
  const min = item.minAmount ?? 0;
  const own = (item.quickAmounts ?? []).filter((n) => n >= min && n <= MAX_AMOUNT);
  if (own.length) return [...new Set(own)].sort((a, b) => a - b);
  if (min <= 0) return [];
  return [1, 2, 3, 4].map((m) => roundMoney(min * m));
}

/** One cart line for a by-amount sale. Same item and amount share a line. */
export function buildAmountCartItem(item: InventoryItem, amount: number): CartItem {
  const price = roundMoney(amount);
  const level = { price, costPrice: 0, stockUnitsPerQty: 1 };
  return {
    id: `${item.itemId}@${price.toFixed(2)}`,
    productCode: item.itemId,
    name: item.productName,
    price,
    costPrice: 0,
    qty: 1,
    stock: MADE_TO_ORDER_MAX_QTY,
    madeToOrder: true,
    byAmount: true,
    minAmount: item.minAmount ?? 0,
    ...(item.sendToKitchen ? { sendToKitchen: true } : {}),
    image: item.image,
    priceLevel: 'Single',
    stockUnitsPerQty: 1,
    prices: { Single: level, Quarter: level, Half: level, Wholesale: level },
  };
}

/** Cart limit for made-to-order dishes, which have no stock count. */
export const MADE_TO_ORDER_MAX_QTY = 9999;

const unitsForLevel = (level: SalePriceLevel, quantityPerBox: number): number => {
  const boxUnits = Math.max(0, Math.floor(quantityPerBox));
  if (level === 'Single' || boxUnits <= 0) return 1;
  if (level === 'Wholesale') return boxUnits;
  if (level === 'Half') return Math.max(1, Math.ceil(boxUnits / 2));
  return Math.max(1, Math.ceil(boxUnits / 4));
};

export function priceForLevel(item: InventoryItem, level: SalePriceLevel) {
  const units = unitsForLevel(level, item.quantityPerBox);
  if (level === 'Single') {
    return {
      price: item.singleSellingPrice || item.sellingPrice,
      costPrice: item.singleCostPrice || item.costPrice,
      stockUnitsPerQty: units,
    };
  }
  if (level === 'Wholesale') {
    return {
      price: item.wholesaleSellingPrice || item.sellingPrice,
      costPrice: item.wholesaleCostPrice || item.costPrice,
      stockUnitsPerQty: units,
    };
  }
  if (level === 'Half') {
    return {
      price: item.halfSellingPrice,
      costPrice: item.wholesaleCostPrice > 0 ? item.wholesaleCostPrice / 2 : item.singleCostPrice * units,
      stockUnitsPerQty: units,
    };
  }
  return {
    price: item.quarterSellingPrice,
    costPrice: item.wholesaleCostPrice > 0 ? item.wholesaleCostPrice / 4 : item.singleCostPrice * units,
    stockUnitsPerQty: units,
  };
}

export function defaultPriceLevelForItem(item: InventoryItem): SalePriceLevel {
  if (item.singleSellingPrice > 0) return 'Single';
  if (item.wholesaleSellingPrice > 0) return 'Wholesale';
  if (item.halfSellingPrice > 0) return 'Half';
  if (item.quarterSellingPrice > 0) return 'Quarter';
  return 'Single';
}

export function buildCartItem(item: InventoryItem, level: SalePriceLevel = 'Single'): CartItem {
  const prices = PRICE_LEVELS.reduce((acc, priceLevel) => ({
    ...acc,
    [priceLevel]: priceForLevel(item, priceLevel),
  }), {} as CartItem['prices']);
  const selected = prices[level];
  return {
    id: item.itemId,
    name: item.productName,
    price: selected.price,
    costPrice: selected.costPrice,
    qty: 1,
    stock: item.trackStock === false ? MADE_TO_ORDER_MAX_QTY : item.currentStock,
    madeToOrder: item.trackStock === false,
    ...(item.sendToKitchen ? { sendToKitchen: true } : {}),
    image: item.image,
    priceLevel: level,
    stockUnitsPerQty: selected.stockUnitsPerQty,
    prices,
  };
}

export function maxQtyForCartItem(item: CartItem): number {
  if (item.madeToOrder) return MADE_TO_ORDER_MAX_QTY;
  return Math.max(0, Math.floor(item.stock / Math.max(1, item.stockUnitsPerQty)));
}

export function applyPriceLevel(item: CartItem, level: SalePriceLevel): CartItem {
  const selected = item.prices[level];
  const next = {
    ...item,
    priceLevel: level,
    price: selected.price,
    costPrice: selected.costPrice,
    stockUnitsPerQty: selected.stockUnitsPerQty,
  };
  return { ...next, qty: Math.max(1, Math.min(next.qty, maxQtyForCartItem(next) || 1)) };
}
