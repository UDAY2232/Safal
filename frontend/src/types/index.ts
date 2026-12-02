export type Role = 'ADMIN' | 'ACCOUNTANT' | 'EMPLOYEE' | 'SALES_EMPLOYEE' | 'VENDOR' | 'BUYER';

export interface BuyerProfile {
  id: string;
  buyerCode: string;
  userId?: string;
  businessName: string;
  contactPerson: string;
  mobile: string;
  email?: string | null;
  address?: string | null;
  area?: string | null;
  city?: string | null;
  gstNumber?: string | null;
  aadharNumber?: string | null;
  aadharDocUrl?: string | null;
  panNumber?: string | null;
  panDocUrl?: string | null;
  marketCertNumber?: string | null;
  marketCertUrl?: string | null;
  category: string;
  status: string;
  registrationDate: string;
  assignedEmployeeId?: string | null;
  assignedEmployee?: {
    id: string;
    employeeId: string;
    fullName: string;
    phone?: string | null;
    email?: string | null;
    designation?: string | null;
  } | null;
  notes?: string | null;
}

export interface VendorProfile {
  id: string;
  vendorId: string;
  businessName: string;
  contactPerson: string;
  phone: string;
  email?: string | null;
  primaryLocation: string;
  aadharNumberMasked?: string;
  panNumber: string;
  bankAccountNumberMasked?: string;
  bankIfscCode: string;
  bankAccountHolder: string;
  bankName?: string | null;
  bankBranch?: string | null;
  isKycLocked: boolean;
  kycLockedAt?: string | null;
  status: string;
}

export const VENDOR_WHITELISTED_LOCATIONS = [
  'Chennai',
  'Madurai',
  'Varanasi',
  'Siliguri',
  'Bengaluru',
  'Hyderabad',
  'Warangal',
  'Vijayawada',
] as const;

export interface SafalHubLocation {
  key: typeof VENDOR_WHITELISTED_LOCATIONS[number];
  label: string;
  marketName: string;
  address: string;
  lat: number;
  lng: number;
}

export const SAFAL_HUB_LOCATIONS: SafalHubLocation[] = [
  {
    key: 'Warangal',
    label: 'Warangal Regional Hub',
    marketName: 'Warangal Regional Hub',
    address: 'SAFAL Regional Hub, Warangal, Telangana',
    lat: 18.0094722,
    lng: 79.5793333,
  },
  {
    key: 'Hyderabad',
    label: 'Hyderabad Regional Hub',
    marketName: 'Fruit Market Batasingaram (Hyderabad)',
    address: 'Fruit Market Batasingaram H, Hyderabad, Telangana',
    lat: 17.3046662,
    lng: 78.7393717,
  },
  {
    key: 'Bengaluru',
    label: 'Bengaluru Regional Hub',
    marketName: 'Bengaluru Fruit Market (Electronic City)',
    address: 'Bengaluru Fruit Market, Near M5 Ecity Mall, Bengaluru, Karnataka',
    lat: 12.8426267,
    lng: 77.6889642,
  },
  {
    key: 'Vijayawada',
    label: 'Vijayawada Regional Hub',
    marketName: 'Fruit Market, Mamidikaya Paakalu (Vijayawada)',
    address: 'Fruit Market, Mamidikaya paakalu, Vijayawada, Andhra Pradesh',
    lat: 16.5229361,
    lng: 80.6283697,
  },
  {
    key: 'Chennai',
    label: 'Chennai Regional Hub',
    marketName: 'Fruit Market Koyambedu (Chennai)',
    address: 'Fruit market Koyambedu, Chennai, Tamil Nadu',
    lat: 13.0684916,
    lng: 80.1960642,
  },
  {
    key: 'Madurai',
    label: 'Madurai Regional Hub',
    marketName: 'Madurai New Market Fruit',
    address: 'Madurai New Market Fruit, Madurai, Tamil Nadu',
    lat: 9.9412359,
    lng: 78.1495364,
  },
  {
    key: 'Varanasi',
    label: 'Varanasi Regional Hub',
    marketName: 'Panchkoshi Fal Mandi (Varanasi)',
    address: 'Panchkoshi Fal Mandi, Varanasi, Uttar Pradesh',
    lat: 25.3507308,
    lng: 83.0259632,
  },
  {
    key: 'Siliguri',
    label: 'Siliguri Regional Hub',
    marketName: 'Regulated Market (Siliguri)',
    address: 'Regulated Market, Champasari, Mallaguri, Siliguri, West Bengal 734003',
    lat: 26.7373467,
    lng: 88.4143595,
  },
];

