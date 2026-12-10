import React from 'react';
import {
  Home,
  ShoppingCart,
  Package,
  CreditCard,
  FileText,
  ReceiptIndianRupee,
  ClipboardCheck,
  WalletCards,
  Users,
  Truck,
  BarChart3,
  BriefcaseBusiness,
  Clock,
  Clock3,
  Settings,
  Leaf,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  LucideIcon,
  ShieldCheck,
  Scale,
  User,
  MapPin,
  TrendingUp,
  Route,
  ShoppingBag,
  Apple,
  ChevronDown,
  ChevronRight,
  Warehouse,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Role } from '../types';

interface SidebarProps {
  activePage: string;
  onNavigate: (page: string) => void;
  isOpen: boolean;
  close: () => void;
  isCollapsed?: boolean;
  toggleCollapse?: () => void;
}

interface NavEntry {
  label: string;
  icon: LucideIcon;
  roles: Role[];
  adminOnly?: boolean;
}

const BUYER_ADMIN_SUBSECTIONS: Array<{ label: string; page: string }> = [
  { label: 'All Buyers', page: 'Buyer Mgmt: All Buyers' },
  { label: 'Area Management', page: 'Buyer Mgmt: Area Management' },
  { label: 'Transfer History', page: 'Buyer Mgmt: Transfer History' },
  { label: 'Add Buyer', page: 'Buyer Mgmt: Add Buyer' },
  { label: 'Buyer Accounts', page: 'Buyer Mgmt: Buyer Accounts' },
  { label: 'Buyer Transactions', page: 'Buyer Mgmt: Buyer Transactions' },
  { label: 'Buyer Bills & Invoices', page: 'Buyer Mgmt: Buyer Bills & Invoices' },
  { label: 'Buyer Payments', page: 'Buyer Mgmt: Buyer Payments' },
  { label: 'Outstanding Dues', page: 'Buyer Mgmt: Outstanding Dues' },
  { label: 'Buyer Business Reports', page: 'Buyer Mgmt: Buyer Business Reports' },
  { label: 'Buyer Analytics', page: 'Buyer Mgmt: Buyer Analytics' },
];

const SALES_ADMIN_SUBSECTIONS: Array<{ label: string; page: string }> = [
  { label: 'Sales Team Overview', page: 'Sales Mgmt: Sales Team Overview' },
  { label: 'All Sales Employees', page: 'Sales Mgmt: All Sales Employees' },
  { label: 'Buyer Assignments', page: 'Sales Mgmt: Buyer Assignments' },
  { label: 'Buyer Acquisition', page: 'Sales Mgmt: Buyer Acquisition' },
  { label: 'Order Requests', page: 'Sales Mgmt: Order Requests' },
  { label: 'Follow-up Monitoring', page: 'Sales Mgmt: Follow-up Monitoring' },
  { label: 'Sales Performance', page: 'Sales Mgmt: Sales Performance' },
  { label: 'Sales Reports', page: 'Sales Mgmt: Sales Reports' },
  { label: 'Team Leaderboard', page: 'Sales Mgmt: Team Leaderboard' },
];

const INVENTORY_SUBSECTIONS: Array<{ label: string; page: string; adminOnly?: boolean; strictAdminOnly?: boolean }> = [
  { label: 'Inventory Overview', page: 'Inventory: Inventory Overview' },
  { label: 'Stock Inward', page: 'Inventory: Stock Inward', strictAdminOnly: true },
  { label: 'Sales / Stock Outward', page: 'Inventory: Stock Outward' },
  { label: 'Stock Availability', page: 'Inventory: Stock Availability' },
  { label: 'Stock Verification', page: 'Inventory: Stock Verification' },
  { label: 'Quality Control', page: 'Inventory: Quality Control' },
  { label: 'Stock Transfer', page: 'Inventory: Stock Transfer' },
  { label: 'Damage & Wastage', page: 'Inventory: Damage & Wastage' },
  { label: 'My Stock History', page: 'Inventory: My Stock History' },
  { label: 'Admin Supervision', page: 'Inventory: Admin Supervision', adminOnly: true },
];

