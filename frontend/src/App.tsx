import React, { useState, useEffect } from 'react';
import { Menu, CheckCircle2, Home, ShoppingCart, Users, Truck, ReceiptIndianRupee, WalletCards } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { PurchaseOrdersPage } from './pages/PurchaseOrdersPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { ClearancePage } from './pages/ClearancePage';
import { WagesPage } from './pages/WagesPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { ReportsPage } from './pages/ReportsPage';
import { PerformancePage } from './pages/PerformancePage';
import { ActivityLogsPage } from './pages/ActivityLogsPage';
import { SettingsPage } from './pages/SettingsPage';
import { InvoicesPage } from './pages/InvoicesPage';
import { AttendancePage } from './pages/AttendancePage';
import { VendorDashboardPage } from './pages/VendorDashboardPage';
import { VendorsAdminPage } from './pages/VendorsAdminPage';
import { FieldWorkEmployeePage } from './pages/FieldWorkEmployeePage';
import { FieldWorkAdminPage } from './pages/FieldWorkAdminPage';
import { CreatePOModal } from './components/CreatePOModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ServerMaintenanceScreen } from './components/ServerMaintenanceScreen';
import { useLiveAppUpdate } from './hooks/useLiveAppUpdate';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { DriverMobileTrackingPage } from './pages/DriverMobileTrackingPage';
import { LiveTrackingPage } from './pages/LiveTrackingPage';
import { BuyerPortalPage } from './pages/BuyerPortalPage';
import { BuyerManagementAdminPage, BuyerAdminSection } from './pages/BuyerManagementAdminPage';
import { SalesEmployeePage } from './pages/SalesEmployeePage';
import { SalesTeamAdminPage, SalesAdminSection } from './pages/SalesTeamAdminPage';
import { InventoryManagementPage, InventorySection } from './pages/InventoryManagementPage';
import { MobileWelcomeLogin } from './components/mobile/MobileWelcomeLogin';
import { MobileAppShell } from './components/mobile/MobileAppShell';
import { SafalLaunchSplash } from './components/mobile/SafalLaunchSplash';
import { EmployeeDutyTrackerSync } from './components/EmployeeDutyTrackerSync';

// Direct safety redirect for /uploads/*: immediately rewrite to /api/uploads/* so Express returns the binary image file directly instead of rendering a blank SPA screen
if (typeof window !== 'undefined' && window.location.pathname.startsWith('/uploads/')) {
  window.location.replace('/api' + window.location.pathname + window.location.search);
}

