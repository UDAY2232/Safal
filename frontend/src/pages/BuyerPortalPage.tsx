import React, { useState, useEffect, useCallback } from 'react';
import {
  ShoppingBag,
  IndianRupee,
  Wallet,
  Package,
  FileText,
  CreditCard,
  AlertCircle,
  Calendar,
  Search,
  Download,
  Eye,
  X,
  Lock,
  UserCheck,
  Apple,
  CheckCircle2,
  RefreshCw,
  Building2,
  Image as ImageIcon,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ProofViewerModal } from '../components/ProofViewerModal';

interface BuyerPortalPageProps {
  activePage: string;
  onNavigate: (page: string) => void;
  onNotify: (msg: string) => void;
}

const fmtCurrency = (v?: number | string | null) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const statusBadgeClass = (status: string) => {
  const s = String(status || '').toUpperCase();
  if (s === 'PAID' || s === 'ACTIVE' || s === 'COMPLETED') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (s === 'PARTIAL' || s === 'PARTIALLY_PAID') {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (s === 'OVERDUE' || s === 'INACTIVE' || s === 'CANCELLED') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
};

export const BuyerPortalPage: React.FC<BuyerPortalPageProps> = ({
  activePage,
  onNavigate,
  onNotify,
}) => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [purchasesData, setPurchasesData] = useState<any>(null);
  const [fruitData, setFruitData] = useState<any>(null);
  const [billsData, setBillsData] = useState<any>(null);
  const [paymentsData, setPaymentsData] = useState<any>(null);
  const [duesData, setDuesData] = useState<any>(null);
  const [profileData, setProfileData] = useState<any>(null);

  // Filters
  const [pFilters, setPFilters] = useState({
    fromDate: '',
    toDate: '',
    fruit: 'ALL',
    paymentStatus: 'ALL',
    billNumber: '',
  });
  const [fruitDateFilter, setFruitDateFilter] = useState({ fromDate: '', toDate: '' });
  const [payFilter, setPayFilter] = useState({ fromDate: '', toDate: '', paymentMode: 'ALL', search: '' });

  // Detail Modals (strictly read-only)
  const [selectedTx, setSelectedTx] = useState<any>(null);
  const [selectedBill, setSelectedBill] = useState<any>(null);
  const [proofViewer, setProofViewer] = useState<{
    proofUrl: string | null;
    orderNumber?: string;
    supplierName?: string;
    amount?: number | string;
    pendingAmount?: number | string;
    paymentMode?: string;
    notes?: string;
    proofs?: any[];
  } | null>(null);

  const notifyRef = React.useRef(onNotify);
  notifyRef.current = onNotify;

  const loadSectionData = useCallback(async () => {
    setLoading(true);
    try {
      if (activePage === 'Dashboard') {
        const res = await api.getMyBuyerDashboard();
        setDashboardData(res);
      } else if (activePage === 'My Purchase History') {
        const clean: Record<string, string> = {};
        if (pFilters.fromDate) clean.fromDate = pFilters.fromDate;
        if (pFilters.toDate) clean.toDate = pFilters.toDate;
        if (pFilters.fruit !== 'ALL') clean.fruit = pFilters.fruit;
        if (pFilters.paymentStatus !== 'ALL') clean.paymentStatus = pFilters.paymentStatus;
        if (pFilters.billNumber.trim()) clean.billNumber = pFilters.billNumber.trim();
        const res = await api.getMyBuyerPurchases(clean);
        setPurchasesData(res);
      } else if (activePage === 'Fruit-Wise Breakdown') {
        const clean: Record<string, string> = {};
        if (fruitDateFilter.fromDate) clean.fromDate = fruitDateFilter.fromDate;
        if (fruitDateFilter.toDate) clean.toDate = fruitDateFilter.toDate;
        const res = await api.getMyBuyerFruitBreakdown(clean);
        setFruitData(res);
      } else if (activePage === 'My Bills & Invoices') {
        const res = await api.getMyBuyerBills();
        setBillsData(res);
      } else if (activePage === 'Payment History') {
        const clean: Record<string, string> = {};
        if (payFilter.fromDate) clean.fromDate = payFilter.fromDate;
        if (payFilter.toDate) clean.toDate = payFilter.toDate;
        if (payFilter.paymentMode !== 'ALL') clean.paymentMode = payFilter.paymentMode;
        if (payFilter.search.trim()) clean.search = payFilter.search.trim();
        const res = await api.getMyBuyerPayments(clean);
        setPaymentsData(res);
      } else if (activePage === 'Outstanding Dues') {
        const res = await api.getMyBuyerDues();
        setDuesData(res);
      } else if (activePage === 'My Profile') {
        const res = await api.getMyBuyerProfile();
        setProfileData(res.buyer);
      }
    } catch (err: any) {
      if (err?.status !== 401) {
        notifyRef.current(err.message || 'Failed to load buyer records');
      }
    } finally {
      setLoading(false);
    }
  }, [activePage, pFilters, fruitDateFilter, payFilter]);

  useEffect(() => {
    loadSectionData();
  }, [loadSectionData]);

  // Listen to live sync updates so staff sales/payments reflect immediately
  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<any>;
      if (custom?.detail?.type === 'BUYER_UPDATED') {
        loadSectionData();
      }
    };
    window.addEventListener('safal-live-sync', handler);
    return () => window.removeEventListener('safal-live-sync', handler);
  }, [loadSectionData]);

  const handleOpenBillDetail = async (invoiceId: string) => {
    try {
      const res = await api.getMyBuyerBillById(invoiceId);
      setSelectedBill(res.bill);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load bill details');
    }
  };

  const handleDownloadPdf = (invoiceId: string) => {
    const url = api.downloadBuyerBillPdfUrl(invoiceId, false);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const buyerMeta = dashboardData?.buyer || profileData || user?.buyerProfile;

  return (
    <div className="space-y-5 pb-12">
      {/* Top Buyer Identity Bar */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#064D2B] text-white flex items-center justify-center flex-shrink-0">
            <Building2 size={22} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-gray-900">
                {buyerMeta?.businessName || user?.name || 'Buyer Account'}
              </h1>
              {buyerMeta?.buyerCode && (
                <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-emerald-50 text-[#064D2B] border border-emerald-200">
                  {buyerMeta.buyerCode}
                </span>
              )}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-gray-100 text-gray-700 border border-gray-200">
                <Lock size={11} /> Read-Only Ledger
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              {buyerMeta?.contactPerson || user?.name}
              {buyerMeta?.area || buyerMeta?.city ? ` · ${[buyerMeta.area, buyerMeta.city].filter(Boolean).join(', ')}` : ''}
              {buyerMeta?.mobile ? ` · ${buyerMeta.mobile}` : ''}
              {buyerMeta?.gstNumber ? ` · GSTIN: ${buyerMeta.gstNumber}` : ''}
            </p>
          </div>
        </div>
        <button
          onClick={loadSectionData}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 cursor-pointer self-start sm:self-center"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh Records
        </button>
      </div>

      {/* SECTION 1: BUYER DASHBOARD */}
      {activePage === 'Dashboard' && (
        <div className="space-y-5">
          {loading && !dashboardData ? (
            <div className="bg-white border border-gray-200 rounded-xl p-10 text-center text-sm text-gray-500">
              Loading your business records...
            </div>
          ) : (
            <>
              {/* 6 Key Business Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
                    <span>Total Purchase Value</span>
                    <ShoppingBag size={16} className="text-[#064D2B]" />
                  </div>
                  <p className="text-2xl font-bold text-gray-900 mt-2">
                    {fmtCurrency(dashboardData?.summary?.totalPurchaseValue)}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    Verified cumulative SAFAL supplies
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
                    <span>Total Amount Paid</span>
                    <IndianRupee size={16} className="text-emerald-700" />
                  </div>
                  <p className="text-2xl font-bold text-emerald-700 mt-2">
                    {fmtCurrency(dashboardData?.summary?.totalAmountPaid)}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    Recorded payments credited
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
                    <span>Outstanding Balance</span>
                    <Wallet size={16} className={Number(dashboardData?.summary?.outstandingBalance || 0) > 0 ? 'text-red-600' : 'text-emerald-700'} />
                  </div>
                  <p
                    className={`text-2xl font-bold mt-2 ${
                      Number(dashboardData?.summary?.outstandingBalance || 0) > 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {fmtCurrency(dashboardData?.summary?.outstandingBalance)}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    {dashboardData?.summary?.outstandingBillsCount || 0} open bills with due balance
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
                    <span>Total Boxes Purchased</span>
                    <Package size={16} className="text-[#064D2B]" />
                  </div>
                  <p className="text-2xl font-bold text-gray-900 mt-2">
                    {Number(dashboardData?.summary?.totalBoxesPurchased || 0).toLocaleString('en-IN')} Boxes
                  </p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    {Number(dashboardData?.summary?.totalWeightKg || 0).toLocaleString('en-IN')} kg recorded weight
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
                    <span>Total Orders / Transactions</span>
                    <FileText size={16} className="text-[#064D2B]" />
                  </div>
                  <p className="text-2xl font-bold text-gray-900 mt-2">
                    {dashboardData?.summary?.totalTransactions || 0}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    Bills & sales entries
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
                    <span>Last Purchase Date</span>
                    <Calendar size={16} className="text-[#064D2B]" />
                  </div>
                  <p className="text-xl font-bold text-gray-900 mt-2">
                    {fmtDate(dashboardData?.summary?.lastPurchaseDate)}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    Most recent consignment date
                  </p>
                </div>
              </div>

              {/* Monthly Purchase Summary */}
              <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-gray-900">Monthly Purchase Summary</h2>
                    <p className="text-xs text-gray-500">Purchases vs payments across active months</p>
                  </div>
                  <button
                    onClick={() => onNavigate('Fruit-Wise Breakdown')}
                    className="text-xs font-semibold text-[#064D2B] hover:underline cursor-pointer"
                  >
                    Fruit Breakdown →
                  </button>
                </div>

                {(!dashboardData?.monthlySummary || dashboardData.monthlySummary.length === 0) ? (
                  <p className="text-xs text-gray-500 py-6 text-center">No monthly purchase records available yet.</p>
                ) : (
                  <div className="space-y-4">
                    {/* Simple Proportional Horizontal / Vertical SVG Bars */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                      <div className="space-y-2.5">
                        {(() => {
                          const maxVal = Math.max(...dashboardData.monthlySummary.map((m: any) => m.purchases), 1);
                          return dashboardData.monthlySummary.map((m: any) => (
                            <div key={m.month} className="text-xs">
                              <div className="flex justify-between font-medium text-gray-700 mb-1">
                                <span>{m.label} ({m.ordersCount} bills · {m.boxes} boxes)</span>
                                <span className="font-bold">{fmtCurrency(m.purchases)}</span>
                              </div>
                              <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden flex">
                                <div
                                  className="h-full bg-[#087A3E]"
                                  style={{ width: `${Math.min(100, (m.paid / maxVal) * 100)}%` }}
                                  title={`Paid: ${fmtCurrency(m.paid)}`}
                                />
                                <div
                                  className="h-full bg-amber-400"
                                  style={{ width: `${Math.min(100, (m.outstanding / maxVal) * 100)}%` }}
                                  title={`Outstanding: ${fmtCurrency(m.outstanding)}`}
                                />
                              </div>
                            </div>
                          ));
                        })()}
                        <div className="flex items-center gap-4 pt-1 text-[11px] text-gray-500">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#087A3E]" /> Paid
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-amber-400" /> Outstanding Balance
                          </span>
                        </div>
                      </div>

                      <div className="overflow-x-auto border border-gray-200 rounded-lg">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                            <tr>
                              <th className="px-3 py-2">Month</th>
                              <th className="px-3 py-2 text-right">Billed</th>
                              <th className="px-3 py-2 text-right">Paid</th>
                              <th className="px-3 py-2 text-right">Due</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {dashboardData.monthlySummary.map((m: any) => (
                              <tr key={m.month}>
                                <td className="px-3 py-2 font-medium text-gray-800">{m.label}</td>
                                <td className="px-3 py-2 text-right font-semibold">{fmtCurrency(m.purchases)}</td>
                                <td className="px-3 py-2 text-right text-emerald-700">{fmtCurrency(m.paid)}</td>
                                <td className="px-3 py-2 text-right text-red-700">{fmtCurrency(m.outstanding)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Recent Transactions & Recent Payment History */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-gray-900">Recent Transactions</h2>
                    <button
                      onClick={() => onNavigate('My Purchase History')}
                      className="text-xs font-semibold text-[#064D2B] hover:underline cursor-pointer"
                    >
                      View All →
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Bill #</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Fruits</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(dashboardData?.recentTransactions || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-6 text-center text-gray-500">
                              No transactions recorded yet.
                            </td>
                          </tr>
                        ) : (
                          dashboardData.recentTransactions.map((tx: any) => (
                            <tr
                              key={tx.id}
                              onClick={() => setSelectedTx(tx)}
                              className="hover:bg-gray-50 cursor-pointer"
                            >
                              <td className="px-3 py-2.5 font-semibold text-[#064D2B]">{tx.billNumber}</td>
                              <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(tx.date)}</td>
                              <td className="px-3 py-2.5 text-gray-800 max-w-[160px] truncate">{tx.fruitsSummary}</td>
                              <td className="px-3 py-2.5 text-right font-bold">{fmtCurrency(tx.totalAmount)}</td>
                              <td className="px-3 py-2.5">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadgeClass(tx.paymentStatus)}`}>
                                  {tx.paymentStatus}
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-gray-900">Recent Payment History</h2>
                    <button
                      onClick={() => onNavigate('Payment History')}
                      className="text-xs font-semibold text-[#064D2B] hover:underline cursor-pointer"
                    >
                      View All →
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Ref / Bill</th>
                          <th className="px-3 py-2">Mode</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(dashboardData?.recentPayments || []).length === 0 ? (
                          <tr>
                            <td colSpan={4} className="px-3 py-6 text-center text-gray-500">
                              No payments recorded yet.
                            </td>
                          </tr>
                        ) : (
                          dashboardData.recentPayments.map((p: any) => (
                            <tr key={p.id} className="hover:bg-gray-50">
                              <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(p.paymentDate)}</td>
                              <td className="px-3 py-2.5">
                                <div className="font-semibold text-gray-800">{p.paymentRef}</div>
                                <div className="text-[10px] text-gray-500">{p.relatedBill}</div>
                              </td>
                              <td className="px-3 py-2.5 text-gray-700">{p.paymentMode}</td>
                              <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                                {fmtCurrency(p.amountPaid)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SECTION 2: MY PURCHASE HISTORY */}
      {activePage === 'My Purchase History' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <h2 className="text-sm font-bold text-gray-900 mb-3">Filter Purchase History</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-gray-600 mb-1">From Date</label>
                <input
                  type="date"
                  value={pFilters.fromDate}
                  onChange={(e) => setPFilters({ ...pFilters, fromDate: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">To Date</label>
                <input
                  type="date"
                  value={pFilters.toDate}
                  onChange={(e) => setPFilters({ ...pFilters, toDate: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">Fruit</label>
                <select
                  value={pFilters.fruit}
                  onChange={(e) => setPFilters({ ...pFilters, fruit: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                >
                  <option value="ALL">All Fruits</option>
                  {(purchasesData?.availableFruits || []).map((fr: string) => (
                    <option key={fr} value={fr}>
                      {fr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">Payment Status</label>
                <select
                  value={pFilters.paymentStatus}
                  onChange={(e) => setPFilters({ ...pFilters, paymentStatus: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PAID">Paid</option>
                  <option value="PARTIAL">Partial</option>
                  <option value="PENDING">Pending</option>
                  <option value="OVERDUE">Overdue</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">Bill Number</label>
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-2.5 text-gray-400" />
                  <input
                    type="text"
                    placeholder="e.g. INV/SF/"
                    value={pFilters.billNumber}
                    onChange={(e) => setPFilters({ ...pFilters, billNumber: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg pl-7 pr-2.5 py-1.5"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Bill / Txn #</th>
                    <th className="px-3 py-3">Date</th>
                    <th className="px-3 py-3">Fruits Purchased</th>
                    <th className="px-3 py-3">Variety</th>
                    <th className="px-3 py-3 text-right">Boxes</th>
                    <th className="px-3 py-3 text-right">Weight</th>
                    <th className="px-3 py-3 text-right">Unit Price</th>
                    <th className="px-3 py-3 text-right">Total Amount</th>
                    <th className="px-3 py-3 text-right">Paid</th>
                    <th className="px-3 py-3 text-right">Balance</th>
                    <th className="px-3 py-3">Payment</th>
                    <th className="px-3 py-3">Txn Status</th>
                    <th className="px-3 py-3 text-center">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr>
                      <td colSpan={13} className="px-4 py-8 text-center text-gray-500">
                        Loading purchase history...
                      </td>
                    </tr>
                  ) : (purchasesData?.transactions || []).length === 0 ? (
                    <tr>
                      <td colSpan={13} className="px-4 py-8 text-center text-gray-500">
                        No purchase transactions found matching your filters.
                      </td>
                    </tr>
                  ) : (
                    purchasesData.transactions.map((tx: any) => {
                      const firstItem = tx.items?.[0];
                      const varieties = Array.from(new Set((tx.items || []).map((i: any) => i.variety).filter(Boolean))).join(', ');
                      const avgRate = firstItem ? fmtCurrency(firstItem.rate) : '—';
                      return (
                        <tr key={tx.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2.5 font-bold text-[#064D2B] whitespace-nowrap">{tx.billNumber}</td>
                          <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(tx.date)}</td>
                          <td className="px-3 py-2.5 font-medium text-gray-800 max-w-[180px]">
                            {(tx.items || []).map((i: any) => i.fruitName).join(', ') || tx.fruitsSummary}
                          </td>
                          <td className="px-3 py-2.5 text-gray-600">{varieties || 'Standard'}</td>
                          <td className="px-3 py-2.5 text-right font-medium">{tx.totalBoxes || '—'}</td>
                          <td className="px-3 py-2.5 text-right text-gray-600">
                            {tx.totalWeightKg > 0 ? `${tx.totalWeightKg} kg` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right text-gray-700">{avgRate}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-gray-900">{fmtCurrency(tx.totalAmount)}</td>
                          <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{fmtCurrency(tx.amountPaid)}</td>
                          <td className="px-3 py-2.5 text-right text-red-700 font-semibold">{fmtCurrency(tx.outstandingBalance)}</td>
                          <td className="px-3 py-2.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadgeClass(tx.paymentStatus)}`}>
                              {tx.paymentStatus}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-[11px] font-semibold text-gray-600">{tx.transactionStatus}</td>
                          <td className="px-3 py-2.5 text-center">
                            <button
                              onClick={() => setSelectedTx(tx)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-gray-300 hover:bg-gray-100 text-gray-700 cursor-pointer"
                            >
                              <Eye size={12} /> View
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: FRUIT-WISE BREAKDOWN */}
      {activePage === 'Fruit-Wise Breakdown' && (
        <div className="space-y-5">
          <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Apple size={16} className="text-[#064D2B]" /> Fruit-Wise Business Breakdown
              </h2>
              <p className="text-xs text-gray-500">Calculated from verified SAFAL transaction line items</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                value={fruitDateFilter.fromDate}
                onChange={(e) => setFruitDateFilter({ ...fruitDateFilter, fromDate: e.target.value })}
                className="border border-gray-300 rounded-lg px-2.5 py-1.5"
              />
              <span className="text-gray-400">to</span>
              <input
                type="date"
                value={fruitDateFilter.toDate}
                onChange={(e) => setFruitDateFilter({ ...fruitDateFilter, toDate: e.target.value })}
                className="border border-gray-300 rounded-lg px-2.5 py-1.5"
              />
            </div>
          </div>

          {/* Chart Card */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Purchase Value by Fruit & Variety</h3>
            {(fruitData?.fruitBreakdown || []).length === 0 ? (
              <p className="text-xs text-gray-500 py-6 text-center">No fruit purchase data recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {(() => {
                  const maxVal = Math.max(...fruitData.fruitBreakdown.map((f: any) => f.totalPurchaseValue), 1);
                  return fruitData.fruitBreakdown.map((f: any, idx: number) => (
                    <div key={`${f.fruitName}-${f.variety}-${idx}`} className="text-xs">
                      <div className="flex justify-between font-medium text-gray-800 mb-1">
                        <span>
                          {f.fruitName} <span className="text-gray-500">({f.variety})</span> ·{' '}
                          <span className="text-gray-600">{f.totalBoxes} boxes / {f.purchaseCount} orders</span>
                        </span>
                        <span className="font-bold text-[#064D2B]">{fmtCurrency(f.totalPurchaseValue)}</span>
                      </div>
                      <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#087A3E] rounded-full"
                          style={{ width: `${Math.max(3, (f.totalPurchaseValue / maxVal) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-4 py-3">Fruit Name</th>
                    <th className="px-4 py-3">Variety</th>
                    <th className="px-4 py-3 text-right">Total Boxes</th>
                    <th className="px-4 py-3 text-right">Total Qty / Weight</th>
                    <th className="px-4 py-3 text-right">Total Purchase Value</th>
                    <th className="px-4 py-3 text-right"># Purchases</th>
                    <th className="px-4 py-3">Last Purchase Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(fruitData?.fruitBreakdown || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-gray-500">
                        No fruit breakdown records found.
                      </td>
                    </tr>
                  ) : (
                    fruitData.fruitBreakdown.map((f: any, idx: number) => (
                      <tr key={idx} className="hover:bg-gray-50">
                        <td className="px-4 py-2.5 font-bold text-gray-900">{f.fruitName}</td>
                        <td className="px-4 py-2.5 text-gray-600">{f.variety}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">{f.totalBoxes}</td>
                        <td className="px-4 py-2.5 text-right text-gray-700">
                          {f.totalQuantity} units {f.totalWeightKg > 0 ? `(${f.totalWeightKg} kg)` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold text-[#064D2B]">{fmtCurrency(f.totalPurchaseValue)}</td>
                        <td className="px-4 py-2.5 text-right">{f.purchaseCount}</td>
                        <td className="px-4 py-2.5 text-gray-600">{fmtDate(f.lastPurchaseDate)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: MY BILLS & INVOICES */}
      {activePage === 'My Bills & Invoices' && (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-gray-900">My Bills & Official Tax Invoices</h2>
              <p className="text-xs text-gray-500">View itemized bills and download official SAFAL PDF invoices</p>
            </div>
            <span className="text-xs font-semibold text-gray-600">{(billsData?.bills || []).length} Invoices</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#064D2B] text-white font-semibold">
                <tr>
                  <th className="px-4 py-3">Invoice Number</th>
                  <th className="px-4 py-3">Bill Date</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Fruit Breakdown</th>
                  <th className="px-4 py-3 text-right">Total Bill</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Remaining Balance</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-gray-500">
                      Loading bills...
                    </td>
                  </tr>
                ) : (billsData?.bills || []).length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-gray-500">
                      No invoices generated for your account yet.
                    </td>
                  </tr>
                ) : (
                  billsData.bills.map((bill: any) => (
                    <tr key={bill.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 font-bold text-[#064D2B] whitespace-nowrap">{bill.billNumber}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(bill.date)}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(bill.dueDate)}</td>
                      <td className="px-4 py-3 text-gray-800 max-w-[200px] truncate">{bill.fruitsSummary}</td>
                      <td className="px-4 py-3 text-right font-bold">{fmtCurrency(bill.totalAmount)}</td>
                      <td className="px-4 py-3 text-right text-emerald-700 font-semibold">{fmtCurrency(bill.amountPaid)}</td>
                      <td className="px-4 py-3 text-right text-red-700 font-semibold">{fmtCurrency(bill.outstandingBalance)}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadgeClass(bill.paymentStatus)}`}>
                          {bill.paymentStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => handleOpenBillDetail(bill.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-gray-300 hover:bg-gray-100 text-gray-700 cursor-pointer"
                          >
                            <Eye size={12} /> View
                          </button>
                          {(bill.billProofUrl || (bill.payments || []).some((p: any) => p.proofUrl)) && (
                            <button
                              onClick={() => {
                                const proofList: any[] = [];
                                if (bill.billProofUrl) {
                                  proofList.push({
                                    id: `bill-${bill.id}`,
                                    url: bill.billProofUrl,
                                    amount: bill.totalAmount,
                                    paymentMode: 'BILL_COPY',
                                    notes: `Bill / Slip Proof for ${bill.billNumber}`,
                                    submittedBy: bill.recordedBy || 'SAFAL Billing',
                                    submittedAt: bill.date,
                                  });
                                }
                                for (const p of bill.payments || []) {
                                  if (p.proofUrl) {
                                    proofList.push({
                                      id: p.id,
                                      url: p.proofUrl,
                                      amount: p.amountPaid,
                                      paymentMode: p.paymentMode,
                                      reference: p.referenceNumber || p.paymentRef,
                                      notes: p.remarks || `Payment ${p.paymentRef}`,
                                      submittedBy: p.recordedByName,
                                      submittedAt: p.paymentDate,
                                    });
                                  }
                                }
                                setProofViewer({
                                  proofUrl: proofList[0]?.url || null,
                                  orderNumber: bill.billNumber,
                                  supplierName: buyerMeta?.businessName,
                                  amount: bill.amountPaid,
                                  pendingAmount: bill.outstandingBalance,
                                  proofs: proofList,
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                            >
                              <ImageIcon size={12} /> Proof
                            </button>
                          )}
                          <button
                            onClick={() => handleDownloadPdf(bill.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-[#064D2B] hover:bg-[#087A3E] text-white cursor-pointer"
                          >
                            <Download size={12} /> PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 5: PAYMENT HISTORY */}
      {activePage === 'Payment History' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-gray-600 mb-1">From Date</label>
              <input
                type="date"
                value={payFilter.fromDate}
                onChange={(e) => setPayFilter({ ...payFilter, fromDate: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">To Date</label>
              <input
                type="date"
                value={payFilter.toDate}
                onChange={(e) => setPayFilter({ ...payFilter, toDate: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Payment Mode</label>
              <select
                value={payFilter.paymentMode}
                onChange={(e) => setPayFilter({ ...payFilter, paymentMode: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
              >
                <option value="ALL">All Modes</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="CHEQUE">Cheque</option>
                <option value="RTGS">RTGS</option>
                <option value="NEFT">NEFT</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Search Ref / Bill</label>
              <input
                type="text"
                placeholder="Payment ref, UTR, or Bill #"
                value={payFilter.search}
                onChange={(e) => setPayFilter({ ...payFilter, search: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-900">Recorded Payment Ledger</h2>
              <span className="text-xs font-bold text-emerald-700">
                Total Filtered Paid: {fmtCurrency(paymentsData?.totalPaid)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-4 py-3">Payment Date</th>
                    <th className="px-4 py-3">Payment Ref / UTR</th>
                    <th className="px-4 py-3">Related Bill</th>
                    <th className="px-4 py-3 text-right">Amount Paid</th>
                    <th className="px-4 py-3">Mode</th>
                    <th className="px-4 py-3">Recorded By</th>
                    <th className="px-4 py-3">Remarks</th>
                    <th className="px-4 py-3 text-center">Proof</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(paymentsData?.payments || []).length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-gray-500">
                        No payment records found.
                      </td>
                    </tr>
                  ) : (
                    paymentsData.payments.map((p: any) => (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(p.paymentDate)}</td>
                        <td className="px-4 py-2.5">
                          <span className="font-bold text-gray-900">{p.paymentRef}</span>
                          {p.referenceNumber && <div className="text-[10px] text-gray-500">Ref: {p.referenceNumber}</div>}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-[#064D2B]">{p.relatedBill}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-emerald-700">{fmtCurrency(p.amountPaid)}</td>
                        <td className="px-4 py-2.5">{p.paymentMode}</td>
                        <td className="px-4 py-2.5 text-gray-700">{p.recordedByName}</td>
                        <td className="px-4 py-2.5 text-gray-600 max-w-[200px]">{p.remarks || '—'}</td>
                        <td className="px-4 py-2.5 text-center whitespace-nowrap">
                          {p.proofUrl ? (
                            <button
                              onClick={() =>
                                setProofViewer({
                                  proofUrl: p.proofUrl,
                                  orderNumber: `${p.paymentRef} (${p.relatedBill})`,
                                  supplierName: buyerMeta?.businessName,
                                  amount: p.amountPaid,
                                  paymentMode: p.paymentMode,
                                  notes: p.remarks || `Reference: ${p.referenceNumber || p.paymentRef}`,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                            >
                              <ImageIcon size={12} /> View Proof
                            </button>
                          ) : (
                            <span className="text-[11px] text-gray-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 6: OUTSTANDING DUES */}
      {activePage === 'Outstanding Dues' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-gray-500">
                Total Authoritative Outstanding Balance
              </span>
              <p
                className={`text-3xl font-extrabold mt-1 ${
                  Number(duesData?.totalOutstandingBalance || 0) > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {fmtCurrency(duesData?.totalOutstandingBalance)}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                Total Billed: {fmtCurrency(duesData?.totalPurchaseValue)} · Total Paid: {fmtCurrency(duesData?.totalAmountPaid)}
              </p>
            </div>
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3.5 py-2.5 text-xs text-gray-600 max-w-sm">
              <div className="font-semibold text-gray-800 flex items-center gap-1.5 mb-0.5">
                <AlertCircle size={14} className="text-[#064D2B]" /> Official SAFAL Ledger
              </div>
              Balances are computed directly from authorized billing &amp; payment entries. Contact SAFAL Accounts for remittance queries.
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-4 py-3">Bill Number</th>
                    <th className="px-4 py-3">Bill Date</th>
                    <th className="px-4 py-3">Due Date</th>
                    <th className="px-4 py-3 text-right">Original Amount</th>
                    <th className="px-4 py-3 text-right">Amount Paid</th>
                    <th className="px-4 py-3 text-right">Outstanding Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-center">Bill Copy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(duesData?.dues || []).length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-emerald-700 font-semibold">
                        <CheckCircle2 size={20} className="inline mr-1.5" /> No outstanding dues! All bills are settled.
                      </td>
                    </tr>
                  ) : (
                    duesData.dues.map((d: any) => (
                      <tr key={d.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3 font-bold text-[#064D2B]">{d.billNumber}</td>
                        <td className="px-4 py-3 text-gray-600">{fmtDate(d.date)}</td>
                        <td className="px-4 py-3 text-gray-600">{fmtDate(d.dueDate)}</td>
                        <td className="px-4 py-3 text-right font-medium">{fmtCurrency(d.totalAmount)}</td>
                        <td className="px-4 py-3 text-right text-emerald-700 font-semibold">{fmtCurrency(d.amountPaid)}</td>
                        <td className="px-4 py-3 text-right font-bold text-red-700">{fmtCurrency(d.outstandingBalance)}</td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadgeClass(d.paymentStatus)}`}>
                            {d.paymentStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          {d.invoiceId ? (
                            <button
                              onClick={() => handleDownloadPdf(d.invoiceId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-[#064D2B] text-white hover:bg-[#087A3E] cursor-pointer"
                            >
                              <Download size={12} /> PDF
                            </button>
                          ) : (
                            <button
                              onClick={() => setSelectedTx(d)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-gray-300 text-gray-700 cursor-pointer"
                            >
                              <Eye size={12} /> View
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 7: MY PROFILE */}
      {activePage === 'My Profile' && (
        <div className="bg-white border border-gray-200 rounded-xl p-5 sm:p-6 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-gray-200 pb-3">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <UserCheck size={16} className="text-[#064D2B]" /> Registered Buyer Profile
            </h2>
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadgeClass(profileData?.status || 'ACTIVE')}`}>
              {profileData?.status || 'ACTIVE'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-1">
            <div>
              <span className="text-gray-500 block">Buyer Code</span>
              <strong className="text-gray-900">{profileData?.buyerCode || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Category</span>
              <strong className="text-gray-900">{profileData?.category || 'WHOLESALER'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Business Name</span>
              <strong className="text-gray-900">{profileData?.businessName || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Owner / Contact Person</span>
              <strong className="text-gray-900">{profileData?.contactPerson || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Mobile Number</span>
              <strong className="text-gray-900">{profileData?.mobile || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Email Address</span>
              <strong className="text-gray-900">{profileData?.email || user?.email || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Area / City</span>
              <strong className="text-gray-900">{[profileData?.area, profileData?.city].filter(Boolean).join(', ') || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">GSTIN</span>
              <strong className="text-gray-900">{profileData?.gstNumber || 'Not Provided'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Aadhaar Card Number</span>
              <strong className="text-gray-900 font-mono">
                {profileData?.aadharNumber
                  ? `XXXX-XXXX-${String(profileData.aadharNumber).slice(-4)}`
                  : 'Not Provided'}
              </strong>
              {profileData?.aadharDocUrl && (
                <button
                  type="button"
                  onClick={() => setProofViewer({ proofUrl: profileData.aadharDocUrl, orderNumber: `Aadhaar Copy - ${profileData.buyerCode}`, supplierName: profileData.businessName })}
                  className="ml-2 text-[11px] font-semibold text-[#064D2B] underline cursor-pointer"
                >
                  View Copy
                </button>
              )}
            </div>
            <div>
              <span className="text-gray-500 block">PAN Card Number</span>
              <strong className="text-gray-900 font-mono">{profileData?.panNumber || 'Not Provided'}</strong>
              {profileData?.panDocUrl && (
                <button
                  type="button"
                  onClick={() => setProofViewer({ proofUrl: profileData.panDocUrl, orderNumber: `PAN Copy - ${profileData.buyerCode}`, supplierName: profileData.businessName })}
                  className="ml-2 text-[11px] font-semibold text-[#064D2B] underline cursor-pointer"
                >
                  View Copy
                </button>
              )}
            </div>
            <div>
              <span className="text-gray-500 block">Fruit / Agriculture Market Certificate</span>
              <strong className="text-gray-900">{profileData?.marketCertNumber || 'Optional / Not Provided'}</strong>
              {profileData?.marketCertUrl && (
                <button
                  type="button"
                  onClick={() => setProofViewer({ proofUrl: profileData.marketCertUrl, orderNumber: `Market Certificate - ${profileData.buyerCode}`, supplierName: profileData.businessName })}
                  className="ml-2 text-[11px] font-semibold text-[#064D2B] underline cursor-pointer"
                >
                  View Copy
                </button>
              )}
            </div>
            <div>
              <span className="text-gray-500 block">Registration Date</span>
              <strong className="text-gray-900">{fmtDate(profileData?.registrationDate)}</strong>
            </div>
            <div className="sm:col-span-2">
              <span className="text-gray-500 block">Business Address</span>
              <strong className="text-gray-900">{profileData?.address || '—'}</strong>
            </div>
            <div>
              <span className="text-gray-500 block">Assigned SAFAL Staff</span>
              <strong className="text-gray-900">
                {profileData?.assignedEmployee
                  ? `${profileData.assignedEmployee.fullName} (${profileData.assignedEmployee.employeeId})`
                  : 'Central Desk'}
              </strong>
            </div>
          </div>
        </div>
      )}

      {/* READ-ONLY TRANSACTION DETAIL MODAL */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl max-w-2xl w-full p-5 shadow-xl border border-gray-200 my-8">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-gray-900">Transaction {selectedTx.billNumber}</h3>
                <p className="text-xs text-gray-500">
                  Date: {fmtDate(selectedTx.date)} · Status: {selectedTx.paymentStatus}
                </p>
              </div>
              <button onClick={() => setSelectedTx(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="overflow-x-auto border border-gray-200 rounded-lg mb-4">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-gray-700 font-semibold border-b border-gray-200">
                  <tr>
                    <th className="px-3 py-2">Fruit / Item</th>
                    <th className="px-3 py-2">Variety</th>
                    <th className="px-3 py-2 text-right">Qty & Unit</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(selectedTx.items || []).map((it: any, i: number) => (
                    <tr key={i}>
                      <td className="px-3 py-2 font-semibold text-gray-900">{it.fruitName}</td>
                      <td className="px-3 py-2 text-gray-600">{it.variety}</td>
                      <td className="px-3 py-2 text-right">
                        {it.quantity} {it.unit}
                      </td>
                      <td className="px-3 py-2 text-right">{fmtCurrency(it.rate)}</td>
                      <td className="px-3 py-2 text-right font-bold">{fmtCurrency(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-gray-50 p-3.5 rounded-lg border border-gray-200">
              <div>
                <p className="text-gray-500">Recorded By: <strong className="text-gray-800">{selectedTx.recordedBy || 'SAFAL Staff'}</strong></p>
                {selectedTx.notes && <p className="text-gray-600 mt-1">Notes: {selectedTx.notes}</p>}
              </div>
              <div className="space-y-1 text-right">
                <div className="flex justify-between">
                  <span className="text-gray-600">Total Bill Amount:</span>
                  <strong>{fmtCurrency(selectedTx.totalAmount)}</strong>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Amount Paid:</span>
                  <strong>{fmtCurrency(selectedTx.amountPaid)}</strong>
                </div>
                <div className="flex justify-between text-red-700 text-sm border-t border-gray-200 pt-1">
                  <span>Outstanding Balance:</span>
                  <strong>{fmtCurrency(selectedTx.outstandingBalance)}</strong>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {(selectedTx.billProofUrl || (selectedTx.payments || []).some((p: any) => p.proofUrl)) && (
                <button
                  onClick={() => {
                    const list: any[] = [];
                    if (selectedTx.billProofUrl) {
                      list.push({
                        id: `bill-${selectedTx.id}`,
                        url: selectedTx.billProofUrl,
                        amount: selectedTx.totalAmount,
                        paymentMode: 'BILL_COPY',
                        notes: `Bill / Slip Proof for ${selectedTx.billNumber}`,
                        submittedBy: selectedTx.recordedBy || 'SAFAL Billing',
                        submittedAt: selectedTx.date,
                      });
                    }
                    for (const p of selectedTx.payments || []) {
                      if (p.proofUrl) {
                        list.push({
                          id: p.id,
                          url: p.proofUrl,
                          amount: p.amountPaid,
                          paymentMode: p.paymentMode,
                          reference: p.referenceNumber || p.paymentRef,
                          notes: p.remarks || `Payment ${p.paymentRef}`,
                          submittedBy: p.recordedByName,
                          submittedAt: p.paymentDate,
                        });
                      }
                    }
                    setProofViewer({
                      proofUrl: list[0]?.url || null,
                      orderNumber: selectedTx.billNumber,
                      supplierName: buyerMeta?.businessName,
                      amount: selectedTx.amountPaid,
                      pendingAmount: selectedTx.outstandingBalance,
                      proofs: list,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  <ImageIcon size={13} /> View Attached Proof
                </button>
              )}
              {selectedTx.invoiceId && (
                <button
                  onClick={() => handleDownloadPdf(selectedTx.invoiceId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#064D2B] text-white hover:bg-[#087A3E] cursor-pointer"
                >
                  <Download size={13} /> Download Invoice PDF
                </button>
              )}
              <button
                onClick={() => setSelectedTx(null)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 text-gray-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* READ-ONLY INVOICE DETAIL MODAL */}
      {selectedBill && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl max-w-2xl w-full p-5 shadow-xl border border-gray-200 my-8">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-[#064D2B]">Tax Invoice {selectedBill.invoiceNumber}</h3>
                <p className="text-xs text-gray-500">
                  Bill Date: {fmtDate(selectedBill.invoiceDate)} · Due Date: {fmtDate(selectedBill.dueDate)}
                </p>
              </div>
              <button onClick={() => setSelectedBill(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="overflow-x-auto border border-gray-200 rounded-lg mb-4">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Description / Fruit</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(selectedBill.items || []).map((it: any, i: number) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2">{i + 1}</td>
                      <td className="px-3 py-2 font-semibold">{it.description}</td>
                      <td className="px-3 py-2 text-right">
                        {it.quantity} {it.unit}
                      </td>
                      <td className="px-3 py-2 text-right">{fmtCurrency(it.rate)}</td>
                      <td className="px-3 py-2 text-right font-bold">{fmtCurrency(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="text-xs space-y-1 max-w-xs ml-auto bg-gray-50 p-3 rounded-lg border border-gray-200">
              <div className="flex justify-between">
                <span>Subtotal:</span>
                <strong>{fmtCurrency(selectedBill.subtotal)}</strong>
              </div>
              <div className="flex justify-between">
                <span>GST ({Number(selectedBill.taxRate || 0)}%):</span>
                <strong>{fmtCurrency(selectedBill.taxAmount)}</strong>
              </div>
              {Number(selectedBill.freightShipping || 0) > 0 && (
                <div className="flex justify-between">
                  <span>Freight:</span>
                  <strong>{fmtCurrency(selectedBill.freightShipping)}</strong>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold border-t border-gray-200 pt-1">
                <span>Grand Total:</span>
                <span>{fmtCurrency(selectedBill.grandTotal)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>Paid:</span>
                <span>{fmtCurrency(selectedBill.amountPaid)}</span>
              </div>
              <div className="flex justify-between text-red-700 font-bold">
                <span>Remaining Balance:</span>
                <span>{fmtCurrency(selectedBill.balanceDue)}</span>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {(selectedBill.billProofUrl || (selectedBill.payments || []).some((p: any) => p.proofUrl)) && (
                <button
                  onClick={() => {
                    const list: any[] = [];
                    if (selectedBill.billProofUrl) {
                      list.push({
                        id: `bill-${selectedBill.id}`,
                        url: selectedBill.billProofUrl,
                        amount: selectedBill.grandTotal,
                        paymentMode: 'BILL_COPY',
                        notes: `Bill Proof for ${selectedBill.invoiceNumber}`,
                        submittedBy: selectedBill.createdByName || 'SAFAL Billing',
                        submittedAt: selectedBill.invoiceDate,
                      });
                    }
                    for (const p of selectedBill.payments || []) {
                      if (p.proofUrl) {
                        list.push({
                          id: p.id,
                          url: p.proofUrl,
                          amount: p.amountPaid,
                          paymentMode: p.paymentMode,
                          reference: p.referenceNumber || p.paymentRef,
                          notes: p.remarks || `Payment ${p.paymentRef}`,
                          submittedBy: p.recordedByName,
                          submittedAt: p.paymentDate,
                        });
                      }
                    }
                    setProofViewer({
                      proofUrl: list[0]?.url || null,
                      orderNumber: selectedBill.invoiceNumber,
                      supplierName: buyerMeta?.businessName,
                      amount: selectedBill.amountPaid,
                      pendingAmount: selectedBill.balanceDue,
                      proofs: list,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  <ImageIcon size={13} /> View Proof
                </button>
              )}
              <button
                onClick={() => handleDownloadPdf(selectedBill.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#064D2B] text-white hover:bg-[#087A3E] cursor-pointer"
              >
                <Download size={13} /> Download Official PDF
              </button>
              <button
                onClick={() => setSelectedBill(null)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 text-gray-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {proofViewer && (
        <ProofViewerModal
          proofUrl={proofViewer.proofUrl}
          orderNumber={proofViewer.orderNumber}
          supplierName={proofViewer.supplierName}
          amount={proofViewer.amount}
          pendingAmount={proofViewer.pendingAmount}
          paymentMode={proofViewer.paymentMode}
          notes={proofViewer.notes}
          proofs={proofViewer.proofs}
          canApprove={false}
          onClose={() => setProofViewer(null)}
        />
      )}
    </div>
  );
};
