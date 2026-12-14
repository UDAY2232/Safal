import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Boxes,
  BriefcaseBusiness,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileText,
  Home,
  LayoutGrid,
  LogOut,
  MapPin,
  Megaphone,
  Monitor,
  Package,
  PackageMinus,
  PackagePlus,
  Plus,
  ReceiptIndianRupee,
  RefreshCw,
  Route,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Star,
  TrendingUp,
  Truck,
  User,
  Users,
  WalletCards,
  Warehouse,
  BarChart3,
  AlertTriangle,
  History,
  Apple,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  GlobalSearchFeature,
  getDashboardSuggestionsForRole,
  searchAppFeatures,
} from '../../utils/globalSearchCatalog';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { PurchaseOrder, Role } from '../../types';
import { PODetailModal } from '../PODetailModal';
import { SubmitDuePaymentModal } from '../SubmitDuePaymentModal';
import { SendNoticeModal } from '../SendNoticeModal';
import { StatusBadge } from '../StatusBadge';
import {
  getMobilePushStatus,
  PushPermissionStatus,
  requestMobileNotificationPermission,
  showNativeMobileNotification,
} from '../../utils/mobilePush';
import { getDestinationHub } from '../../utils/hubHelpers';
import { MobilePOWorkspace } from './MobilePOWorkspace';
import { MobileVendorsWorkspace } from './MobileVendorsWorkspace';
import { MobileAttendanceWorkspace } from './MobileAttendanceWorkspace';
import { MobileLiveTrackingWorkspace } from './MobileLiveTrackingWorkspace';
import { MobileAnalyticsWorkspace } from './MobileAnalyticsWorkspace';
import { MobileVendorPortalWorkspace } from './MobileVendorPortalWorkspace';
import { EmployeeHubPresenceCard } from '../EmployeeDutyTrackerSync';

interface MobileAppShellProps {
  activePage: string;
  onNavigate: (page: string, params?: any) => void;
  onGoBack: () => void;
  onOpenCreatePO: () => void;
  onSwitchToWeb: () => void;
  onNotify: (msg: string) => void;
  children: React.ReactNode;
}

interface ModuleTile {
  label: string;
  sub: string;
  page: string;
  icon: any;
  tone: string;
  group: string;
}

const pickFruitImage = (name?: string): { src: string; fit: 'cover' | 'contain' } => {
  const n = String(name || '').toLowerCase();
  if (n.includes('pomegranate')) return { src: '/app-pomegranate.jpg', fit: 'cover' };
  if (n.includes('orange') || n.includes('kinnow') || n.includes('citrus')) return { src: '/app-oranges.jpg', fit: 'cover' };
  if (n.includes('watermelon')) return { src: '/app-watermelons.jpg', fit: 'cover' };
  if (n.includes('muskmelon') || n.includes('melon')) return { src: '/app-muskmelons.jpg', fit: 'cover' };
  if (n.includes('banana')) return { src: '/app-bananas.jpg', fit: 'cover' };
  if (n.includes('plum')) return { src: '/app-plums.jpg', fit: 'cover' };
  if (n.includes('truck') || n.includes('fleet') || n.includes('dispatch')) return { src: '/safal-transit-truck.png', fit: 'contain' };
  return { src: '/app-apples.jpg', fit: 'cover' };
};

const fmtNum = (n?: number | string | null) =>
  Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** Maps pastel tile tone classes into glossy 3D jewel-gradient app squircles. */
const squircleTone = (tone: string): string => {
  if (tone.includes('rose')) return 'bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-[0_8px_18px_rgba(225,29,72,0.24)]';
  if (tone.includes('amber') || tone.includes('orange')) return 'bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-[0_8px_18px_rgba(217,119,6,0.24)]';
  if (tone.includes('blue') || tone.includes('indigo')) return 'bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-[0_8px_18px_rgba(37,99,235,0.24)]';
  if (tone.includes('slate')) return 'bg-gradient-to-br from-slate-600 to-slate-800 text-white shadow-[0_8px_18px_rgba(51,65,85,0.22)]';
  if (tone.includes('teal')) return 'bg-gradient-to-br from-teal-600 to-emerald-800 text-white shadow-[0_8px_18px_rgba(13,148,136,0.24)]';
  return 'bg-gradient-to-br from-[#0B8A47] to-[#054222] text-white shadow-[0_8px_18px_rgba(6,77,43,0.24)]';
};

