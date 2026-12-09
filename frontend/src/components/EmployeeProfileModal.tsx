import React, { useState, useEffect } from 'react';
import {
  X,
  Building2,
  Edit,
  UserMinus,
  Receipt,
  Clock,
  MapPin,
  FileText,
  Users,
  Briefcase,
  ArrowRightLeft,
  Navigation,
  Target,
  Plus,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { StatusBadge } from './StatusBadge';
import { api } from '../services/api';

interface EmployeeProfileModalProps {
  employee: any;
  isAdmin: boolean;
  allEmployees?: any[];
  onClose: () => void;
  onEdit: (employee: any) => void;
  onToggleStatus: (id: string) => void;
  onDelete: (employee: any) => void;
  onRefreshOperations?: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

type OpTab = 'overview' | 'cds' | 'buyers' | 'fieldwork' | 'hr';

const fmtCurrency = (v?: number | string | null) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const EmployeeProfileModal: React.FC<EmployeeProfileModalProps> = ({
  employee,
  isAdmin,
  allEmployees = [],
  onClose,
  onEdit,
  onToggleStatus,
  onDelete,
  onRefreshOperations,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<OpTab>('overview');

  // Inline Area Assignment
  const [allAreas, setAllAreas] = useState<any[]>([]);
  const [showAssignArea, setShowAssignArea] = useState(false);
  const [assignAreaId, setAssignAreaId] = useState('');
  const [assigningArea, setAssigningArea] = useState(false);

  // Inline CD Transfer
  const [selectedCdIds, setSelectedCdIds] = useState<string[]>([]);
  const [transferCdTargets, setTransferCdTargets] = useState<any[] | null>(null);
  const [transferCdEmpId, setTransferCdEmpId] = useState('');
  const [transferCdReason, setTransferCdReason] = useState('');
  const [transferringCd, setTransferringCd] = useState(false);

  // Inline Buyer/Customer Transfer
  const [selectedBuyerIds, setSelectedBuyerIds] = useState<string[]>([]);
  const [transferBuyerTargets, setTransferBuyerTargets] = useState<any[] | null>(null);
  const [transferBuyerEmpId, setTransferBuyerEmpId] = useState('');
  const [transferBuyerReason, setTransferBuyerReason] = useState('');
  const [transferringBuyer, setTransferringBuyer] = useState(false);

  useEffect(() => {
    setActiveTab('overview');
    setSelectedCdIds([]);
    setSelectedBuyerIds([]);
    setTransferCdTargets(null);
    setTransferBuyerTargets(null);
    setShowAssignArea(false);
  }, [employee?.id]);

  useEffect(() => {
    if (isAdmin && showAssignArea && allAreas.length === 0) {
      api
        .getFieldAreas()
        .then((res) => setAllAreas(Array.isArray(res) ? res : []))
        .catch(() => {});
    }
  }, [isAdmin, showAssignArea, allAreas.length]);

  const ops = employee?.operations || null;
  const summary = ops?.summary || {
    areasCount: 0,
    cdsCount: 0,
    openCDsCount: 0,
    totalCDAmount: 0,
    totalCDPaid: 0,
    totalCDDue: 0,
    buyersCount: 0,
    buyersSalesTotal: 0,
    buyersDueTotal: 0,
    sellersCount: 0,
    visitsCount: 0,
    leadsCount: 0,
    pendingFollowUpsCount: 0,
    targetsCount: 0,
    completedTargetsCount: 0,
    attendanceCount: 0,
    expensesCount: employee?.expenseClaims?.length || 0,
    expensesTotal: 0,
    wagesTotalPaid: 0,
  };

  const areas = ops?.areas || [];
  const cds = ops?.cds || [];
  const assignedBuyers = ops?.assignedBuyers || [];
  const visits = ops?.visits || [];
  const sellers = ops?.sellers || [];
  const leads = ops?.leads || [];
  const targets = ops?.targets || [];
  const trackingSessions = ops?.trackingSessions || [];
  const attendanceRecords = ops?.attendanceRecords || [];

  const otherActiveEmployees = (allEmployees || []).filter(
    (e: any) => e.status === 'ACTIVE' && e.id !== employee.id
  );
  const otherCdEmployees = otherActiveEmployees.filter((e: any) => Boolean(e.userId));

  const notify = (msg: string) => {
    if (onNotify) onNotify(msg);
  };

  const handleAssignArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignAreaId) return;
    setAssigningArea(true);
    try {
      await api.assignFieldArea({
        employeeId: employee.id,
        areaId: assignAreaId,
        isPrimary: true,
      });
      notify(`Area assigned to ${employee.fullName} cleanly.`);
      setShowAssignArea(false);
      setAssignAreaId('');
      await onRefreshOperations?.();
    } catch (err: any) {
      notify(err.message || 'Failed to assign area');
    } finally {
      setAssigningArea(false);
    }
  };

  const handleRemoveArea = async (assignmentId: string, areaName: string) => {
    if (!window.confirm(`Remove area "${areaName}" from ${employee.fullName}?`)) return;
    try {
      await api.removeFieldAreaAssignment(assignmentId);
      notify(`Removed area "${areaName}" from ${employee.fullName}.`);
      await onRefreshOperations?.();
    } catch (err: any) {
      notify(err.message || 'Failed to remove area assignment');
    }
  };

  const openCdTransfer = (targetsToMove: any[]) => {
    setTransferCdTargets(targetsToMove);
    setTransferCdEmpId(otherCdEmployees[0]?.id || '');
    setTransferCdReason('');
  };

  const handleConfirmCdTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferCdTargets?.length || !transferCdEmpId) return;
    setTransferringCd(true);
    try {
      const res = await api.transferCDResponsibility({
        poIds: transferCdTargets.map((c) => c.id),
        employeeId: transferCdEmpId,
        reason: transferCdReason.trim() || undefined,
      });
      notify(res?.message || 'CD responsibility transferred cleanly!');
      setTransferCdTargets(null);
      setSelectedCdIds([]);
      await onRefreshOperations?.();
    } catch (err: any) {
      notify(err.message || 'Failed to transfer CD');
    } finally {
      setTransferringCd(false);
    }
  };

  const openBuyerTransfer = (targetsToMove: any[]) => {
    setTransferBuyerTargets(targetsToMove);
    setTransferBuyerEmpId(otherActiveEmployees[0]?.id || '');
    setTransferBuyerReason('');
  };

  const handleConfirmBuyerTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferBuyerTargets?.length || !transferBuyerEmpId) return;
    setTransferringBuyer(true);
    try {
      const res = await api.transferCustomersAdmin({
        buyerIds: transferBuyerTargets.map((b) => b.id),
        employeeId: transferBuyerEmpId,
        reason: transferBuyerReason.trim() || undefined,
        transferType: transferBuyerTargets.length > 1 ? 'BULK' : 'INDIVIDUAL',
      });
      notify(res?.message || 'Customer(s) transferred cleanly!');
      setTransferBuyerTargets(null);
      setSelectedBuyerIds([]);
      await onRefreshOperations?.();
    } catch (err: any) {
      notify(err.message || 'Failed to transfer customer(s)');
    } finally {
      setTransferringBuyer(false);
    }
  };

  const initials = employee.fullName
    ? employee.fullName
        .split(' ')
        .map((n: string) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'EM';

  const TABS: Array<{ key: OpTab; label: string; count?: number; icon: any }> = [
    { key: 'overview', label: 'Overview & Areas', count: summary.areasCount, icon: MapPin },
    { key: 'cds', label: 'Customer Dues (CDs)', count: summary.cdsCount, icon: FileText },
    { key: 'buyers', label: 'My Customers', count: summary.buyersCount, icon: Users },
    { key: 'fieldwork', label: 'Field Work & Leads', count: summary.visitsCount + summary.sellersCount, icon: Briefcase },
    { key: 'hr', label: 'Attendance, Wages & Expenses', count: summary.expensesCount, icon: Receipt },
  ];

  return (
    <div className="modal-backdrop">
      <div className="modal !w-[1040px] max-w-[96vw] p-5 sm:p-6 max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="modal-header pb-4 border-b border-gray-100 flex-shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#064D2B] to-[#087A3E] text-white flex items-center justify-center font-black text-lg shadow-sm flex-shrink-0">
              {initials}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-[#064D2B] font-black text-xs">
                  {employee.employeeId}
                </span>
                <StatusBadge status={employee.status} />
                {employee.user?.role && (
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px] border border-slate-200">
                    {employee.user.role}
                  </span>
                )}
              </div>
              <h2 className="text-xl font-extrabold text-gray-900 mt-0.5">
                {employee.fullName} — Operations Dossier
              </h2>
              <p className="text-xs text-gray-500 font-medium">
                {employee.designation} • {employee.department}
                {employee.phone ? ` • ${employee.phone}` : ''}
                {employee.email ? ` • ${employee.email}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => onEdit(employee)}
                className="px-3 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                <Edit size={13} /> Edit Profile
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="text-gray-400 hover:text-gray-700 transition p-1 cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* 6-Card Operations KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-3 flex-shrink-0 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
              activeTab === 'overview' ? 'bg-emerald-50 border-emerald-300' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
            }`}
          >
            <span className="text-[10px] font-bold text-gray-500 uppercase block">Assigned Areas</span>
            <strong className="text-lg font-extrabold text-[#064D2B]">{summary.areasCount}</strong>
            <span className="block text-[10px] text-gray-500">Territories</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('cds')}
            className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
              activeTab === 'cds' ? 'bg-emerald-50 border-emerald-300' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
            }`}
          >
            <span className="text-[10px] font-bold text-gray-500 uppercase block">CDs (Open / Total)</span>
            <strong className="text-lg font-extrabold text-gray-900">
              {summary.openCDsCount} / {summary.cdsCount}
            </strong>
            <span className="block text-[10px] font-bold text-rose-700">Due: {fmtCurrency(summary.totalCDDue)}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('buyers')}
            className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
              activeTab === 'buyers' ? 'bg-emerald-50 border-emerald-300' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
            }`}
          >
            <span className="text-[10px] font-bold text-gray-500 uppercase block">Assigned Buyers</span>
            <strong className="text-lg font-extrabold text-[#0A2540]">{summary.buyersCount}</strong>
            <span className="block text-[10px] font-semibold text-gray-600">Due: {fmtCurrency(summary.buyersDueTotal)}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('fieldwork')}
            className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
              activeTab === 'fieldwork' ? 'bg-emerald-50 border-emerald-300' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
            }`}
          >
            <span className="text-[10px] font-bold text-gray-500 uppercase block">Field Visits / Sellers</span>
            <strong className="text-lg font-extrabold text-gray-900">
              {summary.visitsCount} / {summary.sellersCount}
            </strong>
            <span className="block text-[10px] text-gray-500">{summary.leadsCount} sales leads</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="text-left p-2.5 rounded-xl border bg-gray-50 border-gray-200 hover:bg-gray-100 transition cursor-pointer"
          >
            <span className="text-[10px] font-bold text-gray-500 uppercase block">Field Targets</span>
            <strong className="text-lg font-extrabold text-emerald-700">
              {summary.completedTargetsCount} / {summary.targetsCount}
            </strong>
            <span className="block text-[10px] text-gray-500">Completed</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('hr')}
            className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
              activeTab === 'hr' ? 'bg-emerald-50 border-emerald-300' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
            }`}
          >
            <span className="text-[10px] font-bold text-gray-500 uppercase block">Expenses &amp; Wages</span>
            <strong className="text-sm font-extrabold text-gray-900 block mt-0.5">
              {fmtCurrency(summary.expensesTotal)}
            </strong>
            <span className="block text-[10px] text-gray-500">{summary.attendanceCount} recent attendances</span>
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 pt-3 pb-2 border-b border-gray-200 flex-shrink-0">
          {TABS.map(({ key, label, count, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === key
                  ? 'bg-[#064D2B] text-white shadow-xs'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <Icon size={13} />
              <span>{label}</span>
              {typeof count === 'number' && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                    activeTab === key ? 'bg-white/20 text-white' : 'bg-white text-gray-700'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Scrollable Tab Content */}
        <div className="overflow-y-auto flex-1 py-4 space-y-5 text-xs pr-1">
          {!ops && (
            <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 text-center text-gray-500">
              Loading full operations dossier (Areas, CDs, Buyers, Field Visits)...
            </div>
          )}

          {/* TAB 1: OVERVIEW & ASSIGNED AREAS */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Employee Core Details */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-gray-50 p-3.5 rounded-2xl border border-gray-200">
                <div>
                  <span className="text-gray-400 font-semibold block text-[11px]">Base Wage / Salary</span>
                  {employee.isExternalPayroll ? (
                    <strong className="text-gray-900 font-black block mt-0.5">
                      ₹0 Company ({fmtCurrency(employee.baseWageRate)} External)
                    </strong>
                  ) : (
                    <strong className="text-[#087A3E] text-xs font-black block mt-0.5">
                      {fmtCurrency(employee.baseWageRate)} ({employee.wageType || 'MONTHLY'})
                    </strong>
                  )}
                </div>
                <div>
                  <span className="text-gray-400 font-semibold block text-[11px]">Joining Date</span>
                  <strong className="text-gray-900 block mt-0.5">
                    {employee.joiningDate ? new Date(employee.joiningDate).toLocaleDateString('en-IN') : '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-gray-400 font-semibold block text-[11px]">Shift Timing</span>
                  <strong className="text-gray-900 block mt-0.5 font-mono text-[11px]">
                    {employee.shiftTiming || employee.shiftConfig?.displayTiming || '06:00 AM – 02:00 PM'}
                  </strong>
                </div>
                <div>
                  <span className="text-gray-400 font-semibold block text-[11px]">Account Control</span>
                  {isAdmin ? (
                    <button
                      type="button"
                      onClick={() => onToggleStatus(employee.id)}
                      className="text-[11px] text-[#064D2B] hover:underline font-bold cursor-pointer mt-0.5 block"
                    >
                      Switch to {employee.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'}
                    </button>
                  ) : (
                    <strong className="text-gray-900 block mt-0.5">{employee.status}</strong>
                  )}
                </div>
              </div>

              {/* Assigned Geographical Areas */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                    <MapPin size={15} className="text-[#064D2B]" /> Assigned Geographical Areas ({areas.length})
                  </h3>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowAssignArea((p) => !p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold text-[11px] cursor-pointer"
                    >
                      <Plus size={12} /> Assign Area
                    </button>
                  )}
                </div>

                {showAssignArea && isAdmin && (
                  <form onSubmit={handleAssignArea} className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap items-center gap-2">
                    <select
                      required
                      value={assignAreaId}
                      onChange={(e) => setAssignAreaId(e.target.value)}
                      className="flex-1 min-w-[200px] border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white font-semibold"
                    >
                      <option value="">-- Select Area to Assign --</option>
                      {allAreas
                        .filter((a: any) => !areas.some((ea: any) => ea.areaId === a.id))
                        .map((a: any) => (
                          <option key={a.id} value={a.id}>
                            {a.name}{a.district ? ` (${a.district})` : ''}
                          </option>
                        ))}
                    </select>
                    <button
                      type="submit"
                      disabled={assigningArea}
                      className="px-3 py-1.5 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      {assigningArea ? 'Assigning...' : 'Confirm Assign'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAssignArea(false)}
                      className="px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                )}

                {areas.length === 0 ? (
                  <div className="p-5 bg-amber-50/60 border border-amber-200 rounded-xl text-amber-900 font-medium">
                    No geographical areas currently allocated to {employee.fullName}.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {areas.map((a: any) => (
                      <div key={a.assignmentId} className="p-3 bg-white border border-emerald-200 rounded-xl shadow-2xs space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-extrabold text-sm text-[#064D2B]">{a.name}</div>
                            <div className="text-[11px] text-gray-500">
                              {[a.district, a.state].filter(Boolean).join(', ') || '—'}
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            a.isPrimary ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}>
                            {a.isPrimary ? 'Primary' : 'Active'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1.5 border-t border-gray-100 text-[11px]">
                          <span className="text-gray-600">
                            <strong>{a.buyersCount}</strong> Buyers · <strong>{a.sellersCount}</strong> Sellers
                          </span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleRemoveArea(a.assignmentId, a.name)}
                              className="text-rose-600 hover:underline font-bold text-[10px] cursor-pointer"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Targets & Live Field Tracking */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-gray-200 rounded-xl p-3.5 space-y-2">
                  <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                    <Target size={14} className="text-[#064D2B]" /> Recent Field Work Targets ({targets.length})
                  </h4>
                  {targets.length === 0 ? (
                    <p className="text-gray-400 py-3 text-center">No field work targets assigned yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {targets.slice(0, 8).map((t: any) => (
                        <div key={t.id} className="p-2 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-gray-900">{t.title}</div>
                            <div className="text-[10px] text-gray-500">
                              {t.area?.name || 'Area'} · Date: {t.targetDate} · Shops: {t.completedShops}/{t.targetShops}
                            </div>
                          </div>
                          <StatusBadge status={t.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-3.5 space-y-2">
                  <h4 className="font-bold text-gray-900 flex items-center gap-1.5">
                    <Navigation size={14} className="text-[#0A2540]" /> Recent Field Tracking Sessions ({trackingSessions.length})
                  </h4>
                  {trackingSessions.length === 0 ? (
                    <p className="text-gray-400 py-3 text-center">No field tracking sessions recorded.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {trackingSessions.slice(0, 8).map((s: any) => (
                        <div key={s.id} className="p-2 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-gray-900">{s.areaName} ({s.sessionNumber})</div>
                            <div className="text-[10px] text-gray-500">
                              {new Date(s.startedAt).toLocaleString('en-IN')} · {Number(s.totalDistanceKm || 0).toFixed(2)} km · {s.gpsSource || 'GPS'}
                            </div>
                          </div>
                          <StatusBadge status={s.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: CUSTOMER DUES (CDs) */}
          {activeTab === 'cds' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                  <span className="text-[10px] font-semibold text-gray-500">Total CDs</span>
                  <p className="text-base font-extrabold text-gray-900">{summary.cdsCount} ({summary.openCDsCount} open)</p>
                </div>
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                  <span className="text-[10px] font-semibold text-gray-500">Total CD Value</span>
                  <p className="text-base font-extrabold text-gray-900">{fmtCurrency(summary.totalCDAmount)}</p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                  <span className="text-[10px] font-semibold text-emerald-700">Paid / Cleared</span>
                  <p className="text-base font-extrabold text-emerald-800">{fmtCurrency(summary.totalCDPaid)}</p>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
                  <span className="text-[10px] font-semibold text-rose-700">Total Pending Due</span>
                  <p className="text-base font-extrabold text-rose-800">{fmtCurrency(summary.totalCDDue)}</p>
                </div>
              </div>

              {isAdmin && selectedCdIds.length > 0 && (
                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-emerald-950">
                    {selectedCdIds.length} CD(s) selected under {employee.fullName}
                  </span>
                  <button
                    type="button"
                    onClick={() => openCdTransfer(cds.filter((c: any) => selectedCdIds.includes(c.id)))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold cursor-pointer"
                  >
                    <ArrowRightLeft size={13} /> Transfer Selected CDs ({selectedCdIds.length})
                  </button>
                </div>
              )}

              {transferCdTargets && (
                <form onSubmit={handleConfirmCdTransfer} className="p-4 bg-amber-50/70 border border-amber-300 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <strong className="text-amber-950">
                      Transfer {transferCdTargets.length} CD(s) from {employee.fullName} to another Employee
                    </strong>
                    <button type="button" onClick={() => setTransferCdTargets(null)} className="text-gray-500 cursor-pointer"><X size={14} /></button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      required
                      value={transferCdEmpId}
                      onChange={(e) => setTransferCdEmpId(e.target.value)}
                      className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white font-semibold"
                    >
                      <option value="">-- Select New Employee --</option>
                      {otherCdEmployees.map((emp: any) => (
                        <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeId})</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder="Transfer reason (optional)"
                      value={transferCdReason}
                      onChange={(e) => setTransferCdReason(e.target.value)}
                      className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={transferringCd}
                        className="px-3 py-1.5 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        <CheckCircle2 size={13} /> {transferringCd ? 'Transferring...' : 'Confirm CD Transfer'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#064D2B] text-white font-semibold">
                    <tr>
                      {isAdmin && (
                        <th className="p-2.5 w-8 text-center">
                          <input
                            type="checkbox"
                            checked={cds.length > 0 && cds.every((c: any) => selectedCdIds.includes(c.id))}
                            onChange={(e) =>
                              setSelectedCdIds(e.target.checked ? cds.map((c: any) => c.id) : [])
                            }
                          />
                        </th>
                      )}
                      <th className="p-2.5">CD Number</th>
                      <th className="p-2.5">Customer &amp; Area</th>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5 text-right">CD Amount</th>
                      <th className="p-2.5 text-right">Due Amount</th>
                      <th className="p-2.5 text-center">Status</th>
                      {isAdmin && <th className="p-2.5 text-center">Transfer</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {cds.length === 0 ? (
                      <tr><td colSpan={isAdmin ? 8 : 6} className="p-6 text-center text-gray-400">No CDs currently assigned to {employee.fullName}.</td></tr>
                    ) : (
                      cds.map((c: any) => (
                        <tr key={c.id} className="hover:bg-gray-50">
                          {isAdmin && (
                            <td className="p-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={selectedCdIds.includes(c.id)}
                                onChange={(e) =>
                                  setSelectedCdIds((prev) =>
                                    e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                                  )
                                }
                              />
                            </td>
                          )}
                          <td className="p-2.5 font-bold text-[#064D2B] whitespace-nowrap">{c.poNumber}</td>
                          <td className="p-2.5">
                            <div className="font-semibold text-gray-900">{c.supplierName}</div>
                            <div className="text-[10px] text-gray-500">{c.deliveryAddress}</div>
                          </td>
                          <td className="p-2.5 text-gray-600 whitespace-nowrap">{new Date(c.poDate).toLocaleDateString('en-GB')}</td>
                          <td className="p-2.5 text-right font-bold">{fmtCurrency(c.grandTotal)}</td>
                          <td className="p-2.5 text-right font-extrabold text-rose-700">{fmtCurrency(c.pendingAmount)}</td>
                          <td className="p-2.5 text-center"><StatusBadge status={c.status} /></td>
                          {isAdmin && (
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => openCdTransfer([c])}
                                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-[#064D2B] text-[#064D2B] hover:text-white border border-emerald-300 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ArrowRightLeft size={11} /> Transfer
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: ASSIGNED CUSTOMERS (BUYERS) */}
          {activeTab === 'buyers' && (
            <div className="space-y-3">
              {isAdmin && selectedBuyerIds.length > 0 && (
                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-emerald-950">{selectedBuyerIds.length} Customer(s) selected</span>
                  <button
                    type="button"
                    onClick={() => openBuyerTransfer(assignedBuyers.filter((b: any) => selectedBuyerIds.includes(b.id)))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer"
                  >
                    <ArrowRightLeft size={13} /> Transfer Selected Customers ({selectedBuyerIds.length})
                  </button>
                </div>
              )}

              {transferBuyerTargets && (
                <form onSubmit={handleConfirmBuyerTransfer} className="p-4 bg-amber-50/70 border border-amber-300 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <strong className="text-amber-950">
                      Transfer {transferBuyerTargets.length} Customer(s) from {employee.fullName}
                    </strong>
                    <button type="button" onClick={() => setTransferBuyerTargets(null)} className="text-gray-500 cursor-pointer"><X size={14} /></button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      required
                      value={transferBuyerEmpId}
                      onChange={(e) => setTransferBuyerEmpId(e.target.value)}
                      className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white font-semibold"
                    >
                      <option value="">-- Select New Employee --</option>
                      {otherActiveEmployees.map((emp: any) => (
                        <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeId})</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder="Transfer reason (optional)"
                      value={transferBuyerReason}
                      onChange={(e) => setTransferBuyerReason(e.target.value)}
                      className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                    <button
                      type="submit"
                      disabled={transferringBuyer}
                      className="px-3 py-1.5 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 size={13} /> {transferringBuyer ? 'Transferring...' : 'Confirm Transfer'}
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#0A2540] text-white font-semibold">
                    <tr>
                      {isAdmin && (
                        <th className="p-2.5 w-8 text-center">
                          <input
                            type="checkbox"
                            checked={assignedBuyers.length > 0 && assignedBuyers.every((b: any) => selectedBuyerIds.includes(b.id))}
                            onChange={(e) =>
                              setSelectedBuyerIds(e.target.checked ? assignedBuyers.map((b: any) => b.id) : [])
                            }
                          />
                        </th>
                      )}
                      <th className="p-2.5">Customer Name &amp; Code</th>
                      <th className="p-2.5">Mobile</th>
                      <th className="p-2.5">Area</th>
                      <th className="p-2.5 text-right">Purchases</th>
                      <th className="p-2.5 text-right">Outstanding</th>
                      <th className="p-2.5 text-center">Status</th>
                      {isAdmin && <th className="p-2.5 text-center">Transfer</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {assignedBuyers.length === 0 ? (
                      <tr><td colSpan={isAdmin ? 8 : 6} className="p-6 text-center text-gray-400">No customers assigned to {employee.fullName}.</td></tr>
                    ) : (
                      assignedBuyers.map((b: any) => (
                        <tr key={b.id} className="hover:bg-gray-50">
                          {isAdmin && (
                            <td className="p-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={selectedBuyerIds.includes(b.id)}
                                onChange={(e) =>
                                  setSelectedBuyerIds((prev) =>
                                    e.target.checked ? [...prev, b.id] : prev.filter((id) => id !== b.id)
                                  )
                                }
                              />
                            </td>
                          )}
                          <td className="p-2.5">
                            <div className="font-bold text-[#064D2B]">{b.businessName}</div>
                            <div className="text-[10px] font-mono text-gray-500">{b.buyerCode} · {b.contactPerson}</div>
                          </td>
                          <td className="p-2.5">{b.mobile}</td>
                          <td className="p-2.5 font-medium">{b.area}</td>
                          <td className="p-2.5 text-right font-bold">{fmtCurrency(b.totalPurchases)}</td>
                          <td className="p-2.5 text-right font-bold text-rose-700">{fmtCurrency(b.outstandingDue)}</td>
                          <td className="p-2.5 text-center"><StatusBadge status={b.status} /></td>
                          {isAdmin && (
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => openBuyerTransfer([b])}
                                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-[#064D2B] text-[#064D2B] hover:text-white border border-emerald-300 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ArrowRightLeft size={11} /> Transfer
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: FIELD WORK, VISITS, SELLERS & LEADS */}
          {activeTab === 'fieldwork' && (
            <div className="space-y-4">
              <div>
                <h4 className="font-bold text-gray-800 mb-1.5">Recent Field Visits ({visits.length})</h4>
                <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#E7F5E9] text-[#064D2B] font-bold">
                      <tr>
                        <th className="p-2">Visit Date</th>
                        <th className="p-2">Shop / Seller</th>
                        <th className="p-2">Area</th>
                        <th className="p-2">Purpose &amp; Notes</th>
                        <th className="p-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {visits.length === 0 ? (
                        <tr><td colSpan={5} className="p-4 text-center text-gray-400">No field visits recorded yet.</td></tr>
                      ) : (
                        visits.map((v: any) => (
                          <tr key={v.id} className="hover:bg-gray-50">
                            <td className="p-2 whitespace-nowrap">{new Date(v.visitDate).toLocaleDateString('en-IN')}</td>
                            <td className="p-2 font-semibold">{v.seller?.shopName || v.seller?.businessName || 'Seller'}</td>
                            <td className="p-2">{v.area?.name || '—'}</td>
                            <td className="p-2 text-gray-600">{v.purpose} — {v.discussionSummary}</td>
                            <td className="p-2 text-center"><StatusBadge status={v.status} /></td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <h4 className="font-bold text-gray-800 mb-1.5">Assigned Local Sellers ({sellers.length})</h4>
                  <div className="border border-gray-200 rounded-xl overflow-hidden bg-white max-h-60 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 text-gray-700 font-bold border-b border-gray-200">
                        <tr>
                          <th className="p-2">Shop Name</th>
                          <th className="p-2">Area</th>
                          <th className="p-2 text-right">Purchase Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {sellers.length === 0 ? (
                          <tr><td colSpan={3} className="p-4 text-center text-gray-400">No assigned local sellers.</td></tr>
                        ) : (
                          sellers.map((s: any) => (
                            <tr key={s.id}>
                              <td className="p-2 font-semibold">{s.shopName || s.businessName} <span className="text-[10px] font-mono text-gray-500">({s.sellerCode})</span></td>
                              <td className="p-2">{s.area?.name || '—'}</td>
                              <td className="p-2 text-right font-bold">{fmtCurrency(s.totalPurchaseValue)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <h4 className="font-bold text-gray-800 mb-1.5">Sales Leads Pipeline ({leads.length})</h4>
                  <div className="border border-gray-200 rounded-xl overflow-hidden bg-white max-h-60 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 text-gray-700 font-bold border-b border-gray-200">
                        <tr>
                          <th className="p-2">Lead</th>
                          <th className="p-2">Area</th>
                          <th className="p-2 text-center">Stage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {leads.length === 0 ? (
                          <tr><td colSpan={3} className="p-4 text-center text-gray-400">No sales leads assigned.</td></tr>
                        ) : (
                          leads.map((l: any) => (
                            <tr key={l.id}>
                              <td className="p-2 font-semibold">{l.businessName} <span className="text-[10px] font-mono text-gray-500">({l.leadCode})</span></td>
                              <td className="p-2">{l.area || l.city || '—'}</td>
                              <td className="p-2 text-center"><StatusBadge status={l.status} /></td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: ATTENDANCE, WAGES & EXPENSES */}
          {activeTab === 'hr' && (
            <div className="space-y-4">
              <div>
                <span className="font-bold text-gray-800 text-xs flex items-center gap-1.5 mb-1.5">
                  <Calendar size={14} className="text-[#064D2B]" /> Recent Attendance ({attendanceRecords.length})
                </span>
                <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#E7F5E9] text-[#064D2B] font-bold">
                      <tr>
                        <th className="p-2">Date</th>
                        <th className="p-2">Clock In</th>
                        <th className="p-2">Clock Out</th>
                        <th className="p-2">Location / Hub</th>
                        <th className="p-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {attendanceRecords.length === 0 ? (
                        <tr><td colSpan={5} className="p-4 text-center text-gray-400">No recent attendance records.</td></tr>
                      ) : (
                        attendanceRecords.slice(0, 15).map((a: any) => (
                          <tr key={a.id} className="hover:bg-gray-50">
                            <td className="p-2 font-semibold">{new Date(a.date).toLocaleDateString('en-IN')}</td>
                            <td className="p-2 font-mono">{new Date(a.clockInTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td>
                            <td className="p-2 font-mono">{a.clockOutTime ? new Date(a.clockOutTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                            <td className="p-2 text-gray-600 truncate max-w-[200px]">{a.workplaceName || a.location || '—'}</td>
                            <td className="p-2 text-center"><StatusBadge status={a.status} /></td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <span className="font-bold text-gray-800 text-xs flex items-center gap-1.5 mb-1.5">
                  <Receipt size={14} className="text-[#087A3E]" /> Wage &amp; Salary Records ({employee.wageRecords?.length || 0})
                </span>
                <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-xs">
                  <table className="w-full text-xs">
                    <thead className="bg-[#E7F5E9] text-[#064D2B] font-bold">
                      <tr>
                        <th className="p-2 text-left">Pay Period</th>
                        <th className="p-2 text-right">Net Payable</th>
                        <th className="p-2 text-right">Amount Paid</th>
                        <th className="p-2 text-center">Payment Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {employee.wageRecords && employee.wageRecords.length > 0 ? (
                        employee.wageRecords.map((w: any) => (
                          <tr key={w.id} className="hover:bg-gray-50">
                            <td className="p-2 font-bold text-gray-800">{w.payPeriod}</td>
                            <td className="p-2 text-right font-medium text-gray-900">
                              ₹{Number(w.netPayable).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td className="p-2 text-right font-bold text-[#087A3E]">
                              ₹{Number(w.amountPaid).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td className="p-2 text-center">
                              <StatusBadge status={w.status} />
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={4} className="p-4 text-center text-gray-400">
                            No previous wage periods recorded for this employee.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <span className="font-bold text-gray-800 text-xs block mb-1.5">
                  Expense Claims ({employee.expenseClaims?.length || 0})
                </span>
                <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-xs">
                  <table className="w-full text-xs">
                    <thead className="bg-[#E7F5E9] text-[#064D2B] font-bold">
                      <tr>
                        <th className="p-2 text-left">Claim # &amp; Category</th>
                        <th className="p-2 text-left">Date &amp; Purpose</th>
                        <th className="p-2 text-right">Claim Amount</th>
                        <th className="p-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {employee.expenseClaims && employee.expenseClaims.length > 0 ? (
                        employee.expenseClaims.map((c: any) => (
                          <tr key={c.id}>
                            <td className="p-2 font-medium text-gray-800">
                              <span className="font-mono text-[10px] text-gray-500 block">{c.claimNumber}</span>
                              {c.category}
                            </td>
                            <td className="p-2 text-gray-600">
                              {c.expenseDate ? new Date(c.expenseDate).toLocaleDateString('en-IN') : '—'} · {c.businessPurpose || c.description}
                            </td>
                            <td className="p-2 text-right font-bold text-gray-900">
                              {fmtCurrency(c.amountSpent ?? c.amount ?? 0)}
                            </td>
                            <td className="p-2 text-center">
                              <StatusBadge status={c.status} />
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={4} className="p-4 text-center text-gray-400">No expense claims submitted.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Actions */}
        <div className="modal-actions pt-3 border-t border-gray-100 flex items-center justify-between flex-shrink-0">
          <div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onDelete(employee)}
                className="px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
              >
                <UserMinus size={14} /> Relieve / Remove
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => onEdit(employee)}
                className="px-4 py-2 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl font-bold text-xs shadow-xs inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Edit size={14} /> Edit Details
              </button>
            )}
            <button
              type="button"
              className="px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-xl font-bold text-xs hover:bg-gray-50 transition cursor-pointer"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
