import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Calendar,
  Download,
  Eye,
  FileText,
  History,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  TrendingUp,
  CreditCard,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { PurchaseOrder } from '../../types';
import { StatusBadge } from '../StatusBadge';
import { PODetailModal } from '../PODetailModal';
import { POFinancialsModal } from '../POFinancialsModal';
import { SubmitDuePaymentModal } from '../SubmitDuePaymentModal';
import { ProofViewerModal } from '../ProofViewerModal';
import { getDestinationHub } from '../../utils/hubHelpers';

interface MobilePOWorkspaceProps {
  mode: 'PO' | 'CD';
  onNotify: (msg: string) => void;
  onOpenCreate: () => void;
  initialOrderId?: string | null;
}

const fmtNum = (n?: number | string | null) =>
  Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const pickFruitThumb = (fruitName?: string) => {
  const n = String(fruitName || '').toLowerCase();
  if (n.includes('pomegranate')) return '/app-pomegranate.jpg';
  if (n.includes('orange') || n.includes('kinnow')) return '/app-oranges.jpg';
  return '/app-apples.jpg';
};

export const MobilePOWorkspace: React.FC<MobilePOWorkspaceProps> = ({
  mode,
  onNotify,
  onOpenCreate,
  initialOrderId,
}) => {
  const { user } = useAuth();
  const isEmployee = user?.role === 'EMPLOYEE' || user?.role === 'SALES_EMPLOYEE';
  const isAdmin = user?.role === 'ADMIN';
  const isAccountant = user?.role === 'ACCOUNTANT';
  const isVendor = user?.role === 'VENDOR';
  const isCD = mode === 'CD' || isEmployee;

  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'all' | 'vendor' | 'admin' | 'due' | 'pending'>('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [showDates, setShowDates] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Modal states (100% real SAFAL components)
  const [selectedPO, setSelectedPO] = useState<PurchaseOrder | null>(null);
  const [duePaymentPO, setDuePaymentPO] = useState<PurchaseOrder | null>(null);
  const [financialPO, setFinancialPO] = useState<PurchaseOrder | null>(null);
  const [proofViewerOrder, setProofViewerOrder] = useState<PurchaseOrder | null>(null);

  // CD Responsibility Transfer state (Admin)
  const [staffEmployees, setStaffEmployees] = useState<any[]>([]);
  const [transferTargets, setTransferTargets] = useState<PurchaseOrder[] | null>(null);
  const [transferEmpId, setTransferEmpId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [showCDHistory, setShowCDHistory] = useState(false);
  const [cdHistoryRows, setCdHistoryRows] = useState<any[]>([]);

  const loadOrders = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      let query = '?';
      if (statusFilter !== 'All') query += `status=${statusFilter}&`;
      if (search.trim()) query += `search=${encodeURIComponent(search.trim())}&`;
      if (fromDate) query += `fromDate=${encodeURIComponent(fromDate)}&`;
      if (toDate) query += `toDate=${encodeURIComponent(toDate)}&`;
      if (isEmployee) query += 'myOrders=true&type=CD&';
      else if (isCD) query += 'type=CD&';
      else query += 'type=PO&';

      const list = await api.getPurchaseOrders(query);
      const scoped = isEmployee ? list.filter((o: any) => o.createdById === user?.id) : list;
      setOrders(scoped);

      if (initialOrderId) {
        const hit = scoped.find((o: any) => o.id === initialOrderId);
        if (hit) setSelectedPO(hit);
      }
    } catch (err: any) {
      if (!silent) onNotify(err.message || 'Failed to load orders');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [statusFilter, search, fromDate, toDate, isEmployee, isCD, user?.id, initialOrderId, onNotify]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    const syncHandler = () => loadOrders(true);
    window.addEventListener('safal_live_sync', syncHandler);
    return () => window.removeEventListener('safal_live_sync', syncHandler);
  }, [loadOrders]);

  useEffect(() => {
    if (isAdmin && isCD) {
      api
        .getEmployees()
        .then((res) => {
          const list = Array.isArray(res) ? res : res?.employees || [];
          setStaffEmployees(list.filter((e: any) => e.status === 'ACTIVE' && e.userId));
        })
        .catch(() => {});
    }
  }, [isAdmin, isCD]);

  const isRejected = (o: PurchaseOrder) => o.status === 'REJECTED' || o.status === 'CANCELLED';

  const computePOAmounts = useCallback((order: any) => {
    const total = Number(order?.grandTotal ?? order?.totalAmount ?? 0);
    const st = String(order?.status || '').toUpperCase();
    const settle = order?.settlementDetails;
    const isClosedOrSettled = ['CLOSED', 'CANCELLED', 'REJECTED'].includes(st) || Boolean(settle?.settlementCompleted);
    const adv = Number(order?.advanceAmount || 0);
    const finalPaid = Number(settle?.finalBalancePaid || 0);
    const isWriteOff = Number(order?.closureLossAmount || 0) > 0 && st === 'CLOSED';
    const rawCleared = settle?.settlementCompleted ? adv + finalPaid : Number(order?.clearedAmount ?? adv);
    const cleared = st === 'CLOSED' && !isWriteOff && rawCleared < total ? total : rawCleared;
    const due = isClosedOrSettled ? 0 : Math.max(0, Number(order?.currentDue ?? order?.pendingAmount ?? (total - adv)));
    return { total, cleared, due, isClosedOrSettled };
  }, []);

  const vendorOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (isRejected(o)) return false;
        return Boolean(
          o.creatorRole === 'VENDOR' ||
            (o as any).supplier?.userId ||
            o.notes?.includes('Created directly from Vendor Portal') ||
            o.poNumber?.startsWith('VND-PO')
        );
      }),
    [orders]
  );

  const adminOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (isRejected(o)) return false;
        const isVen = Boolean(
          o.creatorRole === 'VENDOR' ||
            (o as any).supplier?.userId ||
            o.notes?.includes('Created directly from Vendor Portal') ||
            o.poNumber?.startsWith('VND-PO')
        );
        return !isVen;
      }),
    [orders]
  );

  const dueOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (isRejected(o) || o.status === 'CLOSED') return false;
        return Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0)) > 0;
      }),
    [orders]
  );

  const pendingOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (isRejected(o) || o.status === 'CLOSED') return false;
        const verified = Boolean(o.paymentProofNotes?.includes('[ADMIN_VERIFIED]') || o.paymentProofNotes?.includes('adminVerified'));
        return o.status === 'PENDING_APPROVAL' || (Boolean(o.paymentProofUrl) && !verified);
      }),
    [orders]
  );

  const displayedOrders = useMemo(() => {
    if (activeTab === 'vendor') return vendorOrders;
    if (activeTab === 'admin') return adminOrders;
    if (activeTab === 'due') return dueOrders;
    if (activeTab === 'pending') return pendingOrders;
    return orders;
  }, [activeTab, orders, vendorOrders, adminOrders, dueOrders, pendingOrders]);

  const kpis = useMemo(() => {
    const active = orders.filter((o) => !isRejected(o));
    const totalAmt = active.reduce((s, o) => s + computePOAmounts(o).total, 0);
    const totalAdv = active.reduce((s, o) => s + computePOAmounts(o).cleared, 0);
    const openCount = active.filter((o) => o.status !== 'CLOSED').length;
    const closedCount = active.filter((o) => o.status === 'CLOSED').length;
    const totalDue = active.reduce((s, o) => s + computePOAmounts(o).due, 0);
    return { count: active.length, totalAmt, totalAdv, openCount, closedCount, totalDue };
  }, [orders, computePOAmounts]);

  const exportCSV = () => {
    const headers = ['PO Number', 'Party', 'Location', 'Date', 'Total', 'Advance/Cleared', 'Due', 'Status'];
    const rows = displayedOrders.map((o) => {
      const amt = computePOAmounts(o);
      return [
        o.poNumber,
        `"${String(o.supplierName || '').replace(/"/g, '""')}"`,
        `"${String(getDestinationHub(o) || '').replace(/"/g, '""')}"`,
        o.poDate ? new Date(o.poDate).toLocaleDateString('en-IN') : '',
        amt.total,
        amt.cleared,
        amt.due,
        o.status,
      ];
    });
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `safal-${isCD ? 'cd' : 'po'}-export.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('CSV downloaded');
  };

  const handleConfirmCDTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTargets?.length || !transferEmpId) return;
    try {
      setTransferring(true);
      await api.transferCDResponsibility({
        poIds: transferTargets.map((t) => t.id),
        employeeId: transferEmpId,
        reason: transferReason.trim() || undefined,
      });
      onNotify('CD responsibility transferred');
      setTransferTargets(null);
      await loadOrders(true);
    } catch (err: any) {
      onNotify(err.message || 'Transfer failed');
    } finally {
      setTransferring(false);
    }
  };

  return (
    <div className="space-y-3.5 pb-6">
      {/* 1. Executive White Business Glass Summary Hero */}
      <section className="safal-glass-hero rounded-[24px] p-4 text-[#12472D] space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
              SAFAL · {isCD ? 'Customer Due Ledger' : 'Procurement Ledger'}
            </span>
            <h1 className="font-editorial text-[22px] font-bold leading-tight text-[#12472D]">
              {isCD ? (isEmployee ? 'My Customer Dues' : 'Customer Dues (CD)') : 'Purchase Orders'}
            </h1>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => loadOrders()}
              className="w-9 h-9 rounded-xl bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center cursor-pointer shadow-2xs"
              title="Refresh"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-2 pt-0.5">
          <div>
            <div className="text-[10px] text-[#6B8275] font-semibold">Total Portfolio Volume ({kpis.count} Orders)</div>
            <div className="font-['Manrope'] text-[26px] font-extrabold tabular-nums tracking-tight leading-tight text-[#064D2B]">
              ₹{fmtNum(kpis.totalAmt)}
            </div>
          </div>
          <button
            type="button"
            onClick={exportCSV}
            className="px-2.5 py-1.5 rounded-xl bg-white/80 hover:bg-white text-[10.5px] font-bold flex items-center gap-1 border border-[#DCE8DF] text-[#064D2B] cursor-pointer shadow-2xs"
          >
            <Download size={12} /> CSV
          </button>
        </div>

        {/* Clean 3-Stat Frosted Glass Bar */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          <div className="safal-glass-subtile rounded-xl px-2.5 py-2">
            <div className="text-[9.5px] font-semibold text-[#6B8275]">Open Orders</div>
            <div className="font-['Manrope'] text-sm font-extrabold tabular-nums text-[#12472D]">{kpis.openCount}</div>
          </div>
          <div className="safal-glass-subtile rounded-xl px-2.5 py-2">
            <div className="text-[9.5px] font-semibold text-[#6B8275]">Adv / Cleared</div>
            <div className="font-['Manrope'] text-xs font-extrabold tabular-nums text-[#087A3E] truncate">₹{fmtNum(kpis.totalAdv)}</div>
          </div>
          <div className="safal-glass-subtile rounded-xl px-2.5 py-2">
            <div className="text-[9.5px] font-semibold text-[#6B8275]">Pending Due</div>
            <div className={`font-['Manrope'] text-xs font-extrabold tabular-nums truncate ${kpis.totalDue > 0 ? 'text-rose-700' : 'text-[#087A3E]'}`}>
              ₹{fmtNum(kpis.totalDue)}
            </div>
          </div>
        </div>

        {!isVendor && (
          <button
            type="button"
            onClick={onOpenCreate}
            className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#064D2B] to-[#087A3E] hover:brightness-105 text-white font-['Manrope'] font-extrabold text-[13.5px] flex items-center justify-center gap-2 shadow-md cursor-pointer active:scale-[0.98] transition border-0"
          >
            <Plus size={17} strokeWidth={2.8} />
            <span>{isCD ? 'Create New Customer Due (CD)' : 'Create New Purchase Order (PO)'}</span>
          </button>
        )}
      </section>

      {/* 2. Clean Wrapping Section Tabs (Zero Horizontal Clipping) */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
            activeTab === 'all' ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-white text-[#325140] border-[#DCE8DF]'
          }`}
        >
          All ({orders.length})
        </button>
        {!isCD && !isVendor && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('vendor')}
              className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
                activeTab === 'vendor' ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-white text-[#325140] border-[#DCE8DF]'
              }`}
            >
              Vendor POs ({vendorOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
                activeTab === 'admin' ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-white text-[#325140] border-[#DCE8DF]'
              }`}
            >
              Admin POs ({adminOrders.length})
            </button>
          </>
        )}
        {!isVendor && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('due')}
              className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition inline-flex items-center gap-1 ${
                activeTab === 'due' ? 'bg-rose-700 text-white border-rose-700' : 'bg-white text-rose-700 border-rose-200'
              }`}
            >
              <span>Due Tracker ({dueOrders.length})</span>
            </button>
            {pendingOrders.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('pending')}
                className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
                  activeTab === 'pending' ? 'bg-amber-600 text-white border-amber-600' : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                Pending ({pendingOrders.length})
              </button>
            )}
          </>
        )}
        {isAdmin && isCD && (
          <button
            type="button"
            onClick={async () => {
              setShowCDHistory(true);
              const res = await api.getCDTransferHistory().catch(() => []);
              setCdHistoryRows(Array.isArray(res) ? res : res?.history || []);
            }}
            className="px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border bg-white text-[#064D2B] border-[#CBE0D1] cursor-pointer inline-flex items-center gap-1"
          >
            <History size={11} /> Transfer Log
          </button>
        )}
      </div>

      {/* 3. Clean Frosted Search + Status Chips + Collapsible Dates */}
      <div className="safal-glass-card rounded-2xl p-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="flex-1 h-9 px-3 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] flex items-center gap-2">
            <Search size={14} className="text-[#6B8275]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO#, vendor, fruit, hub..."
              className="flex-1 bg-transparent border-0 outline-none text-xs font-medium text-[#173126]"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowDates(!showDates)}
            className={`h-9 px-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
              showDates || fromDate || toDate ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-[#FAFDFB] text-[#325140] border-[#DCE8DF]'
            }`}
          >
            <Calendar size={13} />
            <span>Dates</span>
          </button>
        </div>

        {showDates && (
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-2 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] text-[11px] font-semibold"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-2 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] text-[11px] font-semibold"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {(['All', 'OPEN', 'APPROVED', 'CLOSED', 'REJECTED'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer border transition ${
                statusFilter === s ? 'bg-[#EDF5EF] text-[#064D2B] border-[#087A3E]' : 'bg-white text-[#6B8275] border-[#E8EFEA]'
              }`}
            >
              {s === 'All' ? 'All Status' : s}
            </button>
          ))}
        </div>
      </div>

      {/* 4. Elevated Vertical Order Cards */}
      {loading ? (
        <div className="safal-glass-card rounded-2xl p-8 text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#087A3E] mx-auto mb-2" />
          <p className="text-xs font-semibold text-[#6B8275]">Loading SAFAL orders...</p>
        </div>
      ) : displayedOrders.length === 0 ? (
        <div className="safal-glass-card rounded-2xl p-7 text-center space-y-2">
          <p className="text-xs font-bold text-[#325140]">No orders match this view.</p>
          <button
            type="button"
            onClick={() => {
              setActiveTab('all');
              setStatusFilter('All');
              setSearch('');
              setFromDate('');
              setToDate('');
            }}
            className="px-4 py-2 rounded-xl bg-[#064D2B] text-white text-xs font-bold cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedOrders.map((order) => {
            const { total, cleared, due } = computePOAmounts(order);
            const hub = getDestinationHub(order);
            const firstFruit = order.items?.[0]?.fruitName || 'Fresh Fruits';
            const totalBoxes = (order.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
            const isVendorOrigin =
              order.creatorRole === 'VENDOR' ||
              Boolean((order as any).supplier?.userId) ||
              order.poNumber?.startsWith('VND-PO');
            const proofsCount = (order.paymentProofs?.length || 0) + (order.paymentProofUrl && !order.paymentProofs?.length ? 1 : 0);

            return (
              <article
                key={order.id}
                className="safal-glass-card rounded-[22px] p-3.5 space-y-3 hover:border-[#087A3E] transition"
              >
                {/* Top Row: PO Number + Origin Badge + Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-mono font-extrabold text-[#064D2B] bg-[#EDF5EF] px-2.5 py-0.5 rounded-lg">
                        {order.poNumber}
                      </span>
                      <span
                        className={`text-[9.5px] font-bold px-2 py-0.5 rounded-md ${
                          isVendorOrigin ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {isVendorOrigin ? 'Vendor PO' : isCD ? 'CD Order' : 'Admin PO'}
                      </span>
                    </div>

                    <h3
                      onClick={() => setSelectedPO(order)}
                      className="font-editorial text-[17px] font-bold text-[#12472D] leading-snug mt-1.5 cursor-pointer hover:text-[#087A3E]"
                    >
                      {order.supplierName || 'Vendor Partner'}
                    </h3>
                  </div>
                  <StatusBadge status={order.status} />
                </div>

                {/* Fruit Thumbnail + Destination Hub */}
                <div
                  onClick={() => setSelectedPO(order)}
                  className="flex items-center gap-2.5 bg-[#FAFDFB] border border-[#EDF5EF] rounded-2xl p-2 cursor-pointer"
                >
                  <img
                    src={pickFruitThumb(firstFruit)}
                    alt={firstFruit}
                    className="w-11 h-11 rounded-xl object-cover shrink-0 border border-[#DCE8DF]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[#12472D] truncate">
                      {firstFruit}
                      {order.items && order.items.length > 1 ? ` +${order.items.length - 1} more` : ''}
                      {totalBoxes > 0 ? ` · ${fmtNum(totalBoxes)} Units` : ''}
                    </div>
                    <div className="flex items-center gap-1 text-[10.5px] text-[#6B8275] mt-0.5 truncate">
                      <MapPin size={11} className="shrink-0" />
                      <span className="truncate">{hub || order.deliveryAddress || 'Regional Hub'}</span>
                      <span>· {order.poDate ? new Date(order.poDate).toLocaleDateString('en-IN') : ''}</span>
                    </div>
                  </div>
                </div>

                {/* 3-Column Financial Snapshot */}
                <div
                  onClick={() => setSelectedPO(order)}
                  className="grid grid-cols-3 gap-2 bg-[#F4FAF6] border border-[#DCE8DF] rounded-2xl p-2.5 text-[11px] tabular-nums cursor-pointer"
                >
                  <div>
                    <span className="block text-[9.5px] text-[#6B8275] font-medium">Order Total</span>
                    <strong className="text-[#12472D] font-['Manrope']">₹{fmtNum(total)}</strong>
                  </div>
                  <div>
                    <span className="block text-[9.5px] text-[#6B8275] font-medium">Cleared / Adv</span>
                    <strong className="text-[#087A3E] font-['Manrope']">₹{fmtNum(cleared)}</strong>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9.5px] text-[#6B8275] font-medium">Pending Due</span>
                    <strong className={`font-['Manrope'] ${due > 0 ? 'text-rose-700' : 'text-[#087A3E]'}`}>
                      ₹{fmtNum(due)}
                    </strong>
                  </div>
                </div>

                {/* Tactile Card Actions (Zero Clipping) */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedPO(order)}
                    className="flex-1 min-w-[90px] py-2 px-3 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Eye size={13} /> Inspect
                  </button>

                  {!isVendor && order.status !== 'CLOSED' && !isRejected(order) && (
                    <button
                      type="button"
                      onClick={() => setDuePaymentPO(order)}
                      className="py-2 px-3 rounded-xl bg-[#EDF5EF] hover:bg-[#dceee1] text-[#064D2B] border border-[#CBE0D1] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <CreditCard size={13} /> Adv / Pay
                    </button>
                  )}

                  {proofsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setProofViewerOrder(order)}
                      className="py-2 px-2.5 rounded-xl bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ImageIcon size={12} /> {proofsCount}
                    </button>
                  )}

                  {(isAdmin || isAccountant) && !isCD && (
                    <button
                      type="button"
                      onClick={() => setFinancialPO(order)}
                      className="py-2 px-2.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <TrendingUp size={12} /> P&amp;L
                    </button>
                  )}

                  {isAdmin && isCD && (
                    <button
                      type="button"
                      onClick={() => {
                        const defaultEmp =
                          staffEmployees.find((e: any) => e.userId !== order.createdById)?.id || staffEmployees[0]?.id || '';
                        setTransferEmpId(defaultEmp);
                        setTransferReason('');
                        setTransferTargets([order]);
                      }}
                      className="py-2 px-2.5 rounded-xl bg-white text-[#064D2B] border border-[#CBE0D1] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowRightLeft size={12} /> Transfer
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => api.downloadPurchaseOrderPDF(order.id, order.poNumber)}
                    className="py-2 px-2.5 rounded-xl bg-[#FAFDFB] text-[#325140] border border-[#DCE8DF] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    title="Download Official PDF"
                  >
                    <FileText size={12} /> PDF
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Real SAFAL Modals Wired Directly */}
      {selectedPO && (
        <PODetailModal
          order={selectedPO}
          onClose={() => setSelectedPO(null)}
          onRefresh={() => loadOrders(true)}
          onNotify={onNotify}
          onOpenDuePayment={(po) => {
            setSelectedPO(null);
            setDuePaymentPO(po);
          }}
        />
      )}

      {duePaymentPO && (
        <SubmitDuePaymentModal
          order={duePaymentPO}
          onClose={() => setDuePaymentPO(null)}
          onSuccess={(msg) => {
            setDuePaymentPO(null);
            loadOrders(true);
            onNotify(msg || 'Payment updated');
          }}
        />
      )}

      {financialPO && (
        <POFinancialsModal
          order={financialPO}
          onClose={() => setFinancialPO(null)}
          onSuccess={(msg) => {
            setFinancialPO(null);
            loadOrders(true);
            onNotify(msg || 'Financials updated');
          }}
        />
      )}

      {proofViewerOrder && (
        <ProofViewerModal
          proofUrl={proofViewerOrder.paymentProofUrl || null}
          proofs={proofViewerOrder.paymentProofs}
          orderNumber={proofViewerOrder.poNumber}
          supplierName={proofViewerOrder.supplierName || (proofViewerOrder as any).supplier?.name}
          amount={proofViewerOrder.grandTotal}
          pendingAmount={proofViewerOrder.pendingAmount}
          notes={proofViewerOrder.paymentProofNotes || ''}
          canDelete={Boolean(isAdmin && proofViewerOrder.status !== 'REJECTED')}
          onClose={() => setProofViewerOrder(null)}
          onDeleteProof={async (prf) => {
            try {
              const res = await api.deletePurchaseOrderProof(proofViewerOrder.id, {
                proofId: prf.id,
                proofUrl: prf.url,
              });
              const remaining = res.paymentProofs || res.purchaseOrder?.paymentProofs || [];
              if (remaining.length === 0) {
                setProofViewerOrder(null);
              } else {
                setProofViewerOrder(res.purchaseOrder);
              }
              onNotify(res.message || 'Payment proof removed');
              loadOrders(true);
            } catch (err: any) {
              onNotify(err.message || 'Failed to delete payment proof');
            }
          }}
        />
      )}

      {/* CD Responsibility Transfer Modal */}
      {transferTargets && (
        <div className="fixed inset-0 z-50 bg-[#0B1F14]/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[440px] bg-white rounded-t-[26px] sm:rounded-2xl p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-editorial text-lg font-bold text-[#12472D]">Transfer CD Responsibility</h3>
              <button type="button" onClick={() => setTransferTargets(null)} className="text-[#6B8275] bg-transparent border-0 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-[#6B8275]">
              Moving {transferTargets[0]?.poNumber} ({transferTargets[0]?.supplierName}) to another active staff member. All invoices and due balances remain unchanged.
            </p>
            <form onSubmit={handleConfirmCDTransfer} className="space-y-3 text-xs">
              <select
                required
                value={transferEmpId}
                onChange={(e) => setTransferEmpId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] font-semibold"
              >
                <option value="">-- Select Employee --</option>
                {staffEmployees.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeId})
                  </option>
                ))}
              </select>
              <input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Reason (Optional)"
                className="w-full px-3 py-2.5 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF]"
              />
              <button
                type="submit"
                disabled={transferring}
                className="w-full py-3 rounded-xl bg-[#064D2B] text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {transferring ? 'Transferring...' : 'Confirm CD Transfer'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CD Transfer Audit History Modal */}
      {showCDHistory && (
        <div className="fixed inset-0 z-50 bg-[#0B1F14]/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[440px] max-h-[80vh] bg-white rounded-t-[26px] sm:rounded-2xl p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="font-editorial text-lg font-bold text-[#12472D]">CD Transfer History</h3>
              <button type="button" onClick={() => setShowCDHistory(false)} className="text-[#6B8275] bg-transparent border-0 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="overflow-y-auto space-y-2 text-xs">
              {cdHistoryRows.length === 0 ? (
                <p className="text-center text-[#6B8275] py-6">No CD transfers recorded yet.</p>
              ) : (
                cdHistoryRows.map((row: any, i: number) => (
                  <div key={row.id || i} className="p-3 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] space-y-1">
                    <div className="font-bold text-[#064D2B]">{row.poNumber || row.orderNumber}</div>
                    <div className="text-[#173126]">
                      {row.previousEmployeeName || 'Previous'} → <strong>{row.newEmployeeName || 'New'}</strong>
                    </div>
                    <div className="text-[10.5px] text-[#6B8275]">
                      {row.transferredAt ? new Date(row.transferredAt).toLocaleString('en-IN') : ''}
                      {row.reason ? ` · ${row.reason}` : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