export function resolveSafalHubLocation(text?: string | null): SafalHubLocation | null {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  for (const hub of SAFAL_HUB_LOCATIONS) {
    if (lower.includes(hub.key.toLowerCase())) return hub;
  }
  if (lower.includes('bangalore')) return SAFAL_HUB_LOCATIONS.find((h) => h.key === 'Bengaluru') || null;
  if (lower.includes('koyambedu')) return SAFAL_HUB_LOCATIONS.find((h) => h.key === 'Chennai') || null;
  if (lower.includes('batasingaram')) return SAFAL_HUB_LOCATIONS.find((h) => h.key === 'Hyderabad') || null;
  return null;
}

export const VENDOR_WHITELISTED_FRUITS = [
  'Kashmir Apples',
  'Pomegranate',
  'Watermelon',
  'Muskmelon',
  'Banana',
  'Orange',
  'Plum',
] as const;

export type PODispatchStatus =
  | 'PENDING_DISPATCH'
  | 'LOADED_AND_DISPATCHED'
  | 'IN_TRANSIT'
  | 'DELIVERED_AT_HUB'
  | 'REJECTED_TRANSIT';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  department?: string | null;
  designation?: string | null;
  phone?: string | null;
  isActive?: boolean;
  isSuspended?: boolean;
  underMaintenance?: boolean;
  accountantProfile?: {
    id: string;
    accountantId: string;
    canCreatePO: boolean;
    canSubmitPO: boolean;
    canReviewExpenses: boolean;
    canViewWages: boolean;
    canRecordPayments: boolean;
  } | null;
  employee?: {
    id: string;
    employeeId: string;
    fullName?: string;
    department: string;
    designation: string;
    wageType?: string;
    baseWageRate?: number;
    status?: string;
  } | null;
  vendorProfile?: VendorProfile | null;
  buyerProfile?: BuyerProfile | null;
}

export type POStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'OPEN' | 'CLOSED' | 'REJECTED' | 'CANCELLED';

export type FinancialStatus =
  | 'NOT_CALCULATED'
  | 'PENDING_COST_DATA'
  | 'PENDING_SALES_DATA'
  | 'IN_PROGRESS'
  | 'PROFIT'
  | 'LOSS'
  | 'BREAK_EVEN';

export interface POItem {
  id?: string;
  fruitName: string;
  category: string;
  varietyGrade: string;
  quantity: number;
  unit: string;
  ratePerUnit: number;
  discountPercent: number;
  taxPercent: number;
  lineTotal: number;
}

export interface PaymentProofItem {
  id?: string;
  url: string;
  amount?: number;
  paymentMode?: string;
  reference?: string;
  notes?: string;
  submittedBy?: string;
  submittedAt?: string;
  verified?: boolean;
  verifiedBy?: string;
  verifiedAt?: string;
  remainingDue?: number;
}

