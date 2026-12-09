import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserPlus,
  ShoppingBag,
  PhoneCall,
  Calendar,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  CreditCard,
  Award,
  Bell,
  Search,
  RefreshCw,
  Plus,
  Eye,
  X,
  ArrowRight,
  Package,
  MapPin,
  Apple,
} from 'lucide-react';
import { api } from '../services/api';

export type SalesEmployeeSection =
  | 'Dashboard'
  | 'My Buyers & Leads'
  | 'Buyer CRM & Follow-ups'
  | 'Order Requests'
  | 'My Performance';

interface SalesEmployeePageProps {
  activePage: string;
  onNavigate?: (page: string) => void;
  onNotify: (msg: string) => void;
}

const LEAD_STATUS_OPTIONS = [
  'NEW_LEAD',
  'CONTACTED',
  'INTERESTED',
  'NEGOTIATION',
  'INACTIVE_BUYER',
  'LOST_LEAD',
];

export const SalesEmployeePage: React.FC<SalesEmployeePageProps> = ({
  activePage,
  onNotify,
}) => {
  const resolveTabFromPage = (page: string): SalesEmployeeSection => {
    if (page === 'Sales: My Buyers & Leads') return 'My Buyers & Leads';
    if (page === 'Sales: Buyer CRM & Follow-ups') return 'Buyer CRM & Follow-ups';
    if (page === 'Sales: Order Requests') return 'Order Requests';
    if (page === 'Sales: My Performance') return 'My Performance';
    return 'Dashboard';
  };

  const [tab, setTab] = useState<SalesEmployeeSection>(() => resolveTabFromPage(activePage));
  useEffect(() => {
    setTab(resolveTabFromPage(activePage));
  }, [activePage]);

  // Date filters
  const [dateRange, setDateRange] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  // Data state
  const [loading, setLoading] = useState<boolean>(true);
  const [dashData, setDashData] = useState<any>(null);
  const [buyers, setBuyers] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [followUps, setFollowUps] = useState<any[]>([]);
  const [orderRequests, setOrderRequests] = useState<any[]>([]);
  const [performanceData, setPerformanceData] = useState<any>(null);
  const [mySalaryData, setMySalaryData] = useState<any>(null);

  // Filters
  const [buyerSearch, setBuyerSearch] = useState('');
  const [leadStatusFilter, setLeadStatusFilter] = useState('ALL');
  const [followUpStatusFilter, setFollowUpStatusFilter] = useState('ALL');
  const [buyersSubTab, setBuyersSubTab] = useState<'buyers' | 'leads'>('buyers');

  // Detailed Assigned Buyer Dossier Modal
  const [selectedBuyerDossier, setSelectedBuyerDossier] = useState<any>(null);
  const [dossierTab, setDossierTab] = useState<'overview' | 'purchases' | 'bills' | 'payments' | 'followups' | 'timeline'>('overview');
  const [dossierLoading, setDossierLoading] = useState(false);

  // Modals
  const [showAddLeadModal, setShowAddLeadModal] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [submittingLead, setSubmittingLead] = useState(false);
  const [leadForm, setLeadForm] = useState({
    businessName: '',
    ownerName: '',
    mobile: '',
    email: '',
    address: '',
    city: '',
    area: '',
    gstNumber: '',
    interestedFruits: '',
    interestedVarieties: '',
    estPurchaseVolume: '',
    estMonthlyValue: '',
    leadSource: 'DIRECT_VISIT',
    initialContactDate: new Date().toISOString().slice(0, 10),
    nextFollowUpDate: '',
    notes: '',
  });

  const [showFollowUpModal, setShowFollowUpModal] = useState(false);
  const [followUpError, setFollowUpError] = useState('');
  const [submittingFollowUp, setSubmittingFollowUp] = useState(false);
  const [followUpForm, setFollowUpForm] = useState({
    targetType: 'BUYER' as 'BUYER' | 'LEAD',
    buyerId: '',
    leadId: '',
    activityType: 'CALL',
    subject: '',
    scheduledAt: new Date().toISOString().slice(0, 16),
    nextFollowUpDate: '',
    expectedOrderDate: '',
    status: 'PENDING',
    discussionNotes: '',
    buyerRequirements: '',
    interestedVarieties: '',
    priceDiscussion: '',
    outcome: '',
  });

  const [showOrderRequestModal, setShowOrderRequestModal] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderForm, setOrderForm] = useState({
    buyerId: '',
    fruitName: 'Kashmir Apples',
    variety: '',
    quantity: '50',
    boxes: '50',
    unit: 'BOX',
    expectedRate: '1500',
    deliveryLocation: '',
    expectedDeliveryDate: '',
    notes: '',
  });

  const fmtInr = (n: number = 0) =>
    '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

  const loadAllData = useCallback(async () => {
    setLoading(true);
    try {
      const dateParams: Record<string, string> = { dateRange };
      if (dateRange === 'custom') {
        if (fromDate) dateParams.fromDate = fromDate;
        if (toDate) dateParams.toDate = toDate;
      }

      const [dashRes, buyersRes, fuRes, ordRes, perfRes, salRes] = await Promise.all([
        api.getSalesEmployeeDashboard(dateParams),
        api.getMySalesBuyersAndLeads(),
        api.getMySalesFollowUps(),
        api.getMySalesOrderRequests(),
        api.getMySalesPerformance(dateParams),
        api.getMySalary().catch(() => null),
      ]);

      setDashData(dashRes);
      setBuyers(buyersRes?.buyers || []);
      setLeads(buyersRes?.leads || []);
      setFollowUps(fuRes?.followUps || []);
      setOrderRequests(ordRes?.orderRequests || []);
      setPerformanceData(perfRes);
      if (salRes?.mySalary) setMySalaryData(salRes.mySalary);
    } catch (err: any) {
      console.error('Failed to load Sales Employee workspace:', err);
    } finally {
      setLoading(false);
    }
  }, [dateRange, fromDate, toDate]);

  useEffect(() => {
    loadAllData();
    const onLiveSync = (e: any) => {
      if (e?.detail?.type === 'BUYER_UPDATED') {
        loadAllData();
      }
    };
    window.addEventListener('safal_live_sync', onLiveSync);
    return () => window.removeEventListener('safal_live_sync', onLiveSync);
  }, [loadAllData]);

  const openBuyerDossier = async (buyerId: string) => {
    setDossierLoading(true);
    setDossierTab('overview');
    try {
      const res = await api.getAssignedBuyerDetailForEmployee(buyerId);
      setSelectedBuyerDossier(res);
    } catch (err: any) {
      onNotify(err.message || 'Unable to load buyer dossier');
    } finally {
      setDossierLoading(false);
    }
  };

  const handleRegisterLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeadError('');
    setSubmittingLead(true);
    try {
      const res = await api.registerSalesLead(leadForm);
      onNotify(res.message || 'Sales lead registered');
      setShowAddLeadModal(false);
      setLeadForm({
        businessName: '',
        ownerName: '',
        mobile: '',
        email: '',
        address: '',
        city: '',
        area: '',
        gstNumber: '',
        interestedFruits: '',
        interestedVarieties: '',
        estPurchaseVolume: '',
        estMonthlyValue: '',
        leadSource: 'DIRECT_VISIT',
        initialContactDate: new Date().toISOString().slice(0, 10),
        nextFollowUpDate: '',
        notes: '',
      });
      await loadAllData();
    } catch (err: any) {
      setLeadError(err.message || 'Failed to register lead');
    } finally {
      setSubmittingLead(false);
    }
  };

  const handleUpdateLeadStatus = async (leadId: string, status: string) => {
    try {
      let lostReason: string | undefined;
      if (status === 'LOST_LEAD') {
        const input = window.prompt('Enter lost reason (e.g. Competitor pricing, Seasonal pause):');
        if (input === null) return;
        lostReason = input;
      }
      await api.updateMySalesLeadStatus(leadId, { status, lostReason });
      onNotify(`Lead status updated to ${status.replace(/_/g, ' ')}`);
      await loadAllData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to update lead status');
    }
  };

  const handleCreateFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFollowUpError('');
    setSubmittingFollowUp(true);
    try {
      const payload = {
        buyerId: followUpForm.targetType === 'BUYER' ? followUpForm.buyerId : null,
        leadId: followUpForm.targetType === 'LEAD' ? followUpForm.leadId : null,
        activityType: followUpForm.activityType,
        subject: followUpForm.subject,
        scheduledAt: followUpForm.scheduledAt,
        nextFollowUpDate: followUpForm.nextFollowUpDate || null,
        expectedOrderDate: followUpForm.expectedOrderDate || null,
        status: followUpForm.status,
        discussionNotes: followUpForm.discussionNotes,
        buyerRequirements: followUpForm.buyerRequirements,
        interestedVarieties: followUpForm.interestedVarieties,
        priceDiscussion: followUpForm.priceDiscussion,
        outcome: followUpForm.outcome,
      };
      const res = await api.createMySalesFollowUp(payload);
      onNotify(res.message || 'Follow-up saved');
      setShowFollowUpModal(false);
      await loadAllData();
    } catch (err: any) {
      setFollowUpError(err.message || 'Failed to save follow-up');
    } finally {
      setSubmittingFollowUp(false);
    }
  };

  const handleFollowUpAction = async (id: string, action: 'COMPLETED' | 'RESCHEDULED' | 'CANCELLED') => {
    try {
      if (action === 'COMPLETED') {
        const outcome = window.prompt('Outcome / discussion summary (optional):') || 'Follow-up completed';
        await api.updateMySalesFollowUp(id, { status: 'COMPLETED', outcome });
        onNotify('Follow-up marked Completed! Verified performance points awarded.');
      } else if (action === 'RESCHEDULED') {
        const nextDate = window.prompt('Enter next date (YYYY-MM-DD):', new Date(Date.now() + 86400000).toISOString().slice(0, 10));
        if (!nextDate) return;
        await api.updateMySalesFollowUp(id, { status: 'RESCHEDULED', scheduledAt: `${nextDate}T10:00:00` });
        onNotify(`Follow-up rescheduled to ${nextDate}`);
      } else {
        await api.updateMySalesFollowUp(id, { status: 'CANCELLED' });
        onNotify('Follow-up cancelled');
      }
      await loadAllData();
    } catch (err: any) {
      onNotify(err.message || 'Action failed');
    }
  };

  const handleCreateOrderRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError('');
    setSubmittingOrder(true);
    try {
      const res = await api.createMySalesOrderRequest(orderForm);
      onNotify(res.message || 'Order request submitted for Admin approval');
      setShowOrderRequestModal(false);
      await loadAllData();
    } catch (err: any) {
      setOrderError(err.message || 'Failed to submit order request');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const s = dashData?.summary || {};
  const unreadNotifs = (dashData?.notifications || []).filter((n: any) => !n.isRead);

  const filteredBuyers = buyers.filter((b) => {
    const q = buyerSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      b.businessName?.toLowerCase().includes(q) ||
      b.buyerCode?.toLowerCase().includes(q) ||
      b.contactPerson?.toLowerCase().includes(q) ||
      b.mobile?.includes(q) ||
      b.area?.toLowerCase().includes(q) ||
      b.city?.toLowerCase().includes(q)
    );
  });

  const filteredLeads = leads.filter((l) => {
    if (leadStatusFilter !== 'ALL' && l.status !== leadStatusFilter) return false;
    const q = buyerSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      l.businessName?.toLowerCase().includes(q) ||
      l.ownerName?.toLowerCase().includes(q) ||
      l.leadCode?.toLowerCase().includes(q) ||
      l.mobile?.includes(q)
    );
  });

  const filteredFollowUps = followUps.filter(
    (f) => followUpStatusFilter === 'ALL' || f.status === followUpStatusFilter
  );

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
            SAFAL ERP · SALES EMPLOYEE &amp; BUYER CRM
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900 mt-0.5 font-['Manrope']">
            {dashData?.employee
              ? `${dashData.employee.fullName} (${dashData.employee.employeeId})`
              : 'Sales Employee Workspace'}
          </h1>
          <p className="text-xs text-gray-500">
            {dashData?.employee?.designation || 'Sales Executive'} · Assigned Buyer Portfolio, CRM Follow-ups &amp; Verified Order Requests
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setLeadError('');
              setShowAddLeadModal(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#087A3E] hover:bg-[#065d30] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus size={14} /> Register Buyer Lead
          </button>
          <button
            type="button"
            onClick={() => {
              setFollowUpError('');
              setFollowUpForm((f) => ({
                ...f,
                buyerId: buyers[0]?.id || '',
                leadId: leads[0]?.id || '',
              }));
              setShowFollowUpModal(true);
            }}
            className="px-3.5 py-2 rounded-xl border border-emerald-700 text-emerald-900 hover:bg-emerald-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <PhoneCall size={14} /> Schedule Follow-up
          </button>
          <button
            type="button"
            onClick={() => {
              setOrderError('');
              setOrderForm((f) => ({ ...f, buyerId: buyers[0]?.id || '' }));
              setShowOrderRequestModal(true);
            }}
            className="px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> New Order Request
          </button>
          <button
            type="button"
            onClick={loadAllData}
            className="p-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-600 cursor-pointer"
            title="Refresh records"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Navigation Tabs + Date Range Filter */}
      <div className="bg-white rounded-2xl border border-gray-200 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['Dashboard', 'My Buyers & Leads', 'Buyer CRM & Follow-ups', 'Order Requests', 'My Performance'] as SalesEmployeeSection[]).map(
            (t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  tab === t
                    ? 'bg-[#087A3E] text-white'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {t}
              </button>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Calendar size={14} className="text-emerald-700" />
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="px-2.5 py-1.5 border border-gray-300 rounded-lg font-semibold bg-white"
          >
            <option value="all">All Time</option>
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
            <option value="fy">This Financial Year</option>
            <option value="custom">Custom Date Range</option>
          </select>
          {dateRange === 'custom' && (
            <>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2 py-1 border border-gray-300 rounded-lg"
              />
              <span className="text-gray-400">to</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2 py-1 border border-gray-300 rounded-lg"
              />
            </>
          )}
        </div>
      </div>

      {/* Alert strip for Overdue Follow-ups / Notifications */}
      {(Number(s.overdueFollowUps || 0) > 0 || unreadNotifs.length > 0) && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-950 font-semibold">
            <AlertTriangle size={16} className="text-amber-700 flex-shrink-0" />
            <span>
              {s.overdueFollowUps > 0
                ? `You have ${s.overdueFollowUps} overdue buyer follow-up(s) and ${s.pendingFollowUps || 0} pending follow-up(s).`
                : `${unreadNotifs.length} new sales notification(s).`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {s.overdueFollowUps > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTab('Buyer CRM & Follow-ups');
                  setFollowUpStatusFilter('OVERDUE');
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-bold cursor-pointer"
              >
                View Overdue CRM
              </button>
            )}
            {unreadNotifs.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await api.markMySalesNotificationsRead();
                  loadAllData();
                }}
                className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-amber-900 text-xs font-bold cursor-pointer"
              >
                Mark Alerts Read ({unreadNotifs.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* ======================================================
          TAB 1: SALES EMPLOYEE DASHBOARD
          ====================================================== */}
      {tab === 'Dashboard' && (
        <div className="space-y-5">
          {/* 11 Real ERP Overview Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {[
              { label: 'My Total Buyers', value: s.myTotalBuyers ?? 0, tone: 'bg-white border-gray-200 text-gray-900' },
              { label: 'New Leads', value: s.newLeads ?? 0, tone: 'bg-white border-gray-200 text-gray-900' },
              { label: 'Active Buyers', value: s.activeBuyers ?? 0, tone: 'bg-emerald-50 border-emerald-200 text-emerald-950' },
              { label: 'Converted Buyers', value: s.convertedBuyers ?? 0, tone: 'bg-emerald-50 border-emerald-200 text-emerald-950' },
              { label: 'Total Verified Sales', value: fmtInr(s.totalVerifiedSales), tone: 'bg-[#064D2B] border-[#064D2B] text-white' },
              { label: 'Monthly Sales', value: fmtInr(s.monthlySales), tone: 'bg-white border-gray-200 text-emerald-900' },
              { label: 'Total Boxes Sold', value: s.totalBoxesSold ?? 0, tone: 'bg-white border-gray-200 text-gray-900' },
              { label: 'Repeat Buyers', value: s.repeatBuyers ?? 0, tone: 'bg-white border-gray-200 text-emerald-800' },
              { label: 'Pending Follow-ups', value: s.pendingFollowUps ?? 0, tone: 'bg-white border-gray-200 text-amber-800' },
              { label: 'Overdue Follow-ups', value: s.overdueFollowUps ?? 0, tone: s.overdueFollowUps > 0 ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-white border-gray-200 text-gray-900' },
              { label: 'Outstanding Buyer Dues', value: fmtInr(s.outstandingBuyerDues), tone: 'bg-amber-50 border-amber-200 text-amber-950' },
              { label: 'Performance Points', value: `${dashData?.points?.monthlyPoints ?? 0} pts (Mo)`, tone: 'bg-white border-gray-200 text-emerald-900' },
            ].map((card) => (
              <div key={card.label} className={`p-3.5 rounded-2xl border shadow-2xs ${card.tone}`}>
                <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">{card.label}</div>
                <div className="text-lg sm:text-xl font-extrabold mt-1 font-mono">{card.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Assigned Buyers Quick Portfolio */}
            <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-gray-100 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Assigned Buyers Portfolio</h3>
                  <p className="text-xs text-gray-500">Synced live with SAFAL Billing &amp; Buyer Portal</p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('My Buyers & Leads')}
                  className="text-xs font-bold text-emerald-800 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  View All <ArrowRight size={13} />
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                    <tr>
                      <th className="py-2.5 px-4">Buyer</th>
                      <th className="py-2.5 px-3">Area / City</th>
                      <th className="py-2.5 px-3 text-right">Verified Sales</th>
                      <th className="py-2.5 px-3 text-right">Due Balance</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-4 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {buyers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-gray-400">
                          No buyers assigned yet. Register a new buyer lead or ask Admin to assign buyers.
                        </td>
                      </tr>
                    ) : (
                      buyers.slice(0, 6).map((b: any) => (
                        <tr key={b.id} className="hover:bg-emerald-50/30">
                          <td className="py-2.5 px-4">
                            <div className="font-bold text-gray-900">{b.businessName}</div>
                            <div className="text-[11px] font-mono text-gray-500">{b.buyerCode} · {b.mobile}</div>
                          </td>
                          <td className="py-2.5 px-3 text-gray-700">{b.area || b.city || '—'}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(b.verifiedSales)}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-700">{fmtInr(b.outstandingBalance)}</td>
                          <td className="py-2.5 px-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${b.totalTransactions >= 2 ? 'bg-emerald-100 text-emerald-800' : b.totalTransactions === 1 ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-700'}`}>
                              {b.repeatPurchaseStatus}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            <button
                              type="button"
                              onClick={() => openBuyerDossier(b.id)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-bold text-[11px] cursor-pointer"
                            >
                              Open Dossier
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Upcoming CRM Follow-ups & Alerts */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-xs p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900">CRM Reminders &amp; Alerts</h3>
                <button
                  type="button"
                  onClick={() => setTab('Buyer CRM & Follow-ups')}
                  className="text-xs font-bold text-emerald-800 hover:underline cursor-pointer"
                >
                  Open CRM
                </button>
              </div>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(dashData?.upcomingFollowUps || []).length === 0 ? (
                  <p className="text-xs text-gray-400 py-6 text-center">No pending follow-ups.</p>
                ) : (
                  dashData.upcomingFollowUps.map((f: any) => (
                    <div key={f.id} className="p-2.5 rounded-xl border border-gray-200 bg-gray-50/70 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-gray-900">
                          {f.buyer?.businessName || f.lead?.businessName}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${f.status === 'OVERDUE' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                          {f.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-600 line-clamp-2">{f.discussionNotes}</p>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] font-mono text-gray-500">
                          {new Date(f.scheduledAt).toLocaleDateString('en-IN')}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleFollowUpAction(f.id, 'COMPLETED')}
                          className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Mark Complete ✓
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Salary Credit Status (Cash vs Online) */}
          {mySalaryData && (
            <div className="bg-white rounded-2xl border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase text-emerald-700">My Payroll &amp; Salary Credit Status</div>
                <div className="text-sm font-extrabold text-gray-900 mt-0.5">
                  Base Salary: {fmtInr(mySalaryData.baseWageRate)} · Total Paid: {fmtInr(mySalaryData.totalPaid)}
                </div>
              </div>
              {mySalaryData.latestPayment ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-900 font-bold">
                    Salary Credited ({mySalaryData.latestPayment.payPeriod}): {fmtInr(mySalaryData.latestPayment.amount)}
                  </span>
                  <span className={`px-3 py-1 rounded-full font-extrabold ${
                    mySalaryData.latestPayment.paymentCategory === 'CASH'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-[#087A3E] text-white'
                  }`}>
                    {mySalaryData.latestPayment.paymentCategory === 'CASH'
                      ? 'Cash Payment'
                      : `Online Payment (${mySalaryData.latestPayment.paymentMethod})`}
                  </span>
                </div>
              ) : (
                <span className="px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
                  Salary Status: {mySalaryData.latestStatus ? mySalaryData.latestStatus.replace('_', ' ') : 'Pending Credit'}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* ======================================================
          TAB 2: MY BUYERS & LEADS
          ====================================================== */}
      {tab === 'My Buyers & Leads' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBuyersSubTab('buyers')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  buyersSubTab === 'buyers' ? 'bg-[#087A3E] text-white' : 'bg-gray-100 text-gray-700'
                }`}
              >
                My Customers / Assigned Buyers ({buyers.length})
              </button>
              <button
                type="button"
                onClick={() => setBuyersSubTab('leads')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  buyersSubTab === 'leads' ? 'bg-[#087A3E] text-white' : 'bg-gray-100 text-gray-700'
                }`}
              >
                My Sales Leads Pipeline ({leads.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {buyersSubTab === 'leads' && (
                <select
                  value={leadStatusFilter}
                  onChange={(e) => setLeadStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="ALL">All Lead Statuses</option>
                  {[...LEAD_STATUS_OPTIONS, 'CONVERTED', 'ACTIVE_BUYER'].map((st) => (
                    <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              )}
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search name, code, mobile, area..."
                  value={buyerSearch}
                  onChange={(e) => setBuyerSearch(e.target.value)}
                  className="pl-8 pr-3 py-1.5 border border-gray-300 rounded-lg text-xs w-60"
                />
              </div>
            </div>
          </div>

          {buyersSubTab === 'buyers' ? (
            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                    <tr>
                      <th className="py-3 px-4">Buyer Code &amp; Business</th>
                      <th className="py-3 px-3">Contact, Area &amp; Reg Date</th>
                      <th className="py-3 px-3 text-right">POs / Txns</th>
                      <th className="py-3 px-3 text-right">Boxes</th>
                      <th className="py-3 px-3 text-right">Purchase Value</th>
                      <th className="py-3 px-3 text-right">Outstanding Due</th>
                      <th className="py-3 px-3">Last Purchase</th>
                      <th className="py-3 px-3">Status &amp; Repeat</th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredBuyers.length === 0 ? (
                      <tr><td colSpan={9} className="py-10 text-center text-gray-400">No assigned buyers matched your search.</td></tr>
                    ) : (
                      filteredBuyers.map((b: any) => (
                        <tr key={b.id} className="hover:bg-emerald-50/30">
                          <td className="py-3 px-4">
                            <div className="font-bold text-gray-900">{b.businessName}</div>
                            <div className="text-[11px] font-mono text-gray-500">{b.buyerCode} · {b.category}</div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-gray-800">{b.contactPerson} · {b.mobile}</div>
                            <div className="text-[11px] text-gray-500">
                              {b.area || b.villageTown || b.city || '—'} · Reg: {b.registrationDate ? new Date(b.registrationDate).toLocaleDateString('en-IN') : '—'}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold">{b.totalPurchaseOrders ?? b.totalTransactions}</td>
                          <td className="py-3 px-3 text-right font-mono">{b.boxesPurchased}</td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(b.lifetimeSales)}</td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-rose-700">{fmtInr(b.outstandingBalance)}</td>
                          <td className="py-3 px-3 text-gray-600 whitespace-nowrap">
                            {b.lastPurchaseDate ? new Date(b.lastPurchaseDate).toLocaleDateString('en-IN') : '—'}
                          </td>
                          <td className="py-3 px-3 space-y-0.5">
                            <span className={`block w-fit px-2 py-0.5 rounded-full text-[10px] font-bold ${b.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-gray-100 text-gray-600'}`}>
                              {b.status || 'ACTIVE'}
                            </span>
                            <span className={`block w-fit px-2 py-0.5 rounded-full text-[10px] font-bold ${b.isInactiveByPeriod ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`}>
                              {b.isInactiveByPeriod ? `Inactive (${b.daysSinceLastPurchase}d)` : b.repeatPurchaseStatus}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openBuyerDossier(b.id)}
                                className="px-2.5 py-1 rounded-lg bg-[#087A3E] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Business View
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOrderForm((f) => ({ ...f, buyerId: b.id, deliveryLocation: b.city || b.area || '' }));
                                  setShowOrderRequestModal(true);
                                }}
                                className="px-2 py-1 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 text-[11px] font-semibold cursor-pointer"
                              >
                                + Order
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
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                    <tr>
                      <th className="py-3 px-4">Lead &amp; Business</th>
                      <th className="py-3 px-3">Owner &amp; Mobile</th>
                      <th className="py-3 px-3">Interests &amp; Est. Value</th>
                      <th className="py-3 px-3">Source / Follow-up</th>
                      <th className="py-3 px-3">Lead Status</th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredLeads.length === 0 ? (
                      <tr><td colSpan={6} className="py-10 text-center text-gray-400">No leads found. Click "Register Buyer Lead" above to add one.</td></tr>
                    ) : (
                      filteredLeads.map((l: any) => (
                        <tr key={l.id} className="hover:bg-emerald-50/30">
                          <td className="py-3 px-4">
                            <div className="font-bold text-gray-900">{l.businessName}</div>
                            <div className="text-[11px] font-mono text-gray-500">{l.leadCode} · {l.area || l.city || '—'}</div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-gray-800">{l.ownerName}</div>
                            <div className="text-[11px] font-mono text-gray-500">{l.mobile}</div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-gray-800 font-medium">{l.estPurchaseVolume || '—'}</div>
                            <div className="text-[11px] font-mono text-emerald-800 font-bold">
                              Est. {l.estMonthlyValue ? fmtInr(l.estMonthlyValue) : '—'}/mo
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-[11px] font-semibold text-gray-700">{l.leadSource?.replace(/_/g, ' ')}</div>
                            <div className="text-[10px] text-gray-500">
                              Next: {l.nextFollowUpDate ? new Date(l.nextFollowUpDate).toLocaleDateString('en-IN') : 'Not scheduled'}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            {l.convertedBuyer ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                {l.status.replace(/_/g, ' ')} ({l.convertedBuyer.buyerCode})
                              </span>
                            ) : (
                              <select
                                value={l.status}
                                onChange={(e) => handleUpdateLeadStatus(l.id, e.target.value)}
                                className="px-2 py-1 border border-gray-300 rounded-lg text-[11px] font-bold bg-white"
                              >
                                {LEAD_STATUS_OPTIONS.map((st) => (
                                  <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                setFollowUpForm((f) => ({
                                  ...f,
                                  targetType: 'LEAD',
                                  leadId: l.id,
                                  subject: `Follow-up: ${l.businessName}`,
                                }));
                                setShowFollowUpModal(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-900 font-bold text-[11px] cursor-pointer"
                            >
                              + Follow-up
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ======================================================
          TAB 3: BUYER CRM & FOLLOW-UPS
          ====================================================== */}
      {tab === 'Buyer CRM & Follow-ups' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {['ALL', 'PENDING', 'OVERDUE', 'COMPLETED', 'RESCHEDULED', 'CANCELLED'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFollowUpStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    followUpStatusFilter === st ? 'bg-[#087A3E] text-white' : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setFollowUpError('');
                setShowFollowUpModal(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> Log / Schedule Follow-Up
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Type &amp; Schedule</th>
                    <th className="py-3 px-3">Buyer / Lead</th>
                    <th className="py-3 px-3">Discussion Notes &amp; Price</th>
                    <th className="py-3 px-3">Requirements / Order Date</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredFollowUps.length === 0 ? (
                    <tr><td colSpan={6} className="py-10 text-center text-gray-400">No CRM follow-up records found.</td></tr>
                  ) : (
                    filteredFollowUps.map((f: any) => (
                      <tr key={f.id} className="hover:bg-emerald-50/30">
                        <td className="py-3 px-4">
                          <div className="font-bold text-gray-900">{f.activityType}</div>
                          <div className="text-[11px] font-mono text-gray-500">
                            {new Date(f.scheduledAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-gray-900">{f.buyer?.businessName || f.lead?.businessName}</div>
                          <div className="text-[11px] font-mono text-gray-500">{f.buyer?.buyerCode || f.lead?.leadCode}</div>
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="text-gray-800">{f.discussionNotes}</div>
                          {f.priceDiscussion && <div className="text-[11px] text-emerald-800 font-semibold mt-0.5">Price: {f.priceDiscussion}</div>}
                          {f.outcome && <div className="text-[11px] text-gray-500 mt-0.5">Outcome: {f.outcome}</div>}
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-gray-700">{f.buyerRequirements || f.interestedVarieties || '—'}</div>
                          {f.expectedOrderDate && (
                            <div className="text-[10px] font-mono text-emerald-700">
                              Exp. Order: {new Date(f.expectedOrderDate).toLocaleDateString('en-IN')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            f.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-800' :
                            f.status === 'OVERDUE' ? 'bg-rose-100 text-rose-800' :
                            f.status === 'CANCELLED' ? 'bg-gray-100 text-gray-600' :
                            'bg-amber-100 text-amber-900'
                          }`}>
                            {f.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          {f.status !== 'COMPLETED' && f.status !== 'CANCELLED' ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleFollowUpAction(f.id, 'COMPLETED')}
                                className="px-2 py-1 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Complete
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFollowUpAction(f.id, 'RESCHEDULED')}
                                className="px-2 py-1 rounded border border-gray-300 text-gray-700 text-[10px] font-semibold cursor-pointer"
                              >
                                Reschedule
                              </button>
                            </div>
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

      {/* ======================================================
          TAB 4: ORDER REQUESTS
          ====================================================== */}
      {tab === 'Order Requests' && (
        <div className="space-y-4">
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950">
            <span>
              <strong>Workflow Integrity:</strong> Order requests submitted here require Admin approval. Unapproved requests are tracked separately and are <strong>never counted as completed sales revenue</strong> until officially invoiced.
            </span>
            <button
              type="button"
              onClick={() => {
                setOrderError('');
                setShowOrderRequestModal(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> Create Order Request
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Request # &amp; Date</th>
                    <th className="py-3 px-3">Buyer</th>
                    <th className="py-3 px-3">Product &amp; Qty</th>
                    <th className="py-3 px-3 text-right">Exp. Rate</th>
                    <th className="py-3 px-3 text-right">Est. Total</th>
                    <th className="py-3 px-3">Status / Official Bill</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {orderRequests.length === 0 ? (
                    <tr><td colSpan={6} className="py-10 text-center text-gray-400">No order requests submitted yet.</td></tr>
                  ) : (
                    orderRequests.map((reqItem: any) => (
                      <tr key={reqItem.id} className="hover:bg-emerald-50/30">
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-gray-900">{reqItem.requestNumber}</div>
                          <div className="text-[11px] text-gray-500">{new Date(reqItem.createdAt).toLocaleDateString('en-IN')}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-gray-900">{reqItem.buyer?.businessName}</div>
                          <div className="text-[11px] font-mono text-gray-500">{reqItem.buyer?.buyerCode} · {reqItem.deliveryLocation || '—'}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-gray-900">{reqItem.fruitName} {reqItem.variety ? `(${reqItem.variety})` : ''}</div>
                          <div className="text-[11px] font-mono text-gray-500">{reqItem.quantity} {reqItem.unit} ({reqItem.boxes || 0} boxes)</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono">{fmtInr(reqItem.expectedRate)}</td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-emerald-900">{fmtInr(reqItem.estimatedTotal)}</td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            reqItem.status === 'CONVERTED_TO_INVOICE' || reqItem.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' :
                            reqItem.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' :
                            'bg-amber-100 text-amber-900'
                          }`}>
                            {reqItem.status.replace(/_/g, ' ')}
                          </span>
                          {reqItem.linkedInvoice && (
                            <div className="text-[11px] font-mono font-bold text-emerald-800 mt-1">
                              Bill: {reqItem.linkedInvoice.invoiceNumber} ({fmtInr(reqItem.linkedInvoice.grandTotal)})
                            </div>
                          )}
                          {reqItem.reviewComments && (
                            <div className="text-[10px] text-gray-500 mt-0.5">Note: {reqItem.reviewComments}</div>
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

      {/* ======================================================
          TAB 5: MY PERFORMANCE
          ====================================================== */}
      {tab === 'My Performance' && (
        <div className="space-y-5">
          {/* Revenue Reconciliation Box (Strictly separates Expected vs Completed) */}
          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
            <h3 className="text-sm font-bold text-gray-900 mb-3">
              Pipeline vs. Verified ERP Financial Separation
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Lead Pipeline Value (Est.)', val: performanceData?.financialSeparation?.leadPipelineValue, tone: 'bg-gray-50 text-gray-800' },
                { label: 'Expected Pending Orders', val: performanceData?.financialSeparation?.expectedPendingOrdersValue, tone: 'bg-amber-50 text-amber-900' },
                { label: 'Approved Orders', val: performanceData?.financialSeparation?.approvedOrdersValue, tone: 'bg-blue-50 text-blue-900' },
                { label: 'Completed Verified Sales', val: performanceData?.financialSeparation?.completedSalesValue, tone: 'bg-emerald-50 text-emerald-900' },
                { label: 'Collected Payments', val: performanceData?.financialSeparation?.collectedPaymentsValue, tone: 'bg-emerald-100 text-emerald-950' },
                { label: 'Outstanding Dues', val: performanceData?.financialSeparation?.outstandingAmountsValue, tone: 'bg-rose-50 text-rose-900' },
              ].map((item) => (
                <div key={item.label} className={`p-3 rounded-xl border border-gray-200 ${item.tone}`}>
                  <div className="text-[10px] font-bold uppercase opacity-80">{item.label}</div>
                  <div className="text-base font-extrabold font-mono mt-1">{fmtInr(item.val)}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Fruit-wise Sales */}
            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Fruit-Wise Verified Sales</h3>
              <div className="space-y-2.5">
                {(performanceData?.fruitWiseSales || []).length === 0 ? (
                  <p className="text-xs text-gray-400 py-6 text-center">No fruit sales recorded in selected range.</p>
                ) : (
                  performanceData.fruitWiseSales.map((f: any) => {
                    const maxRev = Math.max(1, ...(performanceData.fruitWiseSales || []).map((x: any) => x.revenue));
                    const pct = Math.round((f.revenue / maxRev) * 100);
                    return (
                      <div key={f.fruit} className="space-y-1 text-xs">
                        <div className="flex justify-between font-semibold">
                          <span>{f.fruit}</span>
                          <span className="font-mono font-bold text-emerald-800">{fmtInr(f.revenue)} ({f.boxes} boxes)</span>
                        </div>
                        <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                          <div className="h-full bg-[#087A3E] rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Area-wise Sales */}
            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Area-Wise Sales &amp; Outstanding</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 text-gray-600 uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3">Area</th>
                      <th className="py-2 px-3 text-right">Buyers</th>
                      <th className="py-2 px-3 text-right">Verified Sales</th>
                      <th className="py-2 px-3 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(performanceData?.areaWiseSales || []).map((a: any) => (
                      <tr key={a.area}>
                        <td className="py-2 px-3 font-semibold text-gray-900">{a.area}</td>
                        <td className="py-2 px-3 text-right font-mono">{a.buyers}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(a.revenue)}</td>
                        <td className="py-2 px-3 text-right font-mono text-rose-700">{fmtInr(a.due)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Performance Points Ledger */}
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900">
                Verified Performance Points History · Total: {performanceData?.totalPoints ?? 0} pts
              </h3>
              <span className="text-xs text-gray-500">
                Retention: {performanceData?.metrics?.buyerRetentionRate ?? 0}% · Follow-up Completion: {performanceData?.metrics?.followUpCompletionRate ?? 100}%
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4">Date &amp; Month</th>
                    <th className="py-2.5 px-3">Activity Type</th>
                    <th className="py-2.5 px-3">Verified Reference / Reason</th>
                    <th className="py-2.5 px-3 text-right">Points</th>
                    <th className="py-2.5 px-4">Incentive Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(performanceData?.pointsHistory || []).length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-gray-400">No verified performance points recorded yet.</td></tr>
                  ) : (
                    performanceData.pointsHistory.map((p: any) => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-4 font-mono text-gray-600">{new Date(p.createdAt).toLocaleDateString('en-IN')} ({p.monthYear})</td>
                        <td className="py-2.5 px-3 font-bold text-gray-800">{p.activityType}</td>
                        <td className="py-2.5 px-3 text-gray-700">{p.reason}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-extrabold text-emerald-800">+{p.points}</td>
                        <td className="py-2.5 px-4"><span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10px] font-bold">{p.status}</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          MODAL: REGISTER NEW SALES LEAD
          ====================================================== */}
      {showAddLeadModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleRegisterLead} className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="text-lg font-extrabold text-gray-900">Register New Potential Buyer Lead</h2>
                <p className="text-xs text-gray-500">Duplicates across existing Buyers &amp; Leads are automatically detected. Leads convert only upon a verified transaction.</p>
              </div>
              <button type="button" onClick={() => setShowAddLeadModal(false)} className="text-gray-400 hover:text-gray-700 cursor-pointer"><X size={20} /></button>
            </div>
            {leadError && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">{leadError}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Buyer / Business Name *</label>
                <input required value={leadForm.businessName} onChange={(e) => setLeadForm({ ...leadForm, businessName: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="e.g. Sri Balaji Fruit Traders" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Owner Name *</label>
                <input required value={leadForm.ownerName} onChange={(e) => setLeadForm({ ...leadForm, ownerName: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Mobile Number *</label>
                <input required value={leadForm.mobile} onChange={(e) => setLeadForm({ ...leadForm, mobile: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="10-digit mobile" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Email</label>
                <input type="email" value={leadForm.email} onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-gray-700 mb-1">Business Address</label>
                <input value={leadForm.address} onChange={(e) => setLeadForm({ ...leadForm, address: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">City</label>
                <input value={leadForm.city} onChange={(e) => setLeadForm({ ...leadForm, city: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Area / Market Yard</label>
                <input value={leadForm.area} onChange={(e) => setLeadForm({ ...leadForm, area: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">GST Number (if applicable)</label>
                <input value={leadForm.gstNumber} onChange={(e) => setLeadForm({ ...leadForm, gstNumber: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Source of Lead</label>
                <select value={leadForm.leadSource} onChange={(e) => setLeadForm({ ...leadForm, leadSource: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="DIRECT_VISIT">Direct Market Visit</option>
                  <option value="REFERRAL">Buyer Referral</option>
                  <option value="COLD_CALL">Cold Call</option>
                  <option value="MARKET_SURVEY">Market Survey</option>
                  <option value="INBOUND">Inbound Inquiry</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Interested Fruits (comma separated)</label>
                <input value={leadForm.interestedFruits} onChange={(e) => setLeadForm({ ...leadForm, interestedFruits: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="Apples, Pomegranate, Oranges" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Interested Varieties</label>
                <input value={leadForm.interestedVarieties} onChange={(e) => setLeadForm({ ...leadForm, interestedVarieties: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="Royal Delicious, Kinnaur" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Estimated Purchase Volume</label>
                <input value={leadForm.estPurchaseVolume} onChange={(e) => setLeadForm({ ...leadForm, estPurchaseVolume: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="e.g. 200 Boxes/Month" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Estimated Monthly Business (₹)</label>
                <input type="number" value={leadForm.estMonthlyValue} onChange={(e) => setLeadForm({ ...leadForm, estMonthlyValue: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="300000" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Initial Contact Date</label>
                <input type="date" value={leadForm.initialContactDate} onChange={(e) => setLeadForm({ ...leadForm, initialContactDate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Next Follow-up Date</label>
                <input type="date" value={leadForm.nextFollowUpDate} onChange={(e) => setLeadForm({ ...leadForm, nextFollowUpDate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-gray-700 mb-1">Notes</label>
                <textarea rows={2} value={leadForm.notes} onChange={(e) => setLeadForm({ ...leadForm, notes: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddLeadModal(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={submittingLead} className="px-5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                {submittingLead ? 'Checking & Saving...' : 'Register Lead'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================================================
          MODAL: SCHEDULE / LOG BUYER FOLLOW-UP
          ====================================================== */}
      {showFollowUpModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleCreateFollowUp} className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-xl space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 className="text-lg font-extrabold text-gray-900">CRM Follow-Up &amp; Discussion Log</h2>
              <button type="button" onClick={() => setShowFollowUpModal(false)} className="text-gray-400 hover:text-gray-700 cursor-pointer"><X size={20} /></button>
            </div>
            {followUpError && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">{followUpError}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Record For</label>
                <select value={followUpForm.targetType} onChange={(e) => setFollowUpForm({ ...followUpForm, targetType: e.target.value as any })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="BUYER">Assigned Buyer</option>
                  <option value="LEAD">Sales Lead</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Select {followUpForm.targetType === 'BUYER' ? 'Buyer' : 'Lead'} *</label>
                {followUpForm.targetType === 'BUYER' ? (
                  <select required value={followUpForm.buyerId} onChange={(e) => setFollowUpForm({ ...followUpForm, buyerId: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                    <option value="">-- Choose Buyer --</option>
                    {buyers.map((b) => <option key={b.id} value={b.id}>{b.buyerCode} · {b.businessName}</option>)}
                  </select>
                ) : (
                  <select required value={followUpForm.leadId} onChange={(e) => setFollowUpForm({ ...followUpForm, leadId: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                    <option value="">-- Choose Lead --</option>
                    {leads.map((l) => <option key={l.id} value={l.id}>{l.leadCode} · {l.businessName}</option>)}
                  </select>
                )}
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Activity Type</label>
                <select value={followUpForm.activityType} onChange={(e) => setFollowUpForm({ ...followUpForm, activityType: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="CALL">Phone Call</option>
                  <option value="MEETING">In-Person Meeting</option>
                  <option value="VISIT">Market Visit</option>
                  <option value="REMINDER">Reminder</option>
                  <option value="QUOTATION">Rate / Quotation Shared</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Scheduled Date &amp; Time</label>
                <input type="datetime-local" value={followUpForm.scheduledAt} onChange={(e) => setFollowUpForm({ ...followUpForm, scheduledAt: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Expected Order Date</label>
                <input type="date" value={followUpForm.expectedOrderDate} onChange={(e) => setFollowUpForm({ ...followUpForm, expectedOrderDate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Initial Status</label>
                <select value={followUpForm.status} onChange={(e) => setFollowUpForm({ ...followUpForm, status: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="PENDING">Pending (Scheduled)</option>
                  <option value="COMPLETED">Completed (+Points)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Interested Fruit Varieties</label>
                <input value={followUpForm.interestedVarieties} onChange={(e) => setFollowUpForm({ ...followUpForm, interestedVarieties: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Price Discussions</label>
                <input value={followUpForm.priceDiscussion} onChange={(e) => setFollowUpForm({ ...followUpForm, priceDiscussion: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="e.g. ₹1,550/box CIF" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-gray-700 mb-1">Buyer Requirements</label>
                <input value={followUpForm.buyerRequirements} onChange={(e) => setFollowUpForm({ ...followUpForm, buyerRequirements: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="Box count, cold-chain specs, delivery window..." />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-gray-700 mb-1">Discussion Notes *</label>
                <textarea required rows={3} value={followUpForm.discussionNotes} onChange={(e) => setFollowUpForm({ ...followUpForm, discussionNotes: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowFollowUpModal(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={submittingFollowUp} className="px-5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                {submittingFollowUp ? 'Saving...' : 'Save Follow-Up'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================================================
          MODAL: CREATE ORDER REQUEST (PENDING APPROVAL)
          ====================================================== */}
      {showOrderRequestModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleCreateOrderRequest} className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-xl space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="text-lg font-extrabold text-gray-900">Submit Buyer Order Request</h2>
                <p className="text-xs text-gray-500">Submitted to Admin for approval &amp; official SAFAL invoicing.</p>
              </div>
              <button type="button" onClick={() => setShowOrderRequestModal(false)} className="text-gray-400 hover:text-gray-700 cursor-pointer"><X size={20} /></button>
            </div>
            {orderError && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">{orderError}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-bold text-gray-700 mb-1">Assigned Buyer *</label>
                <select required value={orderForm.buyerId} onChange={(e) => setOrderForm({ ...orderForm, buyerId: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="">-- Select Assigned Buyer --</option>
                  {buyers.map((b) => <option key={b.id} value={b.id}>{b.buyerCode} · {b.businessName} ({b.city || b.area || 'Buyer'})</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Fruit *</label>
                <input required value={orderForm.fruitName} onChange={(e) => setOrderForm({ ...orderForm, fruitName: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Variety</label>
                <input value={orderForm.variety} onChange={(e) => setOrderForm({ ...orderForm, variety: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="e.g. Royal Delicious" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Quantity *</label>
                <input required type="number" step="0.01" value={orderForm.quantity} onChange={(e) => setOrderForm({ ...orderForm, quantity: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Unit *</label>
                <select value={orderForm.unit} onChange={(e) => setOrderForm({ ...orderForm, unit: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="BOX">BOX</option>
                  <option value="KG">KG</option>
                  <option value="CRATE">CRATE</option>
                  <option value="TON">TON</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Number of Boxes</label>
                <input type="number" value={orderForm.boxes} onChange={(e) => setOrderForm({ ...orderForm, boxes: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Expected Rate (₹ per unit) *</label>
                <input required type="number" step="0.01" value={orderForm.expectedRate} onChange={(e) => setOrderForm({ ...orderForm, expectedRate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div className="sm:col-span-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                <span className="font-bold text-emerald-900">Estimated Order Value (Pending Approval):</span>
                <span className="font-mono font-extrabold text-sm text-emerald-950">
                  {fmtInr(Number(orderForm.quantity || 0) * Number(orderForm.expectedRate || 0))}
                </span>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Delivery Location</label>
                <input value={orderForm.deliveryLocation} onChange={(e) => setOrderForm({ ...orderForm, deliveryLocation: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Expected Delivery Date</label>
                <input type="date" value={orderForm.expectedDeliveryDate} onChange={(e) => setOrderForm({ ...orderForm, expectedDeliveryDate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-gray-700 mb-1">Notes</label>
                <textarea rows={2} value={orderForm.notes} onChange={(e) => setOrderForm({ ...orderForm, notes: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowOrderRequestModal(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={submittingOrder} className="px-5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                {submittingOrder ? 'Submitting...' : 'Submit for Approval'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================================================
          MODAL: ASSIGNED BUYER DETAILED BUSINESS DOSSIER
          ====================================================== */}
      {(selectedBuyerDossier || dossierLoading) && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            {dossierLoading ? (
              <div className="py-12 text-center text-xs font-bold text-emerald-800">Loading Buyer Business Dossier...</div>
            ) : selectedBuyerDossier && (
              <>
                <div className="flex items-start justify-between border-b border-gray-100 pb-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-emerald-700">
                      Read-Only Linked Buyer Portal Financial Dossier · {selectedBuyerDossier.buyer.buyerCode}
                    </span>
                    <h2 className="text-xl font-extrabold text-gray-900">{selectedBuyerDossier.buyer.businessName}</h2>
                    <p className="text-xs text-gray-500">
                      Owner: {selectedBuyerDossier.buyer.contactPerson} · {selectedBuyerDossier.buyer.mobile} · {selectedBuyerDossier.buyer.area || selectedBuyerDossier.buyer.city || '—'} · {selectedBuyerDossier.summary.repeatPurchaseStatus}
                    </p>
                  </div>
                  <button type="button" onClick={() => setSelectedBuyerDossier(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer"><X size={20} /></button>
                </div>

                {/* Dossier Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-[10px] font-bold text-emerald-800 uppercase">Verified Sales</div>
                    <div className="text-base font-extrabold font-mono text-emerald-950">{fmtInr(selectedBuyerDossier.summary.totalPurchaseValue)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                    <div className="text-[10px] font-bold text-gray-500 uppercase">Amount Paid</div>
                    <div className="text-base font-extrabold font-mono text-gray-900">{fmtInr(selectedBuyerDossier.summary.totalAmountPaid)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-[10px] font-bold text-rose-800 uppercase">Outstanding</div>
                    <div className="text-base font-extrabold font-mono text-rose-900">{fmtInr(selectedBuyerDossier.summary.outstandingBalance)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-gray-200">
                    <div className="text-[10px] font-bold text-gray-500 uppercase">Boxes / Txns</div>
                    <div className="text-base font-extrabold font-mono text-gray-900">{selectedBuyerDossier.summary.totalBoxesPurchased} / {selectedBuyerDossier.summary.totalTransactions}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-gray-200">
                    <div className="text-[10px] font-bold text-gray-500 uppercase">Last Purchase</div>
                    <div className="text-xs font-bold text-gray-900 mt-1">
                      {selectedBuyerDossier.summary.lastPurchaseDate ? new Date(selectedBuyerDossier.summary.lastPurchaseDate).toLocaleDateString('en-IN') : 'None'}
                    </div>
                  </div>
                </div>

                {/* Dossier Tabs */}
                <div className="flex flex-wrap gap-1.5 border-b border-gray-100 pb-2 text-xs">
                  {(['overview', 'purchases', 'bills', 'payments', 'followups', 'timeline'] as const).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => setDossierTab(dt)}
                      className={`px-3 py-1.5 rounded-lg font-bold capitalize cursor-pointer ${
                        dossierTab === dt ? 'bg-[#087A3E] text-white' : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      {dt}
                    </button>
                  ))}
                </div>

                {dossierTab === 'overview' && (
                  <div className="space-y-3 text-xs">
                    <h4 className="font-bold text-gray-900">Fruit-Wise Breakdown</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(selectedBuyerDossier.fruitBreakdown || []).map((f: any, idx: number) => (
                        <div key={idx} className="p-2.5 rounded-xl border border-gray-200 flex justify-between items-center">
                          <div>
                            <div className="font-bold text-gray-900">{f.fruitName} ({f.variety || 'Standard'})</div>
                            <div className="text-[11px] text-gray-500">{f.totalBoxes} boxes · {f.purchaseCount} orders</div>
                          </div>
                          <div className="font-mono font-bold text-emerald-800">{fmtInr(f.totalPurchaseValue)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {dossierTab === 'purchases' && (
                  <div className="space-y-2 text-xs">
                    {(selectedBuyerDossier.transactions || []).map((t: any) => (
                      <div key={t.id} className="p-3 rounded-xl border border-gray-200 flex justify-between items-center">
                        <div>
                          <div className="font-bold font-mono text-gray-900">{t.billNumber} · {new Date(t.date).toLocaleDateString('en-IN')}</div>
                          <div className="text-[11px] text-gray-600">{t.fruitsSummary}</div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="font-bold text-gray-900">{fmtInr(t.totalAmount)}</div>
                          <div className="text-[11px] text-rose-700">Due: {fmtInr(t.outstandingBalance)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {(dossierTab === 'bills' || dossierTab === 'payments') && !selectedBuyerDossier.canViewFinancials && (
                  <div className="p-6 text-center text-xs text-amber-800 bg-amber-50 rounded-xl border border-amber-200">
                    Detailed invoice &amp; payment financial access is restricted by Admin permissions.
                  </div>
                )}

                {dossierTab === 'bills' && selectedBuyerDossier.canViewFinancials && (
                  <div className="space-y-2 text-xs">
                    {(selectedBuyerDossier.bills || []).map((b: any) => (
                      <div key={b.id} className="p-3 rounded-xl border border-gray-200 flex justify-between items-center">
                        <div>
                          <div className="font-mono font-bold text-gray-900">{b.billNumber}</div>
                          <div className="text-[11px] text-gray-500">Due {b.dueDate ? new Date(b.dueDate).toLocaleDateString('en-IN') : '—'} · {b.paymentStatus}</div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="font-bold">{fmtInr(b.totalAmount)}</div>
                          <div className="text-[11px] text-rose-700">Bal: {fmtInr(b.outstandingBalance)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {dossierTab === 'payments' && selectedBuyerDossier.canViewFinancials && (
                  <div className="space-y-2 text-xs">
                    {(selectedBuyerDossier.payments || []).map((p: any) => (
                      <div key={p.id} className="p-3 rounded-xl border border-gray-200 flex justify-between items-center">
                        <div>
                          <div className="font-mono font-bold text-gray-900">{p.paymentRef} ({p.paymentMode})</div>
                          <div className="text-[11px] text-gray-500">{new Date(p.paymentDate).toLocaleDateString('en-IN')} · Ref: {p.referenceNumber || '—'}</div>
                        </div>
                        <div className="font-mono font-bold text-emerald-800">{fmtInr(p.amountPaid)}</div>
                      </div>
                    ))}
                  </div>
                )}

                {dossierTab === 'followups' && (
                  <div className="space-y-2 text-xs">
                    {(selectedBuyerDossier.followUps || []).map((f: any) => (
                      <div key={f.id} className="p-3 rounded-xl border border-gray-200">
                        <div className="flex justify-between font-bold">
                          <span>{f.activityType} · {new Date(f.scheduledAt).toLocaleDateString('en-IN')}</span>
                          <span>{f.status}</span>
                        </div>
                        <p className="text-gray-700 mt-1">{f.discussionNotes}</p>
                      </div>
                    ))}
                  </div>
                )}

                {dossierTab === 'timeline' && (
                  <div className="space-y-2 text-xs max-h-64 overflow-y-auto">
                    {(selectedBuyerDossier.timeline || []).map((ev: any) => (
                      <div key={ev.id} className="p-2.5 rounded-lg border border-gray-200 flex justify-between items-center">
                        <div>
                          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-[10px] font-bold mr-2">{ev.type}</span>
                          <span className="font-semibold text-gray-800">{ev.title}</span>
                        </div>
                        <span className="text-[11px] font-mono text-gray-500">{new Date(ev.date).toLocaleDateString('en-IN')}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
