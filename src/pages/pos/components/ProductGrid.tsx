import { useState } from 'react';
import { useInventory } from '@/hooks/useInventory';
import { useSettings } from '@/hooks/useSettings';
import { useBusiness } from '@/contexts/BusinessContext';
import { formatPackStock } from '@/services/inventoryService';
import type { InventoryItem } from '@/types/erp';
import { buildAmountCartItem, buildCartItem, defaultPriceLevelForItem, priceForLevel, type CartItem } from '../pricing';
import AmountModal from './AmountModal';

interface ProductGridProps {
  onAddToCart: (item: CartItem) => void;
}

export default function ProductGrid({ onAddToCart }: ProductGridProps) {
  const { activeBusiness } = useBusiness();
  // Restaurants take orders rather than fill a cart.
  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  const [search, setSearch] = useState('');
  const { items, loading } = useInventory();
  const { settings } = useSettings();
  const [amountItem, setAmountItem] = useState<InventoryItem | null>(null);

  const filtered = items.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.productName.toLowerCase().includes(q) || p.itemId.toLowerCase().includes(q);
  });

  return (
    <div className="flex flex-col h-full min-w-0">
      <div className="p-4 border-b border-slate-100">
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5">
          <span className="w-5 h-5 flex items-center justify-center text-slate-400">
            <i className="ri-search-line text-base"></i>
          </span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isRestaurant ? 'Search the menu or code...' : 'Search products or code...'}
            className="bg-transparent text-sm text-slate-700 placeholder-slate-400 outline-none flex-1"
          />
          {search && (
            <button aria-label="Clear search" onClick={() => setSearch('')} className="w-4 h-4 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer">
              <i className="ri-close-line text-sm"></i>
            </button>
          )}
        </div>

      </div>

      <div className="flex-1 overflow-y-auto p-4 min-w-0">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-48 text-slate-400">
            <span className="w-12 h-12 flex items-center justify-center text-3xl mb-2">
              <i className="ri-loader-4-line animate-spin"></i>
            </span>
            <p className="text-sm">Loading inventory...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-slate-400">
            <span className="w-12 h-12 flex items-center justify-center text-4xl mb-2">
              <i className="ri-search-line"></i>
            </span>
            <p className="text-sm">{isRestaurant ? 'Nothing on the menu matches' : 'No products found'}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map((product) => {
              const defaultLevel = defaultPriceLevelForItem(product);
              const defaultPrice = priceForLevel(product, defaultLevel).price;
              const byAmount = product.itemKind === 'amount';
              const hasPrice = byAmount ? (product.minAmount ?? 0) > 0 : defaultPrice > 0;
              const madeToOrder = product.trackStock === false;
              return (
              <div
                key={product.itemId}
                className="bg-white border border-slate-100 rounded-xl overflow-hidden hover:border-indigo-200 transition-all group flex flex-col h-full"
              >
                <div className="relative p-2 pb-0">
                  {/* 4:3 frame, cropped from the centre so the dish stays in view whatever shape the photo is. */}
                  <div className="w-full aspect-[4/3] bg-slate-50 rounded-lg overflow-hidden">
                    {product.image ? (
                      <img
                        src={product.image}
                        alt={product.productName}
                        loading="lazy"
                        className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <i className="ri-box-3-line text-4xl text-slate-300"></i>
                      </div>
                    )}
                  </div>
                  <span className={`absolute top-4 right-4 text-xs font-semibold px-2 py-0.5 rounded-full ${
                    byAmount
                      ? 'bg-amber-100 text-amber-700'
                      : madeToOrder
                      ? 'bg-sky-100 text-sky-700'
                      : product.currentStock === 0
                      ? 'bg-red-100 text-red-600'
                      : product.currentStock <= product.reorderLevel
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}>
                    {byAmount ? 'By amount' : madeToOrder ? 'Made to order' : `${product.currentStock} left`}
                  </span>
                </div>
                <div className="p-3 flex flex-col flex-1">
                  <p className="text-slate-800 text-sm font-semibold leading-tight line-clamp-2 mb-1">{product.productName}</p>
                  <p className="text-slate-400 text-xs font-mono mb-1">{product.itemId}</p>
                  {!madeToOrder && (
                    <p className="text-slate-400 text-[11px] font-semibold mb-1">{formatPackStock(product)} · {product.currentStock} units</p>
                  )}
                  {byAmount ? (
                    <>
                      <p className="text-indigo-600 text-base font-bold font-mono">From {settings.currencySymbol}{(product.minAmount ?? 0).toFixed(2)}</p>
                      <p className="text-slate-400 text-[11px] font-semibold uppercase mb-2">Customer chooses</p>
                    </>
                  ) : (
                    <>
                      <p className="text-indigo-600 text-base font-bold font-mono">{settings.currencySymbol}{defaultPrice.toFixed(2)}</p>
                      <p className="text-slate-400 text-[11px] font-semibold uppercase mb-2">{defaultLevel} SP</p>
                    </>
                  )}
                  <button
                    onClick={() => (byAmount ? setAmountItem(product) : onAddToCart(buildCartItem(product, defaultLevel)))}
                    disabled={(!madeToOrder && product.currentStock === 0) || !hasPrice}
                    className="mt-auto w-full py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-1"
                  >
                    <span className="w-3 h-3 flex items-center justify-center">
                      <i className={`${byAmount ? 'ri-coins-line' : 'ri-add-line'} text-sm`}></i>
                    </span>
                    {byAmount ? 'Enter amount' : isRestaurant ? 'Add to Order' : 'Add to Cart'}
                  </button>
                </div>
              </div>
            )})}
          </div>
        )}
      </div>

      {amountItem && (
        <AmountModal
          item={amountItem}
          currency={settings.currencySymbol}
          onClose={() => setAmountItem(null)}
          onAdd={(amount) => { onAddToCart(buildAmountCartItem(amountItem, amount)); setAmountItem(null); }}
        />
      )}
    </div>
  );
}