export interface PurchaseOrderClosureAdjustment {
  id: string;
  purchaseOrderId: string;
  poNumber: string;
  supplierName: string;
  originalPOAmount: number;
  clearedAmount: number;
  dueBeforeClosure: number;
  adjustmentAmount: number;
  adjustmentCategory: string;
  reason?: string | null;
  closureDate: string;
  closedById: string;
  closedByName: string;
  correctionHistory?: any[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  poDate: string;
  expectedDeliveryDate?: string | null;
  createdById: string;
  createdByName: string;
  approvedById?: string | null;
  approvedByName?: string | null;
  deliveryAddress?: string | null;
  destinationHub?: string | null;
  orderPersonPlace?: string | null;
  paymentTerms?: string | null;
  notes?: string | null;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
  advanceAmount?: number;
  pendingAmount?: number;
  status: POStatus;
  rejectionReason?: string | null;
  creatorRole?: string;
  safalCommissionRate?: number;
  safalCommissionAmount?: number;
  apmcCommissionRate?: number;
  apmcCommissionAmount?: number;
  totalCommissionAmount?: number;
  netPayableAmount?: number;
  commissionSettlementRule?: string;
  settlementDetails?: any;
  closureType?: 'WRITE_OFF_BALANCE' | 'FULLY_SETTLED' | string | null;
  closedById?: string | null;
  closedByName?: string | null;
  closedAt?: string | null;
  closureRemarks?: string | null;
  dueBeforeClosure?: number | null;
  closureLossAmount?: number | null;
  closureAdjustmentCategory?: string | null;
  currentDue?: number;
  clearedAmount?: number;
  closureAdjustment?: PurchaseOrderClosureAdjustment | null;
  paymentProofUrl?: string | null;
  paymentProofNotes?: string | null;
  paymentProofs?: PaymentProofItem[];
  vendorProfileId?: string | null;
  vendorProfile?: VendorProfile | null;
  dispatchVehicleNumber?: string | null;
  vehiclePhotoUrl?: string | null;
  transportBillUrl?: string | null;
  transporterName?: string | null;
  driverPhone?: string | null;
  dispatchDate?: string | null;
  dispatchStatus?: PODispatchStatus;
  autoAdvanceCalculated?: number | null;
  weighbridgeGrossKg?: number | null;
  weighbridgeTareKg?: number | null;
  weighbridgeNetKg?: number | null;
  weighbridgeSlipUrl?: string | null;
  qcInspectionStatus?: string | null;
  qcGradeARatio?: number | null;
  qcGradeBRatio?: number | null;
  qcWastageKg?: number | null;
  qcInspectorName?: string | null;
  qcInspectionDate?: string | null;
  qcInspectionRemarks?: string | null;
  itemsCount: number;
  items?: POItem[];
  financial: {
    verifiedCost: number | null;
    allocatedTransportCost: number;
    allocatedLaborCost: number;
    linkedRevenue: number | null;
    realizedProfitLoss: number | null;
    financialStatus: FinancialStatus;
  };
}

export interface Supplier {
  id: string;
  supplierCode: string;
  name: string;
  contactPerson?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  country: string;
  category: string;
  paymentTerms: string;
  status: string;
  notes?: string | null;
  poCount: number;
  totalPOValue: number;
}

export interface Employee {
  id: string;
  employeeId: string;
  fullName: string;
  email: string;
  phone?: string | null;
  department: string;
  designation: string;
  joiningDate: string;
  wageType: 'MONTHLY' | 'DAILY' | 'HOURLY';
  baseWageRate: number;
  isExternalPayroll?: boolean;
  companyWageRate?: number;
  payrollFundingNotes?: string | null;
  adminWageRate?: number;
  status: string;
  totalClaims?: number;
  latestWageRecord?: {
    payPeriod: string;
    netPayable: number;
    status: string;
  } | null;
}

export interface WagePayment {
  id: string;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  transactionRef: string;
  notes?: string | null;
  receiptNumber: string;
}

export interface WageRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  designation: string;
  wageType: string;
  wageRate: number;
  payPeriod: string;
  workedUnits?: number | null;
  grossAmount: number;
  deductions: number;
  deductionNotes?: string | null;
  netPayable: number;
  amountPaid: number;
  balanceRemaining: number;
  status: 'PENDING' | 'PARTIALLY_PAID' | 'PAID';
  paymentsCount: number;
  latestPaymentDate?: string | null;
  payments?: WagePayment[];
}