function MainApp() {
  // Public Driver Tracking Link Route (/track/:token or ?trackToken=...)
  const currentPath = typeof window !== 'undefined' ? window.location.pathname : '';
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const driverTokenMatch = currentPath.match(/^\/track\/([a-zA-Z0-9_-]+)/);
  const driverToken = driverTokenMatch
    ? driverTokenMatch[1]
    : searchParams?.get('trackToken') || searchParams?.get('driverToken');

  if (driverToken) {
    return <DriverMobileTrackingPage token={driverToken} />;
  }

  const { user, token, isLoading, isMaintenance, maintenanceMessage, logout, checkMaintenance } = useAuth();
  const { hasNewVersion, isUpdating, countdown, applyUpdate } = useLiveAppUpdate();
  useRealtimeSync();

  const [uiMode, setUiMode] = useState<'app' | 'web'>(() => {
    if (typeof window === 'undefined') return 'web';
    const path = window.location.pathname;
    const qs = new URLSearchParams(window.location.search);
    if (path === '/app' || path.startsWith('/app/') || qs.get('app') === '1' || qs.get('mode') === 'app') {
      return 'app';
    }
    if (qs.get('web') === '1' || qs.get('mode') === 'web') {
      return 'web';
    }
    const saved = localStorage.getItem('safal_ui_mode');
    if (saved === 'app' || saved === 'web') return saved;
    const isNativeOrPhone =
      window.innerWidth < 768 ||
      Boolean((window as any).Capacitor) ||
      Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
    return isNativeOrPhone ? 'app' : 'web';
  });

  const [showLaunchSplash, setShowLaunchSplash] = useState<boolean>(() => uiMode === 'app');

  const switchToWeb = React.useCallback(() => {
    localStorage.setItem('safal_ui_mode', 'web');
    setUiMode('web');
    if (window.location.pathname === '/app') {
      try {
        window.history.replaceState({}, '', '/');
      } catch {}
    }
  }, []);

  const switchToApp = React.useCallback(() => {
    localStorage.setItem('safal_ui_mode', 'app');
    setShowLaunchSplash(true);
    setUiMode('app');
  }, []);

  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('safal-mobile-app-active', uiMode === 'app');
    return () => {
      document.body.classList.remove('safal-mobile-app-active');
    };
  }, [uiMode]);

  const [activePage, setActivePage] = useState('Dashboard');
  const [pageHistory, setPageHistory] = useState<string[]>(['Dashboard']);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    const saved = localStorage.getItem('safal_sidebar_collapsed');
    if (saved !== null) return saved === 'true';
    return typeof window !== 'undefined' && window.innerWidth < 1100;
  });
  const [showCreatePO, setShowCreatePO] = useState(false);
  const [toast, setToast] = useState('');

  const toggleSidebarCollapsed = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('safal_sidebar_collapsed', String(next));
      return next;
    });
  };

  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = React.useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 3000);
  }, []);

  // Whenever the authenticated user logs in or switches, automatically land on 'Dashboard'
  const prevUserIdRef = React.useRef<string | null>(null);
  // Global search result navigation (emitted by the GlobalSearch bar in the Header)
  useEffect(() => {
    if (!user) return;
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (detail.page) {
        navigate(detail.page, detail.params || undefined);
      }
    };
    window.addEventListener('safal_global_search_navigate', handler);
    return () => window.removeEventListener('safal_global_search_navigate', handler);
  }, [user]);


  useEffect(() => {
    if (user && user.id !== prevUserIdRef.current) {
      prevUserIdRef.current = user.id;
      setActivePage('Dashboard');
      setPageHistory(['Dashboard']);
      try {
        window.history.replaceState({ page: 'Dashboard' }, '', window.location.pathname);
      } catch {}
    } else if (!user) {
      prevUserIdRef.current = null;
      setActivePage('Dashboard');
      setPageHistory(['Dashboard']);
    }
  }, [user]);

  // Role-based navigation safety: ensure Vendor & Buyer stay strictly within their portals
  useEffect(() => {
    if (user?.role === 'VENDOR') {
      const vendorAllowed = [
        'Dashboard',
        'Purchase Order (PO)',
        'Supply Consignments',
        'Ready for Dispatch',
        'Weighbridge & QC Slips',
        'Profile',
        'Vendor Profile',
      ];
      if (!vendorAllowed.includes(activePage)) {
        setActivePage('Dashboard');
        setPageHistory(['Dashboard']);
      }
    } else if (user?.role === 'BUYER') {
      const buyerAllowed = [
        'Dashboard',
        'My Purchase History',
        'Fruit-Wise Breakdown',
        'My Bills & Invoices',
        'Payment History',
        'Outstanding Dues',
        'My Profile',
      ];
      if (!buyerAllowed.includes(activePage)) {
        setActivePage('Dashboard');
        setPageHistory(['Dashboard']);
      }
    } else if (user?.role === 'SALES_EMPLOYEE') {
      const salesAllowed = [
        'Dashboard',
        'Sales: Dashboard',
        'Sales: My Buyers & Leads',
        'Sales: Buyer CRM & Follow-ups',
        'Sales: Order Requests',
        'Sales: My Performance',
        'Attendance',
        'Employee Expenses',
      ];
      if (!salesAllowed.includes(activePage) && !activePage.startsWith('Inventory:')) {
        setActivePage('Dashboard');
        setPageHistory(['Dashboard']);
      }
    }
  }, [user?.role, activePage]);

  const [navParams, setNavParams] = useState<{
    orderId?: string;
    orderNumber?: string;
    openProof?: boolean;
    section?: string;
    allotPO?: boolean;
    openDetail?: boolean;
    openDispatch?: boolean;
    expenseId?: string;
    claimNumber?: string;
  } | null>(null);

  const navigate = (
    page: string,
    params?: {
      orderId?: string;
      orderNumber?: string;
      openProof?: boolean;
      section?: string;
      allotPO?: boolean;
      openDetail?: boolean;
      openDispatch?: boolean;
      expenseId?: string;
      claimNumber?: string;
    }
  ) => {
    let clean = page.replace(/^\//, '');
    if (clean.startsWith('buyer/bills')) {
      clean = 'My Bills & Invoices';
    } else if (clean.startsWith('buyer/payments')) {
      clean = 'Payment History';
    } else if (clean.startsWith('buyer/purchases')) {
      clean = 'My Purchase History';
    } else if (clean.startsWith('buyer/dues')) {
      clean = 'Outstanding Dues';
    } else if (clean.startsWith('purchase-orders')) {
      clean = clean.includes('type=CD') ? 'Customer Due (CD)' : 'Purchase Order (PO)';
    } else if (clean.startsWith('orders')) {
      clean = clean.includes('type=CD') ? 'Customer Due (CD)' : 'Purchase Order (PO)';
    } else if (clean.startsWith('expenses')) {
      clean = 'Employee Expenses';
    } else if (clean.startsWith('clearance')) {
      clean = 'Bill Clearance';
    } else if (clean.startsWith('attendance')) {
      clean = 'Attendance';
    } else if (clean.startsWith('vendors')) {
      clean = 'Vendors (KYC)';
    } else if (clean.startsWith('tracking') || clean.startsWith('live-tracking')) {
      clean = 'Live Truck Tracking';
    } else if (clean.startsWith('field-work-mgmt') || clean.startsWith('field-management')) {
      clean = 'Field Work Management';
    } else if (clean.startsWith('sales-buyers') || clean.startsWith('sales-crm') || clean.startsWith('sales-orders')) {
      clean = clean.startsWith('sales-orders')
        ? 'Sales: Order Requests'
        : clean.startsWith('sales-crm')
        ? 'Sales: Buyer CRM & Follow-ups'
        : 'Sales: My Buyers & Leads';
    } else if (clean.startsWith('sales-team/acquisition')) {
      clean = 'Sales Mgmt: Buyer Acquisition';
    } else if (clean.startsWith('sales-team/orders')) {
      clean = 'Sales Mgmt: Order Requests';
    } else if (clean.startsWith('sales-team')) {
      clean = 'Sales Mgmt: Sales Team Overview';
    } else if (clean.startsWith('field-work') || clean.startsWith('field')) {
      clean = user?.role === 'EMPLOYEE' ? 'Field Work' : 'Field Work Management';
    }

    // If an employee attempts to navigate to 'Purchase Order (PO)', reroute to 'Customer Due (CD)'
    const targetPage =
      user?.role === 'EMPLOYEE' && clean === 'Purchase Order (PO)'
        ? 'Customer Due (CD)'
        : clean;
    setPageHistory((prev) => (prev[prev.length - 1] === targetPage ? prev : [...prev, targetPage]));
    try {
      window.history.pushState({ page: targetPage }, '', window.location.pathname);
    } catch {}
    setActivePage(targetPage);
    setNavParams(params || null);
    setIsSidebarOpen(false);
  };

  const goBack = () => {
    if (isSidebarOpen) {
      setIsSidebarOpen(false);
      return;
    }
    if (showCreatePO) {
      setShowCreatePO(false);
      return;
    }
    if (pageHistory.length > 1) {
      const updated = [...pageHistory];
      updated.pop();
      const prevPage = updated[updated.length - 1] || 'Dashboard';
      setPageHistory(updated);
      setActivePage(prevPage);
    } else if (activePage !== 'Dashboard') {
      setPageHistory(['Dashboard']);
      setActivePage('Dashboard');
    } else {
      // User is on Dashboard and pressed Back: ask confirmation to return to login screen
      if (window.confirm('Do you want to log out and return to the login screen?')) {
        logout();
      }
    }
  };

  // Browser physical / swipe Back button handler (popstate)
  useEffect(() => {
    try {
      if (!window.history.state || !window.history.state.page) {
        window.history.replaceState({ page: 'Dashboard' }, '', window.location.pathname);
      }
    } catch {}

    const handlePopState = () => {
      if (isSidebarOpen) {
        setIsSidebarOpen(false);
        try {
          window.history.pushState({ page: activePage }, '', window.location.pathname);
        } catch {}
        return;
      }
      if (showCreatePO) {
        setShowCreatePO(false);
        try {
          window.history.pushState({ page: activePage }, '', window.location.pathname);
        } catch {}
        return;
      }

      if (pageHistory.length > 1) {
        const updated = [...pageHistory];
        updated.pop();
        const prevPage = updated[updated.length - 1] || 'Dashboard';
        setPageHistory(updated);
        setActivePage(prevPage);
      } else if (activePage !== 'Dashboard') {
        setPageHistory(['Dashboard']);
        setActivePage('Dashboard');
      } else {
        if (window.confirm('Do you want to log out and return to the login screen?')) {
          logout();
        } else {
          try {
            window.history.pushState({ page: 'Dashboard' }, '', window.location.pathname);
          } catch {}
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isSidebarOpen, showCreatePO, pageHistory, activePage, logout]);

  if (isLoading) {
    return (
      <>
        {uiMode === 'app' && showLaunchSplash && (
          <SafalLaunchSplash onComplete={() => setShowLaunchSplash(false)} />
        )}
        <div className="min-h-screen bg-[#F4F8F4] flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#087A3E] mx-auto mb-3" />
            <p className="text-xs font-bold text-[#064D2B] tracking-wider uppercase">Loading SAFAL System...</p>
          </div>
        </div>
      </>
    );
  }

  if (!token || !user) {
    return (
      <>
        {uiMode === 'app' && showLaunchSplash && (
          <SafalLaunchSplash onComplete={() => setShowLaunchSplash(false)} />
        )}
        {hasNewVersion && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999999] bg-[#064D2B] text-white px-4 py-2 rounded-full shadow-2xl border-2 border-emerald-400 flex items-center gap-3 text-xs font-bold animate-bounce">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
            <span>
              {isUpdating
                ? 'Applying latest SAFAL updates...'
                : `New SAFAL Update Available! Syncing in ${countdown ?? 3}s...`}
            </span>
            <button
              onClick={applyUpdate}
              disabled={isUpdating}
              className="px-3 py-1 bg-amber-400 hover:bg-amber-300 text-gray-950 rounded-full font-black text-[11px] shadow-sm transition active:scale-95 cursor-pointer"
            >
              {isUpdating ? 'Updating...' : 'Update Now ↻'}
            </button>
          </div>
        )}
        {uiMode === 'app' ? <MobileWelcomeLogin onSwitchToWeb={switchToWeb} /> : <LoginPage />}
      </>
    );
  }

  // Intercept suspended or maintenance-mode vendor accounts
  const isSuspendedVendor =
    user?.role === 'VENDOR' &&
    (isMaintenance || user?.vendorProfile?.status === 'SUSPENDED' || user?.isActive === false);

  if (isSuspendedVendor) {
    return (
      <ServerMaintenanceScreen
        vendorName={user?.vendorProfile?.businessName || user?.name}
        vendorId={user?.vendorProfile?.vendorId}
        message={maintenanceMessage}
        onRetry={async () => {
          await checkMaintenance();
        }}
        onLogout={logout}
      />
    );
  }

  const renderedPageContent =
    user?.role === 'BUYER' ? (
      <BuyerPortalPage activePage={activePage} onNavigate={navigate} onNotify={notify} />
    ) : user?.role === 'SALES_EMPLOYEE' && (activePage === 'Dashboard' || activePage.startsWith('Sales:')) ? (
      <SalesEmployeePage activePage={activePage} onNavigate={navigate} onNotify={notify} />
    ) : (
      <>
        {user?.role !== 'VENDOR' &&
          uiMode !== 'app' &&
          !activePage.startsWith('Buyer Mgmt:') &&
          !activePage.startsWith('Sales Mgmt:') &&
          !activePage.startsWith('Sales:') &&
          activePage !== 'Purchase Order (PO)' &&
          activePage !== 'Customer Due (CD)' &&
          activePage !== 'Vendors (KYC)' &&
          activePage !== 'Dashboard' &&
          activePage !== 'Attendance' &&
          activePage !== 'Field Work' &&
          activePage !== 'Buyer Business Tracking' &&
          activePage !== 'Seller Business Tracking' &&
          activePage !== 'Field Work Management' &&
          activePage !== 'Field Sales & Buyer Business' &&
          activePage !== 'Field Sales & Seller Business' && (
            <PageHeading
              page={activePage}
              onAction={() => {
                if (activePage === 'Dashboard') {
                  setShowCreatePO(true);
                }
              }}
            />
          )}

        {/* Primary View: Dashboard or Vendor Specialized Views (Kept persistently mounted for 0ms instantaneous tab switching) */}
        <div
          style={{
            display:
              activePage === 'Dashboard' ||
              (user?.role === 'VENDOR' &&
                (activePage === 'Supply Consignments' ||
                  activePage === 'Ready for Dispatch' ||
                  activePage === 'Weighbridge & QC Slips' ||
                  activePage === 'Profile' ||
                  activePage === 'Vendor Profile'))
                ? 'block'
                : 'none',
          }}
        >
          {user?.role === 'VENDOR' ? (
            <VendorDashboardPage
              onNotify={notify}
              onCreatePO={() => setShowCreatePO(true)}
              activePage={activePage}
              onNavigate={navigate}
              navParams={navParams}
            />
          ) : (
            <DashboardPage onNavigate={navigate} onCreatePO={() => setShowCreatePO(true)} onNotify={notify} />
          )}
        </div>
        {activePage.startsWith('Buyer Mgmt:') && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT') && (
          <BuyerManagementAdminPage
            onNotify={notify}
            initialSection={activePage.replace('Buyer Mgmt: ', '') as BuyerAdminSection}
          />
        )}
        {activePage.startsWith('Sales Mgmt:') && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT') && (
          <SalesTeamAdminPage
            onNotify={notify}
            initialSection={activePage.replace('Sales Mgmt: ', '') as SalesAdminSection}
          />
        )}
        {activePage.startsWith('Sales:') && user?.role === 'EMPLOYEE' && (
          <SalesEmployeePage activePage={activePage} onNavigate={navigate} onNotify={notify} />
        )}
        {activePage.startsWith('Inventory:') &&
          (user?.role === 'ADMIN' ||
            user?.role === 'ACCOUNTANT' ||
            user?.role === 'EMPLOYEE' ||
            user?.role === 'SALES_EMPLOYEE') && (
            <InventoryManagementPage
              onNotify={notify}
              initialSection={activePage.replace('Inventory: ', '') as InventorySection}
            />
          )}
        {activePage === 'Attendance' && user?.role !== 'VENDOR' && <AttendancePage user={user} />}
        {/* Purchase Order (PO) and Customer Due (CD) Management */}
        {(activePage === 'Purchase Order (PO)' || activePage === 'Customer Due (CD)') && (
          <PurchaseOrdersPage
            key={user?.role === 'EMPLOYEE' || activePage === 'Customer Due (CD)' ? 'cd-page' : 'po-page'}
            mode={user?.role === 'EMPLOYEE' || activePage === 'Customer Due (CD)' ? 'CD' : 'PO'}
            onNotify={notify}
            showCreateModal={showCreatePO}
            setShowCreateModal={setShowCreatePO}
            initialOrderId={navParams?.orderId}
            initialSearch={navParams?.orderNumber}
            initialOpenProof={navParams?.openProof}
            onClearInitialAction={() => setNavParams(null)}
          />
        )}
        {activePage === 'Live Truck Tracking' && user?.role !== 'VENDOR' && (
          <LiveTrackingPage
            onNotify={notify}
            onNavigate={navigate}
            initialOrderId={navParams?.orderId}
            initialSearch={navParams?.orderNumber}
          />
        )}
        {activePage === 'Invoices' && user?.role !== 'EMPLOYEE' && user?.role !== 'VENDOR' && <InvoicesPage onNotify={notify} />}
        {activePage === 'Employee Expenses' && user?.role !== 'VENDOR' && (
          <ExpensesPage
            onNotify={notify}
            initialExpenseId={navParams?.expenseId}
            initialClaimNumber={navParams?.claimNumber}
            onClearNavParams={() => setNavParams(null)}
          />
        )}
        {activePage === 'Bill Clearance' && user?.role !== 'EMPLOYEE' && user?.role !== 'VENDOR' && <ClearancePage onNotify={notify} />}
        {activePage === 'Wages & Salary' && user?.role === 'ADMIN' && <WagesPage onNotify={notify} />}
        {activePage === 'Employees' && user?.role === 'ADMIN' && <EmployeesPage onNotify={notify} />}
        {activePage === 'Vendors (KYC)' && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT') && (
          <VendorsAdminPage
            onNotify={notify}
            initialSearch={navParams?.orderNumber}
            initialSection={navParams?.section}
            initialAllotPO={navParams?.allotPO}
            onClearNavParams={() => setNavParams(null)}
          />
        )}
        {activePage === 'Suppliers' && user?.role !== 'EMPLOYEE' && user?.role !== 'VENDOR' && <SuppliersPage onNotify={notify} />}
        {activePage === 'Reports' && user?.role !== 'EMPLOYEE' && user?.role !== 'VENDOR' && <ReportsPage onNotify={notify} />}
        {activePage === 'Accountant Performance' && <PerformancePage />}
        {activePage === 'Activity Logs' && <ActivityLogsPage />}
        {activePage === 'Settings' && <SettingsPage onNotify={notify} />}
        {activePage === 'Field Work' && user?.role === 'EMPLOYEE' && (
          <FieldWorkEmployeePage onNotify={notify} mobileGlass={uiMode === 'app'} />
        )}
        {(activePage === 'Buyer Business Tracking' || activePage === 'Seller Business Tracking') && user?.role === 'EMPLOYEE' && (
          <FieldWorkEmployeePage onNotify={notify} initialTab="business" mobileGlass={uiMode === 'app'} />
        )}
        {activePage === 'Field Work Management' && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT') && (
          <FieldWorkAdminPage onNotify={notify} />
        )}
        {(activePage === 'Field Sales & Buyer Business' || activePage === 'Field Sales & Seller Business') && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT') && (
          <FieldWorkAdminPage onNotify={notify} initialTab="business" />
        )}
      </>
    );

  return (
    <>
      {uiMode === 'app' && showLaunchSplash && (
        <SafalLaunchSplash onComplete={() => setShowLaunchSplash(false)} />
      )}
      <EmployeeDutyTrackerSync />
      {uiMode === 'app' ? (
        <MobileAppShell
          activePage={activePage}
          onNavigate={navigate}
          onGoBack={goBack}
          onOpenCreatePO={() => setShowCreatePO(true)}
          onSwitchToWeb={switchToWeb}
          onNotify={notify}
        >
          {renderedPageContent}
        </MobileAppShell>
      ) : (
        <div className="app-shell">
          <Header
            onNavigate={navigate}
            onGoBack={goBack}
            canGoBack={true}
            activePage={activePage}
            isSidebarCollapsed={isSidebarCollapsed}
            onToggleSidebar={toggleSidebarCollapsed}
            onOpenMobileMenu={() => setIsSidebarOpen(true)}
            onSwitchToApp={switchToApp}
          />

          {isSidebarOpen && (
            <div
              className="sidebar-overlay"
              onClick={() => setIsSidebarOpen(false)}
              aria-label="Close menu"
              role="button"
              tabIndex={0}
            />
          )}

          <div className="app-body">
            <Sidebar
              activePage={activePage}
              onNavigate={navigate}
              isOpen={isSidebarOpen}
              close={() => setIsSidebarOpen(false)}
              isCollapsed={isSidebarCollapsed}
              toggleCollapse={toggleSidebarCollapsed}
            />

            <main className={`main-content ${isSidebarCollapsed ? 'main-content-collapsed' : ''}`}>
              {renderedPageContent}
            </main>
          </div>

          <MobileBottomNav
            activePage={activePage}
            onNavigate={navigate}
            onOpenMenu={() => setIsSidebarOpen(true)}
          />
        </div>
      )}

      {/* Global Create PO / CD Modal - works cleanly across both Desktop Web and Mobile App */}
      {showCreatePO && (
        <CreatePOModal
          mode={activePage === 'Customer Due (CD)' || user?.role === 'EMPLOYEE' ? 'CD' : 'PO'}
          onClose={() => setShowCreatePO(false)}
          onSuccess={(msg) => {
            setShowCreatePO(false);
            const isCDContext = activePage === 'Customer Due (CD)' || user?.role === 'EMPLOYEE';
            notify(msg || (isCDContext ? 'Customer Due (CD) created successfully' : 'Purchase Order created successfully'));
            if (isCDContext) {
              if (activePage !== 'Customer Due (CD)') {
                setActivePage('Customer Due (CD)');
              }
            } else {
              if (activePage !== 'Purchase Order (PO)') {
                setActivePage('Purchase Order (PO)');
              }
            }
          }}
        />
      )}

      {toast && (
        <div className="toast">
          <CheckCircle2 size={18} />
          {toast}
        </div>
      )}

      {/* Live Auto-Update Notification Banner for All Devices */}
      {hasNewVersion && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999999] bg-[#064D2B] text-white px-4 py-2 rounded-full shadow-2xl border-2 border-emerald-400 flex items-center gap-3 text-xs font-bold animate-bounce">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
          <span>
            {isUpdating
              ? 'Applying latest SAFAL updates...'
              : `New SAFAL Update Available! Syncing in ${countdown ?? 3}s...`}
          </span>
          <button
            onClick={applyUpdate}
            disabled={isUpdating}
            className="px-3 py-1 bg-amber-400 hover:bg-amber-300 text-gray-950 rounded-full font-black text-[11px] shadow-sm transition active:scale-95 cursor-pointer"
          >
            {isUpdating ? 'Updating...' : 'Update Now ↻'}
          </button>
        </div>
      )}
    </>
  );
}