const navItems: NavEntry[] = [
  { label: 'Dashboard', icon: Home, roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE', 'VENDOR', 'BUYER'] },
  { label: 'Sales: My Buyers & Leads', icon: Users, roles: ['SALES_EMPLOYEE'] },
  { label: 'Sales: Buyer CRM & Follow-ups', icon: BriefcaseBusiness, roles: ['SALES_EMPLOYEE'] },
  { label: 'Sales: Order Requests', icon: ShoppingCart, roles: ['SALES_EMPLOYEE'] },
  { label: 'Sales: My Performance', icon: TrendingUp, roles: ['SALES_EMPLOYEE'] },
  { label: 'Sales: Dashboard', icon: BriefcaseBusiness, roles: ['EMPLOYEE'] },
  { label: 'My Purchase History', icon: ShoppingBag, roles: ['BUYER'] },
  { label: 'Fruit-Wise Breakdown', icon: Apple, roles: ['BUYER'] },
  { label: 'My Bills & Invoices', icon: FileText, roles: ['BUYER'] },
  { label: 'Payment History', icon: CreditCard, roles: ['BUYER'] },
  { label: 'Outstanding Dues', icon: WalletCards, roles: ['BUYER'] },
  { label: 'My Profile', icon: User, roles: ['BUYER'] },
  { label: 'Purchase Order (PO)', icon: ShoppingCart, roles: ['ADMIN', 'ACCOUNTANT', 'VENDOR'] },
  { label: 'Supply Consignments', icon: Package, roles: ['VENDOR'] },
  { label: 'Ready for Dispatch', icon: Truck, roles: ['VENDOR'] },
  { label: 'Live Truck Tracking', icon: Route, roles: ['VENDOR'] },
  { label: 'Weighbridge & QC Slips', icon: Scale, roles: ['VENDOR'] },
  { label: 'Profile', icon: User, roles: ['VENDOR'] },
  { label: 'Customer Due (CD)', icon: CreditCard, roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'] },
  { label: 'Field Work', icon: MapPin, roles: ['EMPLOYEE'] },
  { label: 'Buyer Business Tracking', icon: TrendingUp, roles: ['EMPLOYEE'] },
  { label: 'Vendors (KYC)', icon: ShieldCheck, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Live Truck Tracking', icon: Route, roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'] },
  { label: 'Field Work Management', icon: MapPin, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Field Sales & Buyer Business', icon: TrendingUp, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Attendance', icon: Clock, roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Invoices', icon: FileText, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Employee Expenses', icon: ReceiptIndianRupee, roles: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
  { label: 'Bill Clearance', icon: ClipboardCheck, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Wages & Salary', icon: WalletCards, roles: ['ADMIN'], adminOnly: true },
  { label: 'Employees', icon: Users, roles: ['ADMIN'], adminOnly: true },
  { label: 'Suppliers', icon: Truck, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Reports', icon: BarChart3, roles: ['ADMIN', 'ACCOUNTANT'] },
  { label: 'Activity Logs', icon: Clock3, roles: ['ADMIN'], adminOnly: true },
  { label: 'Settings', icon: Settings, roles: ['ADMIN'], adminOnly: true },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onNavigate,
  isOpen,
  close,
  isCollapsed = false,
  toggleCollapse,
}) => {
  const { user, logout } = useAuth();
  const currentRole = user?.role || 'EMPLOYEE';
  const [buyerMenuOpen, setBuyerMenuOpen] = React.useState(
    () => activePage.startsWith('Buyer Mgmt:')
  );
  const [salesMenuOpen, setSalesMenuOpen] = React.useState(
    () => activePage.startsWith('Sales Mgmt:')
  );
  const [inventoryMenuOpen, setInventoryMenuOpen] = React.useState(
    () => activePage.startsWith('Inventory:')
  );

  // In mobile overlay drawer mode (isOpen = true), sidebar must NEVER be collapsed.
  // Full text labels and names must always show next to the icons!
  const isEffectivelyCollapsed = isCollapsed && !isOpen;

  const visibleNav = navItems.filter((item) => item.roles.includes(currentRole));

  return (
    <aside
      className={`sidebar ${isOpen ? 'sidebar-open' : ''} ${isEffectivelyCollapsed ? 'sidebar-collapsed' : ''}`}
      aria-label="Sidebar Navigation"
    >
      {/* Mobile drawer header */}
      <div className="sidebar-mobile-header flex items-center justify-between pb-3 mb-2.5 border-b border-white/15">
        <div className="flex items-center gap-2.5">
          <img
            src="/safal-globe-logo.png"
            alt="SAFAL Logo"
            className="w-11 h-11 object-contain rounded-xl bg-white/10 p-1 shadow-sm"
          />
          <div>
            <h3 className="font-extrabold text-sm text-white tracking-tight leading-none font-['Manrope']">
              SAFAL
            </h3>
            <span className="text-[10px] font-bold text-emerald-300 uppercase tracking-wider block mt-0.5">
              Workspace Menu
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="Close menu"
          className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 active:scale-90 text-white flex items-center justify-center transition-transform cursor-pointer"
        >
          <X size={20} />
        </button>
      </div>

      {/* Access Scope Banner & Desktop Collapse Toggle */}
      {!isEffectivelyCollapsed ? (
        <div className="flex items-center justify-between px-3 py-2 mb-2 bg-white/5 rounded-xl border border-white/10 flex-shrink-0">
          <div className="min-w-0 pr-1">
            <span className="text-[10px] uppercase font-bold text-emerald-300 tracking-wider block">Access Scope</span>
            <p className="text-xs font-semibold text-white truncate">
              {currentRole === 'ADMIN'
                ? 'Full Administrator'
                : currentRole === 'ACCOUNTANT'
                ? 'Accountant Console'
                : currentRole === 'VENDOR'
                ? 'Authorized Vendor'
                : currentRole === 'BUYER'
                ? 'Authorized Buyer'
                : currentRole === 'SALES_EMPLOYEE'
                ? 'Sales Employee'
                : 'Employee Operations'}
            </p>
          </div>
          {toggleCollapse && (
            <button
              onClick={toggleCollapse}
              className="hidden lg:flex items-center justify-center w-7 h-7 rounded-lg text-emerald-200/80 hover:text-white hover:bg-white/10 transition-colors flex-shrink-0"
              title="Collapse sidebar to icon bar"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose size={16} />
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-2 mb-2 bg-white/5 rounded-xl border border-white/10 flex-shrink-0">
          {toggleCollapse && (
            <button
              onClick={toggleCollapse}
              className="hidden lg:flex items-center justify-center w-8 h-8 rounded-lg text-emerald-200 hover:text-white hover:bg-white/10 transition-colors"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen size={18} />
            </button>
          )}
          <span className="text-[9px] font-black text-emerald-300 uppercase tracking-tighter mt-1">
            {currentRole === 'ADMIN' ? 'ADM' : currentRole === 'ACCOUNTANT' ? 'ACC' : currentRole === 'VENDOR' ? 'VND' : currentRole === 'BUYER' ? 'BUY' : currentRole === 'SALES_EMPLOYEE' ? 'SLS' : 'EMP'}
          </span>
        </div>
      )}

      {/* Scrollable Navigation Container */}
      <nav className="sidebar-nav">
        {visibleNav.map(({ label, icon: Icon, adminOnly }) => {
          const isActive = activePage === label;
          return (
            <button
              key={label}
              type="button"
              className={`nav-item ${isActive ? 'active' : ''} ${isEffectivelyCollapsed ? 'collapsed-item' : ''}`}
              onClick={() => onNavigate(label)}
              title={label}
            >
              <Icon size={19} className="flex-shrink-0" />
              {!isEffectivelyCollapsed && <span className="truncate flex-1 font-semibold">{label}</span>}
              {!isEffectivelyCollapsed && adminOnly && <span className="admin-dot flex-shrink-0">A</span>}
            </button>
          );
        })}

        {/* Admin & Accountant Module: BUYER MANAGEMENT with 9 Subsections */}
        {(currentRole === 'ADMIN' || currentRole === 'ACCOUNTANT') && (
          <div className="mt-1">
            <button
              type="button"
              className={`nav-item ${activePage.startsWith('Buyer Mgmt:') ? 'active' : ''} ${isEffectivelyCollapsed ? 'collapsed-item' : ''}`}
              onClick={() => {
                if (isEffectivelyCollapsed) {
                  onNavigate('Buyer Mgmt: All Buyers');
                } else {
                  setBuyerMenuOpen((prev) => !prev);
                  if (!activePage.startsWith('Buyer Mgmt:') && !buyerMenuOpen) {
                    onNavigate('Buyer Mgmt: All Buyers');
                  }
                }
              }}
              title="BUYER MANAGEMENT"
            >
              <ShoppingBag size={19} className="flex-shrink-0" />
              {!isEffectivelyCollapsed && (
                <>
                  <span className="truncate flex-1 font-bold tracking-wide text-[12px]">BUYER MANAGEMENT</span>
                  {buyerMenuOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </>
              )}
            </button>
            {!isEffectivelyCollapsed && buyerMenuOpen && (
              <div className="ml-4 pl-2.5 border-l border-white/15 space-y-0.5 my-1">
                {BUYER_ADMIN_SUBSECTIONS.map((sub) => {
                  const subActive = activePage === sub.page;
                  return (
                    <button
                      key={sub.page}
                      type="button"
                      onClick={() => onNavigate(sub.page)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] transition cursor-pointer ${
                        subActive
                          ? 'bg-white/20 text-white font-bold'
                          : 'text-emerald-100/80 hover:bg-white/10 hover:text-white font-medium'
                      }`}
                    >
                      {sub.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Admin & Accountant Module: SALES TEAM MANAGEMENT */}
        {(currentRole === 'ADMIN' || currentRole === 'ACCOUNTANT') && (
          <div className="mt-1">
            <button
              type="button"
              className={`nav-item ${activePage.startsWith('Sales Mgmt:') ? 'active' : ''} ${isEffectivelyCollapsed ? 'collapsed-item' : ''}`}
              onClick={() => {
                if (isEffectivelyCollapsed) {
                  onNavigate('Sales Mgmt: Sales Team Overview');
                } else {
                  setSalesMenuOpen((prev) => !prev);
                  if (!activePage.startsWith('Sales Mgmt:') && !salesMenuOpen) {
                    onNavigate('Sales Mgmt: Sales Team Overview');
                  }
                }
              }}
              title="SALES TEAM MANAGEMENT"
            >
              <BriefcaseBusiness size={19} className="flex-shrink-0" />
              {!isEffectivelyCollapsed && (
                <>
                  <span className="truncate flex-1 font-bold tracking-wide text-[12px]">SALES TEAM MANAGEMENT</span>
                  {salesMenuOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </>
              )}
            </button>
            {!isEffectivelyCollapsed && salesMenuOpen && (
              <div className="ml-4 pl-2.5 border-l border-white/15 space-y-0.5 my-1">
                {SALES_ADMIN_SUBSECTIONS.map((sub) => {
                  const subActive = activePage === sub.page;
                  return (
                    <button
                      key={sub.page}
                      type="button"
                      onClick={() => onNavigate(sub.page)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] transition cursor-pointer ${
                        subActive
                          ? 'bg-white/20 text-white font-bold'
                          : 'text-emerald-100/80 hover:bg-white/10 hover:text-white font-medium'
                      }`}
                    >
                      {sub.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Universal Inventory Management (All existing Employees + Admin Supervision) */}
        {(currentRole === 'ADMIN' ||
          currentRole === 'ACCOUNTANT' ||
          currentRole === 'EMPLOYEE' ||
          currentRole === 'SALES_EMPLOYEE') && (
          <div className="mt-1">
            <button
              type="button"
              className={`nav-item ${activePage.startsWith('Inventory:') ? 'active' : ''} ${isEffectivelyCollapsed ? 'collapsed-item' : ''}`}
              onClick={() => {
                if (isEffectivelyCollapsed) {
                  onNavigate(
                    currentRole === 'ADMIN' || currentRole === 'ACCOUNTANT'
                      ? 'Inventory: Admin Supervision'
                      : 'Inventory: Inventory Overview'
                  );
                } else {
                  setInventoryMenuOpen((prev) => !prev);
                  if (!activePage.startsWith('Inventory:') && !inventoryMenuOpen) {
                    onNavigate(
                      currentRole === 'ADMIN' || currentRole === 'ACCOUNTANT'
                        ? 'Inventory: Admin Supervision'
                        : 'Inventory: Inventory Overview'
                    );
                  }
                }
              }}
              title="Inventory Management"
            >
              <Warehouse size={19} className="flex-shrink-0" />
              {!isEffectivelyCollapsed && (
                <>
                  <span className="truncate flex-1 font-bold tracking-wide text-[12px]">INVENTORY MANAGEMENT</span>
                  {inventoryMenuOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </>
              )}
            </button>
            {!isEffectivelyCollapsed && inventoryMenuOpen && (
              <div className="ml-4 pl-2.5 border-l border-white/15 space-y-0.5 my-1">
                {INVENTORY_SUBSECTIONS.filter(
                  (sub) =>
                    (!sub.strictAdminOnly || currentRole === 'ADMIN') &&
                    (!sub.adminOnly || currentRole === 'ADMIN' || currentRole === 'ACCOUNTANT')
                ).map((sub) => {
                  const subActive = activePage === sub.page;
                  return (
                    <button
                      key={sub.page}
                      type="button"
                      onClick={() => onNavigate(sub.page)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] transition cursor-pointer ${
                        subActive
                          ? 'bg-white/20 text-white font-bold'
                          : 'text-emerald-100/80 hover:bg-white/10 hover:text-white font-medium'
                      }`}
                    >
                      {sub.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Persistent Footer with User info and Mobile Logout */}
      {!isEffectivelyCollapsed ? (
        <div className="sidebar-footer relative z-10 flex items-center gap-2.5">
          <div className="leaf-badge flex-shrink-0">
            <Leaf size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <strong className="truncate">{user?.name || 'SAFAL Workspace'}</strong>
            <span className="truncate block text-[11px] text-emerald-200/80">
              {user?.role === 'ADMIN'
                ? 'Full Administrator'
                : user?.role === 'ACCOUNTANT'
                ? 'Accountant'
                : user?.role === 'VENDOR'
                ? 'Vendor Partner'
                : user?.role === 'BUYER'
                ? 'Authorized Buyer'
                : user?.role === 'SALES_EMPLOYEE'
                ? 'Sales Employee'
                : 'Field Operations'}
            </span>
          </div>
          {/* Mobile Sign Out Button */}
          <button
            type="button"
            onClick={logout}
            className="lg:hidden flex items-center justify-center w-8 h-8 rounded-lg bg-red-500/20 hover:bg-red-500/30 active:scale-90 text-red-200 transition-transform cursor-pointer flex-shrink-0"
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut size={16} />
          </button>
        </div>
      ) : (
        <div
          className="sidebar-footer collapsed-footer relative z-10 flex justify-center py-2.5"
          title="SAFAL Workspace FY 2026"
        >
          <div className="leaf-badge">
            <Leaf size={16} />
          </div>
        </div>
      )}

      {/* Decorative Wave Accent at Bottom */}
      <div className="sidebar-wave-decoration pointer-events-none absolute bottom-0 left-0 right-0 overflow-hidden leading-none z-0">
        <svg
          viewBox="0 0 228 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-auto opacity-70 transform translate-y-2"
        >
          <path d="M0 50 C60 15, 150 90, 228 35 L228 100 L0 100 Z" fill="#187A44" />
          <path d="M0 70 C75 35, 140 95, 228 55 L228 100 L0 100 Z" fill="#2FB366" />
        </svg>
      </div>
    </aside>
  );
};

