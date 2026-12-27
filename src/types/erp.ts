// ─── Inventory ────────────────────────────────────────────────────────────────

export type StockStatus = 'OK' | 'LOW' | 'OUT OF STOCK';

export type ItemKind = 'goods' | 'batch' | 'made' | 'amount';

export interface InventoryItem {
  itemId: string;
  productName: string;
  category: string;
  supplier: string;
  costPrice: number;      // GHS
  sellingPrice: number;   // GHS
  wholesaleCostPrice: number;
  singleCostPrice: number;
  wholesaleSellingPrice: number;
  halfSellingPrice: number;
  quarterSellingPrice: number;
  singleSellingPrice: number;
  wholesaleQuantity: number;
  singleQuantity: number;
  quantityPerBox: number;
  stockLimit: number;
  description: string;
  priceLevels: { label: string; price: number }[];
  currentStock: number;
  reorderLevel: number;
  expiryDate: string;
  stockStatus: StockStatus;
  marginPerUnit: number;  // sellingPrice - costPrice
  image: string;
  /** False for a restaurant's made-to-order dish: always sellable, stock never counted. */
  trackStock?: boolean;
  /** Restaurants: goods (drinks, resold items), batch (cooked in batches) or made (cooked to order). */
  itemKind?: ItemKind;
  /** Food sold by amount: the lowest amount a customer can buy, and the till's quick amounts. */
  minAmount?: number;
  quickAmounts?: number[];
  /** Restaurants: a sale of this item makes a kitchen ticket (default for made-to-order food). */
  sendToKitchen?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// ─── Sales ────────────────────────────────────────────────────────────────────

export type PaymentMethod = 'Cash' | 'MoMo' | 'Cheque' | 'Bank Transfer' | 'Credit';
export type ExpensePaymentMethod = Exclude<PaymentMethod, 'Credit'>;
export type SalePriceLevel = 'Single' | 'Quarter' | 'Half' | 'Wholesale';

export interface SaleLineItem {
  productId: string;
  productName: string;
  qty: number;
  returnsQty: number;
  netQty: number;        // qty - returnsQty
  unitPrice: number;     // GHS selling price
  costPrice: number;     // GHS cost price
  priceLevel: SalePriceLevel;
  stockUnitsDeducted: number;
  netSales: number;      // unitPrice * netQty
  totalCost: number;     // costPrice * netQty
  grossMargin: number;   // netSales - totalCost
}

export interface InvoiceRecord {
  invoiceNo: string;
  receiptNo: string | null;
  date: string;
  time: string;
  customerId: string;
  customerName: string;
  items: SaleLineItem[];
  subtotal?: number;         // sum of item netSales before discount/tax
  taxAmount?: number;
  discountAmount?: number;
  netSales: number;          // final charged amount after tax/discount
  totalCost: number;         // sum of item totalCost
  grossMargin: number;       // subtotal - discountAmount - totalCost; excludes tax collected
  amountPaid: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  status: 'completed' | 'refunded' | 'credit';
  cashier: string;
}

// ─── Expenses ─────────────────────────────────────────────────────────────────

export type ExpenseCategory = string;

export interface ExpenseRecord {
  expenseId: string;
  date: string;
  category: ExpenseCategory;
  description: string;
  amountGHS: number;
  paidBy: ExpensePaymentMethod;
  notes: string;
  proofUrl: string | null;
}

export interface BankDepositRecord {
  depositId: string;
  date: string;
  bankId: string | null;
  bank: string;
  accountNo: string;
  amountGHS: number;
  remarks: string;
  createdBy: string;
  createdAt: string;
}

export interface BankRecord {
  bankId: string;
  bankName: string;
  branch: string;
  address: string;
  telephone: string;
  createdBy: string;
  createdAt: string;
}

// ─── CRM ──────────────────────────────────────────────────────────────────────

export type CustomerType = 'Wholesale' | 'Retail';
export type CustomerStatus = 'Active' | 'Inactive' | 'Blocked';

export interface Customer {
  customerId: string;
  fullName: string;
  customerType: CustomerType;
  phone: string;
  email: string;
  address: string;
  remarks: string;
  debtLimit: number;
  visitingDay: string;
  totalPurchases: number;      // total GHS spent
  outstandingBalance: number;  // GHS owed
  statusFlag: CustomerStatus;
  avatar: string;
  lastOrderDate: string;
  notes?: string;
  /** Remembered delivery location (from their latest located delivery). */
  latitude?: number | null;
  longitude?: number | null;
  locationCode?: string;
}

// ─── Suppliers ────────────────────────────────────────────────────────────────

export type PurchaseOrderStatus = 'Pending' | 'Received' | 'Partial' | 'Cancelled';
export type POPaymentStatus = 'Unpaid' | 'Paid' | 'Partial';

export interface Supplier {
  supplierId: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  category: string;
  totalOrders: number;
  totalSpent: number;
  status: 'Active' | 'Inactive';
  joinedDate: string;
  notes: string;
}

export interface PurchaseOrderItem {
  productId: string;
  productName: string;
  qty: number;
  unitCost: number;
  total: number;
}

export interface PurchaseOrder {
  orderId: string;
  supplierId: string;
  supplierName: string;
  date: string;
  expectedDate: string;
  items: PurchaseOrderItem[];
  total: number;
  status: PurchaseOrderStatus;
  paymentStatus: POPaymentStatus;
  notes: string;
}

// ─── Dashboard KPIs ───────────────────────────────────────────────────────────

export interface KpiSummary {
  totalStockValue: number;
  totalRevenue: number;
  totalExpenses: number;
  netProfit: number;
  grossMargin: number;
  creditOutstanding: number;
}

export interface CreditPayment {
  id: string;
  customerId: string;
  saleId?: string;
  invoiceNo?: string;
  receiptNo?: string | null;
  receiptId?: string | null;
  amount: number;
  paymentMethod: Exclude<PaymentMethod, 'Credit'>;
  notes: string;
  createdAt: string;
}

export interface MonthlyPerformance {
  month: string;
  income: number;
  expenses: number;
  profit: number;
}

export interface TopCustomer {
  customerId: string;
  fullName: string;
  customerType: CustomerType;
  totalPurchases: number;
  avatar: string;
}

// ─── Deliveries ───────────────────────────────────────────────────────────────

/** pending = waiting to go out; on_the_way = the rider has left with it. */
export type DeliveryStatus = 'pending' | 'on_the_way' | 'delivered' | 'failed' | 'cancelled';

/** Who takes it: one of the business's own riders, or an outside service (Bolt, Yango...). */
export type DeliveryRiderType = 'own' | 'outside';

export interface DeliveryInput {
  invoiceNo: string;
  receiptNo: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  address: string;
  /** Map position of the delivery, when one was picked or read from a link. */
  latitude: number | null;
  longitude: number | null;
  /** GhanaPost GPS digital address, e.g. GA-123-4567 ('' when none). */
  locationCode: string;
  itemsSummary: string;
  orderAmount: number;
  deliveryFee: number;
  riderType: DeliveryRiderType;
  /** The rider picked from the Riders list, if any. Name, phone and service are copied too. */
  riderId: string | null;
  riderName: string;
  riderPhone: string;
  /** Number plate of the vehicle used. */
  riderVehicle: string;
  deliveryService: string;
  status: DeliveryStatus;
  notes: string;
  /** When the details were last sent to the rider on WhatsApp. Set to any value to mark it now; never cleared. */
  whatsappSentAt: string | null;
}

export interface DeliveryRecord extends DeliveryInput {
  deliveryId: string;
  saleId: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  closedAt: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

/** A rider or outside service on the business's Riders list. */
export interface DeliveryRider {
  riderId: string;
  riderType: DeliveryRiderType;
  name: string;
  phone: string;
  /** Number plate, e.g. GR 1234-24. */
  vehicleNumber: string;
  serviceName: string;
  active: boolean;
  notes: string;
  createdAt: string;
}

// ── Payroll ──────────────────────────────────────────────────────────────────
// Field meanings and rules: specs/001-payroll/data-model.md

export type PayrollPayType = 'monthly' | 'daily' | 'weekly';
export type PayrollCycle = 'monthly' | 'weekly';
export type PayRunStatus = 'draft' | 'approved' | 'paid' | 'cancelled';
export type PayrollPaymentMethod = 'Cash' | 'MoMo' | 'Cheque' | 'Bank Transfer';

export interface PayrollPayItem {
  name: string;
  amount: number;
  kind?: string;
  code?: 'ssnit' | 'paye';
  advanceId?: string;
}

export interface PayrollPayeBand {
  width: number | null;
  rate: number;
}

export interface PayrollSettings {
  payCycle: PayrollCycle;
  payday: number;
  ssnitEnabled: boolean;
  ssnitEmployeeRate: number;
  ssnitEmployerRate: number;
  ssnitMonthlyCap: number;
  payeEnabled: boolean;
  payeBands: PayrollPayeBand[];
  /** False until the owner saves settings for the first time. */
  saved: boolean;
}

export interface PayrollEmployeeInput {
  fullName: string;
  phone: string;
  jobTitle: string;
  startDate: string | null;
  payType: PayrollPayType;
  payAmount: number;
  paymentMethod: PayrollPaymentMethod;
  momoNumber: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  ssnitNumber: string;
  ghanaCardNumber: string;
  ssnitCovered: boolean;
  payeCovered: boolean;
  linkedUserId: string | null;
  notes: string;
}

export interface PayrollEmployee extends PayrollEmployeeInput {
  employeeId: string;
  active: boolean;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollEmployeeItem {
  itemId: string;
  employeeId: string;
  kind: 'allowance' | 'deduction';
  name: string;
  amount: number;
  active: boolean;
}

export interface PayRun {
  runId: string;
  label: string;
  cycle: PayrollCycle;
  periodStart: string;
  periodEnd: string;
  status: PayRunStatus;
  statutory: {
    ssnitEnabled: boolean;
    ssnitEmployeeRate: number;
    ssnitEmployerRate: number;
    ssnitMonthlyCap: number;
    payeEnabled: boolean;
    payeBands: PayrollPayeBand[];
  };
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  totalEmployerCost: number;
  employeeCount: number;
  notes: string;
  createdByName: string;
  approvedByName: string;
  approvedAt: string | null;
  paidAt: string | null;
  paidByName: string;
  cancelledByName: string;
  cancelledAt: string | null;
  cancelReason: string;
  createdAt: string;
}

export interface PayRunLine {
  lineId: string;
  runId: string;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  payType: PayrollPayType;
  rate: number;
  units: number;
  basePay: number;
  earnings: PayrollPayItem[];
  totalEarnings: number;
  grossPay: number;
  deductions: PayrollPayItem[];
  ssnitEmployee: number;
  paye: number;
  totalDeductions: number;
  netPay: number;
  ssnitEmployer: number;
  paymentStatus: 'unpaid' | 'paid';
  paymentMethod: PayrollPaymentMethod;
  paidOn: string | null;
  expenseId: string | null;
}

export interface PayrollAdvance {
  advanceId: string;
  employeeId: string;
  kind: 'advance' | 'loan';
  amount: number;
  givenOn: string;
  plan: 'next_run' | 'per_run';
  instalment: number | null;
  repaid: number;
  balance: number;
  status: 'open' | 'repaid';
  note: string;
  createdByName: string;
  createdAt: string;
}

export interface PayrollAdvanceRepayment {
  repaymentId: string;
  advanceId: string;
  lineId: string;
  amount: number;
  createdAt: string;
}

// ─── Kitchen tickets (restaurants) ────────────────────────────────────────────

export type KitchenOrderType = 'eat_in' | 'takeaway' | 'delivery';
export type KitchenTicketStatus = 'new' | 'preparing' | 'ready' | 'collected' | 'cancelled';

export interface KitchenTicketItem {
  itemId: string;
  productCode: string;
  productName: string;
  quantity: number;
  note: string;
  /** false: handed over from the counter (drinks etc.), shown small on the kitchen screen. */
  toKitchen: boolean;
  done: boolean;
  position: number;
  /** What this item sold for on the sale (quantity x price). */
  lineAmount: number;
}

export interface KitchenTicket {
  ticketId: string;
  saleId: string;
  invoiceNo: string;
  receiptNo: string;
  orderDate: string;
  /** Short number that starts again every day, e.g. 23 for "Order #23". */
  orderNo: number;
  orderType: KitchenOrderType;
  status: KitchenTicketStatus;
  customerName: string;
  cashierName: string;
  /** The person who made the sale. */
  createdBy: string | null;
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  collectedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  /** The sale's total (after discount and tax), as on the receipt. */
  orderTotal: number;
  /** Who moved the order along at each step ('' when not known). */
  startedBy: string;
  readyBy: string;
  collectedBy: string;
  cancelledBy: string;
  items: KitchenTicketItem[];
}