function PageHeading({ page, onAction }: { page: string; onAction: () => void }) {
  const subtitles: Record<string, string> = {
    Dashboard: 'Consolidated overview of fruit procurement, workforce wages, and realized performance.',
    'Purchase Order (PO)': 'Create, review, approve, and track fruit procurement orders with verified P&L.',
    Invoices: 'Generate, track, and clear domestic and international export/import tax invoices.',
    'Employee Expenses': 'Submit and audit company-related spending, travel, logistics, and reimbursements.',
    'Bill Clearance': 'Disburse authorized expense claims and employee wages with complete transaction records.',
    'Wages & Salary': 'Manage pay periods, authorized deductions, and traceable bank salary disbursements.',
    Employees: 'Maintain active personnel, wage structures, and historical earnings.',
    Suppliers: 'Maintain fruit producer directories, commercial terms, and procurement volume.',
    Reports: 'Download compliant CSV and PDF financial performance statements.',
    'Accountant Performance': 'Audit accountant activity throughput, turnaround velocity, and compliance rates.',
    'Activity Logs': 'Tamper-proof append-only record of all critical company operations.',
    Settings: 'Configure company branding, numbering formats, and policy parameters.',
  };

  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">
          <span className="eyebrow-line" /> SAFAL ENTERPRISE PLATFORM
        </div>
        <h1>{page}</h1>
        <p>{subtitles[page] || `Manage ${page.toLowerCase()} across SAFAL operations.`}</p>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