const ALL_MODULES: Array<ModuleTile & { roles: Role[] }> = [
  // Operations & Stock
  { label: 'Cut Daily Sale', sub: 'Manual buyer entry', page: 'Inventory: Stock Outward', icon: PackageMinus, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Add Inward Load', sub: 'Admin live stock', page: 'Inventory: Stock Inward', icon: PackagePlus, tone: 'bg-amber-50 text-amber-800', group: 'Stock & Sales', roles: ['ADMIN'] },
  { label: 'Inventory Overview', sub: 'Live stock ledger', page: 'Inventory: Inventory Overview', icon: Warehouse, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Stock Availability', sub: 'Hub boxes & kg', page: 'Inventory: Stock Availability', icon: Boxes, tone: 'bg-blue-50 text-blue-800', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Stock Verification', sub: 'Physical audit', page: 'Inventory: Stock Verification', icon: ClipboardCheck, tone: 'bg-slate-100 text-slate-800', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Quality Control', sub: 'Fruit QC grading', page: 'Inventory: Quality Control', icon: ShieldCheck, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Stock Transfer', sub: 'Between warehouses', page: 'Inventory: Stock Transfer', icon: Truck, tone: 'bg-blue-50 text-blue-700', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Damage & Wastage', sub: 'Report wastage', page: 'Inventory: Damage & Wastage', icon: AlertTriangle, tone: 'bg-rose-50 text-rose-700', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'My Stock History', sub: 'Your submissions', page: 'Inventory: My Stock History', icon: History, tone: 'bg-slate-100 text-slate-700', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Admin Supervision', sub: 'Approve/reject logs', page: 'Inventory: Admin Supervision', icon: Warehouse, tone: 'bg-emerald-100 text-[#064D2B]', group: 'Stock & Sales', roles: ['ADMIN', 'ACCOUNTANT'] },

  // Orders & Customers
  { label: 'Purchase Order (PO)', sub: 'Manual advances ₹', page: 'Purchase Order (PO)', icon: ShoppingCart, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Orders & Buyers', roles: ['ADMIN', 'ACCOUNTANT', 'VENDOR'] },
  { label: 'Customer Due (CD)', sub: 'Due & collections', page: 'Customer Due (CD)', icon: CreditCard, tone: 'bg-blue-50 text-blue-800', group: 'Orders & Buyers', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'] },
  { label: 'All Buyers & Transfer', sub: 'CD ownership transfer', page: 'Buyer Mgmt: All Buyers', icon: Users, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Orders & Buyers', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Area Management', sub: 'Map areas to staff', page: 'Buyer Mgmt: Area Management', icon: MapPin, tone: 'bg-amber-50 text-amber-800', group: 'Orders & Buyers', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Transfer History', sub: 'CD audit trail', page: 'Buyer Mgmt: Transfer History', icon: History, tone: 'bg-slate-100 text-slate-800', group: 'Orders & Buyers', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Buyer Analytics', sub: 'Area & staff stats', page: 'Buyer Mgmt: Buyer Analytics', icon: BarChart3, tone: 'bg-blue-50 text-blue-700', group: 'Orders & Buyers', roles: ['ADMIN', 'ACCOUNTANT'] },

  // Field, Sales Team & Fleet
  { label: 'Sales Dashboard', sub: 'Assigned buyers', page: 'Sales: Dashboard', icon: BriefcaseBusiness, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Field & Fleet', roles: ['EMPLOYEE'] },
  { label: 'My Buyers & Leads', sub: 'Assigned customers', page: 'Sales: My Buyers & Leads', icon: Users, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Field & Fleet', roles: ['SALES_EMPLOYEE'] },
  { label: 'Buyer CRM & Follow-ups', sub: 'Scheduled visits', page: 'Sales: Buyer CRM & Follow-ups', icon: BriefcaseBusiness, tone: 'bg-blue-50 text-blue-700', group: 'Field & Fleet', roles: ['SALES_EMPLOYEE'] },
  { label: 'Order Requests', sub: 'Submit buyer orders', page: 'Sales: Order Requests', icon: ShoppingCart, tone: 'bg-amber-50 text-amber-800', group: 'Field & Fleet', roles: ['SALES_EMPLOYEE'] },
  { label: 'My Performance', sub: 'Sales targets', page: 'Sales: My Performance', icon: TrendingUp, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Field & Fleet', roles: ['SALES_EMPLOYEE'] },
  { label: 'Sales Team Mgmt', sub: 'Assignments & leads', page: 'Sales Mgmt: Sales Team Overview', icon: Users, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Field & Fleet', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Field Work', sub: 'Area visits & logs', page: 'Field Work', icon: MapPin, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Field & Fleet', roles: ['EMPLOYEE'] },
  { label: 'Buyer Business', sub: 'Party tracking', page: 'Buyer Business Tracking', icon: TrendingUp, tone: 'bg-blue-50 text-blue-800', group: 'Field & Fleet', roles: ['EMPLOYEE'] },
  { label: 'Field Work Mgmt', sub: 'Live staff check-ins', page: 'Field Work Management', icon: MapPin, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Field & Fleet', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Field Sales Analytics', sub: 'Buyer performance', page: 'Field Sales & Buyer Business', icon: TrendingUp, tone: 'bg-blue-50 text-blue-700', group: 'Field & Fleet', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Live Truck Tracking', sub: 'Real-time vehicle GPS', page: 'Live Truck Tracking', icon: Route, tone: 'bg-amber-50 text-amber-800', group: 'Field & Fleet', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'] },

  // Vendor Portal Modules (No Live Truck Map)
  { label: 'Partner Analytics', sub: 'Overview & supply chart', page: 'Vendor Analytics', icon: BarChart3, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Vendor Portal', roles: ['VENDOR'] },
  { label: 'Supply Consignments', sub: 'Active PO consignments', page: 'Supply Consignments', icon: Package, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Vendor Portal', roles: ['VENDOR'] },
  { label: 'Ready for Dispatch', sub: 'Vehicle & bilty upload', page: 'Ready for Dispatch', icon: Truck, tone: 'bg-amber-50 text-amber-800', group: 'Vendor Portal', roles: ['VENDOR'] },
  { label: 'Weighbridge & QC', sub: 'Slips & grading', page: 'Weighbridge & QC Slips', icon: Scale, tone: 'bg-blue-50 text-blue-800', group: 'Vendor Portal', roles: ['VENDOR'] },
  { label: 'Vendor Profile', sub: 'KYC & bank info', page: 'Profile', icon: User, tone: 'bg-slate-100 text-slate-800', group: 'Vendor Portal', roles: ['VENDOR'] },

  // Buyer Portal Modules
  { label: 'My Purchase History', sub: 'Orders & lots', page: 'My Purchase History', icon: ShoppingBag, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Buyer Portal', roles: ['BUYER'] },
  { label: 'Fruit-Wise Breakdown', sub: 'Variety & grade stats', page: 'Fruit-Wise Breakdown', icon: Apple, tone: 'bg-amber-50 text-amber-800', group: 'Buyer Portal', roles: ['BUYER'] },
  { label: 'My Bills & Invoices', sub: 'Tax & trade invoices', page: 'My Bills & Invoices', icon: FileText, tone: 'bg-blue-50 text-blue-800', group: 'Buyer Portal', roles: ['BUYER'] },
  { label: 'Payment History', sub: 'Settled receipts', page: 'Payment History', icon: CreditCard, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Buyer Portal', roles: ['BUYER'] },
  { label: 'Outstanding Dues', sub: 'Pending balance', page: 'Outstanding Dues', icon: WalletCards, tone: 'bg-rose-50 text-rose-700', group: 'Buyer Portal', roles: ['BUYER'] },
  { label: 'My Profile', sub: 'Account details', page: 'My Profile', icon: User, tone: 'bg-slate-100 text-slate-800', group: 'Buyer Portal', roles: ['BUYER'] },

  // Workforce, Finance & Admin
  { label: 'Attendance', sub: 'In/Out & early-out %', page: 'Attendance', icon: Clock, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Employee Expenses', sub: 'Travel & bill claims', page: 'Employee Expenses', icon: ReceiptIndianRupee, tone: 'bg-rose-50 text-rose-700', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Invoices', sub: 'GST & export billing', page: 'Invoices', icon: FileText, tone: 'bg-blue-50 text-blue-800', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Bill Clearance', sub: 'Settle bills & claims', page: 'Bill Clearance', icon: ClipboardCheck, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Wages & Salary', sub: 'Payroll disbursements', page: 'Wages & Salary', icon: WalletCards, tone: 'bg-amber-50 text-amber-800', group: 'Finance & HR', roles: ['ADMIN'] },
  { label: 'Employees & Ops', sub: 'Staff & CD areas', page: 'Employees', icon: Users, tone: 'bg-emerald-50 text-[#064D2B]', group: 'Finance & HR', roles: ['ADMIN'] },
  { label: 'Vendors (KYC)', sub: 'Partner onboarding', page: 'Vendors (KYC)', icon: ShieldCheck, tone: 'bg-slate-100 text-slate-800', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Suppliers', sub: 'Orchard directory', page: 'Suppliers', icon: Truck, tone: 'bg-blue-50 text-blue-700', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Reports', sub: 'CSV & P&L statements', page: 'Reports', icon: BarChart3, tone: 'bg-emerald-50 text-[#087A3E]', group: 'Finance & HR', roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Activity Logs', sub: 'Immutable audit trail', page: 'Activity Logs', icon: History, tone: 'bg-slate-100 text-slate-800', group: 'Finance & HR', roles: ['ADMIN'] },
  { label: 'Settings', sub: 'Brand & policies', page: 'Settings', icon: Settings, tone: 'bg-slate-100 text-slate-700', group: 'Finance & HR', roles: ['ADMIN'] },
];

export const MobileAppShell: React.FC<MobileAppShellProps> = ({
  activePage,
  onNavigate,
  onGoBack,
  onOpenCreatePO,
  onSwitchToWeb,
  onNotify,
  children,
}) => {
  const { user, logout } = useAuth();
  const role: Role = user?.role || 'EMPLOYEE';

  const [feedTab, setFeedTab] = useState<'stock' | 'orders' | 'workflows'>('stock');
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [showGlobalSearchSheet, setShowGlobalSearchSheet] = useState(false);
  const [orderStatusFilter, setOrderStatusFilter] = useState<'All' | 'Open' | 'Approved' | 'Closed'>('All');
  const [selectedOrderModal, setSelectedOrderModal] = useState<PurchaseOrder | null>(null);
  const [duePaymentOrder, setDuePaymentOrder] = useState<PurchaseOrder | null>(null);
  const [bannerIdx, setBannerIdx] = useState(0);
  const [showProfileSheet, setShowProfileSheet] = useState(false);
  const [showClassicDash, setShowClassicDash] = useState(false);
  const [showFullDesktopAnalytics, setShowFullDesktopAnalytics] = useState(false);
  const [showFullVendorsDesk, setShowFullVendorsDesk] = useState(false);
  const [showFullVendorPortal, setShowFullVendorPortal] = useState(false);
  const [showFullHRDesk, setShowFullHRDesk] = useState(false);
  const [showFullTrackingDesk, setShowFullTrackingDesk] = useState(false);
  const stageRef = useRef<HTMLElement | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (activePage !== 'Vendors (KYC)') {
      setShowFullVendorsDesk(false);
    }
    if (activePage !== 'Attendance') {
      setShowFullHRDesk(false);
    }
    if (activePage !== 'Live Truck Tracking') {
      setShowFullTrackingDesk(false);
    }
    if (!showClassicDash) {
      setShowFullDesktopAnalytics(false);
    }
    if (!['Supply Consignments', 'Ready for Dispatch', 'Weighbridge & QC Slips', 'Profile', 'Vendor Analytics'].includes(activePage)) {
      setShowFullVendorPortal(false);
    }
  }, [activePage, showClassicDash]);

  // Automatically tag table cells with column header labels for vertical mobile cards
  useEffect(() => {
    const root = stageRef.current;
    if (!root) return;

    const applyTableLabels = () => {
      root.querySelectorAll('table').forEach((table) => {
        const headers = Array.from(table.querySelectorAll('thead th')).map((th) =>
          (th.textContent || '').replace(/\s+/g, ' ').trim()
        );
        if (headers.length === 0) return;

        table.querySelectorAll('tbody tr').forEach((tr) => {
          const cells = Array.from(tr.children).filter((el) => el.tagName === 'TD');
          cells.forEach((td, idx) => {
            if (td.hasAttribute('colspan') && Number(td.getAttribute('colspan')) > 1) return;
            const label = headers[idx] || '';
            if (/^(s\.?\s*no\.?|#)$/i.test(label) || (idx === 0 && !label)) {
              td.setAttribute('data-sno', '1');
              td.removeAttribute('data-label');
            } else if (label) {
              td.setAttribute('data-label', label);
            }
          });
        });
      });
    };

    applyTableLabels();
    const observer = new MutationObserver(() => applyTableLabels());
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [activePage, showClassicDash, showFullVendorsDesk, showFullHRDesk, showFullTrackingDesk]);

  // Live Real ERP State
  const [loading, setLoading] = useState(false);
  const [dashSummary, setDashSummary] = useState<any>(null);
  const [invOverview, setInvOverview] = useState<any>(null);
  const [invRefs, setInvRefs] = useState<any>({ inwardEntries: [], warehouses: [], purchaseOrders: [] });
  const [orders, setOrders] = useState<any[]>([]);
  const [todayAtt, setTodayAtt] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotificationsSheet, setShowNotificationsSheet] = useState(false);
  const [showSendNoticeModal, setShowSendNoticeModal] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushPermissionStatus>(() => getMobilePushStatus());
  const lastNotifIdRef = useRef<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.getNotifications();
      const list = Array.isArray(res) ? res : res?.notifications || [];
      const count = typeof res?.unreadCount === 'number' ? res.unreadCount : list.filter((n: any) => !n.isRead).length;
      setNotifications(list);
      setUnreadCount(count);

      if (list.length > 0 && typeof window !== 'undefined') {
        const top = list[0];
        const lastSeenId = localStorage.getItem('safal_last_notified_id');
        if (!top.isRead && top.id && top.id !== lastSeenId && top.id !== lastNotifIdRef.current) {
          lastNotifIdRef.current = top.id;
          localStorage.setItem('safal_last_notified_id', top.id);
          await showNativeMobileNotification({
            title: top.title || 'SAFAL Alert',
            body: top.message || 'New activity on your SAFAL workspace.',
            tag: top.id,
            url: top.linkUrl || '/app',
          });
        }
      }
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    loadNotifications();
    const iv = setInterval(loadNotifications, 15000);
    return () => clearInterval(iv);
  }, [loadNotifications]);

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setUnreadCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      onNotify('All notifications marked as read');
    } catch {}
  };

  const handleNotificationTap = async (n: any) => {
    if (!n.isRead) {
      try {
        await api.markNotificationRead(n.id);
        setNotifications((prev) => prev.map((item) => (item.id === n.id ? { ...item, isRead: true } : item)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {}
    }

    setShowNotificationsSheet(false);
    setShowClassicDash(false);
    setShowFullDesktopAnalytics(false);
    setShowFullVendorPortal(false);

    const title = String(n.title || '');
    const message = String(n.message || '');
    const linkUrl = String(n.linkUrl || '');
    const cdMatch = title.match(/CD\/SF\/\d{4}\/\d+/i) || message.match(/CD\/SF\/\d{4}\/\d+/i);
    const poMatch = title.match(/PO\/SF\/\d{4}\/\d+/i) || message.match(/PO\/SF\/\d{4}\/\d+/i);
    const expMatch = title.match(/EXP\/SF\/\d{4}\/\d+/i) || message.match(/EXP\/SF\/\d{4}\/\d+/i);

    const isCD = Boolean(cdMatch) || linkUrl.includes('type=CD') || /customer due/i.test(title + message);
    const isVendorConsignment =
      linkUrl.includes('/vendors') ||
      linkUrl.includes('vendor') ||
      /vehicle allotment|truck dispatch|weighbridge|consignment/i.test(title + message);
    const isPO = !isVendorConsignment && (Boolean(poMatch) || (!isCD && (linkUrl.includes('purchase-order') || /\bpo\b/i.test(title))));
    const isExpense = Boolean(expMatch) || linkUrl.includes('expenses') || /expense|claim/i.test(title + message);
    const isAttendance = linkUrl.includes('attendance') || /attendance|150m|hub|without permission/i.test(title + message);
    const isTracking = linkUrl.includes('track') || /live tracking|gps|route/i.test(title + message);

    const orderNumber = cdMatch ? cdMatch[0] : poMatch ? poMatch[0] : undefined;

    if (role === 'VENDOR') {
      const isDispatch = /vehicle|allot|bilty|dispatch/i.test(title + message);
      onNavigate(isDispatch ? 'Ready for Dispatch' : 'Supply Consignments', { orderNumber, openDispatch: isDispatch });
      return;
    }
    if (isTracking) {
      onNavigate('Live Truck Tracking');
    } else if (isVendorConsignment) {
      onNavigate('Vendors (KYC)', { orderNumber });
    } else if (isCD) {
      onNavigate('Customer Due (CD)', { orderNumber });
    } else if (isPO) {
      onNavigate('Purchase Order (PO)', { orderNumber });
    } else if (isExpense) {
      onNavigate('Employee Expenses');
    } else if (isAttendance) {
      onNavigate('Attendance');
    } else {
      onNavigate('Dashboard');
    }
  };

  const loadLiveAppData = useCallback(async () => {
    setLoading(true);
    try {
      const canInventory = role === 'ADMIN' || role === 'ACCOUNTANT' || role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE';
      const canAttendance = canInventory;
      const canOrders = role !== 'BUYER' && role !== 'SALES_EMPLOYEE';

      const [dashRes, ovRes, refRes, poRes, attRes, notifRes] = await Promise.allSettled([
        role === 'ADMIN' || role === 'ACCOUNTANT' ? api.getAdminDashboard() : Promise.resolve(null),
        canInventory ? api.getInventoryOverview() : Promise.resolve(null),
        canInventory ? api.getInventoryReferences() : Promise.resolve(null),
        canOrders ? (role === 'VENDOR' ? api.getVendorPOs() : api.getPurchaseOrders('')) : Promise.resolve([]),
        canAttendance ? api.getTodayAttendance() : Promise.resolve(null),
        api.getNotifications().catch(() => null),
      ]);

      if (dashRes.status === 'fulfilled' && dashRes.value) setDashSummary(dashRes.value?.summary || dashRes.value);
      if (ovRes.status === 'fulfilled' && ovRes.value) setInvOverview(ovRes.value);
      if (refRes.status === 'fulfilled' && refRes.value) setInvRefs(refRes.value);
      if (poRes.status === 'fulfilled' && Array.isArray(poRes.value)) setOrders(poRes.value);
      if (attRes.status === 'fulfilled' && attRes.value) setTodayAtt(attRes.value);
      if (notifRes.status === 'fulfilled' && notifRes.value) {
        const list = Array.isArray(notifRes.value) ? notifRes.value : notifRes.value?.notifications || [];
        const count =
          typeof notifRes.value?.unreadCount === 'number'
            ? notifRes.value.unreadCount
            : list.filter((n: any) => !n.isRead).length;
        setNotifications(list);
        setUnreadCount(count);
      }
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    if (activePage === 'Dashboard') {
      loadLiveAppData();
    }
  }, [activePage, loadLiveAppData]);

  // Listen to live sync events and global Vendor load/dispatch trigger
  useEffect(() => {
    const syncHandler = () => {
      loadNotifications();
      if (activePage === 'Dashboard') loadLiveAppData();
    };
    const openVendorDispatchHandler = (ev: Event) => {
      if (role !== 'VENDOR') return;
      const detail = (ev as CustomEvent)?.detail || {};
      if (!detail.poNumber) return;
      setSelectedOrderModal(null);
      setShowClassicDash(false);
      setShowFullVendorPortal(true);
      onNavigate('Ready for Dispatch', { orderNumber: detail.poNumber, openDispatch: true });
    };
    window.addEventListener('safal_live_sync', syncHandler);
    window.addEventListener('safal_vendor_open_dispatch', openVendorDispatchHandler);
    return () => {
      window.removeEventListener('safal_live_sync', syncHandler);
      window.removeEventListener('safal_vendor_open_dispatch', openVendorDispatchHandler);
    };
  }, [activePage, loadLiveAppData, role, onNavigate]);

  const roleModules = useMemo(() => ALL_MODULES.filter((m) => m.roles.includes(role)), [role]);

  const inwardTracker: any[] = useMemo(() => {
    const fromOverview = invOverview?.inwardLoadTracker || [];
    if (fromOverview.length > 0) return fromOverview;
    return invRefs?.inwardEntries || [];
  }, [invOverview, invRefs]);

  const activeLoads = useMemo(
    () =>
      inwardTracker.filter((l: any) => {
        const rem = Number(l.remainingBoxes ?? l.availableBoxes ?? l.boxes ?? 0);
        return rem > 0;
      }),
    [inwardTracker]
  );

  // Build dynamic animated banner slides from REAL live data
  const liveBanners = useMemo(() => {
    const slides: Array<{
      kind: 'brand' | 'photo' | 'truck_split';
      tag: string;
      eyebrow?: string;
      title: string;
      sub: string;
      cta?: string;
      img: string;
      pill: string;
      page: string;
    }> = [];

    // Lead Executive SAFAL Real-App Brand & Live Ops Hero Banner
    slides.push({
      kind: 'brand',
      tag: 'SAFAL LIVE HUB',
      eyebrow: 'FRESHNESS BEYOND BORDERS',
      title:
        role === 'VENDOR'
          ? 'Orchard Consignment Portal'
          : role === 'BUYER'
          ? 'Wholesale Fruit Procurement'
          : 'Orchard Stock & Live Dispatch',
      sub:
        role === 'VENDOR'
          ? `${orders.length} PO contract(s) · Submit vehicle, bilty & weighbridge slips.`
          : role === 'BUYER'
          ? 'Track invoices, fruit-wise grades & verified payment ledgers.'
          : `${activeLoads.length} active hub lot(s) · ${orders.length} PO & CD records synced live.`,
      cta: role === 'EMPLOYEE' ? 'Cut Daily Sale' : role === 'VENDOR' ? 'View POs' : role === 'BUYER' ? 'My Orders' : 'Open Ledger',
      img: '/app-apples.jpg',
      pill: `${fmtNum(invOverview?.kpis?.currentAvailableBoxes || orders.length)} ${invOverview?.kpis?.currentAvailableBoxes ? 'Boxes' : 'Orders'}`,
      page: role === 'VENDOR' ? 'Purchase Order (PO)' : role === 'BUYER' ? 'My Purchase History' : role === 'EMPLOYEE' ? 'Inventory: Stock Outward' : 'Purchase Order (PO)',
    });

    if (activeLoads.length > 0) {
      const load = activeLoads[0];
      const media = pickFruitImage(load.fruitName);
      const rem = Number(load.remainingBoxes ?? load.availableBoxes ?? load.boxes ?? 0);
      const total = Number(load.boxes || load.acceptedBoxes || rem || 0);
      slides.push({
        kind: 'photo',
        tag: 'LIVE INWARD LOT',
        title: `${load.fruitName || 'Fresh Fruit'} · ${load.variety || 'Standard'}`,
        sub: `${load.warehouseName || 'Hub Cold Storage'} · ${rem} of ${total} remaining for sale.`,
        img: media.src,
        pill: `${fmtNum(rem)} Left`,
        page: role === 'ADMIN' ? 'Inventory: Stock Inward' : 'Inventory: Stock Outward',
      });
    }

    if (orders.length > 0) {
      const po = orders[0];
      const tot = Number(po.grandTotal ?? po.totalAmount ?? 0);
      const adv = Number(po.advanceAmount ?? po.clearedAmount ?? 0);
      slides.push({
        kind: 'truck_split',
        tag: po.orderType === 'CD' ? 'CUSTOMER DUE (CD)' : 'PO & DISPATCH ACTIVE',
        title: `${po.supplierName || po.poNumber || po.orderNumber}`,
        sub: `${po.poNumber || po.orderNumber || 'Order'} · Adv ₹${fmtNum(adv)} · Total ₹${fmtNum(tot)}`,
        img: '/safal-transit-truck.png',
        pill: po.status || 'OPEN',
        page: role === 'EMPLOYEE' ? 'Customer Due (CD)' : 'Purchase Order (PO)',
      });
    } else {
      slides.push({
        kind: 'photo',
        tag: 'EXPORT PER KG',
        title: 'Bhagwa Pomegranate Grade A',
        sub: 'Weight-tracked inward & outward sales synced across regional cold hubs.',
        img: '/app-pomegranate.jpg',
        pill: '₹ / Kg',
        page: role === 'VENDOR' ? 'Supply Consignments' : role === 'BUYER' ? 'Fruit-Wise Breakdown' : 'Inventory: Stock Availability',
      });
    }

    return slides;
  }, [activeLoads, invOverview, orders, role]);

  useEffect(() => {
    if (liveBanners.length <= 1 || activePage !== 'Dashboard') return;
    const id = setInterval(() => {
      setBannerIdx((prev) => (prev + 1) % liveBanners.length);
    }, 5000);
    return () => clearInterval(id);
  }, [liveBanners.length, activePage]);

  // Role-based live scrolling ticker & employee pending items derived from REAL DB state
  const reminderTicker = useMemo(() => {
    const availBoxes = Number(invOverview?.kpis?.currentAvailableBoxes || 0);
    const pendingInv = Number(invOverview?.kpis?.pendingApprovalsCount || 0);
    const attRecord = todayAtt?.record;
    const clockedIn = Boolean(todayAtt?.isPresent && !attRecord?.clockOutTime);
    const needsClockIn = !todayAtt?.isPresent && (role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE');

    if (role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE') {
      const items: string[] = [];
      if (needsClockIn) items.push('SHIFT PENDING: Tap Attendance to punch Office-In for today');
      else if (clockedIn) items.push('SHIFT ACTIVE: Complete evening Office-Out on time (early departure deducts ₹100 / 30m)');
      if (availBoxes > 0) items.push(`STOCK TO CUT: ${fmtNum(availBoxes)} boxes available in active hubs for Daily Sales`);
      if (activeLoads.length > 0) {
        items.push(`OPEN LOAD: ${activeLoads[0].fruitName} (${fmtNum(activeLoads[0].remainingBoxes ?? activeLoads[0].boxes)} left)`);
      }
      items.push('FIELD & EXPENSES: Submit travel bills & customer visit follow-ups before closing');
      return { badge: 'REMINDER', badgeCls: 'bg-[#de3e3f] text-white', items };
    }

    if (role === 'VENDOR') {
      return {
        badge: 'MY POs',
        badgeCls: 'bg-[#087A3E] text-white',
        items: [
          `ACTIVE ORDERS: ${orders.length} purchase order(s) synced with your account`,
          'DISPATCH & QC: Upload clear vehicle & bilty slips under Ready for Dispatch',
          'SETTLEMENT: View direct NEFT/RTGS advances & weighbridge slips anytime',
        ],
      };
    }

    if (role === 'BUYER') {
      return {
        badge: 'BUYER HUB',
        badgeCls: 'bg-[#064D2B] text-white',
        items: [
          'LIVE PORTAL: Check latest fruit purchases, variety breakdown & GST invoices',
          'OUTSTANDING DUES: Track settled payments & pending balance in real time',
        ],
      };
    }

    const adminItems: string[] = [];
    adminItems.push(`LIVE STOCK: ${fmtNum(availBoxes)} boxes available across ${invOverview?.kpis?.warehousesCount || 0} hub(s)`);
    if (pendingInv > 0) adminItems.push(`APPROVAL DUE: ${pendingInv} inventory submission(s) waiting in Admin Supervision`);
    if (Number(dashSummary?.pendingReimbursements || 0) > 0) {
      adminItems.push(`EXPENSE QUEUE: ₹${fmtNum(dashSummary.pendingReimbursements)} pending reimbursement review`);
    }
    adminItems.push(`PO & CD LEDGER: ${orders.length} order record(s) synced · Manual advances enabled`);
    return { badge: 'LIVE OPS', badgeCls: 'bg-[#064D2B] text-white', items: adminItems };
  }, [role, invOverview, todayAtt, activeLoads, orders, dashSummary]);

  const employeePendingTasks = useMemo(() => {
    if (role !== 'EMPLOYEE' && role !== 'SALES_EMPLOYEE') return [];
    const list: Array<{ title: string; sub: string; page: string; urgent?: boolean }> = [];
    const attRecord = todayAtt?.record;
    if (!todayAtt?.isPresent) {
      list.push({ title: 'Punch Today Office-In', sub: 'Attendance not marked yet', page: 'Attendance', urgent: true });
    } else if (!attRecord?.clockOutTime) {
      list.push({ title: 'Evening Office-Out Pending', sub: 'Leave after shift end to avoid red % deduction', page: 'Attendance' });
    }
    if (activeLoads.length > 0) {
      const top = activeLoads[0];
      list.push({
        title: `Cut Daily Sale · ${top.fruitName}`,
        sub: `${fmtNum(top.remainingBoxes ?? top.boxes)} remaining at ${top.warehouseName || 'Hub'}`,
        page: 'Inventory: Stock Outward',
      });
    }
    list.push({
      title: role === 'SALES_EMPLOYEE' ? 'Check Assigned Buyers & Follow-ups' : 'Log Field Visits & Travel Expenses',
      sub: 'Keep customer visits and travel receipts updated',
      page: role === 'SALES_EMPLOYEE' ? 'Sales: Buyer CRM & Follow-ups' : 'Field Work',
    });
    return list;
  }, [role, todayAtt, activeLoads]);

  const initials = useMemo(() => {
    const n = String(user?.name || 'SH').trim();
    const parts = n.split(/\s+/);
    return parts.length > 1 ? `${parts[0][0]}${parts[1][0]}`.toUpperCase() : n.slice(0, 2).toUpperCase();
  }, [user?.name]);

  const isHomeMode = activePage === 'Dashboard' && !showClassicDash;

  const currentBanner = liveBanners[bannerIdx % Math.max(1, liveBanners.length)] || liveBanners[0];

  const filteredModules = roleModules.filter((m) => {
    const q = search.trim().toLowerCase();
    return !q || m.label.toLowerCase().includes(q) || m.sub.toLowerCase().includes(q) || m.group.toLowerCase().includes(q);
  });

  const groupedModules = useMemo(() => {
    const map = new Map<string, ModuleTile[]>();
    filteredModules.forEach((m) => {
      if (!map.has(m.group)) map.set(m.group, []);
      map.get(m.group)!.push(m);
    });
    return Array.from(map.entries());
  }, [filteredModules]);

  const filteredLoads = inwardTracker.filter((l: any) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      String(l.fruitName || '').toLowerCase().includes(q) ||
      String(l.variety || '').toLowerCase().includes(q) ||
      String(l.warehouseName || '').toLowerCase().includes(q) ||
      String(l.poNumber || '').toLowerCase().includes(q)
    );
  });

  const filteredOrders = orders.filter((o: any) => {
    const q = search.trim().toLowerCase();
    const num = String(o.poNumber || o.orderNumber || '').toLowerCase();
    const party = String(o.supplierName || o.supplier?.businessName || o.buyerName || o.orderPersonName || '').toLowerCase();
    const hub = String(getDestinationHub(o) || o.deliveryAddress || '').toLowerCase();
    const fruit = String(o.fruitName || o.items?.[0]?.fruitName || '').toLowerCase();
    const veh = String(o.dispatchVehicleNumber || '').toLowerCase();
    const st = String(o.status || '').toUpperCase();
    const matchesSearch =
      !q || num.includes(q) || party.includes(q) || hub.includes(q) || fruit.includes(q) || veh.includes(q);
    const matchesStatus =
      orderStatusFilter === 'All' ||
      (orderStatusFilter === 'Open' && (st === 'OPEN' || st === 'PENDING_APPROVAL' || st === 'DRAFT')) ||
      (orderStatusFilter === 'Approved' && st === 'APPROVED') ||
      (orderStatusFilter === 'Closed' && st === 'CLOSED');
    return matchesSearch && matchesStatus;
  });

  const roleSuggestions = useMemo(() => getDashboardSuggestionsForRole(role), [role]);
  const matchedFeatures = useMemo(() => searchAppFeatures(role, search), [role, search]);

  const executeSearchFeature = useCallback(
    (feat: GlobalSearchFeature) => {
      setSearchFocused(false);
      setShowGlobalSearchSheet(false);
      setSearch('');
      if (feat.action === 'OPEN_ANALYTICS') {
        if (role === 'VENDOR') {
          setShowFullVendorPortal(true);
          setShowClassicDash(false);
          onNavigate('Vendor Analytics');
        } else {
          setShowFullDesktopAnalytics(true);
          setShowClassicDash(true);
          onNavigate('Dashboard');
        }
      } else if (feat.action === 'CREATE_PO') {
        onOpenCreatePO();
      } else if (feat.action === 'DOWNLOAD_FIELD_APK') {
        const a = document.createElement('a');
        a.href = '/downloads/safal-field.apk';
        a.download = 'safal-field.apk';
        document.body.appendChild(a);
        a.click();
        a.remove();
        onNotify('Downloading SAFAL Staff App (.apk)...');
      } else if (feat.page) {
        setShowClassicDash(false);
        onNavigate(feat.page);
      }
    },
    [onNavigate, onOpenCreatePO, onNotify]
  );

  // Bottom App Nav Tabs per role (PO / Pay uses clean vertical App Cards by default — zero sideways overflow!)
  const appBottomTabs = useMemo(() => {
    if (role === 'VENDOR') {
      return [
        { label: 'App Home', icon: Home, onClick: () => { setShowClassicDash(false); setShowFullVendorPortal(false); setFeedTab('stock'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'stock' },
        { label: 'My POs', icon: ShoppingCart, onClick: () => { setShowClassicDash(false); setShowFullVendorPortal(false); setFeedTab('orders'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'orders' },
        { label: 'Dispatch', icon: Truck, onClick: () => { setShowClassicDash(false); setShowFullVendorPortal(false); onNavigate('Ready for Dispatch'); }, active: activePage === 'Ready for Dispatch' },
        { label: 'Analytics', icon: BarChart3, onClick: () => { setShowClassicDash(false); setShowFullVendorPortal(true); onNavigate('Vendor Analytics'); }, active: activePage === 'Vendor Analytics' || showFullVendorPortal },
        { label: 'All Apps', icon: LayoutGrid, onClick: () => { setShowClassicDash(false); setShowFullVendorPortal(false); setFeedTab('workflows'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'workflows' },
      ];
    }
    if (role === 'BUYER') {
      return [
        { label: 'App Home', icon: Home, onClick: () => { setShowClassicDash(false); setFeedTab('stock'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'stock' },
        { label: 'Purchases', icon: ShoppingBag, onClick: () => { setShowClassicDash(false); onNavigate('My Purchase History'); }, active: activePage === 'My Purchase History' },
        { label: 'Dues', icon: WalletCards, onClick: () => { setShowClassicDash(false); onNavigate('Outstanding Dues'); }, active: activePage === 'Outstanding Dues' },
        { label: 'Analytics', icon: BarChart3, onClick: () => { setShowFullDesktopAnalytics(true); setShowClassicDash(true); onNavigate('Dashboard'); }, active: showClassicDash && activePage === 'Dashboard' },
        { label: 'All Apps', icon: LayoutGrid, onClick: () => { setShowClassicDash(false); setFeedTab('workflows'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'workflows' },
      ];
    }
    if (role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE') {
      return [
        { label: 'App Home', icon: Home, onClick: () => { setShowClassicDash(false); setFeedTab('stock'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'stock' },
        { label: 'Daily Sale', icon: PackageMinus, onClick: () => { setShowClassicDash(false); onNavigate('Inventory: Stock Outward'); }, active: activePage === 'Inventory: Stock Outward' },
        { label: 'Attendance', icon: Clock, onClick: () => { setShowClassicDash(false); onNavigate('Attendance'); }, active: activePage === 'Attendance' },
        { label: 'Analytics', icon: BarChart3, onClick: () => { setShowFullDesktopAnalytics(true); setShowClassicDash(true); onNavigate('Dashboard'); }, active: showClassicDash && activePage === 'Dashboard' },
        { label: 'All Apps', icon: LayoutGrid, onClick: () => { setShowClassicDash(false); setFeedTab('workflows'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'workflows' },
      ];
    }
    return [
      { label: 'App Home', icon: Home, onClick: () => { setShowClassicDash(false); setFeedTab('stock'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'stock' },
      { label: 'PO / Pay', icon: ShoppingCart, onClick: () => { setShowClassicDash(false); setFeedTab('orders'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'orders' },
      { label: 'Daily Sale', icon: PackageMinus, onClick: () => { setShowClassicDash(false); onNavigate('Inventory: Stock Outward'); }, active: activePage === 'Inventory: Stock Outward' },
      { label: 'Analytics', icon: BarChart3, onClick: () => { setShowFullDesktopAnalytics(true); setShowClassicDash(true); onNavigate('Dashboard'); }, active: showClassicDash && activePage === 'Dashboard' },
      { label: 'All Apps', icon: LayoutGrid, onClick: () => { setShowClassicDash(false); setFeedTab('workflows'); onNavigate('Dashboard'); }, active: isHomeMode && feedTab === 'workflows' },
    ];
  }, [role, isHomeMode, feedTab, activePage, showClassicDash, onNavigate]);

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#EAF1EC] flex justify-center">
      <div className="w-full max-w-[480px] min-h-screen safal-glass-canvas sm:border-x sm:border-white/90 shadow-[0_0_50px_rgba(6,77,43,0.09)] flex flex-col pb-[88px] relative overflow-x-hidden">
      {/* Frosted Executive Mobile App Header (Expanded Native App Height & Proportions) */}
        <header className="sticky top-0 z-40 safal-glass-chrome border-b border-white/90 px-4 py-3.5 min-h-[72px] flex items-center justify-between gap-2.5 shadow-[0_8px_28px_rgba(6,77,43,0.06)]">
        <div className="flex items-center gap-3 min-w-0">
          {!isHomeMode ? (
            <button
              type="button"
              onClick={() => {
                if (showFullDesktopAnalytics) {
                  setShowFullDesktopAnalytics(false);
                } else if (showClassicDash) {
                  setShowClassicDash(false);
                } else if (showFullVendorsDesk) {
                  setShowFullVendorsDesk(false);
                } else if (showFullVendorPortal) {
                  setShowFullVendorPortal(false);
                } else if (showFullHRDesk) {
                  setShowFullHRDesk(false);
                } else if (showFullTrackingDesk) {
                  setShowFullTrackingDesk(false);
                } else {
                  onGoBack();
                }
              }}
              className="w-10 h-10 rounded-[14px] bg-white/95 hover:bg-white text-[#064D2B] flex items-center justify-center border border-[#D4E6D9] shadow-2xs cursor-pointer shrink-0 active:scale-95 transition"
              aria-label="Back to App Home"
            >
              <ArrowLeft size={19} strokeWidth={2.5} />
            </button>
          ) : (
            <div className="w-11 h-11 rounded-[16px] bg-white/95 border border-[#D4E6D9] p-1.5 shadow-[0_6px_18px_rgba(6,77,43,0.10)] flex items-center justify-center shrink-0">
              <img
                src="/safal-globe-logo.png"
                alt="SAFAL"
                className="w-full h-full object-contain"
              />
            </div>
          )}

          <div className="min-w-0">
            <div className="font-editorial italic text-[11.5px] font-bold text-[#087A3E] leading-tight truncate">
              SAFAL Export &amp; Import Pvt Ltd
            </div>
            <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
              <span className="font-['Manrope'] text-[15.5px] font-extrabold text-[#12472D] leading-tight truncate">
                {showClassicDash
                  ? 'Analytics Overview'
                  : activePage === 'Dashboard'
                  ? user?.name || 'Operations'
                  : activePage}
              </span>
              {activePage === 'Dashboard' && !showClassicDash && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#EDF5EF] border border-[#CFE2D5] text-[#064D2B] text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wide shrink-0">
                  {role === 'ADMIN' ? 'Admin' : role === 'ACCOUNTANT' ? 'Finance' : role === 'VENDOR' ? 'Vendor' : role === 'BUYER' ? 'Buyer' : 'Staff'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isHomeMode && (
            <button
              type="button"
              onClick={() => setShowGlobalSearchSheet(true)}
              title="Search All SAFAL Features & Orders"
              className="w-9 h-9 rounded-[13px] bg-white/90 hover:bg-white text-[#064D2B] border border-[#D4E6D9] shadow-2xs flex items-center justify-center cursor-pointer transition"
            >
              <Search size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onSwitchToWeb}
            title="Switch to Classic Desktop Website Layout"
            className="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-[13px] bg-white/90 hover:bg-white text-[#064D2B] border border-[#D4E6D9] shadow-2xs cursor-pointer transition"
          >
            <Monitor size={15} />
          </button>

          <button
            type="button"
            onClick={() => {
              loadNotifications();
              setShowNotificationsSheet(true);
            }}
            className="relative w-10 h-10 rounded-[14px] bg-white/95 hover:bg-white border border-[#D4E6D9] text-[#12472D] shadow-2xs flex items-center justify-center cursor-pointer active:scale-95 transition"
            title="Open Notifications"
            aria-label="Open Notifications"
          >
            {loading ? <RefreshCw size={16} className="animate-spin text-[#087A3E]" /> : <Bell size={17} />}
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#de3e3f] text-white text-[9.5px] font-extrabold flex items-center justify-center shadow-xs">
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowProfileSheet(true)}
            className="relative w-10 h-10 rounded-full bg-[#064D2B] text-white font-['Manrope'] font-extrabold text-[13px] flex items-center justify-center border-2 border-white shadow-[0_4px_14px_rgba(6,77,43,0.22)] cursor-pointer"
            title="Account & Settings"
          >
            {initials}
            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#22C55E] border-2 border-white" />
          </button>
        </div>
      </header>

      {/* BODY: App Feed Home vs Embedded Real SAFAL ERP Workflow Page */}
      {isHomeMode ? (
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6 space-y-3.5">
          {/* Search + Classic Analytics Switch + Floating Global Suggestions Overlay */}
          <div ref={searchContainerRef} className="relative z-40">
            <div className="flex items-center gap-2">
              <div className="flex-1 h-10 px-3.5 rounded-2xl safal-glass-card flex items-center gap-2 focus-within:ring-2 focus-within:ring-[#087A3E]/30 transition">
                <Search size={15} className="text-[#087A3E] shrink-0" />
                <input
                  value={search}
                  onFocus={() => setSearchFocused(true)}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSearchFocused(true);
                  }}
                  placeholder="Search features, fruit lots, PO / CD..."
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-xs font-semibold text-[#173126] placeholder-[#8CA194]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setSearchFocused(true);
                    }}
                    className="w-5 h-5 rounded-full bg-[#EDF5EF] text-[#064D2B] flex items-center justify-center cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (role === 'VENDOR') {
                    setShowFullVendorPortal(true);
                    setShowClassicDash(false);
                    onNavigate('Vendor Analytics');
                  } else {
                    setShowFullDesktopAnalytics(true);
                    setShowClassicDash(true);
                    onNavigate('Dashboard');
                  }
                }}
                title="Open Full Desk Overview"
                className="w-10 h-10 rounded-2xl bg-[#064D2B] hover:bg-[#087A3E] text-white flex items-center justify-center shrink-0 cursor-pointer shadow-xs"
              >
                <SlidersHorizontal size={16} />
              </button>
            </div>

            {/* Floating Overlay Card — Never shifts content below down */}
            {(searchFocused || search.trim().length > 0) && (
              <div className="absolute left-0 right-0 top-[46px] z-50 rounded-[22px] bg-white/98 backdrop-blur-xl border border-[#CFE2D5] shadow-[0_22px_52px_rgba(6,77,43,0.22)] p-3 space-y-2.5 max-h-[60vh] overflow-y-auto no-scrollbar">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#087A3E] inline-flex items-center gap-1">
                    <Sparkles size={10} />
                    {search.trim()
                      ? `Search Results for "${search.trim()}"`
                      : 'Dashboard Suggestions'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchFocused(false);
                      setSearch('');
                    }}
                    className="px-2 py-0.5 rounded-full bg-[#EDF5EF] text-[10px] font-bold text-[#064D2B] hover:bg-[#DCEEE2] cursor-pointer border-0"
                  >
                    Close
                  </button>
                </div>

                {/* Quick Role Suggestion Chips inside Floating Panel */}
                {!search.trim() && roleSuggestions.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {roleSuggestions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => executeSearchFeature(s)}
                        className="shrink-0 px-2.5 py-1 rounded-full bg-[#EDF5EF] hover:bg-[#D9EFE1] border border-[#CFE2D5] text-[10.5px] font-['Manrope'] font-bold text-[#12472D] cursor-pointer active:scale-95 transition whitespace-nowrap"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* 1. App Features & Workflows */}
                {matchedFeatures.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9.5px] font-['Manrope'] font-bold uppercase tracking-wider text-[#6B8275] px-1">
                      App Features ({matchedFeatures.length})
                    </div>
                    <div className="space-y-1">
                      {matchedFeatures.slice(0, search.trim() ? 8 : 5).map((feat) => (
                        <button
                          key={feat.id}
                          type="button"
                          onClick={() => executeSearchFeature(feat)}
                          className="w-full text-left px-3 py-2 rounded-xl bg-[#F6FAF7] hover:bg-[#E7F4EB] border border-[#E0ECE3] flex items-center justify-between gap-2 cursor-pointer transition"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-['Manrope'] font-extrabold text-[#12472D] truncate">
                              {feat.label}
                            </div>
                            <div className="text-[10px] text-[#5A7566] truncate">
                              {feat.group} · {feat.sub}
                            </div>
                          </div>
                          <ArrowRight size={13} className="text-[#087A3E] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 2. Live Orders (POs & CDs) when searching */}
                {search.trim() && filteredOrders.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9.5px] font-['Manrope'] font-bold uppercase tracking-wider text-[#6B8275] px-1">
                      Orders / PO / CD ({filteredOrders.length})
                    </div>
                    <div className="space-y-1">
                      {filteredOrders.slice(0, 4).map((po: any) => (
                        <button
                          key={po.id}
                          type="button"
                          onClick={() => {
                            setSearchFocused(false);
                            setSelectedOrderModal(po);
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl bg-white hover:bg-[#F4FAF6] border border-[#DCE8DF] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-mono font-extrabold text-[#064D2B]">
                              {po.poNumber || po.orderNumber}
                            </div>
                            <div className="text-[11px] font-bold text-[#12472D] truncate">
                              {po.supplierName || po.orderPersonName || 'Party'} · {po.fruitName || po.items?.[0]?.fruitName || 'Produce'}
                            </div>
                          </div>
                          <span className="text-[11px] font-['Manrope'] font-extrabold text-[#064D2B] tabular-nums shrink-0">
                            ₹{fmtNum(po.grandTotal ?? po.totalAmount ?? 0)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 3. Live Fruit Lots when searching */}
                {search.trim() && filteredLoads.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9.5px] font-['Manrope'] font-bold uppercase tracking-wider text-[#6B8275] px-1">
                      Fruit Stock Lots ({filteredLoads.length})
                    </div>
                    <div className="space-y-1">
                      {filteredLoads.slice(0, 4).map((lot: any, idx: number) => (
                        <button
                          key={lot.id || idx}
                          type="button"
                          onClick={() => {
                            setSearchFocused(false);
                            onNavigate(role === 'ADMIN' ? 'Inventory: Stock Inward' : 'Inventory: Stock Outward');
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl bg-white hover:bg-[#F4FAF6] border border-[#DCE8DF] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-[#12472D] truncate">
                              {lot.fruitName || 'Fruit Lot'} ({lot.variety || 'Standard'})
                            </div>
                            <div className="text-[10px] text-[#6B8275] truncate">
                              {lot.warehouseName || 'Hub'}
                            </div>
                          </div>
                          <span className="text-[10.5px] font-['Manrope'] font-extrabold text-[#087A3E] shrink-0">
                            {fmtNum(lot.remainingBoxes ?? lot.boxes ?? 0)} Box
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {search.trim() && matchedFeatures.length === 0 && filteredOrders.length === 0 && filteredLoads.length === 0 && (
                  <div className="py-4 text-center space-y-2">
                    <p className="text-xs font-semibold text-[#6B8275]">
                      No matching app feature, PO, or fruit lot for &ldquo;{search}&rdquo;.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="px-3 py-1.5 rounded-xl bg-[#EDF5EF] text-[#064D2B] text-[11px] font-bold cursor-pointer"
                    >
                      Show All Suggestions
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Animated SAFAL Operations Banner */}
          {currentBanner && (
            <section
              onClick={() => onNavigate(currentBanner.page)}
              className="relative h-[176px] rounded-[24px] overflow-hidden border border-white/95 ring-1 ring-[#064D2B]/12 shadow-[0_16px_36px_rgba(6,77,43,0.16)] cursor-pointer bg-[#052916] group"
            >
              {/* Full-bleed high-contrast realistic media layer (no sticker box seams) */}
              <img
                src={currentBanner.img}
                alt={currentBanner.title}
                className={`w-full h-full object-cover anim-kenburns ${
                  currentBanner.kind === 'truck_split' ? 'object-right scale-[1.03]' : 'object-center'
                }`}
              />

              {/* Multi-stop gradient scrims for crisp readability over bright photos */}
              <div
                className={`absolute inset-0 ${
                  currentBanner.kind === 'brand'
                    ? 'bg-gradient-to-r from-[#032011]/95 via-[#053B1F]/84 via-58% to-[#064D2B]/28'
                    : currentBanner.kind === 'truck_split'
                    ? 'bg-gradient-to-r from-[#042413]/96 via-[#05381D]/82 via-55% to-[#064D2B]/15'
                    : 'bg-gradient-to-t from-[#031F10]/95 via-[#042D18]/65 via-55% to-[#042D18]/20'
                }`}
              />
              <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#02170C]/90 via-[#032212]/45 to-transparent pointer-events-none" />

              <div className="absolute inset-0 p-4 flex flex-col justify-between text-white">
                {/* Top High-Contrast Frosted Pills */}
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#042212]/78 backdrop-blur-md border border-white/20 text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-white shadow-xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] animate-ping shrink-0" />
                    <span className="truncate">{currentBanner.tag}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/95 backdrop-blur-md text-[#064D2B] text-[10px] font-['Manrope'] font-extrabold tabular-nums shadow-sm shrink-0">
                    {currentBanner.kind === 'brand' && (
                      <img src="/safal-globe-logo.png" alt="" className="w-3.5 h-3.5 object-contain" />
                    )}
                    <span>{currentBanner.pill}</span>
                  </span>
                </div>

                {/* Middle / Bottom Editorial Headline & Real-App CTA */}
                <div className="space-y-2.5">
                  <div className={currentBanner.kind === 'brand' || currentBanner.kind === 'truck_split' ? 'max-w-[82%]' : 'w-full'}>
                    {currentBanner.eyebrow && (
                      <div className="text-[9px] font-['Manrope'] font-extrabold tracking-[0.14em] text-[#86EFAC] uppercase mb-0.5">
                        {currentBanner.eyebrow}
                      </div>
                    )}
                    <h2 className="font-editorial text-[18.5px] font-bold leading-tight text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.55)] line-clamp-1">
                      {currentBanner.title}
                    </h2>
                    <p className="text-[11px] font-['Manrope'] font-medium text-white/90 leading-snug mt-0.5 line-clamp-2 drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]">
                      {currentBanner.sub}
                    </p>
                  </div>

                  {/* Action CTA Pill + Interactive Story Progress Bars */}
                  <div className="flex items-center justify-between gap-3">
                    {currentBanner.cta && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white text-[#064D2B] text-[10.5px] font-['Manrope'] font-extrabold shadow-sm shrink-0 group-hover:bg-[#ECF7F0] transition">
                        <span>{currentBanner.cta}</span>
                        <span>→</span>
                      </span>
                    )}
                    <div className="flex-1 flex items-center gap-1.5">
                      {liveBanners.map((_, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBannerIdx(i);
                          }}
                          aria-label={`Banner slide ${i + 1}`}
                          className={`flex-1 h-1.5 rounded-full border-0 p-0 cursor-pointer transition-all ${
                            i === bannerIdx % liveBanners.length ? 'bg-white shadow-xs' : 'bg-white/30 hover:bg-white/50'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Role-Based Live Scrolling Reminder Ticker */}
          <div className="rounded-2xl safal-glass-card p-1.5 flex items-center gap-2">
            <span className={`px-2 py-1 rounded-xl text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider shrink-0 flex items-center gap-1 ${reminderTicker.badgeCls}`}>
              <Bell size={10} />
              <span>{reminderTicker.badge}</span>
            </span>
            <div className="flex-1 overflow-hidden ticker-mask">
              <div className="anim-ticker text-[10.5px] font-['Manrope'] font-semibold text-[#12472D] gap-6">
                {reminderTicker.items.map((msg, i) => (
                  <span key={`a-${i}`}>• {msg}</span>
                ))}
                {reminderTicker.items.map((msg, i) => (
                  <span key={`b-${i}`}>• {msg}</span>
                ))}
              </div>
            </div>
          </div>

          {/* Employee Pending Tasks Reminder Card (Live Backend State) */}
          {employeePendingTasks.length > 0 && (
            <section className="rounded-2xl safal-glass-card border-l-4 border-l-rose-500 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-['Manrope'] text-[10px] font-extrabold uppercase tracking-wider text-[#B91C1C]">
                  Pending Reminders Today ({employeePendingTasks.length})
                </span>
                <span className="text-[10px] font-bold text-[#6B8275]">Tap to open workflow</span>
              </div>
              <div className="space-y-1.5">
                {employeePendingTasks.map((t, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onNavigate(t.page)}
                    className="w-full text-left flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-[#F2E4E1] hover:border-[#064D2B] transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-bold text-[#173126] truncate">{t.title}</div>
                      <div className="text-[10px] text-[#6B8275] truncate">{t.sub}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-lg text-[9.5px] font-bold shrink-0 ${t.urgent ? 'bg-rose-600 text-white' : 'bg-[#EDF5EF] text-[#064D2B]'}`}>
                      Open
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Executive White Glass Quick Apps Launcher Grid */}
          <section className="safal-glass-hero rounded-[26px] p-4 space-y-3.5">
            <div className="flex items-center justify-between px-0.5">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                    SAFAL Workspace
                  </span>
                </div>
                <div className="font-editorial text-[16px] font-bold text-[#12472D] leading-tight">
                  Quick Apps
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFeedTab('workflows')}
                className="px-3 py-1.5 rounded-full bg-white/95 hover:bg-white text-[#064D2B] text-[10.5px] font-['Manrope'] font-extrabold border border-[#CBE0D1] shadow-[0_4px_12px_rgba(6,77,43,0.06)] cursor-pointer transition active:scale-95"
              >
                All ({roleModules.length}) →
              </button>
            </div>

            <div className="grid grid-cols-4 gap-x-2.5 gap-y-3.5">
              {(role === 'VENDOR'
                ? [
                    { label: 'My POs', page: 'Purchase Order (PO)', icon: ShoppingCart, tone: 'emerald', count: orders.length },
                    { label: 'Consignments', page: 'Supply Consignments', icon: Package, tone: 'blue' },
                    { label: 'Dispatch', page: 'Ready for Dispatch', icon: Truck, tone: 'amber' },
                    { label: 'QC Slips', page: 'Weighbridge & QC Slips', icon: Scale, tone: 'slate' },
                  ]
                : role === 'BUYER'
                ? [
                    { label: 'Purchases', page: 'My Purchase History', icon: ShoppingBag, tone: 'emerald' },
                    { label: 'Fruits', page: 'Fruit-Wise Breakdown', icon: Apple, tone: 'amber' },
                    { label: 'Invoices', page: 'My Bills & Invoices', icon: FileText, tone: 'blue' },
                    { label: 'Pending Dues', page: 'Outstanding Dues', icon: WalletCards, tone: 'rose' },
                  ]
                : role === 'EMPLOYEE'
                ? [
                    { label: 'CD Dues', page: 'Customer Due (CD)', icon: CreditCard, tone: 'blue', count: orders.length },
                    { label: 'Daily Sale', page: 'Inventory: Stock Outward', icon: PackageMinus, tone: 'emerald' },
                    { label: 'Attendance', page: 'Attendance', icon: Clock, tone: 'teal' },
                    { label: 'Field Work', page: 'Field Work', icon: MapPin, tone: 'amber' },
                    { label: 'Expenses', page: 'Employee Expenses', icon: ReceiptIndianRupee, tone: 'rose' },
                    { label: 'Stock Check', page: 'Inventory: Stock Availability', icon: Boxes, tone: 'indigo' },
                    { label: 'Fleet Map', page: 'Live Truck Tracking', icon: Route, tone: 'orange' },
                    { label: 'Sales Hub', page: 'Sales: Dashboard', icon: BriefcaseBusiness, tone: 'slate' },
                  ]
                : role === 'SALES_EMPLOYEE'
                ? [
                    { label: 'My Buyers', page: 'Sales: My Buyers & Leads', icon: Users, tone: 'emerald' },
                    { label: 'Buyer CRM', page: 'Sales: Buyer CRM & Follow-ups', icon: BriefcaseBusiness, tone: 'blue' },
                    { label: 'Order Req', page: 'Sales: Order Requests', icon: ShoppingCart, tone: 'amber' },
                    { label: 'Daily Sale', page: 'Inventory: Stock Outward', icon: PackageMinus, tone: 'teal' },
                    { label: 'Attendance', page: 'Attendance', icon: Clock, tone: 'emerald' },
                    { label: 'Expenses', page: 'Employee Expenses', icon: ReceiptIndianRupee, tone: 'rose' },
                    { label: 'Stock Check', page: 'Inventory: Stock Availability', icon: Boxes, tone: 'indigo' },
                    { label: 'Targets', page: 'Sales: My Performance', icon: TrendingUp, tone: 'slate' },
                  ]
                : [
                    { label: 'PO Ledger', page: 'Purchase Order (PO)', icon: ShoppingCart, tone: 'emerald', count: orders.length },
                    { label: 'Vendors', page: 'Vendors (KYC)', icon: ShieldCheck, tone: 'teal' },
                    { label: 'Buyers & CD', page: 'Buyer Mgmt: All Buyers', icon: Users, tone: 'blue' },
                    { label: 'Daily Sale', page: 'Inventory: Stock Outward', icon: PackageMinus, tone: 'amber' },
                    { label: role === 'ADMIN' ? 'Add Stock' : 'Stock Check', page: role === 'ADMIN' ? 'Inventory: Stock Inward' : 'Inventory: Stock Availability', icon: role === 'ADMIN' ? PackagePlus : Boxes, tone: 'emerald' },
                    { label: 'Attendance', page: 'Attendance', icon: Clock, tone: 'indigo' },
                    { label: 'Expenses', page: 'Employee Expenses', icon: ReceiptIndianRupee, tone: 'rose' },
                    { label: 'Fleet Map', page: 'Live Truck Tracking', icon: Route, tone: 'orange' },
                  ]
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.page}
                    type="button"
                    onClick={() => onNavigate(item.page)}
                    className="flex flex-col items-center gap-1.5 bg-transparent border-0 p-0.5 cursor-pointer group active:scale-95 transition"
                  >
                    <div className={`relative w-[50px] h-[50px] rounded-[17px] flex items-center justify-center ring-1 ring-white/45 group-hover:scale-[1.06] group-hover:-translate-y-0.5 transition duration-200 ${squircleTone(item.tone)}`}>
                      <Icon size={21} strokeWidth={2.2} />
                      <span className="pointer-events-none absolute inset-x-1.5 top-1 h-3 rounded-full bg-white/22" />
                      {typeof item.count === 'number' && item.count > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 min-w-[19px] h-[18px] px-1 rounded-full bg-[#111815] text-white border-2 border-white text-[9px] font-['Manrope'] font-extrabold flex items-center justify-center shadow-sm">
                          {item.count}
                        </span>
                      )}
                    </div>
                    <span className="text-[10.5px] font-['Manrope'] font-bold text-[#12472D] leading-tight text-center line-clamp-1 group-hover:text-[#064D2B]">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Employee Morning Attendance -> Shift End 150m Hub GPS & Deduction Status */}
          {(role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE') && (
            <EmployeeHubPresenceCard onNavigateAttendance={() => onNavigate('Attendance')} />
          )}

          {/* Prominent Full-Width Create CTA Button across Dashboards */}
          {(role === 'ADMIN' || role === 'ACCOUNTANT' || role === 'VENDOR' || role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE') && (
            <button
              type="button"
              onClick={onOpenCreatePO}
              className="w-full py-3.5 px-4 rounded-[20px] bg-gradient-to-r from-[#064D2B] via-[#076637] to-[#087A3E] hover:brightness-105 text-white shadow-[0_12px_26px_rgba(6,77,43,0.22)] flex items-center justify-between gap-3 cursor-pointer active:scale-[0.98] transition border border-emerald-400/30"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-white/18 flex items-center justify-center shrink-0">
                  <Plus size={19} strokeWidth={2.8} />
                </span>
                <div className="text-left">
                  <div className="font-['Manrope'] text-[14px] font-extrabold leading-tight">
                    {role === 'VENDOR'
                      ? 'New Supply PO'
                      : role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE'
                      ? 'New Customer Due (CD)'
                      : 'New Purchase Order (PO)'}
                  </div>
                  <div className="text-[10.5px] font-medium text-emerald-100 mt-0.5">
                    {role === 'VENDOR'
                      ? 'Submit fresh consignment & dispatch details'
                      : role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE'
                      ? 'Create new buyer credit / due order'
                      : 'Initiate direct procurement or vendor PO'}
                  </div>
                </div>
              </div>
              <span className="px-3 py-1.5 rounded-xl bg-white text-[#064D2B] text-[11px] font-['Manrope'] font-extrabold shrink-0">
                Create →
              </span>
            </button>
          )}

          {/* Underline Tabs: Stock | Orders | All Workflows */}
          <div className="flex items-center justify-between border-b border-[#E4EEE7] px-1">
            <div className="flex items-center gap-5">
              {(
                [
                  ['stock', role === 'VENDOR' || role === 'BUYER' ? 'Highlights' : 'Fruit Stock'],
                  ['orders', role === 'EMPLOYEE' ? 'CD Dues' : 'PO & CDs'],
                  ['workflows', 'All Workflows'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFeedTab(id)}
                  className={`pb-2 text-[13px] font-['Manrope'] cursor-pointer bg-transparent border-0 border-b-2 transition ${
                    feedTab === id ? 'border-[#064D2B] text-[#12472D] font-extrabold' : 'border-transparent text-[#8CA194] font-semibold'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Tab Content */}
          {feedTab === 'workflows' ? (
            <div className="space-y-4">
              {/* Executive Featured Visual Launchers (Clean Split Card: Unobstructed Photo + High-Contrast Text Footer) */}
              {role !== 'VENDOR' && role !== 'BUYER' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('Inventory: Stock Outward')}
                    className="rounded-[22px] overflow-hidden bg-white/95 border border-[#D4E6D9] shadow-[0_10px_24px_rgba(6,77,43,0.09)] text-left cursor-pointer group active:scale-[0.98] transition flex flex-col"
                  >
                    <div className="relative h-[78px] w-full overflow-hidden bg-[#064D2B]">
                      <img src="/app-apples.jpg" alt="Cut Daily Sale" className="w-full h-full object-cover group-hover:scale-105 transition duration-500" />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#042212]/85 text-[#A7F3D0] text-[8.5px] font-['Manrope'] font-extrabold uppercase tracking-wider shadow-xs">
                        Live Stock
                      </span>
                    </div>
                    <div className="px-3 py-2.5 bg-white flex items-center justify-between gap-1">
                      <div className="min-w-0">
                        <div className="text-[9px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#087A3E]">
                          Stock Outward
                        </div>
                        <div className="font-editorial text-[14px] font-bold leading-tight text-[#12472D] truncate">
                          Cut Daily Sale
                        </div>
                      </div>
                      <span className="text-xs font-extrabold text-[#064D2B] shrink-0">→</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate(role === 'EMPLOYEE' ? 'Customer Due (CD)' : 'Purchase Order (PO)')}
                    className="rounded-[22px] overflow-hidden bg-white/95 border border-[#D4E6D9] shadow-[0_10px_24px_rgba(6,77,43,0.09)] text-left cursor-pointer group active:scale-[0.98] transition flex flex-col"
                  >
                    <div className="relative h-[78px] w-full overflow-hidden bg-[#064D2B]">
                      <img src="/safal-transit-truck.png" alt="Orders & Fleet" className="w-full h-full object-cover object-center group-hover:scale-105 transition duration-500" />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#042212]/85 text-[#FDE68A] text-[8.5px] font-['Manrope'] font-extrabold uppercase tracking-wider shadow-xs">
                        {orders.length} Records
                      </span>
                    </div>
                    <div className="px-3 py-2.5 bg-white flex items-center justify-between gap-1">
                      <div className="min-w-0">
                        <div className="text-[9px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#EA580C]">
                          Supply Ledger
                        </div>
                        <div className="font-editorial text-[14px] font-bold leading-tight text-[#12472D] truncate">
                          {role === 'EMPLOYEE' ? 'Customer Dues' : 'PO & Dispatch'}
                        </div>
                      </div>
                      <span className="text-xs font-extrabold text-[#064D2B] shrink-0">→</span>
                    </div>
                  </button>
                </div>
              )}

              {/* Grouped Side-by-Side Real-App Frosted Launcher Grid */}
              {groupedModules.map(([group, tiles]) => (
                <section key={group} className="safal-glass-card rounded-[24px] p-3.5 space-y-3">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#12472D]">
                      {group}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#EDF5EF] text-[#064D2B] text-[10px] font-['Manrope'] font-bold border border-[#D4E6D9]">
                      {tiles.length} Apps
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-x-2 gap-y-3.5">
                    {tiles.map((t) => {
                      const Icon = t.icon;
                      return (
                        <button
                          key={t.page}
                          type="button"
                          onClick={() => onNavigate(t.page)}
                          className="flex flex-col items-center gap-1.5 bg-transparent border-0 p-0.5 cursor-pointer group active:scale-95 transition"
                        >
                          <div className={`relative w-12 h-12 rounded-[16px] flex items-center justify-center ring-1 ring-white/40 group-hover:scale-[1.06] transition ${squircleTone(t.tone)}`}>
                            <Icon size={21} strokeWidth={2.15} />
                            <span className="pointer-events-none absolute inset-x-1 top-0.5 h-3 rounded-full bg-white/20" />
                          </div>
                          <span className="text-[10.5px] font-['Manrope'] font-bold text-[#12472D] leading-[1.2] text-center line-clamp-2 group-hover:text-[#064D2B]">
                            {t.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          ) : feedTab === 'orders' ? (
            <div className="space-y-3">
              {/* Filter Pills + Full Page Shortcut */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {(['All', 'Open', 'Approved', 'Closed'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOrderStatusFilter(st)}
                      className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold border cursor-pointer transition ${
                        orderStatusFilter === st
                          ? 'bg-[#064D2B] text-white border-[#064D2B]'
                          : 'bg-white text-[#4D6B58] border-[#DCE8DF]'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(
                      role === 'VENDOR'
                        ? 'Supply Consignments'
                        : role === 'EMPLOYEE'
                        ? 'Customer Due (CD)'
                        : 'Purchase Order (PO)'
                    )
                  }
                  className="text-[10.5px] font-bold text-[#087A3E] bg-transparent border-0 cursor-pointer shrink-0"
                >
                  Full View →
                </button>
              </div>

              {filteredOrders.length === 0 ? (
                <div className="safal-glass-card rounded-2xl p-6 text-center space-y-2">
                  <p className="text-xs font-semibold text-[#6B8275]">No orders match this filter.</p>
                  <button
                    type="button"
                    onClick={() => setOrderStatusFilter('All')}
                    className="px-4 py-2 rounded-xl bg-[#064D2B] text-white text-xs font-bold cursor-pointer"
                  >
                    Show All Orders
                  </button>
                </div>
              ) : (
                filteredOrders.slice(0, 25).map((po: any) => {
                  const total = Number(po.grandTotal ?? po.totalAmount ?? 0);
                  const st = String(po.status || '').toUpperCase();
                  const isClosedOrSettled = ['CLOSED', 'CANCELLED', 'REJECTED'].includes(st) || Boolean(po.settlementDetails?.settlementCompleted);
                  const advVal = Number(po.advanceAmount ?? 0);
                  const rawCleared = Number(po.clearedAmount ?? advVal);
                  const cleared = st === 'CLOSED' && !Number(po.closureLossAmount || 0) && rawCleared < total ? total : rawCleared;
                  const due = isClosedOrSettled ? 0 : Math.max(0, Number(po.currentDue ?? po.pendingAmount ?? (total - advVal)));
                  const hub = getDestinationHub(po);
                  const firstItem = po.items?.[0];
                  return (
                    <article
                      key={po.id}
                      onClick={() => setSelectedOrderModal(po)}
                      className="safal-glass-card rounded-2xl p-3.5 space-y-2.5 cursor-pointer hover:border-[#087A3E] transition active:scale-[0.99]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10.5px] font-mono font-bold text-[#064D2B] bg-[#EDF5EF] px-2 py-0.5 rounded-md">
                              {po.poNumber || po.orderNumber}
                            </span>
                            {po.poDate && (
                              <span className="text-[10px] text-[#6B8275]">
                                {new Date(po.poDate).toLocaleDateString('en-IN')}
                              </span>
                            )}
                          </div>
                          <h3 className="font-editorial text-[16px] font-bold text-[#12472D] truncate mt-1">
                            {po.supplierName || po.orderPersonName || 'Order Party'}
                          </h3>
                          <div className="flex items-center gap-1.5 text-[10.5px] text-[#6B8275] mt-0.5 truncate">
                            <MapPin size={11} className="shrink-0" />
                            <span className="truncate">{hub || po.deliveryAddress || 'Regional Hub'}</span>
                            {firstItem?.fruitName && <span>· {firstItem.fruitName}</span>}
                          </div>
                        </div>
                        <StatusBadge status={po.status} />
                      </div>

                      <div className="grid grid-cols-3 gap-2 bg-[#F7FBF8] rounded-xl p-2.5 text-[11px] tabular-nums border border-[#EDF5EF]">
                        <div>
                          <span className="block text-[9.5px] text-[#6B8275]">Order Value</span>
                          <strong className="text-[#12472D]">₹{fmtNum(total)}</strong>
                        </div>
                        <div>
                          <span className="block text-[9.5px] text-[#6B8275]">Cleared / Adv</span>
                          <strong className="text-[#087A3E]">₹{fmtNum(cleared)}</strong>
                        </div>
                        <div className="text-right">
                          <span className="block text-[9.5px] text-[#6B8275]">Pending Due</span>
                          <strong className={due > 0 ? 'text-rose-700' : 'text-[#087A3E]'}>₹{fmtNum(due)}</strong>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-0.5 text-[10.5px] gap-2">
                        <span className="text-[#6B8275]">By {po.createdByName || 'Team'}</span>
                        {role === 'VENDOR' &&
                        po.dispatchVehicleNumber &&
                        po.dispatchVehicleNumber !== '-' &&
                        po.dispatchStatus !== 'DELIVERED_AT_HUB' &&
                        po.status !== 'CLOSED' &&
                        po.status !== 'CANCELLED' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowClassicDash(false);
                              setShowFullVendorPortal(true);
                              onNavigate('Ready for Dispatch', { orderNumber: po.poNumber, openDispatch: true });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-['Manrope'] font-extrabold text-[10.5px] inline-flex items-center gap-1 cursor-pointer active:scale-95 transition"
                          >
                            <Truck size={11} />
                            <span>{po.vehiclePhotoUrl ? 'Edit Load' : 'Enter Load & Boxes'}</span>
                          </button>
                        ) : (
                          <span className="font-bold text-[#064D2B]">Inspect · Manual Adv · PDF →</span>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {role === 'VENDOR' || role === 'BUYER' ? (
                <div className="grid grid-cols-1 gap-2.5">
                  {roleModules.map((m) => {
                    const Icon = m.icon;
                    return (
                      <button
                        key={m.page}
                        type="button"
                        onClick={() => onNavigate(m.page)}
                        className="safal-glass-card rounded-2xl p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:border-[#064D2B]"
                      >
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${m.tone}`}>
                            <Icon size={18} />
                          </div>
                          <div>
                            <div className="font-editorial text-[15px] font-bold text-[#12472D]">{m.label}</div>
                            <div className="text-[11px] text-[#6B8275]">{m.sub}</div>
                          </div>
                        </div>
                        <span className="text-xs font-bold text-[#087A3E]">Open →</span>
                      </button>
                    );
                  })}
                </div>
              ) : filteredLoads.length === 0 ? (
                <div className="safal-glass-card rounded-2xl p-5 text-center space-y-3">
                  <img src="/app-apples.jpg" alt="SAFAL Produce" className="w-full h-32 object-cover rounded-xl" />
                  <p className="text-xs text-[#6B8275]">
                    No active inward lots loaded right now. Open <strong>Cut Daily Sale</strong> or <strong>All Workflows</strong> to access every module.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('Inventory: Stock Outward')}
                    className="px-4 py-2.5 rounded-xl bg-[#064D2B] text-white text-xs font-bold cursor-pointer"
                  >
                    Open Daily Sales / Stock Outward
                  </button>
                </div>
              ) : (
                filteredLoads.slice(0, 8).map((lot: any, idx: number) => {
                  const media = pickFruitImage(lot.fruitName);
                  const rem = Number(lot.remainingBoxes ?? lot.availableBoxes ?? lot.boxes ?? 0);
                  const tot = Number(lot.boxes || lot.acceptedBoxes || rem || 0);
                  const sold = Math.max(0, tot - rem);
                  const isCompleted = rem <= 0;
                  return (
                    <article
                      key={lot.id || idx}
                      onClick={() => onNavigate(role === 'ADMIN' ? 'Inventory: Stock Inward' : 'Inventory: Stock Outward')}
                      className="safal-glass-card rounded-2xl p-3 space-y-2.5 cursor-pointer hover:border-[#087A3E]"
                    >
                      <div className="relative h-36 rounded-2xl overflow-hidden bg-[#F7FBF8] border border-[#EDF5EF]">
                        <img
                          src={media.src}
                          alt={lot.fruitName}
                          className={`w-full h-full ${media.fit === 'contain' ? 'object-contain p-3' : 'object-cover'}`}
                        />
                        <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-white/95 shadow-xs flex items-center gap-1 text-[11px] font-['Manrope'] font-bold text-[#12472D] tabular-nums">
                          <Star size={11} className="text-amber-500 fill-amber-500" />
                          <span>{isCompleted ? 'Completed' : `${fmtNum(rem)} / ${fmtNum(tot)} Left`}</span>
                        </div>
                        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-white/95 text-[10px] font-bold text-[#064D2B]">
                          {lot.variety || 'Standard'}
                        </span>
                      </div>
                      <div className="px-0.5 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-editorial text-[16px] font-bold text-[#12472D]">
                            {lot.fruitName || 'Fruit Lot'}
                          </h3>
                          <span className="text-xs font-['Manrope'] font-extrabold text-[#087A3E] tabular-nums">
                            {sold > 0 ? `${fmtNum(sold)} Sold` : 'Open'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-[#6B8275]">
                          <MapPin size={12} />
                          <span className="truncate">{lot.warehouseName || 'Regional Hub'}</span>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )}
        </main>
      ) : (role === 'VENDOR' && showClassicDash && !showFullDesktopAnalytics) ||
        (role === 'VENDOR' &&
          ['Vendor Analytics', 'Supply Consignments', 'Ready for Dispatch', 'Weighbridge & QC Slips', 'Profile'].includes(activePage) &&
          !showFullVendorPortal) ? (
        /* Dedicated White Business Glass Vendor Partner Portal & Analytics */
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6">
          <MobileVendorPortalWorkspace
            initialPage={showClassicDash ? 'Vendor Analytics' : activePage}
            onNotify={onNotify}
            onOpenCreatePO={onOpenCreatePO}
            onOpenFullPortal={() => {
              setShowClassicDash(false);
              setShowFullVendorPortal(true);
            }}
            onOpenLoadDispatch={(po) => {
              setShowClassicDash(false);
              setShowFullVendorPortal(true);
              onNavigate('Ready for Dispatch', { orderNumber: po.poNumber, openDispatch: true });
            }}
          />
        </main>
      ) : showClassicDash && !showFullDesktopAnalytics ? (
        /* Executive White Glass Analytics Overview & Charts Workspace */
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6">
          <MobileAnalyticsWorkspace
            onNavigate={(page) => {
              setShowClassicDash(false);
              onNavigate(page);
            }}
            onNotify={onNotify}
            onOpenClassicCharts={() => setShowFullDesktopAnalytics(true)}
          />
        </main>
      ) : (showClassicDash && showFullDesktopAnalytics) || (role === 'VENDOR' && showFullVendorPortal) ? (
        /* Full Desk Executive Analytics First Across All Dashboards + Optional Compact Toggle */
        <main ref={stageRef} className="mobile-app-stage flex-1 w-full px-3 pt-3 pb-6 space-y-2.5">
          <div className="safal-glass-card rounded-2xl px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-['Manrope'] font-extrabold text-[#064D2B]">
              Full Desk Analytics Overview
            </span>
            <button
              type="button"
              onClick={() => {
                if (role === 'VENDOR') {
                  setShowFullVendorPortal(false);
                } else {
                  setShowFullDesktopAnalytics(false);
                }
              }}
              className="px-2.5 py-1 rounded-xl bg-[#EDF5EF] text-[#064D2B] text-[10.5px] font-bold border border-[#CBE0D1] cursor-pointer"
            >
              Compact View
            </button>
          </div>
          {children}
        </main>
      ) : activePage === 'Purchase Order (PO)' || activePage === 'Customer Due (CD)' ? (
        /* Dedicated Premium Vertical PO & CD Fintech App Workspace */
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6">
          <MobilePOWorkspace
            mode={role === 'EMPLOYEE' || activePage === 'Customer Due (CD)' ? 'CD' : 'PO'}
            onNotify={onNotify}
            onOpenCreate={onOpenCreatePO}
          />
        </main>
      ) : activePage === 'Vendors (KYC)' && !showFullVendorsDesk ? (
        /* Compact Fintech Vendor Consignments & KYC App Workspace */
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6">
          <MobileVendorsWorkspace
            onNotify={onNotify}
            onOpenFullDesk={() => setShowFullVendorsDesk(true)}
          />
        </main>
      ) : activePage === 'Attendance' && !showFullHRDesk ? (
        /* Animated Executive Biometric Attendance & Roster App Workspace */
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6">
          <MobileAttendanceWorkspace
            onNotify={onNotify}
            onOpenFullHRDesk={() => setShowFullHRDesk(true)}
          />
        </main>
      ) : activePage === 'Live Truck Tracking' && !showFullTrackingDesk ? (
        /* Real-App White Glass Fleet & Mapbox Tracking Workspace (Zero White Gap) */
        <main className="flex-1 w-full px-3.5 pt-3.5 pb-6">
          <MobileLiveTrackingWorkspace
            onNotify={onNotify}
            onOpenFullDesk={() => setShowFullTrackingDesk(true)}
          />
        </main>
      ) : (
        /* Embedded Real SAFAL ERP Module View — Vertical Card Stacking (Zero Sideways Overflow) */
        <main ref={stageRef} className="mobile-app-stage flex-1 w-full px-3 pt-3 pb-6">
          {children}
        </main>
      )}

      {/* Floating Frosted White Glass Bottom Dock */}
      <nav
        className="fixed bottom-2.5 left-1/2 -translate-x-1/2 w-[calc(100%-20px)] max-w-[460px] z-40 safal-glass-chrome rounded-[24px] border border-white/95 ring-1 ring-[#064D2B]/[0.06] px-2 py-1.5 flex items-center justify-around shadow-[0_14px_38px_rgba(6,77,43,0.12)]"
        style={{ paddingBottom: 'max(6px, env(safe-area-inset-bottom, 0px))' }}
      >
        {appBottomTabs.map((t) => {
          const Icon = t.icon;
          const isFiveTabs = appBottomTabs.length >= 5;
          return (
            <button
              key={t.label}
              type="button"
              onClick={t.onClick}
              className={`flex flex-col items-center justify-center flex-1 min-w-0 py-1 bg-transparent border-0 cursor-pointer transition ${
                t.active ? 'text-[#064D2B]' : 'text-[#8CA194]'
              }`}
            >
              <span className={`${isFiveTabs ? 'px-2.5 py-1' : 'px-3 py-1'} rounded-full ${t.active ? 'bg-[#EDF5EF] text-[#064D2B]' : ''}`}>
                <Icon size={isFiveTabs ? 17 : 18} strokeWidth={t.active ? 2.4 : 1.9} />
              </span>
              <span className={`${isFiveTabs ? 'text-[9.5px]' : 'text-[10px]'} font-['Manrope'] mt-0.5 whitespace-nowrap ${t.active ? 'font-bold' : 'font-medium'}`}>
                {t.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Profile / Web Switch / Sign-Out Bottom Sheet */}
      {showProfileSheet && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1F14]/45 backdrop-blur-[1px] flex items-end justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowProfileSheet(false);
          }}
        >
          <div className="w-full max-w-[460px] safal-glass-chrome border-t border-white/95 rounded-t-[28px] px-5 pt-3 pb-7 shadow-2xl space-y-3">
            <div className="w-10 h-1 bg-[#DCE8DF] rounded-full mx-auto" />
            <div className="flex items-center gap-3 pb-2 border-b border-[#EEF4F0]">
              <div className="w-11 h-11 rounded-full bg-[#064D2B] text-white font-bold flex items-center justify-center">
                {initials}
              </div>
              <div>
                <div className="font-editorial text-base font-bold text-[#12472D]">{user?.name}</div>
                <div className="text-xs text-[#6B8275]">{user?.email} · {role}</div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowProfileSheet(false);
                setShowClassicDash((prev) => !prev);
                onNavigate('Dashboard');
              }}
              className="w-full py-3 px-4 rounded-2xl bg-[#F4FAF6] border border-[#DCE8DF] text-[#12472D] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>{showClassicDash ? 'Back to Mobile App Home Feed' : 'Open Full Analytics & Charts View'}</span>
              <BarChart3 size={16} />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowProfileSheet(false);
                onSwitchToWeb();
              }}
              className="w-full py-3 px-4 rounded-2xl bg-[#F4FAF6] border border-[#DCE8DF] text-[#12472D] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>Switch to Classic Website View</span>
              <Monitor size={16} />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowProfileSheet(false);
                logout();
              }}
              className="w-full py-3 px-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>Sign Out</span>
              <LogOut size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Real PO / CD Detail Modal directly accessible from vertical mobile order cards */}
      {selectedOrderModal && (
        <PODetailModal
          order={selectedOrderModal}
          onClose={() => setSelectedOrderModal(null)}
          onRefresh={() => {
            loadLiveAppData();
            onNotify('Order updated');
          }}
          onNotify={onNotify}
          onOpenDuePayment={(po) => {
            setSelectedOrderModal(null);
            setDuePaymentOrder(po);
          }}
          onOpenVendorDispatch={(po) => {
            setSelectedOrderModal(null);
            setShowClassicDash(false);
            setShowFullVendorPortal(true);
            onNavigate('Ready for Dispatch', { orderNumber: po.poNumber, openDispatch: true });
          }}
        />
      )}

      {duePaymentOrder && (
        <SubmitDuePaymentModal
          order={duePaymentOrder}
          onClose={() => setDuePaymentOrder(null)}
          onSuccess={(msg) => {
            setDuePaymentOrder(null);
            loadLiveAppData();
            onNotify(msg || 'Payment recorded');
          }}
        />
      )}

      {/* Branded Notifications & Broadcast Notices Bottom-Sheet */}
      {showNotificationsSheet && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1F14]/55 backdrop-blur-xs flex items-end justify-center p-2.5"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowNotificationsSheet(false);
          }}
        >
          <div className="w-full max-w-[462px] safal-glass-chrome border border-white/95 rounded-[26px] shadow-2xl max-h-[86vh] flex flex-col overflow-hidden">
            {/* Sheet Header */}
            <div className="p-4 border-b border-[#E4EFE7] bg-white/95 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#EDF5EF] border border-[#CFE2D5] p-1.5 flex items-center justify-center shrink-0">
                  <img src="/safal-globe-logo.png" alt="SAFAL" className="w-full h-full object-contain" />
                </div>
                <div className="min-w-0">
                  <div className="font-editorial text-[16px] font-bold text-[#12472D] leading-tight flex items-center gap-1.5">
                    <span>SAFAL Alerts</span>
                    {unreadCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#de3e3f] text-white font-['Manrope'] text-[10px] font-extrabold">
                        {unreadCount} new
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] font-['Manrope'] font-semibold text-[#6B8275] truncate">
                    Live ERP, 150m Hub &amp; Notice Feed
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="px-2.5 py-1.5 rounded-xl bg-[#EDF5EF] hover:bg-[#DCEEE2] text-[#064D2B] text-[10.5px] font-['Manrope'] font-bold border border-[#CFE2D5] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck size={12} /> Read All
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowNotificationsSheet(false)}
                  className="w-8 h-8 rounded-full bg-[#F4FAF6] text-[#12472D] flex items-center justify-center border-0 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Mobile Push Enable + Admin Broadcast Notice Bar */}
            <div className="px-4 py-2.5 bg-[#F4FAF6] border-b border-[#E4EFE7] flex items-center justify-between gap-2 flex-wrap shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const res = await requestMobileNotificationPermission();
                  setPushStatus(res);
                  if (res === 'granted') {
                    await showNativeMobileNotification({
                      title: 'Test SAFAL Phone Notification',
                      body: 'Branded SAFAL alerts with logo & sound are active on your device!',
                      tag: `safal-test-${Date.now()}`,
                      url: '/app',
                    });
                    onNotify('Branded phone alert sent!');
                  } else {
                    onNotify('Please allow Notifications in your browser/app settings.');
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-['Manrope'] font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                  pushStatus === 'granted'
                    ? 'bg-emerald-50 text-[#064D2B] border-emerald-200'
                    : 'bg-amber-50 text-amber-900 border-amber-300'
                }`}
              >
                <Smartphone size={13} />
                <span>{pushStatus === 'granted' ? 'Phone Alerts Active · Test' : 'Enable Phone Alerts'}</span>
              </button>

              {(role === 'ADMIN' || role === 'ACCOUNTANT') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowNotificationsSheet(false);
                    setShowSendNoticeModal(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-['Manrope'] font-extrabold inline-flex items-center gap-1.5 shadow-2xs border-0 cursor-pointer"
                >
                  <Megaphone size={12} /> Send Notice
                </button>
              )}
            </div>

            {/* Scrollable Notification Items */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-[#F7FBF8]">
              {notifications.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#EDF5EF] text-[#087A3E] flex items-center justify-center mx-auto">
                    <Bell size={20} />
                  </div>
                  <div className="font-editorial text-sm font-bold text-[#12472D]">All Caught Up</div>
                  <p className="text-xs text-[#6B8275] m-0">No notifications on your account yet.</p>
                </div>
              ) : (
                notifications.map((n: any) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleNotificationTap(n)}
                    className={`w-full text-left rounded-2xl p-3 border transition cursor-pointer flex items-start gap-2.5 ${
                      !n.isRead
                        ? 'bg-white border-[#087A3E]/40 shadow-[0_6px_16px_rgba(6,77,43,0.08)]'
                        : 'bg-white/75 border-[#E4EFE7] opacity-85'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-xl bg-[#EDF5EF] border border-[#CFE2D5] p-1 shrink-0 mt-0.5 flex items-center justify-center relative">
                      <img src="/safal-globe-logo.png" alt="SAFAL" className="w-full h-full object-contain" />
                      {!n.isRead && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#de3e3f] border border-white" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-editorial text-[13.5px] font-bold text-[#12472D] leading-snug">
                          {n.title || 'SAFAL Notification'}
                        </div>
                        <span className="text-[9.5px] font-mono font-semibold text-[#6B8275] shrink-0">
                          {n.createdAt
                            ? new Date(n.createdAt).toLocaleTimeString('en-IN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                      </div>
                      <p className="text-[11.5px] font-['Manrope'] text-[#325140] leading-relaxed m-0">
                        {n.message}
                      </p>
                      <div className="flex items-center justify-between pt-0.5 text-[10px] font-['Manrope'] font-bold text-[#087A3E]">
                        <span>
                          {n.createdAt
                            ? new Date(n.createdAt).toLocaleDateString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                              })
                            : ''}
                        </span>
                        <span>Open →</span>
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showSendNoticeModal && (
        <SendNoticeModal
          onClose={() => setShowSendNoticeModal(false)}
          onSuccess={() => {
            setShowSendNoticeModal(false);
            loadNotifications();
            onNotify('Notice dispatched with mobile alerts!');
          }}
        />
      )}

      {/* Global Search Sheet when opened from any sub-page */}
      {showGlobalSearchSheet && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1F14]/50 backdrop-blur-xs flex items-start justify-center p-3 pt-12"
          onClick={() => setShowGlobalSearchSheet(false)}
        >
          <div
            className="w-full max-w-[460px] rounded-[26px] bg-white/96 border border-white p-4 shadow-2xl space-y-3 max-h-[82vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <div className="flex-1 h-10 px-3.5 rounded-2xl bg-[#F4FAF6] border border-[#CFE2D5] flex items-center gap-2">
                <Search size={15} className="text-[#087A3E]" />
                <input
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search all SAFAL features, POs, fruits..."
                  className="flex-1 bg-transparent border-0 outline-none text-xs font-semibold text-[#12472D]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="p-0.5 text-[#6B8275] cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowGlobalSearchSheet(false)}
                className="px-3 py-2 rounded-xl bg-gray-100 text-gray-700 text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>

            {!search.trim() && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#087A3E]">
                  Dashboard Suggestions
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {roleSuggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => executeSearchFeature(s)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#EDF5EF] border border-[#CFE2D5] text-[11px] font-bold text-[#064D2B] cursor-pointer"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[10px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#6B8275]">
                All Matching Features ({matchedFeatures.length})
              </div>
              {matchedFeatures.map((feat) => (
                <button
                  key={feat.id}
                  type="button"
                  onClick={() => executeSearchFeature(feat)}
                  className="w-full text-left px-3 py-2.5 rounded-xl bg-[#F8FBF9] hover:bg-[#E7F4EB] border border-[#E0ECE3] flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#12472D] truncate">{feat.label}</div>
                    <div className="text-[10px] text-[#5A7566] truncate">
                      {feat.group} · {feat.sub}
                    </div>
                  </div>
                  <ArrowRight size={13} className="text-[#087A3E] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
