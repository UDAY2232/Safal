import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserPlus,
  TrendingUp,
  Award,
  CheckCircle2,
  X,
  RefreshCw,
  ArrowRightLeft,
  Sliders,
  AlertTriangle,
  Calendar,
  ClipboardCheck,
  BarChart3,
  Trophy,
} from 'lucide-react';
import { api } from '../services/api';

export type SalesAdminSection =
  | 'Sales Team Overview'
  | 'All Sales Employees'
  | 'Buyer Assignments'
  | 'Buyer Acquisition'
  | 'Order Requests'
  | 'Follow-up Monitoring'
  | 'Sales Performance'
  | 'Sales Reports'
  | 'Team Leaderboard';

interface SalesTeamAdminPageProps {
  onNotify: (msg: string) => void;
  initialSection?: SalesAdminSection;
}

const SUBSECTIONS: SalesAdminSection[] = [
  'Sales Team Overview',
  'All Sales Employees',
  'Buyer Assignments',
  'Buyer Acquisition',
  'Order Requests',
  'Follow-up Monitoring',
  'Sales Performance',
  'Sales Reports',
  'Team Leaderboard',
];

export const SalesTeamAdminPage: React.FC<SalesTeamAdminPageProps> = ({
  onNotify,
  initialSection = 'Sales Team Overview',
}) => {
  const [section, setSection] = useState<SalesAdminSection>(initialSection);
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [assignmentData, setAssignmentData] = useState<any>(null);

  // Global analytics filters
  const [filterEmployeeId, setFilterEmployeeId] = useState('');
  const [dateRange, setDateRange] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState('ALL');

  // Modals
  const [showAddEmpModal, setShowAddEmpModal] = useState(false);
  const [empForm, setEmpForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    department: 'Sales',
    designation: 'Sales Executive',
    wageType: 'MONTHLY',
    baseWageRate: '18000',
    password: '',
    canViewBuyerFinancials: true,
    canCreateOrderRequests: true,
  });
  const [empError, setEmpError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignForm, setAssignForm] = useState({ buyerId: '', employeeId: '', reason: '' });
  const [assignError, setAssignError] = useState('');

  const [showPointsModal, setShowPointsModal] = useState(false);
  const [pointsForm, setPointsForm] = useState({ employeeId: '', points: '10', reason: '', incentiveAmount: '0' });

  const [scoringForm, setScoringForm] = useState<any>(null);

  const fmtInr = (n: number = 0) =>
    '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = { dateRange };
      if (filterEmployeeId) params.employeeId = filterEmployeeId;
      if (dateRange === 'custom') {
        if (fromDate) params.fromDate = fromDate;
        if (toDate) params.toDate = toDate;
      }

      const [ovRes, assignRes] = await Promise.all([
        api.getAdminSalesOverview(params),
        api.getBuyerAssignmentsAdmin(),
      ]);
      setData(ovRes);
      setAssignmentData(assignRes);
      if (ovRes?.scoringConfig) {
        setScoringForm(ovRes.scoringConfig);
      }
    } catch (err: any) {
      console.error('Failed to load Admin Sales Team data:', err);
    } finally {
      setLoading(false);
    }
  }, [filterEmployeeId, dateRange, fromDate, toDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpError('');
    setSubmitting(true);
    try {
      const res = await api.createSalesEmployeeAdmin(empForm);
      onNotify(res.message || 'Sales employee created');
      setShowAddEmpModal(false);
      setEmpForm({
        fullName: '',
        email: '',
        phone: '',
        department: 'Sales',
        designation: 'Sales Executive',
        wageType: 'MONTHLY',
        baseWageRate: '18000',
        password: '',
        canViewBuyerFinancials: true,
        canCreateOrderRequests: true,
      });
      await loadData();
    } catch (err: any) {
      setEmpError(err.message || 'Failed to create sales employee');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignBuyer = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssignError('');
    setSubmitting(true);
    try {
      const res = await api.assignBuyerToEmployeeAdmin(assignForm);
      onNotify(res.message || 'Buyer assigned');
      setShowAssignModal(false);
      await loadData();
    } catch (err: any) {
      setAssignError(err.message || 'Assignment failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePermission = async (empId: string, patch: Record<string, any>) => {
    try {
      await api.updateSalesEmployeePermissionsAdmin(empId, patch);
      onNotify('Employee permissions updated');
      await loadData();
    } catch (err: any) {
      onNotify(err.message || 'Update failed');
    }
  };

  const handleReviewOrder = async (
    orderId: string,
    decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'APPROVE_AND_CREATE_INVOICE'
  ) => {
    try {
      let reviewComments = '';
      if (decision === 'REJECT' || decision === 'REQUEST_CHANGES') {
        const c = window.prompt('Enter comments for the Sales Employee:');
        if (c === null) return;
        reviewComments = c;
      }
      const res = await api.reviewSalesOrderRequestAdmin(orderId, { decision, reviewComments });
      onNotify(res.message || 'Order request reviewed');
      await loadData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to review order request');
    }
  };

  const handleConvertLead = async (leadId: string) => {
    if (!window.confirm('Onboard this sales lead into an official SAFAL Buyer Portal account?')) return;
    try {
      const res = await api.convertLeadToBuyerAdmin(leadId, { category: 'WHOLESALER' });
      onNotify(res.message || 'Lead converted to Buyer');
      await loadData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to convert lead');
    }
  };

  const handleSaveScoring = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scoringForm) return;
    setSubmitting(true);
    try {
      await api.updateSalesScoringConfigAdmin(scoringForm);
      onNotify('Sales CRM & Scoring rules saved');
      await loadData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to save configuration');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.adjustSalesPerformancePointsAdmin(pointsForm);
      onNotify('Performance points adjusted & audited');
      setShowPointsModal(false);
      await loadData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to adjust points');
    } finally {
      setSubmitting(false);
    }
  };

  const k = data?.kpis || {};
  const employeesList = data?.employeeMetrics || [];
  const allActiveEmployees = assignmentData?.employees || [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
            SAFAL ERP · SALES TEAM MANAGEMENT
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900 mt-0.5 font-['Manrope']">{section}</h1>
          <p className="text-xs text-gray-500">
            Manage sales employees, buyer assignments, CRM follow-ups, order approvals &amp; reconciled analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEmpError('');
              setShowAddEmpModal(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#087A3E] hover:bg-[#065d30] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus size={14} /> Add Sales Employee
          </button>
          <button
            type="button"
            onClick={() => {
              setAssignError('');
              setAssignForm({
                buyerId: assignmentData?.buyers?.[0]?.id || '',
                employeeId: allActiveEmployees[0]?.id || '',
                reason: '',
              });
              setShowAssignModal(true);
            }}
            className="px-3.5 py-2 rounded-xl border border-emerald-700 text-emerald-900 hover:bg-emerald-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowRightLeft size={14} /> Assign / Reassign Buyer
          </button>
          <button
            type="button"
            onClick={loadData}
            className="p-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-600 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Subsection Bar + Global Filters */}
      <div className="bg-white rounded-2xl border border-gray-200 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {SUBSECTIONS.map((sub) => (
            <button
              key={sub}
              type="button"
              onClick={() => setSection(sub)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                section === sub ? 'bg-[#087A3E] text-white' : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              {sub}
              {sub === 'Order Requests' && (k.pendingOrderRequests || 0) > 0 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-amber-400 text-gray-950 text-[10px]">
                  {k.pendingOrderRequests}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={filterEmployeeId}
            onChange={(e) => setFilterEmployeeId(e.target.value)}
            className="px-2.5 py-1.5 border border-gray-300 rounded-lg font-semibold bg-white"
          >
            <option value="">All Employees</option>
            {employeesList.map((e: any) => (
              <option key={e.id} value={e.id}>{e.employeeId} · {e.fullName}</option>
            ))}
          </select>
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="px-2.5 py-1.5 border border-gray-300 rounded-lg font-semibold bg-white"
          >
            <option value="all">All Time</option>
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
            <option value="fy">Financial Year</option>
            <option value="custom">Custom</option>
          </select>
          {dateRange === 'custom' && (
            <>
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2 py-1 border border-gray-300 rounded-lg" />
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2 py-1 border border-gray-300 rounded-lg" />
            </>
          )}
        </div>
      </div>

      {/* ======================================================
          1. SALES TEAM OVERVIEW
          ====================================================== */}
      {section === 'Sales Team Overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {[
              { label: 'Sales Employees', value: k.totalSalesEmployees ?? 0, cls: 'bg-white border-gray-200' },
              { label: 'Registered Buyers', value: k.totalRegisteredBuyers ?? 0, cls: 'bg-white border-gray-200' },
              { label: 'Active Buyers', value: k.totalActiveBuyers ?? 0, cls: 'bg-emerald-50 border-emerald-200 text-emerald-950' },
              { label: 'Verified New Buyers', value: k.totalVerifiedNewBuyers ?? 0, cls: 'bg-white border-gray-200' },
              { label: 'Repeat Buyers', value: k.totalRepeatBuyers ?? 0, cls: 'bg-emerald-50 border-emerald-200 text-emerald-950' },
              { label: 'Company Verified Sales', value: fmtInr(k.totalCompanySales), cls: 'bg-[#064D2B] border-[#064D2B] text-white' },
              { label: 'Collected Payments', value: fmtInr(k.totalCollectedPayments), cls: 'bg-white border-gray-200 text-emerald-900' },
              { label: 'Outstanding Balances', value: fmtInr(k.totalOutstandingBalances), cls: 'bg-rose-50 border-rose-200 text-rose-900' },
              { label: 'Buyer Retention', value: `${k.buyerRetentionRate ?? 0}%`, cls: 'bg-white border-gray-200' },
              { label: 'Active Leads', value: k.totalLeads ?? 0, cls: 'bg-white border-gray-200' },
              { label: 'Pending Order Requests', value: k.pendingOrderRequests ?? 0, cls: 'bg-amber-50 border-amber-200 text-amber-900' },
              { label: 'Overdue Follow-ups', value: k.overdueFollowUps ?? 0, cls: k.overdueFollowUps > 0 ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-white border-gray-200' },
            ].map((card) => (
              <div key={card.label} className={`p-3.5 rounded-2xl border shadow-2xs ${card.cls}`}>
                <div className="text-[10px] font-bold uppercase opacity-75">{card.label}</div>
                <div className="text-lg sm:text-xl font-extrabold font-mono mt-1">{card.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Employee Portfolio Comparison */}
            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
              <div className="p-4 border-b border-gray-100 flex justify-between items-center">
                <h3 className="text-sm font-bold text-gray-900">Employee-Wise Verified Sales &amp; Portfolio</h3>
                <button type="button" onClick={() => setSection('All Sales Employees')} className="text-xs font-bold text-emerald-800 hover:underline cursor-pointer">
                  Manage Team
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#087A3E] text-white uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-4">Employee</th>
                      <th className="py-2.5 px-3 text-right">Buyers</th>
                      <th className="py-2.5 px-3 text-right">Verified Sales</th>
                      <th className="py-2.5 px-3 text-right">Due</th>
                      <th className="py-2.5 px-4 text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {employeesList.map((e: any) => (
                      <tr key={e.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-gray-900">{e.fullName}</div>
                          <div className="text-[10px] font-mono text-gray-500">{e.employeeId} · {e.designation}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">{e.assignedBuyersCount}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(e.verifiedSales)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-rose-700">{fmtInr(e.outstandingDue)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold">{e.totalPoints}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Inactive Buyers & Pending Order Alerts */}
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
                <h3 className="text-sm font-bold text-gray-900 mb-2 flex items-center gap-2">
                  <AlertTriangle size={15} className="text-amber-600" />
                  Inactive Buyer Monitor ({data?.inactiveBuyerAlerts?.length || 0})
                </h3>
                {(data?.inactiveBuyerAlerts || []).length === 0 ? (
                  <p className="text-xs text-gray-400">All purchasing buyers are active within configured period ({data?.scoringConfig?.inactivityDaysThreshold || 30} days).</p>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto text-xs">
                    {data.inactiveBuyerAlerts.map((a: any) => (
                      <div key={a.buyerId} className="p-2 rounded-xl bg-amber-50 border border-amber-200 flex justify-between">
                        <span><strong>{a.businessName}</strong> ({a.buyerCode}) · {a.assignedEmployeeName}</span>
                        <span className="font-mono font-bold text-amber-900">{a.daysInactive}d inactive</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
                <div className="flex justify-between items-center mb-2">
                  <h3 className="text-sm font-bold text-gray-900">Pending Order Requests</h3>
                  <button type="button" onClick={() => setSection('Order Requests')} className="text-xs font-bold text-emerald-800 hover:underline cursor-pointer">Review All</button>
                </div>
                {(data?.orderRequests || []).filter((o: any) => o.status === 'PENDING_APPROVAL').length === 0 ? (
                  <p className="text-xs text-gray-400">No pending sales order requests.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.orderRequests
                      .filter((o: any) => o.status === 'PENDING_APPROVAL')
                      .slice(0, 4)
                      .map((o: any) => (
                        <div key={o.id} className="p-2.5 rounded-xl border border-gray-200 flex justify-between items-center gap-2">
                          <div>
                            <div className="font-bold">{o.requestNumber} · {o.buyer?.businessName}</div>
                            <div className="text-[11px] text-gray-500">{o.fruitName} · {o.quantity} {o.unit} · {fmtInr(o.estimatedTotal)}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleReviewOrder(o.id, 'APPROVE_AND_CREATE_INVOICE')}
                            className="px-2.5 py-1 rounded-lg bg-[#087A3E] text-white text-[11px] font-bold cursor-pointer"
                          >
                            Approve &amp; Bill
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          2. ALL SALES EMPLOYEES
          ====================================================== */}
      {section === 'All Sales Employees' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                <tr>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-3">Role / Dept</th>
                  <th className="py-3 px-3 text-right">Buyers / Leads</th>
                  <th className="py-3 px-3 text-right">Verified Sales</th>
                  <th className="py-3 px-3 text-center">Financial View</th>
                  <th className="py-3 px-3 text-center">Order Requests</th>
                  <th className="py-3 px-4 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {employeesList.map((e: any) => (
                  <tr key={e.id} className="hover:bg-emerald-50/30">
                    <td className="py-3 px-4">
                      <div className="font-bold text-gray-900">{e.fullName}</div>
                      <div className="text-[11px] font-mono text-gray-500">{e.employeeId} · {e.email}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold">{e.department}</div>
                      <div className="text-[10px] font-mono text-gray-500">{e.role} · {e.designation}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono">{e.assignedBuyersCount} buyers / {e.leadsCount} leads</td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(e.verifiedSales)}</td>
                    <td className="py-3 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleTogglePermission(e.id, { canViewBuyerFinancials: !e.canViewBuyerFinancials })}
                        className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${e.canViewBuyerFinancials ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}
                      >
                        {e.canViewBuyerFinancials ? 'Allowed' : 'Restricted'}
                      </button>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleTogglePermission(e.id, { canCreateOrderRequests: !e.canCreateOrderRequests })}
                        className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${e.canCreateOrderRequests ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}
                      >
                        {e.canCreateOrderRequests ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        type="button"
                        onClick={() => handleTogglePermission(e.id, { status: e.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' })}
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold cursor-pointer ${e.status === 'ACTIVE' ? 'bg-emerald-600 text-white' : 'bg-rose-100 text-rose-800'}`}
                      >
                        {e.status}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ======================================================
          3. BUYER ASSIGNMENTS
          ====================================================== */}
      {section === 'Buyer Assignments' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center">
              <h3 className="text-sm font-bold text-gray-900">Primary Buyer-to-Employee Ownership</h3>
              <button
                type="button"
                onClick={() => setShowAssignModal(true)}
                className="px-3 py-1.5 rounded-lg bg-[#087A3E] text-white text-xs font-bold cursor-pointer"
              >
                + Assign / Transfer Buyer
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4">Buyer</th>
                    <th className="py-2.5 px-3">Area / City</th>
                    <th className="py-2.5 px-3">Primary Sales Employee</th>
                    <th className="py-2.5 px-3">History Count</th>
                    <th className="py-2.5 px-4 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(assignmentData?.buyers || []).map((b: any) => (
                    <tr key={b.id}>
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-gray-900">{b.businessName}</div>
                        <div className="text-[11px] font-mono text-gray-500">{b.buyerCode} · {b.mobile}</div>
                      </td>
                      <td className="py-2.5 px-3">{b.area || b.city || '—'}</td>
                      <td className="py-2.5 px-3 font-semibold text-emerald-900">
                        {b.assignedEmployee ? `${b.assignedEmployee.fullName} (${b.assignedEmployee.employeeId})` : <span className="text-amber-700">Unassigned</span>}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{b.assignmentHistory?.length || 0} changes</td>
                      <td className="py-2.5 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            setAssignError('');
                            setAssignForm({ buyerId: b.id, employeeId: b.assignedEmployeeId || allActiveEmployees[0]?.id || '', reason: '' });
                            setShowAssignModal(true);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-900 font-bold text-[11px] cursor-pointer"
                        >
                          {b.assignedEmployee ? 'Reassign' : 'Assign'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-gray-100">
              <h3 className="text-sm font-bold text-gray-900">Complete Assignment &amp; Reassignment Audit History</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 text-gray-600 uppercase text-[10px]">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-3">Buyer</th>
                    <th className="py-2.5 px-3">Previous Employee</th>
                    <th className="py-2.5 px-3">New Employee</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4">Reason / Admin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(assignmentData?.history || []).map((h: any) => (
                    <tr key={h.id}>
                      <td className="py-2 px-4 font-mono">{new Date(h.assignedAt).toLocaleString('en-IN')}</td>
                      <td className="py-2 px-3 font-bold">{h.buyer?.buyerCode} · {h.buyer?.businessName}</td>
                      <td className="py-2 px-3 text-gray-600">
                        {h.previousEmployeeName || 'Unassigned'}
                        {h.previousEmployeeCode ? ` (${h.previousEmployeeCode})` : ''}
                      </td>
                      <td className="py-2 px-3 font-semibold text-emerald-900">
                        {h.employee?.fullName} ({h.employee?.employeeId})
                      </td>
                      <td className="py-2 px-3"><span className={`px-2 py-0.5 rounded text-[10px] font-bold ${h.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}>{h.status}</span></td>
                      <td className="py-2 px-4 text-gray-600">{h.reason || '—'} · by {h.assignedByName || 'Admin'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          4. BUYER ACQUISITION (ALL LEADS)
          ====================================================== */}
      {section === 'Buyer Acquisition' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                <tr>
                  <th className="py-3 px-4">Lead &amp; Business</th>
                  <th className="py-3 px-3">Employee Owner</th>
                  <th className="py-3 px-3">Est. Monthly Value</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-center">Onboarding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(data?.leads || []).length === 0 ? (
                  <tr><td colSpan={5} className="py-10 text-center text-gray-400">No sales leads registered yet.</td></tr>
                ) : (
                  data.leads.map((l: any) => (
                    <tr key={l.id}>
                      <td className="py-3 px-4">
                        <div className="font-bold text-gray-900">{l.businessName} ({l.leadCode})</div>
                        <div className="text-[11px] text-gray-500">{l.ownerName} · {l.mobile} · {l.area || l.city || '—'}</div>
                      </td>
                      <td className="py-3 px-3 font-semibold">{l.assignedEmployee?.fullName} ({l.assignedEmployee?.employeeId})</td>
                      <td className="py-3 px-3 font-mono font-bold text-emerald-800">{l.estMonthlyValue ? fmtInr(l.estMonthlyValue) : '—'}</td>
                      <td className="py-3 px-3"><span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-[10px] font-bold">{l.status}</span></td>
                      <td className="py-3 px-4 text-center">
                        {l.convertedBuyer ? (
                          <span className="font-mono font-bold text-emerald-800">Buyer {l.convertedBuyer.buyerCode}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleConvertLead(l.id)}
                            className="px-2.5 py-1 rounded-lg bg-[#087A3E] text-white text-[11px] font-bold cursor-pointer"
                          >
                            Create Buyer Portal Account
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
      )}

      {/* ======================================================
          5. ORDER REQUESTS APPROVAL
          ====================================================== */}
      {section === 'Order Requests' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                <tr>
                  <th className="py-3 px-4">Request #</th>
                  <th className="py-3 px-3">Sales Employee</th>
                  <th className="py-3 px-3">Buyer</th>
                  <th className="py-3 px-3">Items &amp; Est. Value</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-center">Admin Approval Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(data?.orderRequests || []).length === 0 ? (
                  <tr><td colSpan={6} className="py-10 text-center text-gray-400">No sales order requests submitted yet.</td></tr>
                ) : (
                  data.orderRequests.map((o: any) => (
                    <tr key={o.id}>
                      <td className="py-3 px-4 font-mono font-bold text-gray-900">{o.requestNumber}</td>
                      <td className="py-3 px-3">{o.employee?.fullName} ({o.employee?.employeeId})</td>
                      <td className="py-3 px-3 font-bold">{o.buyer?.businessName} ({o.buyer?.buyerCode})</td>
                      <td className="py-3 px-3">
                        <div>{o.fruitName} {o.variety ? `(${o.variety})` : ''} · {o.quantity} {o.unit}</div>
                        <div className="font-mono font-bold text-emerald-800">Est. {fmtInr(o.estimatedTotal)} (@{fmtInr(o.expectedRate)})</div>
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          o.status === 'CONVERTED_TO_INVOICE' || o.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' :
                          o.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' :
                          'bg-amber-100 text-amber-900'
                        }`}>{o.status}</span>
                        {o.linkedInvoice && <div className="text-[10px] font-mono text-emerald-800 mt-1">{o.linkedInvoice.invoiceNumber}</div>}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {o.status === 'PENDING_APPROVAL' || o.status === 'CHANGES_REQUESTED' || o.status === 'APPROVED' ? (
                          <div className="flex flex-wrap justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleReviewOrder(o.id, 'APPROVE_AND_CREATE_INVOICE')}
                              className="px-2.5 py-1 rounded bg-[#087A3E] text-white text-[10px] font-bold cursor-pointer"
                            >
                              Approve &amp; Issue Bill
                            </button>
                            {o.status === 'PENDING_APPROVAL' && (
                              <button
                                type="button"
                                onClick={() => handleReviewOrder(o.id, 'APPROVE')}
                                className="px-2 py-1 rounded border border-emerald-700 text-emerald-900 text-[10px] font-bold cursor-pointer"
                              >
                                Approve Only
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleReviewOrder(o.id, 'REJECT')}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-gray-400">Processed</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ======================================================
          6. FOLLOW-UP MONITORING
          ====================================================== */}
      {section === 'Follow-up Monitoring' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-3 flex gap-1.5 flex-wrap">
            {['ALL', 'OVERDUE', 'PENDING', 'COMPLETED', 'RESCHEDULED', 'CANCELLED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFollowUpFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${followUpFilter === st ? 'bg-[#087A3E] text-white' : 'bg-gray-100 text-gray-700'}`}
              >
                {st}
              </button>
            ))}
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-3">Buyer / Lead</th>
                    <th className="py-2.5 px-3">Activity &amp; Notes</th>
                    <th className="py-2.5 px-3">Scheduled</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(data?.followUps || [])
                    .filter((f: any) => followUpFilter === 'ALL' || f.status === followUpFilter)
                    .map((f: any) => (
                      <tr key={f.id}>
                        <td className="py-2.5 px-4 font-bold">{f.employee?.fullName} ({f.employee?.employeeId})</td>
                        <td className="py-2.5 px-3">{f.buyer?.businessName || f.lead?.businessName}</td>
                        <td className="py-2.5 px-3 max-w-md">{f.activityType}: {f.discussionNotes}</td>
                        <td className="py-2.5 px-3 font-mono">{new Date(f.scheduledAt).toLocaleDateString('en-IN')}</td>
                        <td className="py-2.5 px-4"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${f.status === 'OVERDUE' ? 'bg-rose-100 text-rose-800' : f.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{f.status}</span></td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          7. SALES PERFORMANCE & POINTS RULES
          ====================================================== */}
      {section === 'Sales Performance' && (
        <div className="space-y-5">
          {scoringForm && (
            <form onSubmit={handleSaveScoring} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Admin-Configurable CRM Rules, Targets &amp; Performance Points</h3>
                  <p className="text-xs text-gray-500">Incentives require explicit Admin approval and never auto-disburse into wages.</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPointsForm({ employeeId: allActiveEmployees[0]?.id || '', points: '25', reason: '', incentiveAmount: '0' });
                    setShowPointsModal(true);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-emerald-700 text-emerald-900 text-xs font-bold cursor-pointer"
                >
                  + Manual Points / Incentive
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {[
                  ['uniqueBuyerPoints', 'Unique Buyer Pts'],
                  ['firstPurchasePoints', 'First Purchase Pts'],
                  ['repeatPurchasePoints', 'Repeat Purchase Pts'],
                  ['followUpCompletedPoints', 'Follow-up Completed Pts'],
                  ['targetAchievedPoints', 'Monthly Target Pts'],
                  ['buyerRetentionPoints', 'Retention Bonus Pts'],
                  ['inactivityDaysThreshold', 'Buyer Inactivity (Days)'],
                  ['defaultMonthlySalesTarget', 'Monthly Sales Target (₹)'],
                ].map(([key, label]) => (
                  <div key={key}>
                    <label className="block font-bold text-gray-600 mb-1">{label}</label>
                    <input
                      type="number"
                      value={scoringForm[key] ?? 0}
                      onChange={(e) => setScoringForm({ ...scoringForm, [key]: Number(e.target.value) })}
                      className="w-full px-3 py-1.5 border border-gray-300 rounded-lg font-mono font-bold"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button type="submit" disabled={submitting} className="px-4 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                  Save CRM &amp; Points Config
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-gray-100">
              <h3 className="text-sm font-bold text-gray-900">Verified Performance Points Audit Ledger</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-3">Activity</th>
                    <th className="py-2.5 px-3">Reason / Reference</th>
                    <th className="py-2.5 px-3 text-right">Points</th>
                    <th className="py-2.5 px-3 text-right">Incentive</th>
                    <th className="py-2.5 px-4 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(data?.pointRecords || []).map((r: any) => (
                    <tr key={r.id}>
                      <td className="py-2 px-4 font-mono">{new Date(r.createdAt).toLocaleDateString('en-IN')}</td>
                      <td className="py-2 px-3 font-bold">{r.activityType}</td>
                      <td className="py-2 px-3">{r.reason}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800">{r.points > 0 ? `+${r.points}` : r.points}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtInr(r.incentiveAmount)}</td>
                      <td className="py-2 px-4 text-center">
                        {r.status === 'PENDING_INCENTIVE_APPROVAL' ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.approvePerformanceIncentiveAdmin(r.id);
                              onNotify('Incentive explicitly approved');
                              loadData();
                            }}
                            className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                          >
                            Approve Incentive
                          </button>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10px] font-bold">{r.status}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          8. SALES REPORTS & ANALYTICS
          ====================================================== */}
      {section === 'Sales Reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Area-Wise Sales &amp; Dues</h3>
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 text-gray-600 uppercase text-[10px]">
                <tr><th className="py-2 px-3">Area</th><th className="py-2 px-3 text-right">Buyers</th><th className="py-2 px-3 text-right">Revenue</th><th className="py-2 px-3 text-right">Due</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(data?.areaWiseSales || []).map((a: any) => (
                  <tr key={a.area}>
                    <td className="py-2 px-3 font-semibold">{a.area}</td>
                    <td className="py-2 px-3 text-right font-mono">{a.buyers}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(a.revenue)}</td>
                    <td className="py-2 px-3 text-right font-mono text-rose-700">{fmtInr(a.due)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Fruit-Wise Demand</h3>
            <div className="space-y-2.5">
              {(data?.fruitWiseDemand || []).map((f: any) => {
                const maxRev = Math.max(1, ...(data?.fruitWiseDemand || []).map((x: any) => x.revenue));
                return (
                  <div key={f.fruit} className="text-xs space-y-1">
                    <div className="flex justify-between font-semibold">
                      <span>{f.fruit}</span>
                      <span className="font-mono text-emerald-800">{fmtInr(f.revenue)} ({f.boxes} boxes)</span>
                    </div>
                    <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-[#087A3E] rounded-full" style={{ width: `${Math.round((f.revenue / maxRev) * 100)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 p-4 shadow-xs">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Monthly Verified Sales Trend</h3>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
              {(data?.monthlyTrend || []).map((m: any) => (
                <div key={m.month} className="p-3 rounded-xl border border-gray-200 bg-emerald-50/40">
                  <div className="font-mono text-[11px] font-bold text-gray-500">{m.month}</div>
                  <div className="font-mono font-extrabold text-emerald-900 text-sm mt-1">{fmtInr(m.revenue)}</div>
                  <div className="text-[10px] text-gray-600">{m.transactions} verified bills</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          9. TEAM LEADERBOARD
          ====================================================== */}
      {section === 'Team Leaderboard' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#087A3E] text-white uppercase text-[11px]">
                <tr>
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-3">Sales Employee</th>
                  <th className="py-3 px-3 text-right">Assigned Buyers</th>
                  <th className="py-3 px-3 text-right">Converted / Repeat</th>
                  <th className="py-3 px-3 text-right">Boxes Sold</th>
                  <th className="py-3 px-3 text-right">Verified Sales</th>
                  <th className="py-3 px-4 text-right">Total Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(data?.leaderboard || []).map((e: any, idx: number) => (
                  <tr key={e.id}>
                    <td className="py-3 px-4 font-extrabold font-mono text-emerald-900">#{idx + 1}</td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-gray-900">{e.fullName}</div>
                      <div className="text-[10px] font-mono text-gray-500">{e.employeeId} · {e.designation}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono">{e.assignedBuyersCount}</td>
                    <td className="py-3 px-3 text-right font-mono">{e.convertedBuyersCount} / {e.repeatBuyersCount}</td>
                    <td className="py-3 px-3 text-right font-mono">{e.boxesSold}</td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-emerald-800">{fmtInr(e.verifiedSales)}</td>
                    <td className="py-3 px-4 text-right font-mono font-extrabold text-amber-700">{e.totalPoints} pts</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ======================================================
          MODAL: ADD SALES EMPLOYEE
          ====================================================== */}
      {showAddEmpModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateEmployee} className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-100 pb-3">
              <h2 className="text-lg font-extrabold text-gray-900">Create Dedicated Sales Employee</h2>
              <button type="button" onClick={() => setShowAddEmpModal(false)} className="text-gray-400 cursor-pointer"><X size={20} /></button>
            </div>
            {empError && <div className="p-2.5 bg-rose-50 text-rose-800 text-xs rounded-lg">{empError}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold mb-1">Full Name *</label>
                <input required value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Official Email *</label>
                <input required type="email" value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Password (min 6 chars) *</label>
                <input required minLength={6} type="password" value={empForm.password} onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Phone</label>
                <input value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Designation</label>
                <input value={empForm.designation} onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Base Monthly Wage (₹)</label>
                <input type="number" value={empForm.baseWageRate} onChange={(e) => setEmpForm({ ...empForm, baseWageRate: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddEmpModal(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                {submitting ? 'Creating...' : 'Create Sales Employee'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================================================
          MODAL: ASSIGN / REASSIGN BUYER
          ====================================================== */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAssignBuyer} className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-100 pb-3">
              <h2 className="text-lg font-extrabold text-gray-900">Assign Buyer to Sales Employee</h2>
              <button type="button" onClick={() => setShowAssignModal(false)} className="text-gray-400 cursor-pointer"><X size={20} /></button>
            </div>
            {assignError && <div className="p-2.5 bg-rose-50 text-rose-800 text-xs rounded-lg">{assignError}</div>}
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold mb-1">Buyer *</label>
                <select required value={assignForm.buyerId} onChange={(e) => setAssignForm({ ...assignForm, buyerId: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="">-- Select Buyer --</option>
                  {(assignmentData?.buyers || []).map((b: any) => (
                    <option key={b.id} value={b.id}>{b.buyerCode} · {b.businessName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Assign Primary Sales Employee *</label>
                <select required value={assignForm.employeeId} onChange={(e) => setAssignForm({ ...assignForm, employeeId: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  <option value="">-- Select Employee --</option>
                  {allActiveEmployees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>{emp.employeeId} · {emp.fullName} ({emp.department})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Assignment / Transfer Reason</label>
                <input value={assignForm.reason} onChange={(e) => setAssignForm({ ...assignForm, reason: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="e.g. Regional territory handover" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAssignModal(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                {submitting ? 'Saving...' : 'Confirm Assignment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ======================================================
          MODAL: MANUAL POINTS / INCENTIVE ADJUSTMENT
          ====================================================== */}
      {showPointsModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAdjustPoints} className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-100 pb-3">
              <h2 className="text-lg font-extrabold text-gray-900">Adjust Performance Points</h2>
              <button type="button" onClick={() => setShowPointsModal(false)} className="text-gray-400 cursor-pointer"><X size={20} /></button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold mb-1">Employee *</label>
                <select required value={pointsForm.employeeId} onChange={(e) => setPointsForm({ ...pointsForm, employeeId: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white">
                  {allActiveEmployees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>{emp.employeeId} · {emp.fullName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Points (+/-) *</label>
                <input required type="number" value={pointsForm.points} onChange={(e) => setPointsForm({ ...pointsForm, points: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Proposed Incentive Amount (₹, optional)</label>
                <input type="number" value={pointsForm.incentiveAmount} onChange={(e) => setPointsForm({ ...pointsForm, incentiveAmount: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Audit Reason *</label>
                <input required value={pointsForm.reason} onChange={(e) => setPointsForm({ ...pointsForm, reason: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="e.g. Monthly target milestone bonus" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowPointsModal(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-5 py-2 rounded-xl bg-[#087A3E] text-white text-xs font-bold cursor-pointer">
                Save Adjustment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
