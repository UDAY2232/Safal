import { Role } from '../types';

export interface GlobalSearchFeature {
  id: string;
  label: string;
  sub: string;
  group: string;
  page?: string;
  action?: 'OPEN_ANALYTICS' | 'CREATE_PO' | 'DOWNLOAD_FIELD_APK' | 'DOWNLOAD_DRIVER_APK';
  keywords: string;
  roles: Role[];
}

export const GLOBAL_APP_FEATURES: GlobalSearchFeature[] = [
  // Analytics & Quick Actions
  {
    id: 'analytics-overview',
    label: 'Analytics Overview',
    sub: 'Live KPIs, P&L charts & mix',
    group: 'Analytics & Dashboards',
    action: 'OPEN_ANALYTICS',
    keywords: 'analytics overview charts profit p&l commission mix metrics dashboard summary',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE', 'BUYER'],
  },
  {
    id: 'vendor-analytics',
    label: 'Partner Analytics & Supply Chart',
    sub: 'Consignments overview & payouts',
    group: 'Analytics & Dashboards',
    page: 'Vendor Analytics',
    keywords: 'analytics overview consignments payout chart advance balance settle vendor',
    roles: ['VENDOR'],
  },
  {
    id: 'create-po',
    label: 'Create New Purchase Order (PO)',
    sub: 'Initiate fruit procurement & advance',
    group: 'Quick Actions',
    action: 'CREATE_PO',
    keywords: 'create po new purchase order supply fruits apple pomegranate orange advance',
    roles: ['ADMIN', 'ACCOUNTANT', 'VENDOR'],
  },
  {
    id: 'create-cd',
    label: 'Create Customer Due (CD)',
    sub: 'New buyer order & due record',
    group: 'Quick Actions',
    action: 'CREATE_PO',
    keywords: 'create cd new customer due buyer credit payment phonepe cash',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'],
  },

  // Inventory & Daily Sale
  {
    id: 'inv-outward',
    label: 'Cut Daily Sale (Stock Outward)',
    sub: 'Manual buyer entry & live auto-cut',
    group: 'Stock & Sales',
    page: 'Inventory: Stock Outward',
    keywords: 'cut daily sale stock outward dispatch boxes manual buyer minus sell',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-inward',
    label: 'Add Inward Load (Stock Inward)',
    sub: 'Admin load stock into hubs',
    group: 'Stock & Sales',
    page: 'Inventory: Stock Inward',
    keywords: 'add inward load purchase boxes warehouse hub stock fruit receive',
    roles: ['ADMIN'],
  },
  {
    id: 'inv-overview',
    label: 'Inventory Overview',
    sub: 'Live stock ledger & inward tracker',
    group: 'Stock & Sales',
    page: 'Inventory: Inventory Overview',
    keywords: 'inventory overview stock ledger boxes available',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-avail',
    label: 'Stock Availability',
    sub: 'Hub boxes & remaining fruit stock',
    group: 'Stock & Sales',
    page: 'Inventory: Stock Availability',
    keywords: 'stock availability fruit variety cold storage apples oranges pomegranate',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-verify',
    label: 'Stock Verification',
    sub: 'Physical hub audit & counts',
    group: 'Stock & Sales',
    page: 'Inventory: Stock Verification',
    keywords: 'stock verification physical count discrepancy audit',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-qc',
    label: 'Quality Control (QC)',
    sub: 'Fruit QC grading & inspection',
    group: 'Stock & Sales',
    page: 'Inventory: Quality Control',
    keywords: 'quality control qc inspection rotten good damaged apples grade',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-transfer',
    label: 'Stock Transfer',
    sub: 'Move stock between hubs',
    group: 'Stock & Sales',
    page: 'Inventory: Stock Transfer',
    keywords: 'stock transfer warehouse move hub location',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-damage',
    label: 'Damage & Wastage',
    sub: 'Submit wastage & spoilage report',
    group: 'Stock & Sales',
    page: 'Inventory: Damage & Wastage',
    keywords: 'damage wastage spoilage loss rotten report',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-history',
    label: 'My Stock History',
    sub: 'Track your stock submissions',
    group: 'Stock & Sales',
    page: 'Inventory: My Stock History',
    keywords: 'my stock history submissions approved pending',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'inv-admin',
    label: 'Admin Inventory Supervision',
    sub: 'Approve/reject staff stock logs',
    group: 'Stock & Sales',
    page: 'Inventory: Admin Supervision',
    keywords: 'admin supervision approve reject stock employee inventory activity',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },

  // Orders & Customer Transfer
  {
    id: 'po-desk',
    label: 'Purchase Order (PO) Ledger',
    sub: 'All POs, manual advances & P&L',
    group: 'Orders & Buyers',
    page: 'Purchase Order (PO)',
    keywords: 'purchase order po ledger manual advance invoice fruit',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'cd-desk',
    label: 'Customer Due (CD) & Transfer',
    sub: 'Due balances, receipts & ownership transfer',
    group: 'Orders & Buyers',
    page: 'Customer Due (CD)',
    keywords: 'customer due cd transfer employee ownership payment pending phonepe',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'],
  },
  {
    id: 'buyer-all',
    label: 'All Buyers & CD Transfer',
    sub: 'Map & transfer customers across staff',
    group: 'Orders & Buyers',
    page: 'Buyer Mgmt: All Buyers',
    keywords: 'all buyers customers transfer map existing employee bulk transfer',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'buyer-areas',
    label: 'Area Management',
    sub: 'Assign villages & hubs to employees',
    group: 'Orders & Buyers',
    page: 'Buyer Mgmt: Area Management',
    keywords: 'area management geographical parkal warangal hub assign employee',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'buyer-transfer-history',
    label: 'Customer Transfer History',
    sub: 'Permanent buyer/CD transfer log',
    group: 'Orders & Buyers',
    page: 'Buyer Mgmt: Transfer History',
    keywords: 'transfer history buyer cd audit log employee',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'buyer-analytics',
    label: 'Buyer Allocation Analytics',
    sub: 'Area & staff customer stats',
    group: 'Orders & Buyers',
    page: 'Buyer Mgmt: Buyer Analytics',
    keywords: 'buyer analytics area allocation acquisition report',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },

  // Field Work, Sales Team & Fleet GPS
  {
    id: 'sales-dash',
    label: 'Sales Dashboard (My Customers)',
    sub: 'Assigned buyers & dues',
    group: 'Field & Fleet',
    page: 'Sales: Dashboard',
    keywords: 'sales dashboard my customers assigned buyers dues orders',
    roles: ['EMPLOYEE'],
  },
  {
    id: 'sales-leads',
    label: 'My Buyers & Leads',
    sub: 'Assigned buyers & CRM directory',
    group: 'Field & Fleet',
    page: 'Sales: My Buyers & Leads',
    keywords: 'my buyers leads crm directory',
    roles: ['SALES_EMPLOYEE'],
  },
  {
    id: 'sales-crm',
    label: 'Buyer CRM & Follow-ups',
    sub: 'Schedule buyer follow-ups & visits',
    group: 'Field & Fleet',
    page: 'Sales: Buyer CRM & Follow-ups',
    keywords: 'buyer crm follow ups visit calls',
    roles: ['SALES_EMPLOYEE'],
  },
  {
    id: 'sales-orders',
    label: 'Sales Order Requests',
    sub: 'Submit orders for your buyers',
    group: 'Field & Fleet',
    page: 'Sales: Order Requests',
    keywords: 'sales order requests buyer purchase',
    roles: ['SALES_EMPLOYEE'],
  },
  {
    id: 'sales-perf',
    label: 'My Sales Performance',
    sub: 'Targets & conversion metrics',
    group: 'Field & Fleet',
    page: 'Sales: My Performance',
    keywords: 'my performance targets sales score',
    roles: ['SALES_EMPLOYEE'],
  },
  {
    id: 'sales-mgmt',
    label: 'Sales Team Management',
    sub: 'Assign leads & monitor sales staff',
    group: 'Field & Fleet',
    page: 'Sales Mgmt: Sales Team Overview',
    keywords: 'sales team management leads overview staff',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'field-work',
    label: 'Field Work & GPS Shift',
    sub: 'Area visits, seller leads & Staff APK',
    group: 'Field & Fleet',
    page: 'Field Work',
    keywords: 'field work visits sellers gps apk location area',
    roles: ['EMPLOYEE'],
  },
  {
    id: 'buyer-business',
    label: 'Buyer Business Tracking',
    sub: 'Party purchase & performance tracking',
    group: 'Field & Fleet',
    page: 'Buyer Business Tracking',
    keywords: 'buyer business tracking party turnover performance',
    roles: ['EMPLOYEE'],
  },
  {
    id: 'field-mgmt',
    label: 'Field Work Management',
    sub: 'Live employee routes & targets',
    group: 'Field & Fleet',
    page: 'Field Work Management',
    keywords: 'field work management live staff tracking targets routes',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'field-sales-analytics',
    label: 'Field Sales & Buyer Analytics',
    sub: 'Party & territory performance',
    group: 'Field & Fleet',
    page: 'Field Sales & Buyer Business',
    keywords: 'field sales buyer business analytics territory',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'live-truck-tracking',
    label: 'Live Truck Tracking & Driver Links',
    sub: 'Mapbox GPS, Driver App APK & delivery',
    group: 'Field & Fleet',
    page: 'Live Truck Tracking',
    keywords: 'live truck tracking gps map driver apk link whatsapp transit',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'],
  },

  // Vendor Portal Modules
  {
    id: 'vendor-consignments',
    label: 'Supply Consignments',
    sub: 'Active PO consignments & load entry',
    group: 'Vendor Portal',
    page: 'Supply Consignments',
    keywords: 'supply consignments active po fruit grades load 4l 5l roll',
    roles: ['VENDOR'],
  },
  {
    id: 'vendor-dispatch',
    label: 'Ready for Dispatch & Load Entry',
    sub: 'Enter fruit boxes, vehicle photo & bilty',
    group: 'Vendor Portal',
    page: 'Ready for Dispatch',
    keywords: 'ready for dispatch load sign boxes vehicle photo bilty truck',
    roles: ['VENDOR'],
  },
  {
    id: 'vendor-qc',
    label: 'Weighbridge, QC & Live Rates',
    sub: 'Admin fruit rates & scale slips',
    group: 'Vendor Portal',
    page: 'Weighbridge & QC Slips',
    keywords: 'weighbridge qc slips rates apples pomegranate orange',
    roles: ['VENDOR'],
  },
  {
    id: 'vendor-profile',
    label: 'Vendor Profile & KYC',
    sub: 'Bank details & KYC status',
    group: 'Vendor Portal',
    page: 'Profile',
    keywords: 'vendor profile kyc bank account ifsc',
    roles: ['VENDOR'],
  },

  // Buyer Portal Modules
  {
    id: 'buyer-purchases',
    label: 'My Purchase History',
    sub: 'All fruit orders & lots',
    group: 'Buyer Portal',
    page: 'My Purchase History',
    keywords: 'my purchase history orders fruit lots',
    roles: ['BUYER'],
  },
  {
    id: 'buyer-fruits',
    label: 'Fruit-Wise Breakdown',
    sub: 'Variety & grade spend stats',
    group: 'Buyer Portal',
    page: 'Fruit-Wise Breakdown',
    keywords: 'fruit wise breakdown apples variety grade',
    roles: ['BUYER'],
  },
  {
    id: 'buyer-bills',
    label: 'My Bills & Invoices',
    sub: 'GST & trade invoices PDF',
    group: 'Buyer Portal',
    page: 'My Bills & Invoices',
    keywords: 'my bills invoices gst pdf download',
    roles: ['BUYER'],
  },
  {
    id: 'buyer-payments',
    label: 'Payment History',
    sub: 'Settled payment receipts',
    group: 'Buyer Portal',
    page: 'Payment History',
    keywords: 'payment history paid receipts phonepe bank',
    roles: ['BUYER'],
  },
  {
    id: 'buyer-dues',
    label: 'Outstanding Dues',
    sub: 'Pending balance & invoices',
    group: 'Buyer Portal',
    page: 'Outstanding Dues',
    keywords: 'outstanding dues pending balance pay',
    roles: ['BUYER'],
  },
  {
    id: 'buyer-profile',
    label: 'My Buyer Profile',
    sub: 'Assigned employee & KYC details',
    group: 'Buyer Portal',
    page: 'My Profile',
    keywords: 'my profile account address assigned employee',
    roles: ['BUYER'],
  },

  // Workforce, Finance & Admin
  {
    id: 'attendance',
    label: 'Attendance & Early-Out / Hub 150m',
    sub: 'Punch In/Out, shift logs & 150m status',
    group: 'Finance & HR',
    page: 'Attendance',
    keywords: 'attendance punch in out geofence 150m early leave calendar deduction',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'expenses',
    label: 'Employee Expenses',
    sub: 'Submit & audit travel/bill claims',
    group: 'Finance & HR',
    page: 'Employee Expenses',
    keywords: 'employee expenses claims travel receipt reimbursement',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
  {
    id: 'invoices',
    label: 'Invoices & Export Billing',
    sub: 'GST & domestic/export tax invoices',
    group: 'Finance & HR',
    page: 'Invoices',
    keywords: 'invoices gst export domestic billing tax pdf',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'bill-clearance',
    label: 'Bill Clearance',
    sub: 'Pay approved claims & salaries',
    group: 'Finance & HR',
    page: 'Bill Clearance',
    keywords: 'bill clearance payout wages claims pay',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'wages',
    label: 'Wages & Salary Payroll',
    sub: 'Monthly salaries & ₹100/hr deductions',
    group: 'Finance & HR',
    page: 'Wages & Salary',
    keywords: 'wages salary payroll deduction bank pay',
    roles: ['ADMIN'],
  },
  {
    id: 'employees-ops',
    label: 'Employees, Ops & Live 150m Hub Map',
    sub: 'Track 1-min GPS, areas, CDs & passes',
    group: 'Finance & HR',
    page: 'Employees',
    keywords: 'employees ops live hub location 150m geofence pass warning penalty areas cds',
    roles: ['ADMIN'],
  },
  {
    id: 'vendors-kyc',
    label: 'Vendors (KYC) & Consignments',
    sub: 'Allot vehicle, advance & settle POs',
    group: 'Finance & HR',
    page: 'Vendors (KYC)',
    keywords: 'vendors kyc allot vehicle advance disburse settle clear p&l bilty',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'suppliers',
    label: 'Suppliers & Orchards',
    sub: 'Producer directory & volume',
    group: 'Finance & HR',
    page: 'Suppliers',
    keywords: 'suppliers orchard directory vendor produce',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'reports',
    label: 'Reports & CSV Statements',
    sub: 'Download financial & P&L statements',
    group: 'Finance & HR',
    page: 'Reports',
    keywords: 'reports csv pdf profit loss statement download',
    roles: ['ADMIN', 'ACCOUNTANT'],
  },
  {
    id: 'perf',
    label: 'Accountant Performance',
    sub: 'Accountant throughput & turnaround',
    group: 'Finance & HR',
    page: 'Accountant Performance',
    keywords: 'accountant performance metrics audit',
    roles: ['ADMIN'],
  },
  {
    id: 'logs',
    label: 'Activity Logs & Active Devices',
    sub: 'Audit trail & user device sessions',
    group: 'Finance & HR',
    page: 'Activity Logs',
    keywords: 'activity logs audit history devices login sessions logout',
    roles: ['ADMIN'],
  },
  {
    id: 'settings',
    label: 'Settings & Procurement Rates',
    sub: 'Brand, fixed fruit rates & policies',
    group: 'Finance & HR',
    page: 'Settings',
    keywords: 'settings rates fixed price apple orange password',
    roles: ['ADMIN'],
  },
  {
    id: 'staff-apk',
    label: 'Install SAFAL Staff App (.apk)',
    sub: 'Always-on 150m Hub & Field GPS app',
    group: 'Mobile APKs',
    action: 'DOWNLOAD_FIELD_APK',
    keywords: 'install download staff field app apk location allow all time',
    roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'],
  },
];

export function getSearchFeaturesForRole(role: Role): GlobalSearchFeature[] {
  return GLOBAL_APP_FEATURES.filter((f) => f.roles.includes(role));
}

export function searchAppFeatures(role: Role, query: string): GlobalSearchFeature[] {
  const q = query.trim().toLowerCase();
  const list = getSearchFeaturesForRole(role);
  if (!q) return list;
  const terms = q.split(/\s+/).filter(Boolean);
  return list
    .map((item) => {
      const hay = `${item.label} ${item.sub} ${item.group} ${item.keywords}`.toLowerCase();
      const matched = terms.every((t) => hay.includes(t));
      if (!matched) return null;
      const titleHit = item.label.toLowerCase().includes(q) ? 2 : 1;
      return { item, score: titleHit };
    })
    .filter(Boolean)
    .sort((a: any, b: any) => b.score - a.score)
    .map((x: any) => x.item);
}

export function getDashboardSuggestionsForRole(role: Role): GlobalSearchFeature[] {
  const idsByRole: Record<Role, string[]> = {
    ADMIN: ['analytics-overview', 'employees-ops', 'vendors-kyc', 'buyer-all', 'inv-outward', 'live-truck-tracking'],
    ACCOUNTANT: ['analytics-overview', 'vendors-kyc', 'po-desk', 'cd-desk', 'bill-clearance', 'inv-outward'],
    EMPLOYEE: ['attendance', 'inv-outward', 'create-cd', 'field-work', 'live-truck-tracking', 'staff-apk'],
    SALES_EMPLOYEE: ['sales-leads', 'sales-crm', 'sales-orders', 'attendance', 'analytics-overview', 'staff-apk'],
    VENDOR: ['vendor-analytics', 'vendor-dispatch', 'vendor-consignments', 'create-po', 'vendor-qc', 'vendor-profile'],
    BUYER: ['buyer-purchases', 'buyer-dues', 'analytics-overview', 'buyer-bills', 'buyer-fruits', 'buyer-payments'],
  };
  const wanted = idsByRole[role] || [];
  const permitted = getSearchFeaturesForRole(role);
  return wanted
    .map((id) => permitted.find((f) => f.id === id))
    .filter((x): x is GlobalSearchFeature => Boolean(x));
}
