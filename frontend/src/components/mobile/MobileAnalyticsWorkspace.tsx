import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  DollarSign,
  PieChart as PieChartIcon,
  ReceiptIndianRupee,
  RefreshCw,
  ShoppingCart,
  SlidersHorizontal,
  TrendingUp,
  Users,
  WalletCards,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { PurchaseOrder } from '../../types';
import { PODetailModal } from '../PODetailModal';
import { SubmitDuePaymentModal } from '../SubmitDuePaymentModal';
import { StatusBadge } from '../StatusBadge';

interface MobileAnalyticsWorkspaceProps {
  onNavigate: (page: string) => void;
  onNotify: (msg: string) => void;
  onOpenClassicCharts: () => void;
}

const fmtCurrency = (n?: number | string | null) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const STATUS_COLORS: Record<string, string> = {
  Open: '#EA580C',
  PendingApproval: '#D97706',
  Approved: '#087A3E',
  Closed: '#064D2B',
  Rejected: '#DC2626',
};

export const MobileAnalyticsWorkspace: React.FC<MobileAnalyticsWorkspaceProps> = ({
  onNavigate,
  onNotify,
  onOpenClassicCharts,
}) => {
  const { user } = useAuth();
  const isStrictAdmin = user?.role === 'ADMIN';
  const isAccountant = user?.role === 'ACCOUNTANT';
  const isBuyer = user?.role === 'BUYER';
  const isStaff = user?.role === 'EMPLOYEE' || user?.role === 'SALES_EMPLOYEE';

  const [tab, setTab] = useState<'overview' | 'charts' | 'commission' | 'activity'>('overview');
  const [loading, setLoading] = useState(true);
  const [dashData, setDashData] = useState<any>(null);
  const [buyerDash, setBuyerDash] = useState<any>(null);
  const [invOverview, setInvOverview] = useState<any>(null);
  const [mySalary, setMySalary] = useState<any>(null);

  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
  const [dueOrder, setDueOrder] = useState<PurchaseOrder | null>(null);

  const loadAnalytics = useCallback(async () => {
    try {
      setLoading(true);
      if (isBuyer) {
        const bRes = await api.getMyBuyerDashboard().catch(() => null);
        if (bRes) setBuyerDash(bRes);
        return;
      }
      const [dashRes, invRes, salRes] = await Promise.allSettled([
        api.getAdminDashboard(),
        api.getInventoryOverview().catch(() => null),
        isStaff ? api.getMySalary().catch(() => null) : Promise.resolve(null),
      ]);
      if (dashRes.status === 'fulfilled' && dashRes.value) setDashData(dashRes.value);
      if (invRes.status === 'fulfilled' && invRes.value) setInvOverview(invRes.value);
      if (salRes.status === 'fulfilled' && salRes.value?.mySalary) setMySalary(salRes.value.mySalary);
    } finally {
      setLoading(false);
    }
  }, [isBuyer, isStaff]);

  useEffect(() => {
    loadAnalytics();
    const onSync = () => loadAnalytics();
    window.addEventListener('safal_live_sync', onSync);
    return () => window.removeEventListener('safal_live_sync', onSync);
  }, [loadAnalytics]);

  const summary = dashData?.summary || {};
  const buyerSummary = buyerDash?.summary || {};
  const charts = dashData?.charts || { monthlyData: [], statusCounts: {} };

  const buyerPieData = useMemo(() => {
    if (!isBuyer) return [];
    return (buyerDash?.topFruits || []).map((f: any) => ({
      name: f.fruitName || 'Produce',
      value: Number(f.totalPurchaseValue || 0),
    }));
  }, [isBuyer, buyerDash]);

  const donutData = useMemo(
    () =>
      Object.entries(charts.statusCounts || {})
        .map(([k, v]) => ({
          name: k.replace(/([A-Z])/g, ' $1').trim(),
          rawKey: k,
          value: Number(v || 0),
        }))
        .filter((d) => d.value > 0),
    [charts.statusCounts]
  );

  const inspectOrderById = async (orderId: string) => {
    try {
      const full = await api.getPurchaseOrderById(orderId);
      setSelectedOrder(full);
    } catch {
      onNotify('Unable to load order details');
    }
  };

  const headlineMetric = isBuyer
    ? {
        label: 'Total Purchase Value',
        value: fmtCurrency(buyerSummary.totalPurchaseValue || 0),
        sub: `${buyerSummary.totalTransactions || 0} Orders · ${Number(buyerSummary.totalBoxesPurchased || 0).toLocaleString('en-IN')} Boxes`,
      }
    : isStaff
    ? {
        label: 'My Assigned CD Volume',
        value: fmtCurrency(summary.totalCDAmount || 0),
        sub: `${summary.totalCDs || 0} Customer Due Orders`,
      }
    : {
        label: 'Total Procurement Volume',
        value: fmtCurrency(summary.totalPOAmount || 0),
        sub: `${summary.totalPOs || 0} POs · ${summary.totalCDs || 0} CDs Synced`,
      };

  const tabs: Array<{ id: 'overview' | 'charts' | 'commission' | 'activity'; label: string; icon: any }> = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'charts', label: 'Charts & Mix', icon: PieChartIcon },
    ...(isStrictAdmin ? [{ id: 'commission' as const, label: 'P&L Split', icon: TrendingUp }] : []),
    { id: 'activity', label: 'Activity', icon: Activity },
  ];

  return (
    <div className="space-y-3.5 pb-6">
      {/* 1. Executive White Glass Financial Telemetry Hero */}
      <section className="safal-glass-hero rounded-[26px] p-4 space-y-3.5 text-[#12472D]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-ping" />
              <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                SAFAL · Financial Telemetry
              </span>
            </div>
            <h1 className="font-editorial text-[22px] font-bold leading-tight text-[#12472D] mt-0.5">
              Analytics Overview
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadAnalytics}
              className="w-9 h-9 rounded-[13px] bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center shadow-2xs cursor-pointer active:scale-95 transition"
              title="Refresh Analytics"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onOpenClassicCharts}
              className="px-2.5 h-9 rounded-[13px] bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-['Manrope'] font-extrabold flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition"
              title="Open Classic Full Widgets"
            >
              <SlidersHorizontal size={12} />
              <span>Full Desk</span>
            </button>
          </div>
        </div>

        <div className="pt-0.5">
          <div className="text-[10.5px] font-semibold text-[#6B8275]">{headlineMetric.label}</div>
          <div className="font-['Manrope'] text-[28px] font-extrabold tracking-tight text-[#064D2B] tabular-nums leading-tight mt-0.5">
            {headlineMetric.value}
          </div>
          <div className="text-[10.5px] font-medium text-[#5A7566]">{headlineMetric.sub}</div>
        </div>

        {/* Clean 3-Stat Frosted Telemetry Strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="safal-glass-subtile rounded-2xl px-2.5 py-2">
            <div className="text-[9px] font-bold uppercase text-[#6B8275]">
              {isBuyer ? 'Out. Due' : isStaff ? 'CD Due' : 'Vendor Due'}
            </div>
            <div className="font-['Manrope'] text-xs font-extrabold text-rose-700 tabular-nums truncate mt-0.5">
              {fmtCurrency(
                isBuyer
                  ? buyerSummary.outstandingBalance
                  : isStaff
                  ? summary.totalCDDue
                  : summary.totalOutstandingVendorDue
              )}
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-2.5 py-2">
            <div className="text-[9px] font-bold uppercase text-[#6B8275]">
              {isBuyer ? 'Total Paid' : isStrictAdmin ? 'SAFAL Net' : isAccountant ? 'Bills Paid' : 'Live Stock'}
            </div>
            <div className="font-['Manrope'] text-xs font-extrabold text-[#087A3E] tabular-nums truncate mt-0.5">
              {isBuyer
                ? fmtCurrency(buyerSummary.totalAmountPaid)
                : isStrictAdmin
                ? fmtCurrency(summary.totalSafalNetProfit || summary.realizedProfit)
                : isAccountant
                ? fmtCurrency(summary.totalBillsCleared)
                : `${Number(invOverview?.kpis?.currentAvailableBoxes || 0).toLocaleString('en-IN')} Box`}
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-2.5 py-2">
            <div className="text-[9px] font-bold uppercase text-[#6B8275]">
              {isBuyer ? 'Open Bills' : 'Pending Queue'}
            </div>
            <div className="font-['Manrope'] text-xs font-extrabold text-amber-700 tabular-nums mt-0.5">
              {isBuyer
                ? Number(buyerSummary.outstandingBillsCount || 0)
                : Number(summary.pendingApprovals || 0) + Number(summary.pendingReimbursements ? 1 : 0)}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Sleek Glass Pill Tabs */}
      <div
        className={`safal-glass-card rounded-2xl p-1.5 grid gap-1.5 ${
          tabs.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
        }`}
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-2 px-2.5 rounded-xl text-[11px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition active:scale-95 ${
                active ? 'bg-[#064D2B] text-white shadow-xs' : 'bg-transparent text-[#4D6B58] hover:bg-white/60'
              }`}
            >
              <Icon size={13} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* 3. Tab Views */}
      {tab === 'overview' && isBuyer && (
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('My Purchase History')}
            className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
          >
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-xl bg-emerald-50 text-[#064D2B] flex items-center justify-center">
                <ShoppingCart size={16} />
              </span>
              <ChevronRight size={14} className="text-[#8CA194]" />
            </div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Purchases</div>
            <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
              {buyerSummary.totalTransactions || 0}
            </div>
            <div className="text-[10px] text-[#087A3E] font-semibold">
              {Number(buyerSummary.totalBoxesPurchased || 0).toLocaleString('en-IN')} boxes
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('Outstanding Dues')}
            className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
          >
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center">
                <WalletCards size={16} />
              </span>
              <ChevronRight size={14} className="text-[#8CA194]" />
            </div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Pending Due</div>
            <div className="font-['Manrope'] text-lg font-extrabold text-rose-700 tabular-nums">
              {fmtCurrency(buyerSummary.outstandingBalance || 0)}
            </div>
            <div className="text-[10px] text-rose-700 font-semibold">
              {buyerSummary.outstandingBillsCount || 0} unpaid bills
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('Fruit-Wise Breakdown')}
            className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
          >
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center">
                <Boxes size={16} />
              </span>
              <ChevronRight size={14} className="text-[#8CA194]" />
            </div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Fruit Varieties</div>
            <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
              {(buyerDash?.topFruits || []).length}
            </div>
            <div className="text-[10px] text-amber-800 font-semibold">Volume &amp; spend</div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('My Bills & Invoices')}
            className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
          >
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <ReceiptIndianRupee size={16} />
              </span>
              <ChevronRight size={14} className="text-[#8CA194]" />
            </div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Amount Settled</div>
            <div className="font-['Manrope'] text-lg font-extrabold text-[#087A3E] tabular-nums">
              {fmtCurrency(buyerSummary.totalAmountPaid || 0)}
            </div>
            <div className="text-[10px] text-blue-700 font-semibold">Bills &amp; receipts</div>
          </button>
        </div>
      )}

      {tab === 'overview' && !isBuyer && (
        <div className="space-y-3">
          {/* 2-Column Interactive KPI Module Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            {!isStaff && (
              <button
                type="button"
                onClick={() => onNavigate('Purchase Order (PO)')}
                className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
              >
                <div className="flex items-center justify-between">
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 text-[#064D2B] flex items-center justify-center">
                    <ShoppingCart size={16} />
                  </span>
                  <ChevronRight size={14} className="text-[#8CA194]" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Purchase Orders</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
                  {summary.totalPOs || 0}
                </div>
                <div className="text-[10px] text-[#087A3E] font-semibold">
                  {summary.openPOs || 0} open · {summary.closedPOs || 0} closed
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('Customer Due (CD)')}
              className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                  <CreditCard size={16} />
                </span>
                <ChevronRight size={14} className="text-[#8CA194]" />
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Customer Dues</div>
              <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
                {fmtCurrency(summary.totalCDDue || 0)}
              </div>
              <div className="text-[10px] text-blue-700 font-semibold">
                {summary.openCDs || 0} open CDs
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('Inventory: Stock Availability')}
              className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 text-[#087A3E] flex items-center justify-center">
                  <Boxes size={16} />
                </span>
                <ChevronRight size={14} className="text-[#8CA194]" />
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Available Stock</div>
              <div className="font-['Manrope'] text-lg font-extrabold text-[#064D2B] tabular-nums">
                {Number(invOverview?.kpis?.currentAvailableBoxes || 0).toLocaleString('en-IN')} Box
              </div>
              <div className="text-[10px] text-[#5A7566] font-semibold">
                +{invOverview?.kpis?.todayInwardBoxes || 0} in / -{invOverview?.kpis?.todayOutwardBoxes || 0} out
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('Employee Expenses')}
              className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center">
                  <ReceiptIndianRupee size={16} />
                </span>
                <ChevronRight size={14} className="text-[#8CA194]" />
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Expenses</div>
              <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
                {fmtCurrency(summary.totalExpensesSubmitted || 0)}
              </div>
              <div className="text-[10px] text-rose-700 font-semibold">
                {fmtCurrency(summary.pendingReimbursements || 0)} pending
              </div>
            </button>

            {isStrictAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('Wages & Salary')}
                className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
              >
                <div className="flex items-center justify-between">
                  <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center">
                    <WalletCards size={16} />
                  </span>
                  <ChevronRight size={14} className="text-[#8CA194]" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Wages &amp; Salary</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
                  {fmtCurrency(summary.totalWagesPaid || 0)}
                </div>
                <div className="text-[10px] text-amber-800 font-semibold">
                  {fmtCurrency(summary.pendingWages || 0)} payable
                </div>
              </button>
            )}

            {isStrictAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('Employees')}
                className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
              >
                <div className="flex items-center justify-between">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center">
                    <Users size={16} />
                  </span>
                  <ChevronRight size={14} className="text-[#8CA194]" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Active Team</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
                  {summary.activeEmployees || 0}{' '}
                  <span className="text-xs font-bold text-[#6B8275]">/ {summary.totalEmployees || 0}</span>
                </div>
                <div className="text-[10px] text-[#087A3E] font-semibold">
                  {summary.activeAccountants || 0} finance desk
                </div>
              </button>
            )}

            {isStaff && mySalary && (
              <button
                type="button"
                onClick={() => onNavigate('Attendance')}
                className="safal-glass-card rounded-[20px] p-3.5 text-left space-y-1.5 cursor-pointer hover:border-[#087A3E] active:scale-[0.98] transition"
              >
                <div className="flex items-center justify-between">
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 text-[#064D2B] flex items-center justify-center">
                    <Clock size={16} />
                  </span>
                  <ChevronRight size={14} className="text-[#8CA194]" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Base Monthly Wage</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-[#064D2B] tabular-nums">
                  {fmtCurrency(mySalary.baseWageRate || 0)}
                </div>
                <div className="text-[10px] text-[#5A7566] font-semibold">{mySalary.designation || 'Field Staff'}</div>
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'charts' && isBuyer && (
        <div className="space-y-3">
          <section className="safal-glass-card rounded-[24px] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-editorial text-[16px] font-bold text-[#12472D]">Monthly Trade &amp; Payments</h2>
                <p className="text-[10.5px] text-[#6B8275]">Purchased value vs settled payments</p>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#EDF5EF] text-[#064D2B] text-[9.5px] font-bold">
                {(buyerDash?.monthlySummary || []).length}M
              </span>
            </div>

            {(buyerDash?.monthlySummary || []).length === 0 ? (
              <div className="py-10 text-center text-xs font-semibold text-[#6B8275]">
                No monthly purchase telemetry available yet.
              </div>
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={buyerDash.monthlySummary} margin={{ top: 8, right: 6, left: -18, bottom: 0 }}>
                    <XAxis dataKey="label" stroke="#6B8275" fontSize={10} />
                    <YAxis stroke="#6B8275" fontSize={10} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                    <Tooltip
                      formatter={(val: any) => fmtCurrency(Number(val))}
                      contentStyle={{ borderRadius: '14px', borderColor: '#DCE8DF', fontSize: '11px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '10.5px', paddingTop: '6px' }} />
                    <Bar dataKey="purchases" fill="#064D2B" name="Purchases" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="paid" fill="#10B981" name="Paid" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="outstanding" fill="#F59E0B" name="Due" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <section className="safal-glass-card rounded-[24px] p-4 space-y-2.5">
            <h2 className="font-editorial text-[16px] font-bold text-[#12472D]">Top Fruit Spend Mix</h2>
            {buyerPieData.length === 0 ? (
              <div className="py-8 text-center text-xs font-semibold text-[#6B8275]">No fruit purchases recorded yet.</div>
            ) : (
              <div className="space-y-2">
                {buyerPieData.map((item: any, idx: number) => (
                  <div key={idx} className="safal-glass-subtile rounded-xl px-3 py-2 flex items-center justify-between">
                    <span className="font-['Manrope'] text-xs font-bold text-[#12472D]">{item.name}</span>
                    <strong className="font-['Manrope'] text-xs font-extrabold text-[#064D2B] tabular-nums">
                      {fmtCurrency(item.value)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'charts' && !isBuyer && (
        <div className="space-y-3">
          {/* Bar Chart Card */}
          <section className="safal-glass-card rounded-[24px] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-editorial text-[16px] font-bold text-[#12472D]">Monthly Financial Flow</h2>
                <p className="text-[10.5px] text-[#6B8275]">PO value, wages disbursed &amp; claims</p>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#EDF5EF] text-[#064D2B] text-[9.5px] font-bold">
                {(charts.monthlyData || []).length}M
              </span>
            </div>

            {(charts.monthlyData || []).length === 0 ? (
              <div className="py-10 text-center text-xs font-semibold text-[#6B8275]">
                No monthly telemetry available yet.
              </div>
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.monthlyData} margin={{ top: 8, right: 6, left: -18, bottom: 0 }}>
                    <XAxis dataKey="month" stroke="#6B8275" fontSize={10} />
                    <YAxis stroke="#6B8275" fontSize={10} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                    <Tooltip
                      formatter={(val: any) => fmtCurrency(Number(val))}
                      contentStyle={{ borderRadius: '14px', borderColor: '#DCE8DF', fontSize: '11px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '10.5px', paddingTop: '6px' }} />
                    <Bar dataKey="poValue" fill="#064D2B" name="PO Value" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="wagesPaid" fill="#10B981" name="Wages" radius={[5, 5, 0, 0]} />
                    <Bar dataKey="expenses" fill="#F59E0B" name="Expenses" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {/* Donut Status Mix Card */}
          <section className="safal-glass-card rounded-[24px] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-editorial text-[16px] font-bold text-[#12472D]">Order Status Distribution</h2>
                <p className="text-[10.5px] text-[#6B8275]">Real-time order lifecycle breakdown</p>
              </div>
            </div>

            {donutData.length === 0 ? (
              <div className="py-8 text-center text-xs font-semibold text-[#6B8275]">No order status counts yet.</div>
            ) : (
              <>
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={donutData} cx="50%" cy="50%" innerRadius={46} outerRadius={72} paddingAngle={4} dataKey="value">
                        {donutData.map((entry, idx) => (
                          <Cell key={idx} fill={STATUS_COLORS[entry.rawKey] || '#087A3E'} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: any) => [`${v} Orders`, 'Count']} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-wrap justify-center gap-2">
                  {donutData.map((d) => (
                    <span
                      key={d.name}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full safal-glass-subtile text-[10.5px] font-['Manrope'] font-bold text-[#12472D]"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: STATUS_COLORS[d.rawKey] || '#087A3E' }}
                      />
                      <span>{d.name}:</span>
                      <strong>{d.value}</strong>
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'commission' && isStrictAdmin && (
        <section className="safal-glass-card rounded-[24px] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                Admin Only · Realized P&amp;L
              </span>
              <h2 className="font-editorial text-[17px] font-bold text-[#12472D]">
                SAFAL 5% Commission Split
              </h2>
            </div>
            <span className="w-9 h-9 rounded-xl bg-[#EDF5EF] text-[#064D2B] flex items-center justify-center">
              <DollarSign size={17} />
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="safal-glass-subtile rounded-2xl p-3">
              <div className="text-[10px] font-bold text-[#6B8275]">Gross Commission (5%)</div>
              <div className="font-['Manrope'] text-base font-extrabold text-[#12472D] tabular-nums mt-0.5">
                {fmtCurrency(summary.totalGrossSafalCommission || 0)}
              </div>
            </div>
            <div className="safal-glass-subtile rounded-2xl p-3">
              <div className="text-[10px] font-bold text-blue-700">Ninjacart Share (3%)</div>
              <div className="font-['Manrope'] text-base font-extrabold text-blue-800 tabular-nums mt-0.5">
                {fmtCurrency(summary.totalNinjacartShare || 0)}
              </div>
            </div>
            <div className="safal-glass-subtile rounded-2xl p-3">
              <div className="text-[10px] font-bold text-[#087A3E]">SAFAL Net Profit (2%)</div>
              <div className="font-['Manrope'] text-base font-extrabold text-[#064D2B] tabular-nums mt-0.5">
                {fmtCurrency(summary.totalSafalNetProfit || 0)}
              </div>
            </div>
            <div className="safal-glass-subtile rounded-2xl p-3">
              <div className="text-[10px] font-bold text-amber-800">APMC Cess (1%)</div>
              <div className="font-['Manrope'] text-base font-extrabold text-amber-900 tabular-nums mt-0.5">
                {fmtCurrency(summary.totalApmcCommission || 0)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-[#F4FAF6] border border-[#DCE8DF] p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#5A7566] font-semibold">Loss Offset by Commission</span>
              <strong className="font-mono text-[#087A3E]">{fmtCurrency(summary.lossOffsetBySafalCommission || 0)}</strong>
            </div>
            <div className="flex items-center justify-between border-t border-[#E4EFE7] pt-1.5">
              <span className="text-[#12472D] font-bold">Net Realized Loss Balance</span>
              <strong className="font-mono text-rose-700">{fmtCurrency(summary.netPOWriteOffLoss || 0)}</strong>
            </div>
          </div>
        </section>
      )}

      {tab === 'activity' && isBuyer && (
        <div className="space-y-3">
          <section className="safal-glass-card rounded-[24px] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="font-editorial text-[16px] font-bold text-[#12472D]">Recent Purchases &amp; Bills</h2>
              <span className="text-[10px] font-bold text-[#087A3E]">
                {(buyerDash?.recentTransactions || []).length} entries
              </span>
            </div>
            {(buyerDash?.recentTransactions || []).length === 0 ? (
              <div className="py-6 text-center text-xs font-semibold text-[#6B8275]">No recent transactions.</div>
            ) : (
              <div className="space-y-2">
                {(buyerDash?.recentTransactions || []).slice(0, 6).map((tx: any, idx: number) => (
                  <div key={tx.id || idx} className="safal-glass-subtile rounded-2xl p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] font-extrabold text-[#064D2B]">{tx.referenceNumber || tx.sourceType}</div>
                      <div className="font-['Manrope'] text-xs font-bold text-[#12472D] truncate">
                        {tx.date ? new Date(tx.date).toLocaleDateString('en-IN') : 'Order'} · {tx.totalBoxes || 0} Boxes
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D] tabular-nums">
                        {fmtCurrency(tx.totalAmount)}
                      </div>
                      <div className={`text-[10px] font-bold ${Number(tx.outstandingBalance || 0) > 0 ? 'text-amber-700' : 'text-[#087A3E]'}`}>
                        {Number(tx.outstandingBalance || 0) > 0 ? `Due ${fmtCurrency(tx.outstandingBalance)}` : 'Paid'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'activity' && !isBuyer && (
        <div className="space-y-3">
          {/* Recent POs / CDs */}
          <section className="safal-glass-card rounded-[24px] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="font-editorial text-[16px] font-bold text-[#12472D]">
                {isStaff ? 'Recent Customer Dues' : 'Recent Orders'}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate(isStaff ? 'Customer Due (CD)' : 'Purchase Order (PO)')}
                className="text-[11px] font-bold text-[#087A3E] bg-transparent border-0 cursor-pointer"
              >
                Open Ledger →
              </button>
            </div>

            {((isStaff ? dashData?.recentCDs : dashData?.recentPOs) || []).length === 0 ? (
              <div className="py-5 text-center text-xs font-semibold text-[#6B8275]">No recent orders recorded.</div>
            ) : (
              <div className="space-y-2">
                {((isStaff ? dashData?.recentCDs : dashData?.recentPOs) || []).slice(0, 6).map((po: any) => (
                  <button
                    key={po.id}
                    type="button"
                    onClick={() => inspectOrderById(po.id)}
                    className="w-full text-left safal-glass-subtile rounded-2xl p-3 flex items-center justify-between gap-2 cursor-pointer hover:border-[#087A3E] transition active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] font-extrabold text-[#064D2B]">{po.poNumber}</div>
                      <div className="font-['Manrope'] text-xs font-bold text-[#12472D] truncate">
                        {po.supplierName || 'Party'}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5">
                      <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D] tabular-nums">
                        {fmtCurrency(po.grandTotal)}
                      </div>
                      <StatusBadge status={po.status} />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Activity Audit Feed */}
          {(dashData?.recentActivityLogs || []).length > 0 && (
            <section className="safal-glass-card rounded-[24px] p-3.5 space-y-2">
              <h2 className="font-editorial text-[15px] font-bold text-[#12472D] px-0.5">Audit Trail</h2>
              <div className="space-y-2">
                {(dashData?.recentActivityLogs || []).slice(0, 6).map((log: any, idx: number) => (
                  <div key={log.id || idx} className="safal-glass-subtile rounded-xl px-3 py-2 flex items-start gap-2">
                    <CheckCircle2 size={14} className="text-[#087A3E] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-[#12472D] leading-snug">
                        {log.description || log.action}
                      </div>
                      <div className="text-[9.5px] text-[#6B8275] mt-0.5">
                        {log.actorName || 'System'} · {new Date(log.createdAt).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Real Detail Modals */}
      {selectedOrder && (
        <PODetailModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onRefresh={() => {
            loadAnalytics();
            onNotify('Order refreshed');
          }}
          onNotify={onNotify}
          onOpenDuePayment={(po) => {
            setSelectedOrder(null);
            setDueOrder(po);
          }}
        />
      )}

      {dueOrder && (
        <SubmitDuePaymentModal
          order={dueOrder}
          onClose={() => setDueOrder(null)}
          onSuccess={(msg) => {
            setDueOrder(null);
            loadAnalytics();
            onNotify(msg || 'Payment recorded');
          }}
        />
      )}
    </div>
  );
};
