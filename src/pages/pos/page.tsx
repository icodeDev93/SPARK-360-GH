import { useState } from 'react';
import Sidebar from '@/components/feature/Sidebar';
import Topbar from '@/components/feature/Topbar';
import SubscriptionBanner from '@/components/feature/SubscriptionBanner';
import ProductGrid from './components/ProductGrid';
import CartPanel from './components/CartPanel';
import { applyPriceLevel, maxQtyForCartItem, type CartItem } from './pricing';
import type { SalePriceLevel } from '@/types/erp';
import { useSidebar } from '@/contexts/SidebarContext';
import { useBusiness } from '@/contexts/BusinessContext';

export default function POSPage() {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [showCart, setShowCart] = useState(false);
  const { isCollapsed } = useSidebar();
  const { activeBusiness } = useBusiness();
  const isRestaurant = activeBusiness?.businessType === 'restaurant';

  const handleAddToCart = (item: CartItem) => {
    setCartItems((prev) => {
      const existing = prev.find((i) => i.id === item.id);
      if (existing) {
        return prev.map((i) => i.id === item.id ? { ...i, qty: Math.min(maxQtyForCartItem(i), i.qty + 1) } : i);
      }
      return [...prev, item];
    });
  };

  const handleUpdateQty = (id: string, qty: number) => {
    setCartItems((prev) => prev.map((i) => i.id === id ? { ...i, qty: Math.min(maxQtyForCartItem(i), Math.max(1, qty)) } : i));
  };

  const handleUpdatePriceLevel = (id: string, priceLevel: SalePriceLevel) => {
    setCartItems((prev) => prev.map((i) => i.id === id ? applyPriceLevel(i, priceLevel) : i));
  };

  const handleRemove = (id: string) => {
    setCartItems((prev) => prev.filter((i) => i.id !== id));
  };

  const handleClear = () => setCartItems([]);

  const cartCount = cartItems.reduce((sum, i) => sum + i.qty, 0);

  return (
    <div className="h-screen overflow-hidden bg-[rgb(var(--page-bg))]">
      <Sidebar />
      <div className={`flex flex-col h-full min-w-0 transition-[margin] duration-200 ${isCollapsed ? 'lg:ml-[76px]' : 'lg:ml-64'}`}>
        <Topbar />
        <div className="pt-16 flex flex-col flex-1 h-screen overflow-hidden min-w-0">
        <SubscriptionBanner scope="app" className="mx-3 mt-3 lg:mx-4" />
        <div className="flex flex-1 min-h-0 overflow-hidden min-w-0">
          {/* Product Browser */}
          <div className={`min-w-0 overflow-hidden flex-col border-r border-slate-100 bg-slate-50 ${showCart ? 'hidden' : 'flex'} lg:flex flex-1`}>
            <ProductGrid onAddToCart={handleAddToCart} />
          </div>
          {/* Cart Panel */}
          <div className={`${showCart ? 'flex' : 'hidden'} lg:flex w-full lg:w-80 2xl:lg:w-96 flex-shrink-0 flex-col overflow-hidden`}>
            <CartPanel
              items={cartItems}
              onUpdateQty={handleUpdateQty}
              onUpdatePriceLevel={handleUpdatePriceLevel}
              onRemove={handleRemove}
              onClear={handleClear}
            />
          </div>
        </div>
        </div>
      </div>

      {/* Mobile toggle button */}
      <button
        onClick={() => setShowCart((v) => !v)}
        className="lg:hidden fixed bottom-5 right-5 z-40 bg-indigo-600 hover:bg-indigo-700 text-white rounded-full px-5 py-3 shadow-lg flex items-center gap-2 text-sm font-semibold transition-colors"
      >
        <i className={showCart ? 'ri-grid-line text-base' : 'ri-shopping-cart-2-line text-base'}></i>
        {showCart ? (isRestaurant ? 'Menu' : 'Products') : `${isRestaurant ? 'Order' : 'Cart'}${cartCount > 0 ? ` (${cartCount})` : ''}`}
      </button>
    </div>
  );
}
