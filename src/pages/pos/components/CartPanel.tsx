import { useState } from 'react';
import { useSettings } from '@/hooks/useSettings';
import { useSalesLog } from '@/hooks/useSalesLog';
import { useAuth } from '@/hooks/useAuth';
import { useCustomers } from '@/hooks/useCustomers';
import { useBusiness, usesKitchenScreen } from '@/contexts/BusinessContext';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { calcLineItem, generateReceiptNo } from '@/services/salesService';
import type { DeliveryInput, DeliveryRecord, KitchenOrderType, PaymentMethod, SalePriceLevel } from '@/types/erp';
import { createKitchenTicket } from '@/hooks/useKitchenTickets';
import { createDelivery, EMPTY_DELIVERY, hasRider, markDeliveryWhatsappSent, riderLabel, summarizeSaleItems } from '@/hooks/useDeliveries';
import { deliveryMessage, whatsappLink } from '@/lib/deliveryLocation';
import DeliveryFormModal from '@/pages/deliveries/components/DeliveryFormModal';
import ReceiptModal from './ReceiptModal';
import CustomerSelectModal from './CustomerSelectModal';
import { writeLog } from '@/lib/activityLog';
import { maxQtyForCartItem, PRICE_LEVELS, type CartItem } from '../pricing';
import { friendlyErrorMessage } from '@/lib/appErrors';

interface CartPanelProps {
  items: CartItem[];
  onUpdateQty: (id: string, qty: number) => void;
  onUpdatePriceLevel: (id: string, priceLevel: SalePriceLevel) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}

const PAYMENT_METHODS: { key: PaymentMethod; label: string; icon: string }[] = [
  { key: 'Cash',          label: 'Cash',   icon: 'ri-money-dollar-circle-line' },
  { key: 'MoMo',          label: 'MoMo',   icon: 'ri-smartphone-line' },
  { key: 'Cheque',        label: 'Cheque', icon: 'ri-file-text-line' },
  { key: 'Bank Transfer', label: 'Bank',   icon: 'ri-bank-line' },
];
const CREDIT_METHOD = { key: 'Credit' as PaymentMethod, label: 'Credit Sale', icon: 'ri-hand-coin-line' };

type SavedSale = { invoiceNo: string; receiptNo: string | null; customerName: string; isCreditSale: boolean };

function productInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export default function CartPanel({ items, onUpdateQty, onUpdatePriceLevel, onRemove, onClear }: CartPanelProps) {
  const { settings } = useSettings();
  const { addInvoice } = useSalesLog();
  const { currentUser, hasPermission } = useAuth();
  const { customers, addCustomer } = useCustomers();
  const { activeBusinessId, activeBusiness } = useBusiness();
  const { readOnly } = useSubscription();
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [discount, setDiscount] = useState(0);
  const [showPaymentComplete, setShowPaymentComplete] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [receiptNo, setReceiptNo] = useState('');
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [receiptCustomerName, setReceiptCustomerName] = useState('');
  const [creditInvoice, setCreditInvoice] = useState<{ invoiceNo: string; customerName: string; amount: number } | null>(null);
  const [processingSale, setProcessingSale] = useState(false);
  const [saleError, setSaleError] = useState('');
  // Delivery: offered once the business has switched deliveries on and the person may record them.
  const canDeliver = activeBusiness?.offersDelivery === true && hasPermission('deliveries.edit');
  const [isDelivery, setIsDelivery] = useState(false);
  const [deliveryDraft, setDeliveryDraft] = useState<DeliveryInput | null>(null);
  const [deliverySaving, setDeliverySaving] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  // The delivery just saved with the sale, so its details can be sent to the rider on WhatsApp.
  const [savedDelivery, setSavedDelivery] = useState<DeliveryRecord | null>(null);
  const [whatsappSent, setWhatsappSent] = useState(false);
  // For a delivery sale: who it is for (picked before the delivery form), and the sale once saved.
  const [pendingCustomer, setPendingCustomer] = useState<{ customerId: string | null; customerName: string } | null>(null);
  const [savedDeliverySale, setSavedDeliverySale] = useState<SavedSale | null>(null);
  // Restaurants: food items go to the kitchen screen. The order type stays as last chosen.
  const isRestaurant = activeBusiness?.businessType === 'restaurant';
  const [orderType, setOrderType] = useState<Exclude<KitchenOrderType, 'delivery'>>('takeaway');
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const [kitchenOrderNo, setKitchenOrderNo] = useState<number | null>(null);
  const [kitchenWarning, setKitchenWarning] = useState('');
  // Only while the restaurant uses the kitchen screen (Settings > Kitchen).
  const kitchenOn = usesKitchenScreen(activeBusiness);
  const sendsToKitchen = kitchenOn && items.some((item) => item.sendToKitchen);

  const taxRate    = settings.taxEnabled ? settings.taxRate / 100 : 0;
  const subtotal   = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  const tax        = subtotal * taxRate;
  const discountAmt = (subtotal * discount) / 100;
  const grandTotal = subtotal + tax - discountAmt;

  const handleCompleteSale = () => {
    if (items.length === 0) return;
    setShowCustomerModal(true);
  };

  const handleCreditSale = () => {
    setPaymentMethod('Credit');
    if (items.length > 0) setShowCustomerModal(true);
  };

  /** Saves the sale itself (stock, invoice, log). Throws when it cannot be saved. */
  const recordSale = async (customerId: string | null, customerName: string): Promise<SavedSale> => {
    const belowMinimum = items.find((item) => item.byAmount && item.price < (item.minAmount ?? 0));
    if (belowMinimum) {
      throw new Error(`The lowest amount for ${belowMinimum.name} is ${settings.currencySymbol}${(belowMinimum.minAmount ?? 0).toFixed(2)}. Remove it and enter the amount again.`);
    }
    const saleItems = items.map((item) =>
      calcLineItem(item.productCode ?? item.id, item.name, item.qty, 0, item.price, item.costPrice, item.priceLevel, item.stockUnitsPerQty)
    );
    const isCreditSale = paymentMethod === 'Credit';
    const nextReceiptNo = isCreditSale ? null : generateReceiptNo();

    setReceiptCustomerName(customerName);
    const invoice = await addInvoice({
      receiptNo:    nextReceiptNo,
      customerId:   customerId ?? 'walk-in',
      customerName,
      items:        saleItems,
      subtotal,
      taxAmount:    tax,
      discountAmount: discountAmt,
      totalAmount:  grandTotal,
      paymentMethod,
      cashier:      currentUser?.name ?? 'Unknown',
      status:       isCreditSale ? 'credit' : 'completed',
    });

    window.dispatchEvent(new CustomEvent('bizzyapp:inventory-stock-adjusted', {
      detail: {
        businessId: activeBusinessId,
        items: saleItems.map((item) => ({
          productId: item.productId,
          stockUnitsDeducted: item.stockUnitsDeducted,
        })),
      },
    }));
    if (nextReceiptNo) setReceiptNo(nextReceiptNo);

    // Restaurants: send the food to the kitchen. The sale is already saved, so a failure here only
    // means the kitchen has to be told by mouth.
    if (sendsToKitchen && activeBusinessId) {
      const notes: Record<string, string> = {};
      items.forEach((item) => {
        const note = (itemNotes[item.id] ?? '').trim();
        if (!note) return;
        const code = item.productCode ?? item.id;
        notes[code] = notes[code] ? `${notes[code]}; ${note}` : note;
      });
      try {
        const orderNo = await createKitchenTicket(activeBusinessId, invoice.invoiceNo, isDelivery && canDeliver ? 'delivery' : orderType, notes);
        setKitchenOrderNo(orderNo);
      } catch (error) {
        console.error(error);
        setKitchenWarning('The sale is saved, but it did not reach the kitchen screen. Tell the kitchen about this order.');
      }
    }

    const saleDescription = isCreditSale
      ? `Created ${isRestaurant ? 'payment on delivery order' : 'credit invoice'} ${invoice.invoiceNo} for ${customerName} - ${settings.currencySymbol}${grandTotal.toFixed(2)} (${saleItems.length} item${saleItems.length !== 1 ? 's' : ''})`
      : `Completed sale ${nextReceiptNo} for ${customerName} - ${settings.currencySymbol}${grandTotal.toFixed(2)} via ${paymentMethod} (${saleItems.length} item${saleItems.length !== 1 ? 's' : ''})`;
    if (currentUser) {
      writeLog(currentUser, {
        category: isCreditSale ? 'credit' : 'sales', action: 'complete',
        description: saleDescription,
      });
    }
    return { invoiceNo: invoice.invoiceNo, receiptNo: nextReceiptNo, customerName, isCreditSale };
  };

  /** Shows the "payment complete" or "credit invoice" screen for a saved sale. */
  const showSaleDone = (sale: SavedSale) => {
    if (sale.isCreditSale) {
      setCreditInvoice({ invoiceNo: sale.invoiceNo, customerName: sale.customerName, amount: grandTotal });
    } else {
      setShowPaymentComplete(true);
    }
  };

  const handleCustomerConfirm = async (customerId: string | null, customerName: string) => {
    if (processingSale) return;
    setSaleError('');
    setDeliveryNote('');
    setSavedDelivery(null);
    setWhatsappSent(false);
    setKitchenOrderNo(null);
    setKitchenWarning('');

    // Delivery sale: take the delivery details first. Nothing is saved until they are confirmed.
    if (canDeliver && isDelivery) {
      const customer = customerId ? customers.find((c) => c.customerId === customerId) : undefined;
      const saleItems = items.map((item) =>
        calcLineItem(item.productCode ?? item.id, item.name, item.qty, 0, item.price, item.costPrice, item.priceLevel, item.stockUnitsPerQty)
      );
      setPendingCustomer({ customerId, customerName });
      setSavedDeliverySale(null);
      setDeliveryError('');
      setDeliveryDraft({
        ...EMPTY_DELIVERY,
        customerId: customer?.customerId ?? null,
        customerName: customer ? customer.fullName : '',
        customerPhone: customer?.phone ?? '',
        address: customer?.address ?? '',
        latitude: customer?.latitude ?? null,
        longitude: customer?.longitude ?? null,
        locationCode: customer?.locationCode ?? '',
        itemsSummary: summarizeSaleItems(saleItems),
        orderAmount: grandTotal,
      });
      setShowCustomerModal(false);
      return;
    }

    try {
      setProcessingSale(true);
      const sale = await recordSale(customerId, customerName);
      setShowCustomerModal(false);
      showSaleDone(sale);
    } catch (error) {
      console.error(error);
      setSaleError(friendlyErrorMessage(error, 'Sale could not be saved. Please try again.'));
    } finally {
      setProcessingSale(false);
    }
  };

  const handleSaveDelivery = async (input: DeliveryInput) => {
    if (!activeBusinessId || deliverySaving || !pendingCustomer) return;
    setDeliverySaving(true);
    setDeliveryError('');

    // 1. Save the sale, unless an earlier attempt already saved it (then only the delivery is retried).
    let sale = savedDeliverySale;
    if (!sale) {
      try {
        sale = await recordSale(pendingCustomer.customerId, pendingCustomer.customerName);
        setSavedDeliverySale(sale);
      } catch (error) {
        console.error(error);
        setDeliveryError(friendlyErrorMessage(error, 'Sale could not be saved. Please try again.'));
        setDeliverySaving(false);
        return;
      }
    }

    // 2. Save the delivery against that sale.
    try {
      const saved = await createDelivery(activeBusinessId, { ...input, invoiceNo: sale.invoiceNo, receiptNo: sale.receiptNo ?? '' });
      if (currentUser) {
        writeLog(currentUser, {
          category: 'deliveries', action: 'create',
          description: `Recorded delivery ${saved.receiptNo || saved.invoiceNo} for ${saved.customerName} to ${saved.address}`
            + (saved.status === 'on_the_way' ? `, sent out with ${saved.riderName || saved.deliveryService}` : ''),
        });
      }
      setDeliveryNote(saved.status === 'on_the_way'
        ? 'Delivery recorded and sent out.'
        : sendsToKitchen
          ? 'Delivery recorded. Choose the rider when the kitchen marks it ready.'
          : 'Delivery recorded. Send it out from the Deliveries page.');
      setSavedDelivery(saved);
      setDeliveryDraft(null);
      setPendingCustomer(null);
      setSavedDeliverySale(null);
      showSaleDone(sale);
    } catch (error) {
      setDeliveryError(friendlyErrorMessage(error, 'The sale is saved, but the delivery could not be saved. Please try again.'));
    } finally {
      setDeliverySaving(false);
    }
  };

  const closeDeliveryForm = () => {
    if (deliverySaving) return;
    setDeliveryDraft(null);
    setPendingCustomer(null);
    if (savedDeliverySale) {
      // The sale went through but the delivery did not: finish the sale without it.
      setDeliveryNote('Delivery not recorded. You can add it from the Deliveries page.');
      showSaleDone(savedDeliverySale);
      setSavedDeliverySale(null);
    }
    // Otherwise nothing was saved: back to the cart, which is unchanged.
  };

  const resetKitchen = () => {
    setItemNotes({});
    setEditingNote(null);
  };

  const handleNewSale = () => {
    resetKitchen();
    setIsDelivery(false);
    setShowPaymentComplete(false);
    setShowReceipt(false);
    onClear();
    setDiscount(0);
    setPaymentMethod('Cash');
  };

  const handleCloseReceipt = () => {
    resetKitchen();
    setIsDelivery(false);
    setShowReceipt(false);
    setShowPaymentComplete(false);
    onClear();
    setDiscount(0);
    setPaymentMethod('Cash');
  };

  const handlePrintReceipt = () => {
    setShowPaymentComplete(false);
    setShowReceipt(true);
  };

  const sendDeliveryOnWhatsapp = () => {
    const d = savedDelivery;
    if (!d || !activeBusinessId) return;
    setWhatsappSent(true);
    void markDeliveryWhatsappSent(activeBusinessId, d.deliveryId)
      .then((saved) => {
        if (currentUser) {
          writeLog(currentUser, {
            category: 'deliveries', action: 'edit',
            description: `Sent delivery ${saved.receiptNo || saved.invoiceNo} details to ${riderLabel(saved) || 'the rider'} on WhatsApp`,
          });
        }
      })
      .catch(() => { /* WhatsApp still opened; only the note that it was sent is missing. */ });
  };

  const deliveryWhatsappButton = savedDelivery && hasRider(savedDelivery) ? (
    <a
      href={whatsappLink(savedDelivery.riderPhone, deliveryMessage({ ...savedDelivery, businessName: activeBusiness?.businessName }))}
      target="_blank"
      rel="noopener noreferrer"
      onClick={sendDeliveryOnWhatsapp}
      className="mb-4 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-3 text-sm font-bold text-white transition-all"
    >
      <i className={`${whatsappSent ? 'ri-check-double-line' : 'ri-whatsapp-line'} text-base leading-none`}></i>
      {whatsappSent ? 'Opened in WhatsApp. Send again' : `Send details to ${savedDelivery.riderName || savedDelivery.deliveryService || 'the rider'} on WhatsApp`}
    </a>
  ) : null;

  const handleCloseCreditInvoice = () => {
    resetKitchen();
    setIsDelivery(false);
    setCreditInvoice(null);
    onClear();
    setDiscount(0);
    setPaymentMethod('Cash');
  };

  return (
    <>
      <div className="flex flex-col h-full min-w-0 bg-white border-l border-slate-100">
        {/* Header */}
        <div className="flex-shrink-0 flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-slate-800 font-bold text-base">{isRestaurant ? 'Current Order' : 'Current Sale'}</h2>
            <p className="text-slate-400 text-xs">{items.length} item{items.length !== 1 ? 's' : ''} in cart</p>
          </div>
          {items.length > 0 && (
            <button
              onClick={() => { resetKitchen(); onClear(); }}
              className="text-red-500 text-xs font-semibold hover:text-red-700 cursor-pointer whitespace-nowrap transition-all"
            >
              Clear All
            </button>
          )}
        </div>

        {/* Items and checkout options scroll together; Complete Sale stays pinned below */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        {/* Cart Items */}
        <div className="px-4 py-3 space-y-3">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-40 text-slate-300">
              <span className="w-12 h-12 flex items-center justify-center text-4xl mb-2">
                <i className="ri-shopping-cart-2-line"></i>
              </span>
              <p className="text-sm text-slate-400">{isRestaurant ? 'No items yet' : 'Cart is empty'}</p>
              <p className="text-xs text-slate-300 mt-1">{isRestaurant ? 'Tap a dish or drink to start an order' : 'Add products to start a sale'}</p>
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} className="flex items-center gap-2 p-3 bg-slate-50 rounded-lg min-w-0">
                <div className="w-12 h-12 flex-shrink-0 rounded-lg overflow-hidden bg-indigo-50 border border-indigo-100 flex items-center justify-center">
                  {item.image ? (
                    <img src={item.image} alt={item.name} className="w-full h-full object-cover object-center" />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-indigo-600">
                      <i className="ri-shopping-bag-3-line text-base leading-none"></i>
                      <span className="text-[10px] font-bold leading-none mt-0.5">{productInitials(item.name)}</span>
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-slate-800 text-xs font-semibold truncate">{item.name}</p>
                  <p className="text-indigo-600 text-xs font-bold font-mono">{settings.currencySymbol}{item.price.toFixed(2)}</p>
                  {kitchenOn && item.sendToKitchen && (
                    editingNote === item.id ? (
                      <input
                        autoFocus
                        value={itemNotes[item.id] ?? ''}
                        onChange={(e) => setItemNotes((prev) => ({ ...prev, [item.id]: e.target.value.slice(0, 120) }))}
                        onBlur={() => setEditingNote(null)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setEditingNote(null); }}
                        placeholder="e.g. no pepper, extra shito"
                        aria-label={`Note for the kitchen about ${item.name}`}
                        className="mt-1 w-full rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-amber-500"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingNote(item.id)}
                        className={`mt-1 flex items-center gap-1 text-[11px] font-semibold cursor-pointer ${itemNotes[item.id] ? 'text-amber-700' : 'text-slate-400 hover:text-amber-700'}`}
                      >
                        <i className="ri-sticky-note-line"></i>
                        <span className="truncate">{itemNotes[item.id] ? itemNotes[item.id] : 'Note for the kitchen'}</span>
                      </button>
                    )
                  )}
                  {item.byAmount ? (
                    <p className="mt-1 text-[10px] text-slate-400">Customer's amount · not stock-counted</p>
                  ) : (
                  <>
                  <select
                    value={item.priceLevel}
                    onChange={(event) => onUpdatePriceLevel(item.id, event.target.value as SalePriceLevel)}
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 outline-none focus:border-indigo-400"
                  >
                    {PRICE_LEVELS.map((level) => (
                      <option key={level} value={level}>{level}</option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {item.madeToOrder
                      ? 'Made to order'
                      : `${item.stockUnitsPerQty} stock unit${item.stockUnitsPerQty !== 1 ? 's' : ''} per ${item.priceLevel.toLowerCase()}`}
                  </p>
                  </>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button aria-label="Decrease quantity"
                    onClick={() => item.qty > 1 ? onUpdateQty(item.id, item.qty - 1) : onRemove(item.id)}
                    className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-200 text-slate-600 transition-all cursor-pointer"
                  >
                    <i className="ri-subtract-line text-xs"></i>
                  </button>
                  <span className="w-8 text-center text-sm font-bold text-slate-800 font-mono">{item.qty}</span>
                  <button aria-label="Increase quantity"
                    onClick={() => onUpdateQty(item.id, item.qty + 1)}
                    disabled={item.qty >= maxQtyForCartItem(item)}
                    className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-indigo-100 hover:border-indigo-300 disabled:bg-slate-100 disabled:text-slate-300 disabled:hover:border-slate-200 text-slate-600 hover:text-indigo-600 transition-all cursor-pointer"
                  >
                    <i className="ri-add-line text-xs"></i>
                  </button>
                </div>
                <button aria-label="Remove from cart"
                  onClick={() => onRemove(item.id)}
                  className="w-6 h-6 flex-shrink-0 flex items-center justify-center text-slate-300 hover:text-red-500 transition-all cursor-pointer"
                >
                  <i className="ri-delete-bin-line text-sm"></i>
                </button>
              </div>
            ))
          )}
        </div>

        {/* Checkout Panel */}
        <div className="border-t border-slate-100 px-5 py-4 space-y-3">
          {/* Discount */}
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 font-medium whitespace-nowrap">Discount %</label>
            <input
              type="number" min={0} max={100}
              value={discount}
              onChange={(e) => setDiscount(Math.min(100, Math.max(0, Number(e.target.value))))}
              className="flex-1 border border-slate-200 rounded-lg px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-indigo-400 font-mono"
            />
          </div>

          {/* Totals */}
          <div className="bg-slate-50 rounded-lg p-3 space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">Subtotal</span>
              <span className="text-slate-700 font-mono font-semibold">{settings.currencySymbol}{subtotal.toFixed(2)}</span>
            </div>
            {settings.taxEnabled && (
              <div className="flex justify-between text-sm">
                <span className="text-slate-500">{settings.taxLabel} ({settings.taxRate}%)</span>
                <span className="text-slate-700 font-mono font-semibold">{settings.currencySymbol}{tax.toFixed(2)}</span>
              </div>
            )}
            {discount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-emerald-600">Discount ({discount}%)</span>
                <span className="text-emerald-600 font-mono font-semibold">-{settings.currencySymbol}{discountAmt.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-slate-200">
              <span className="text-slate-800 font-bold text-base">Grand Total</span>
              <span className="text-indigo-600 font-bold text-xl font-mono">{settings.currencySymbol}{grandTotal.toFixed(2)}</span>
            </div>
          </div>

          {sendsToKitchen && !(canDeliver && isDelivery) && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Order type">
              {([
                { key: 'eat_in', label: 'Eat in', icon: 'ri-restaurant-2-line' },
                { key: 'takeaway', label: 'Takeaway', icon: 'ri-shopping-bag-3-line' },
              ] as const).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  role="radio"
                  aria-checked={orderType === opt.key}
                  onClick={() => setOrderType(opt.key)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-sm font-semibold cursor-pointer transition-all ${
                    orderType === opt.key ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                  }`}
                >
                  <i className={opt.icon}></i>{opt.label}
                </button>
              ))}
            </div>
          )}

          {canDeliver && (
            <button
              type="button"
              onClick={() => setIsDelivery((v) => !v)}
              aria-pressed={isDelivery}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                isDelivery ? 'bg-indigo-50 border-indigo-300' : 'bg-white border-slate-200 hover:border-indigo-300'
              }`}
            >
              <i className={`ri-e-bike-2-line text-lg ${isDelivery ? 'text-indigo-600' : 'text-slate-400'}`}></i>
              <span className="flex-1 min-w-0">
                <span className={`block text-sm font-semibold ${isDelivery ? 'text-indigo-700' : 'text-slate-700'}`}>Delivery</span>
                <span className="block text-xs text-slate-400 truncate">{isDelivery ? 'You\'ll add the address after the sale' : 'Customer wants it delivered'}</span>
              </span>
              <span className={`relative w-9 h-5 flex-shrink-0 rounded-full transition-colors ${isDelivery ? 'bg-indigo-600' : 'bg-slate-200'}`}>
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${isDelivery ? 'left-[18px]' : 'left-0.5'}`}></span>
              </span>
            </button>
          )}

          {/* Payment Method */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-4 gap-1.5 min-w-0">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m.key}
                  onClick={() => setPaymentMethod(m.key)}
                  className={`flex flex-col items-center gap-1 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer min-w-0 ${
                    paymentMethod === m.key
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                  }`}
                >
                  <i className={`${m.icon} text-base`}></i>
                  <span className="truncate max-w-full px-1">{m.label}</span>
                </button>
              ))}
            </div>
            <button
              onClick={handleCreditSale}
              disabled={items.length === 0 || processingSale || readOnly}
              className={`w-full flex items-center justify-center gap-2 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                items.length === 0 || processingSale || readOnly
                  ? 'bg-orange-300 border-orange-300 text-white cursor-not-allowed'
                  : paymentMethod === 'Credit'
                  ? 'bg-orange-700 border-orange-700 text-white ring-2 ring-orange-300 ring-offset-1'
                  : 'bg-orange-600 border-orange-600 text-white hover:bg-orange-700 hover:border-orange-700'
              }`}
            >
              <i className={`${CREDIT_METHOD.icon} text-base flex-shrink-0`}></i>
              <span className="flex flex-col items-start leading-tight min-w-0">
                <span className="whitespace-nowrap">{isRestaurant ? 'Payment on Delivery' : CREDIT_METHOD.label}</span>
                {paymentMethod !== 'Credit' && (
                  <span className="text-[10px] text-white font-medium whitespace-nowrap">Registered customers only</span>
                )}
              </span>
            </button>
          </div>
        </div>
        </div>

        {/* Complete Sale */}
        <div className="flex-shrink-0 border-t border-slate-100 px-5 py-3 bg-white">
          <button
            onClick={handleCompleteSale}
            disabled={items.length === 0 || processingSale || readOnly}
            title={readOnly ? (currentUser?.role === 'cashier' ? 'Sales are paused for now. Please speak to your manager.' : 'This business is read-only until the subscription is renewed.') : undefined}
            className={`w-full py-4 rounded-xl font-bold text-base transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-2 ${
              items.length === 0 || processingSale || readOnly
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            <i className={`${readOnly ? 'ri-lock-line' : paymentMethod === 'Credit' ? 'ri-file-list-3-line' : 'ri-check-line'} text-lg`}></i>
            {readOnly ? 'Read-only' : paymentMethod === 'Credit' ? (isRestaurant ? 'Save Order' : 'Create Invoice') : isRestaurant ? 'Place Order' : 'Complete Sale'}
          </button>
        </div>
      </div>

      {/* Customer Selection Modal */}
      {showCustomerModal && (
        <CustomerSelectModal
          customers={customers}
          addCustomer={addCustomer}
          onComplete={handleCustomerConfirm}
          onCancel={() => {
            if (processingSale) return;
            setSaleError('');
            setShowCustomerModal(false);
          }}
          paymentMethod={paymentMethod}
          processing={processingSale}
          error={saleError}
        />
      )}

      {showPaymentComplete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-sm overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="absolute inset-x-0 top-0 h-40 bg-indigo-50"></div>
            <div className="absolute inset-x-0 top-0 h-40 opacity-50">
              <div className="grid grid-cols-5 gap-4 p-5 text-white/70">
                {Array.from({ length: 15 }).map((_, index) => (
                  <i key={index} className="ri-sparkling-2-line text-sm"></i>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleNewSale}
              className="absolute right-4 top-4 z-10 w-8 h-8 flex items-center justify-center rounded-full text-slate-400 hover:bg-white/80 hover:text-slate-600 transition-all cursor-pointer"
              aria-label="Close"
            >
              <i className="ri-close-line text-xl"></i>
            </button>

            <div className="relative px-7 pb-7 pt-12 text-center">
              <div className="mx-auto mb-8 w-32 h-32 rounded-full flex items-center justify-center bg-gradient-to-br from-indigo-400 to-blue-700 shadow-xl shadow-indigo-200">
                <i className="ri-check-line text-white text-6xl drop-shadow-md"></i>
              </div>

              <h2 className="text-slate-900 text-2xl font-extrabold mb-3">{isRestaurant ? 'Order Placed' : 'Payment Complete'}</h2>
              <p className="text-slate-500 text-sm leading-6 mb-5">
                Sale has been recorded for {receiptCustomerName}. You can print the receipt now or continue to a new sale.
              </p>

              <div className="rounded-2xl bg-slate-50 border border-slate-100 p-4 mb-6 space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Receipt No.</span>
                  <span className="font-mono font-bold text-indigo-600">{receiptNo}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Payment</span>
                  <span className="font-semibold text-slate-700">{paymentMethod}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Amount</span>
                  <span className="font-mono font-bold text-indigo-600">{settings.currencySymbol}{grandTotal.toFixed(2)}</span>
                </div>
              </div>

              {deliveryNote && (
                <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-indigo-600 -mt-2 mb-5">
                  <i className="ri-e-bike-2-line"></i>{deliveryNote}
                </p>
              )}
              {deliveryWhatsappButton}
              {kitchenOrderNo && (
                <div className="-mt-1 mb-5 rounded-xl bg-amber-50 border border-amber-200 py-3 text-center">
                  <p className="text-[11px] font-bold tracking-widest text-amber-700">ORDER</p>
                  <p className="text-3xl font-black text-slate-800 leading-tight">#{kitchenOrderNo}</p>
                  <p className="text-xs text-amber-700">Sent to the kitchen. Tell the customer their number.</p>
                </div>
              )}
              {kitchenWarning && (
                <p className="mb-4 rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700">{kitchenWarning}</p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleNewSale}
                  className="rounded-xl border border-slate-200 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 transition-all cursor-pointer"
                >
                  Continue
                </button>
                <button
                  type="button"
                  onClick={handlePrintReceipt}
                  className="rounded-xl bg-indigo-600 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-100 hover:bg-indigo-700 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <i className="ri-printer-line text-base"></i>
                  Print Receipt
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Modal */}
      {showReceipt && (
        <ReceiptModal
          items={items}
          subtotal={subtotal}
          tax={tax}
          discountAmt={discountAmt}
          grandTotal={grandTotal}
          discount={discount}
          receiptNo={receiptNo}
          paymentMethod={paymentMethod}
          customerName={receiptCustomerName}
          orderNo={kitchenOrderNo}
          onClose={handleCloseReceipt}
          onNewSale={handleNewSale}
        />
      )}

      {creditInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="relative bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <button
              type="button"
              onClick={handleCloseCreditInvoice}
              className="absolute right-4 top-4 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-all cursor-pointer"
              aria-label="Close"
              title="Close"
            >
              <i className="ri-close-line text-xl"></i>
            </button>
            <div className="w-12 h-12 flex items-center justify-center rounded-xl bg-violet-100 text-violet-600 mb-4">
              <i className="ri-file-list-3-line text-xl"></i>
            </div>
            <h3 className="text-slate-800 font-bold text-base mb-1">{isRestaurant ? 'Order Saved: Payment on Delivery' : 'Credit Invoice Created'}</h3>
            <p className="text-slate-500 text-sm mb-4">
              {isRestaurant
                ? 'No receipt yet. A receipt will be made when the customer pays.'
                : 'No receipt has been generated yet. A receipt will be created when this invoice is paid.'}
            </p>
            <div className="bg-slate-50 rounded-xl p-4 space-y-2 mb-5">
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-500">Invoice No.</span>
                <span className="font-mono font-bold text-indigo-600">{creditInvoice.invoiceNo}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-500">Customer</span>
                <span className="font-semibold text-slate-700">{creditInvoice.customerName}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-500">Amount Due</span>
                <span className="font-mono font-bold text-violet-600">{settings.currencySymbol}{creditInvoice.amount.toFixed(2)}</span>
              </div>
            </div>
            {deliveryNote && (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 mb-4">
                <i className="ri-e-bike-2-line"></i>{deliveryNote}
              </p>
            )}
            {deliveryWhatsappButton}
            {kitchenOrderNo && (
              <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 py-3 text-center">
                <p className="text-[11px] font-bold tracking-widest text-amber-700">ORDER</p>
                <p className="text-3xl font-black text-slate-800 leading-tight">#{kitchenOrderNo}</p>
                <p className="text-xs text-amber-700">Sent to the kitchen.</p>
              </div>
            )}
            {kitchenWarning && (
              <p className="mb-4 rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700">{kitchenWarning}</p>
            )}
            <button
              onClick={handleCloseCreditInvoice}
              className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold cursor-pointer transition-all"
            >
              Start New Sale
            </button>
          </div>
        </div>
      )}

      {deliveryDraft && (
        <DeliveryFormModal
          mode="new"
          initial={deliveryDraft}
          currencySymbol={settings.currencySymbol}
          saving={deliverySaving}
          error={deliveryError}
          onSave={handleSaveDelivery}
          onClose={closeDeliveryForm}
          customers={customers}
          showWhatsapp={false}
          waitingForKitchen={sendsToKitchen}
          closeLabel={savedDeliverySale ? 'Finish without delivery' : isRestaurant ? 'Back to order' : 'Back to cart'}
          submitLabel={savedDeliverySale ? 'Save delivery' : 'Save delivery & complete sale'}
          subtitle={savedDeliverySale
            ? `Sale ${savedDeliverySale.receiptNo || savedDeliverySale.invoiceNo} is saved. Only the delivery is left.`
            : `${settings.currencySymbol}${grandTotal.toFixed(2)} · the sale is saved together with these details`}
        />
      )}
    </>
  );
}