export interface MySalaryPayment {
  id: string;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  transactionRef: string;
  receiptNumber: string;
  notes?: string | null;
}

export interface MySalaryRecord {
  id: string;
  payPeriod: string;
  wageType: string;
  wageRate: number;
  workedUnits?: number | null;
  grossAmount: number;
  deductions: number;
  deductionNotes?: string | null;
  netPayable: number;
  amountPaid: number;
  balanceRemaining: number;
  status: string;
  payments: MySalaryPayment[];
}

export interface MySalaryData {
  id?: string;
  employeeId: string;
  fullName: string;
  designation: string;
  department: string;
  wageType: string;
  baseWageRate: number;
  isExternalPayroll?: boolean;
  companyWageRate?: number;
  payrollFundingNotes?: string | null;
  adminWageRate?: number;
  status: string;
  joiningDate?: string;
  totalGross?: number;
  totalDeductions?: number;
  totalNetPayable: number;
  totalPaid: number;
  balanceRemaining: number;
  latestPeriod?: string | null;
  latestStatus?: string | null;
  latestPayment?: {
    id: string;
    amount: number;
    paymentDate: string;
    paymentMethod: string;
    paymentCategory: 'CASH' | 'ONLINE';
    transactionRef: string;
    receiptNumber: string;
    payPeriod: string;
  } | null;
  records: MySalaryRecord[];
}

export interface ExpensePayment {
  id: string;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  transactionRef: string;
  notes?: string | null;
  receiptNumber: string;
}

export interface ExpenseClaim {
  id: string;
  claimNumber: string;
  employeeId: string;
  employeeName: string;
  department: string;
  expenseDate: string;
  category: string;
  description: string;
  businessPurpose: string;
  travelFrom?: string | null;
  travelTo?: string | null;
  amountSpent: number;
  approvedAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  paymentMethodUsed?: string | null;
  receiptUrl?: string | null;
  status:
    | 'DRAFT'
    | 'SUBMITTED'
    | 'UNDER_REVIEW'
    | 'APPROVED'
    | 'REJECTED'
    | 'PAYMENT_PENDING'
    | 'PARTIALLY_REIMBURSED'
    | 'PAID_CLEARED';
  rejectionReason?: string | null;
  reviewedById?: string | null;
  reviewedAt?: string | null;
  approvedById?: string | null;
  approvedAt?: string | null;
  paymentsCount: number;
  payments?: ExpensePayment[];
}

export interface ClearanceBill {
  id: string;
  billId: string;
  type: 'EXPENSE_REIMBURSEMENT' | 'WAGE_PAYMENT';
  employeeId: string;
  employeeName: string;
  department: string;
  category: string;
  billDate: string;
  approvedAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  clearanceStatus: 'Payment Pending' | 'Partially Paid' | 'Paid/Cleared';
  latestPaymentDate?: string | null;
  latestPaymentMethod?: string;
  latestTransactionRef?: string;
  paymentsCount: number;
  payments?: any[];
}

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: string;
  linkUrl?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  userId?: string | null;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string | null;
  createdAt: string;
}

export type InvoiceStatus = 'DRAFT' | 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED';
export type InvoiceType = 'SALES' | 'PURCHASE' | 'EXPORT' | 'IMPORT';

export interface InvoiceItem {
  id?: string;
  description: string;
  hsnCode?: string;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  invoiceType: InvoiceType;
  partyName: string;
  partyGst?: string | null;
  partyAddress?: string | null;
  partyEmail?: string | null;
  partyPhone?: string | null;
  invoiceDate: string;
  dueDate: string;
  linkedPoNumber?: string | null;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  freightShipping: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  status: InvoiceStatus;
  paymentTerms?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
  items?: InvoiceItem[];
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceStats {
  totalInvoices: number;
  totalBilled: number;
  totalPaid: number;
  totalPending: number;
  overdueCount: number;
}


