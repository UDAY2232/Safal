import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Image as ImageIcon,
  Lock,
  MapPin,
  MoreHorizontal,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { PurchaseOrder } from '../../types';
import { StatusBadge } from '../StatusBadge';
import { PODetailModal } from '../PODetailModal';
import { SubmitDuePaymentModal } from '../SubmitDuePaymentModal';
import { POFinancialsModal } from '../POFinancialsModal';
import { ProofViewerModal } from '../ProofViewerModal';
import { getDestinationHub } from '../../utils/hubHelpers';

interface MobileVendorsWorkspaceProps {
  onNotify: (msg: string) => void;
  onOpenFullDesk: () => void;
}

const fmtNum = (n?: number | string | null) =>
  Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const pickFruitThumb = (fruitName?: string) => {
  const n = String(fruitName || '').toLowerCase();
  if (n.includes('pomegranate')) return '/app-pomegranate.jpg';
  if (n.includes('orange') || n.includes('kinnow')) return '/app-oranges.jpg';
  return '/app-apples.jpg';
};

const isPORejected = (op: any) =>
  Boolean(op) &&
  (op.status === 'REJECTED' ||
    op.status === 'CANCELLED' ||
    Boolean(op.rejectionReason && String(op.rejectionReason).trim() !== ''));

export const MobileVendorsWorkspace: React.FC<MobileVendorsWorkspaceProps> = ({
  onNotify,
  onOpenFullDesk,
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [loading, setLoading] = useState(true);
  const [vendors, setVendors] = useState<any[]>([]);
  const [operations, setOperations] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'all' | 'allotment' | 'transit' | 'directory'>('all');
  const [search, setSearch] = useState('');

  // Modal & Sheet states
  const [actionSheetOp, setActionSheetOp] = useState<any | null>(null);
  const [selectedPO, setSelectedPO] = useState<PurchaseOrder | null>(null);
  const [duePaymentPO, setDuePaymentPO] = useState<PurchaseOrder | null>(null);
  const [financialPO, setFinancialPO] = useState<PurchaseOrder | null>(null);
  const [proofViewerOrder, setProofViewerOrder] = useState<any | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const [vData, opData] = await Promise.allSettled([
        api.getAllVendors(),
        api.getVendorOperationsForAdmin(),
      ]);
      if (vData.status === 'fulfilled') setVendors(Array.isArray(vData.value) ? vData.value : []);
      if (opData.status === 'fulfilled') setOperations(Array.isArray(opData.value) ? opData.value : []);
    } catch (err: any) {
      if (!silent) onNotify(err.message || 'Failed to load vendor operations');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const syncHandler = () => loadData(true);
    window.addEventListener('safal_live_sync', syncHandler);
    return () => window.removeEventListener('safal_live_sync', syncHandler);
  }, [loadData]);

  const activeConsignments = useMemo(
    () => operations.filter((op) => !isPORejected(op) && op.status !== 'CANCELLED'),
    [operations]
  );

  const hasTransitVehicle = (op: any) => {
    const v = String(op.dispatchVehicleNumber || op.truckNo || '').trim();
    return v !== '' && v !== '-';
  };

  const pendingAllotmentPOs = useMemo(
    () =>
      activeConsignments.filter(
        (op) => !hasTransitVehicle(op) && op.status !== 'CLOSED' && op.status !== 'DRAFT'
      ),
    [activeConsignments]
  );

  const transitConsignments = useMemo(
    () =>
      activeConsignments.filter(
        (op) =>
          op.dispatchStatus === 'IN_TRANSIT' ||
          op.dispatchStatus === 'LOADED_AND_DISPATCHED' ||
          hasTransitVehicle(op)
      ),
    [activeConsignments]
  );

  const kpis = useMemo(() => {
    const totalVal = activeConsignments.reduce((s, op) => s + Number(op.grandTotal || op.totalAmount || 0), 0);
    const totalAdv = activeConsignments.reduce((s, op) => {
      const hasSlip = Boolean(
        op.paymentProofUrl || op.advancePaymentReceiptUrl || op.settlementDetails?.advanceProofUrl
      );
      if (!hasSlip && !op.advanceAmount && !op.advancePaymentAmount) return s;
      return s + Number(op.advancePaymentAmount || op.advanceAmount || 0);
    }, 0);
    return {
      count: activeConsignments.length,
      transit: transitConsignments.length,
      awaiting: pendingAllotmentPOs.length,
      totalVal,
      totalAdv,
    };
  }, [activeConsignments, transitConsignments.length, pendingAllotmentPOs.length]);

  const displayedOps = useMemo(() => {
    const base =
      activeTab === 'allotment'
        ? pendingAllotmentPOs
        : activeTab === 'transit'
        ? transitConsignments
        : activeConsignments;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter((op) => {
      const po = String(op.poNumber || '').toLowerCase();
      const vn = String(op.supplierName || op.vendorProfile?.businessName || op.vendorName || '').toLowerCase();
      const vc = String(op.vendorProfile?.vendorId || op.vendorCode || '').toLowerCase();
      const fr = String(op.items?.[0]?.fruitName || '').toLowerCase();
      const tr = String(op.dispatchVehicleNumber || op.truckNo || '').toLowerCase();
      return po.includes(q) || vn.includes(q) || vc.includes(q) || fr.includes(q) || tr.includes(q);
    });
  }, [activeTab, activeConsignments, pendingAllotmentPOs, transitConsignments, search]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter(
      (v) =>
        String(v.vendorId || '').toLowerCase().includes(q) ||
        String(v.businessName || '').toLowerCase().includes(q) ||
        String(v.contactPerson || '').toLowerCase().includes(q) ||
        String(v.phone || '').includes(q) ||
        String(v.primaryLocation || '').toLowerCase().includes(q)
    );
  }, [vendors, search]);

  const openInspectPO = async (op: any) => {
    try {
      setBusyId(op.id);
      const full = await api.getPurchaseOrderById(op.id || op.poNumber);
      setSelectedPO(full);
    } catch {
      setSelectedPO(op);
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkReachedHub = async (op: any) => {
    try {
      setBusyId(op.id);
      await api.markVendorPOReachedHub(op.id);
      onNotify(`${op.poNumber} marked Reached Hub`);
      setActionSheetOp(null);
      await loadData(true);
    } catch (err: any) {
      onNotify(err.message || 'Failed to mark Reached Hub');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveVehicle = async (op: any) => {
    try {
      setBusyId(op.id);
      await api.removeVendorPOVehicle(op.id);
      onNotify(`Vehicle removed from ${op.poNumber}`);
      setActionSheetOp(null);
      await loadData(true);
    } catch (err: any) {
      onNotify(err.message || 'Failed to remove vehicle');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePO = async (op: any) => {
    if (!window.confirm(`Delete ${op.poNumber}?`)) return;
    try {
      setBusyId(op.id);
      await api.deletePurchaseOrder(op.id);
      onNotify(`${op.poNumber} deleted`);
      setActionSheetOp(null);
      await loadData(true);
    } catch (err: any) {
      onNotify(err.message || 'Failed to delete consignment');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3.5 pb-6">
      {/* 1. White Business Glass Vendor Summary Card */}
      <section className="safal-glass-hero rounded-[24px] p-4 text-[#12472D] space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
              SAFAL · Vendor Supply &amp; KYC
            </span>
            <h1 className="font-editorial text-[22px] font-bold leading-tight text-[#12472D]">
              Vendor Consignments
            </h1>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => loadData()}
              className="w-8 h-8 rounded-xl bg-white/80 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center cursor-pointer shadow-2xs"
              title="Refresh"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onOpenFullDesk}
              className="px-2.5 py-1.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-['Manrope'] font-extrabold text-[11px] flex items-center gap-1 shadow-xs cursor-pointer transition"
            >
              <SlidersHorizontal size={12} />
              <span>Rates / Allot</span>
            </button>
          </div>
        </div>

        <div>
          <div className="text-[10px] text-[#6B8275] font-semibold">
            Total Procurement ({kpis.count} Consignments)
          </div>
          <div className="font-['Manrope'] text-[24px] font-extrabold tabular-nums tracking-tight leading-tight text-[#064D2B]">
            ₹{fmtNum(kpis.totalVal)}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="safal-glass-subtile rounded-xl px-2.5 py-2">
            <div className="text-[9.5px] font-semibold text-[#6B8275]">In Transit</div>
            <div className="font-['Manrope'] text-sm font-extrabold tabular-nums text-[#12472D]">{kpis.transit} Trucks</div>
          </div>
          <div className="safal-glass-subtile rounded-xl px-2.5 py-2">
            <div className="text-[9.5px] font-semibold text-[#6B8275]">Awaiting Fleet</div>
            <div className="font-['Manrope'] text-sm font-extrabold tabular-nums text-amber-700">{kpis.awaiting}</div>
          </div>
          <div className="safal-glass-subtile rounded-xl px-2.5 py-2">
            <div className="text-[9.5px] font-semibold text-[#6B8275]">Adv Cleared</div>
            <div className="font-['Manrope'] text-xs font-extrabold tabular-nums text-[#087A3E]">₹{fmtNum(kpis.totalAdv)}</div>
          </div>
        </div>
      </section>

      {/* 2. Action Banner for Pending Fleet Allotment */}
      {kpis.awaiting > 0 && (
        <button
          type="button"
          onClick={onOpenFullDesk}
          className="w-full text-left rounded-2xl safal-glass-card px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer border-l-4 border-l-amber-500"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <Truck size={15} />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-amber-950 truncate">
                {kpis.awaiting} PO(s) Awaiting Fleet &amp; Approval
              </div>
              <div className="text-[10px] text-amber-800 truncate">
                Tap to assign cold-chain vehicles &amp; rates
              </div>
            </div>
          </div>
          <span className="text-[10.5px] font-extrabold text-amber-900 shrink-0">Allot →</span>
        </button>
      )}

      {/* 3. Wrapping Segmented Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
            activeTab === 'all' ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-white text-[#325140] border-[#DCE8DF]'
          }`}
        >
          All ({activeConsignments.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('transit')}
          className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
            activeTab === 'transit' ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-white text-[#325140] border-[#DCE8DF]'
          }`}
        >
          Transit ({transitConsignments.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('allotment')}
          className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
            activeTab === 'allotment' ? 'bg-amber-600 text-white border-amber-600' : 'bg-amber-50 text-amber-900 border-amber-200'
          }`}
        >
          Awaiting ({pendingAllotmentPOs.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`px-3 py-1.5 rounded-full text-[11px] font-['Manrope'] font-bold border cursor-pointer transition ${
            activeTab === 'directory' ? 'bg-[#064D2B] text-white border-[#064D2B]' : 'bg-white text-[#325140] border-[#DCE8DF]'
          }`}
        >
          Vendors ({vendors.length})
        </button>
      </div>

      {/* 4. Frosted Search Input */}
      <div className="h-10 px-3.5 rounded-2xl safal-glass-card flex items-center gap-2">
        <Search size={15} className="text-[#6B8275]" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={activeTab === 'directory' ? 'Search vendor name, VND code, phone...' : 'Search PO#, vendor, fruit, truck...'}
          className="flex-1 bg-transparent border-0 outline-none text-xs font-medium text-[#173126]"
        />
      </div>

      {/* 5. Content Cards */}
      {loading ? (
        <div className="safal-glass-card rounded-2xl p-8 text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#087A3E] mx-auto mb-2" />
          <p className="text-xs font-semibold text-[#6B8275]">Loading vendor operations...</p>
        </div>
      ) : activeTab === 'directory' ? (
        <div className="space-y-2.5">
          {filteredVendors.length === 0 ? (
            <div className="safal-glass-card rounded-2xl p-6 text-center text-xs text-[#6B8275]">
              No vendors found.
            </div>
          ) : (
            filteredVendors.map((v) => (
              <div
                key={v.id}
                onClick={onOpenFullDesk}
                className="safal-glass-card rounded-[20px] p-3.5 space-y-2 cursor-pointer hover:border-[#087A3E] transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10.5px] font-mono font-extrabold text-[#064D2B] bg-[#EDF5EF] px-2 py-0.5 rounded-md">
                        {v.vendorId}
                      </span>
                      {v.isKycLocked && (
                        <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded-md border border-amber-200">
                          <Lock size={9} /> KYC Locked
                        </span>
                      )}
                    </div>
                    <h3 className="font-editorial text-[16px] font-bold text-[#12472D] mt-1">
                      {v.businessName}
                    </h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EDF5EF] text-[#087A3E]">
                    {v.status || 'ACTIVE'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#6B8275]">
                  <span className="inline-flex items-center gap-1">
                    <Building2 size={11} /> {v.contactPerson}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Phone size={11} /> {v.phone}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={11} /> {v.primaryLocation}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      ) : displayedOps.length === 0 ? (
        <div className="safal-glass-card rounded-2xl p-6 text-center space-y-2">
          <p className="text-xs font-semibold text-[#6B8275]">No consignments in this view.</p>
          <button
            type="button"
            onClick={() => { setActiveTab('all'); setSearch(''); }}
            className="px-4 py-2 rounded-xl bg-[#064D2B] text-white text-xs font-bold cursor-pointer"
          >
            Show All Consignments
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedOps.map((op) => {
            const total = Number(op.grandTotal || op.totalAmount || 0);
            const adv = Number(op.advancePaymentAmount || op.advanceAmount || 0);
            const netDue = Math.max(0, total - adv);
            const vCode = op.vendorProfile?.vendorId || op.vendorCode || 'VND';
            const vName = op.supplierName || op.vendorProfile?.businessName || op.vendorName || 'Wholesale Vendor';
            const firstItem = op.items?.[0];
            const firstFruit = firstItem?.fruitName || 'Fresh Produce';
            const totalBoxes = (op.items || []).reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
            const truck = op.dispatchVehicleNumber || op.truckNo;
            const hub = getDestinationHub(op);
            const loc = op.vendorProfile?.primaryLocation || op.originLocation || hub;

            return (
              <article
                key={op.id}
                className="safal-glass-card rounded-[22px] p-3.5 space-y-2.5 hover:border-[#087A3E] transition"
              >
                {/* Compact Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-mono font-extrabold text-[#064D2B] bg-[#EDF5EF] px-2 py-0.5 rounded-md">
                        {op.poNumber}
                      </span>
                      <span className="text-[10px] font-bold text-[#087A3E] bg-[#F4FAF6] px-1.5 py-0.5 rounded-md border border-[#DCE8DF]">
                        {vCode}
                      </span>
                      {loc && (
                        <span className="text-[10px] text-[#6B8275] truncate max-w-[110px]">
                          · {loc}
                        </span>
                      )}
                    </div>
                    <h3
                      onClick={() => openInspectPO(op)}
                      className="font-editorial text-[16.5px] font-bold text-[#12472D] truncate mt-1 cursor-pointer hover:text-[#087A3E]"
                    >
                      {vName}
                    </h3>
                  </div>
                  <StatusBadge status={op.dispatchStatus === 'DELIVERED_AT_HUB' ? 'APPROVED' : op.status} />
                </div>

                {/* Compact Produce + Truck Line */}
                <div
                  onClick={() => openInspectPO(op)}
                  className="flex items-center gap-2.5 bg-[#FAFDFB] border border-[#EDF5EF] rounded-2xl p-2 cursor-pointer"
                >
                  <img
                    src={pickFruitThumb(firstFruit)}
                    alt={firstFruit}
                    className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[#DCE8DF]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[#12472D] truncate">
                      {firstFruit} · {fmtNum(totalBoxes)} Units
                    </div>
                    <div className="flex items-center gap-2 text-[10.5px] text-[#6B8275] truncate mt-0.5">
                      <span>{op.poDate ? new Date(op.poDate).toLocaleDateString('en-IN') : ''}</span>
                      {truck && truck !== '-' && (
                        <span className="font-mono font-bold text-[#064D2B] truncate">· 🚛 {truck}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Compact 3-Column Money Strip */}
                <div
                  onClick={() => openInspectPO(op)}
                  className="grid grid-cols-3 gap-2 bg-[#F4FAF6] border border-[#DCE8DF] rounded-2xl p-2.5 text-[11px] tabular-nums cursor-pointer"
                >
                  <div>
                    <span className="block text-[9.5px] text-[#6B8275]">Value</span>
                    <strong className="text-[#12472D] font-['Manrope']">₹{fmtNum(total)}</strong>
                  </div>
                  <div>
                    <span className="block text-[9.5px] text-[#6B8275]">Advance</span>
                    <strong className="text-[#087A3E] font-['Manrope']">₹{fmtNum(adv)}</strong>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9.5px] text-[#6B8275]">Net Due</span>
                    <strong className={`font-['Manrope'] ${netDue > 0 ? 'text-rose-700' : 'text-[#087A3E]'}`}>
                      ₹{fmtNum(netDue)}
                    </strong>
                  </div>
                </div>

                {/* Clean 3-Button Footer (All Other Actions Tuck Into Sheet) */}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={busyId === op.id}
                    onClick={() => openInspectPO(op)}
                    className="flex-1 py-2 px-3 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Eye size={13} /> Inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => setDuePaymentPO(op)}
                    className="flex-1 py-2 px-3 rounded-xl bg-[#EDF5EF] hover:bg-[#dceee1] text-[#064D2B] border border-[#CBE0D1] text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CreditCard size={13} /> Adv / Settle
                  </button>
                  <button
                    type="button"
                    onClick={() => setActionSheetOp(op)}
                    className="w-10 py-2 rounded-xl bg-[#FAFDFB] hover:bg-[#EDF5EF] text-[#12472D] border border-[#DCE8DF] flex items-center justify-center cursor-pointer shrink-0"
                    title="More Consignment Actions"
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Compact Slide-Up Vendor Action Sheet */}
      {actionSheetOp && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1F14]/45 backdrop-blur-[1px] flex items-end justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActionSheetOp(null);
          }}
        >
          <div className="w-full max-w-[460px] bg-white rounded-t-[28px] px-5 pt-3 pb-7 shadow-2xl space-y-2.5">
            <div className="w-10 h-1 bg-[#DCE8DF] rounded-full mx-auto" />
            <div className="flex items-center justify-between pb-2 border-b border-[#EEF4F0]">
              <div>
                <span className="text-[10px] font-mono font-bold text-[#087A3E]">{actionSheetOp.poNumber}</span>
                <h3 className="font-editorial text-base font-bold text-[#12472D]">
                  {actionSheetOp.supplierName || actionSheetOp.vendorProfile?.businessName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActionSheetOp(null)}
                className="w-8 h-8 rounded-full bg-[#F4FAF6] text-[#6B8275] flex items-center justify-center border-0 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {actionSheetOp.dispatchStatus !== 'DELIVERED_AT_HUB' && (
              <button
                type="button"
                disabled={busyId === actionSheetOp.id}
                onClick={() => handleMarkReachedHub(actionSheetOp)}
                className="w-full py-2.5 px-3.5 rounded-xl bg-[#EDF5EF] text-[#064D2B] text-xs font-bold flex items-center justify-between cursor-pointer"
              >
                <span>Mark Reached Hub (Ready to Sell)</span>
                <CheckCircle2 size={15} />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const op = actionSheetOp;
                setActionSheetOp(null);
                setProofViewerOrder(op);
              }}
              className="w-full py-2.5 px-3.5 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] text-[#12472D] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>View Dispatch / Payment Proofs</span>
              <ImageIcon size={15} />
            </button>

            <button
              type="button"
              onClick={() => {
                const op = actionSheetOp;
                setActionSheetOp(null);
                setFinancialPO(op);
              }}
              className="w-full py-2.5 px-3.5 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] text-[#12472D] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>P&amp;L &amp; Financial Adjustments</span>
              <TrendingUp size={15} />
            </button>

            <button
              type="button"
              onClick={() => {
                const op = actionSheetOp;
                setActionSheetOp(null);
                api.downloadPurchaseOrderPDF(op.id, op.poNumber);
              }}
              className="w-full py-2.5 px-3.5 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] text-[#12472D] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>Download Consignment PDF</span>
              <FileText size={15} />
            </button>

            <button
              type="button"
              onClick={() => {
                setActionSheetOp(null);
                onOpenFullDesk();
              }}
              className="w-full py-2.5 px-3.5 rounded-xl bg-[#FAFDFB] border border-[#DCE8DF] text-[#12472D] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span>Allot Vehicle / Weighbridge / Rates (Full Desk)</span>
              <SlidersHorizontal size={15} />
            </button>

            {isAdmin && hasTransitVehicle(actionSheetOp) && (
              <button
                type="button"
                disabled={busyId === actionSheetOp.id}
                onClick={() => handleRemoveVehicle(actionSheetOp)}
                className="w-full py-2.5 px-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center justify-between cursor-pointer"
              >
                <span>Remove Assigned Vehicle</span>
                <Truck size={15} />
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                disabled={busyId === actionSheetOp.id}
                onClick={() => handleDeletePO(actionSheetOp)}
                className="w-full py-2.5 px-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-between cursor-pointer"
              >
                <span>Delete Consignment PO</span>
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Real SAFAL Modals */}
      {selectedPO && (
        <PODetailModal
          order={selectedPO}
          onClose={() => setSelectedPO(null)}
          onRefresh={() => loadData(true)}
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
            loadData(true);
            onNotify(msg || 'Consignment updated');
          }}
        />
      )}

      {financialPO && (
        <POFinancialsModal
          order={financialPO}
          onClose={() => setFinancialPO(null)}
          onSuccess={(msg) => {
            setFinancialPO(null);
            loadData(true);
            onNotify(msg || 'Financials updated');
          }}
        />
      )}

      {proofViewerOrder && (
        <ProofViewerModal
          proofUrl={proofViewerOrder.paymentProofUrl || proofViewerOrder.transportBillUrl || null}
          proofs={proofViewerOrder.paymentProofs}
          orderNumber={proofViewerOrder.poNumber}
          supplierName={proofViewerOrder.supplierName || proofViewerOrder.vendorProfile?.businessName}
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
              if (remaining.length === 0) setProofViewerOrder(null);
              else setProofViewerOrder(res.purchaseOrder);
              onNotify(res.message || 'Proof deleted');
              loadData(true);
            } catch (err: any) {
              onNotify(err.message || 'Failed to delete proof');
            }
          }}
        />
      )}
    </div>
  );
};
