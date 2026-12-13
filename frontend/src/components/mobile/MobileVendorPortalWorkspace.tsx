import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Building2,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Lock,
  MapPin,
  Package,
  Phone,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { PurchaseOrder } from '../../types';
import { PODetailModal } from '../PODetailModal';
import { StatusBadge } from '../StatusBadge';
import { getDestinationHub, isPORejected } from '../../utils/hubHelpers';
import { resolvePhotoUrl } from '../../utils/imageUtils';
import {
  DEFAULT_FRUIT_PROCUREMENT_RATES,
  FruitProcurementRates,
  normalizeOrangeRates,
} from '../../utils/pricingHelper';

interface MobileVendorPortalWorkspaceProps {
  initialPage: string;
  onNotify: (msg: string) => void;
  onOpenCreatePO: () => void;
  onOpenFullPortal: () => void;
  onOpenLoadDispatch?: (po: PurchaseOrder) => void;
}

type VendorTab = 'analytics' | 'consignments' | 'dispatch' | 'qc' | 'kyc';

const fmtNum = (n?: number | string | null) =>
  Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

const mapPageToTab = (page: string): VendorTab => {
  if (page === 'Vendor Analytics') return 'analytics';
  if (page === 'Ready for Dispatch') return 'dispatch';
  if (page === 'Weighbridge & QC Slips') return 'qc';
  if (page === 'Profile') return 'kyc';
  return 'consignments';
};

export const MobileVendorPortalWorkspace: React.FC<MobileVendorPortalWorkspaceProps> = ({
  initialPage,
  onNotify,
  onOpenCreatePO,
  onOpenFullPortal,
  onOpenLoadDispatch,
}) => {
  const { user } = useAuth();
  const [tab, setTab] = useState<VendorTab>(() => mapPageToTab(initialPage));
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<any>(null);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [rates, setRates] = useState<FruitProcurementRates>(DEFAULT_FRUIT_PROCUREMENT_RATES);
  const [search, setSearch] = useState('');

  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    setTab(mapPageToTab(initialPage));
  }, [initialPage]);

  const loadVendorData = useCallback(async () => {
    try {
      setLoading(true);
      const [profRes, poRes, setRes] = await Promise.allSettled([
        api.getVendorProfile().catch(() => null),
        api.getVendorPOs().catch(() => []),
        api.getSettings().catch(() => null),
      ]);
      if (profRes.status === 'fulfilled' && profRes.value) {
        setProfile(profRes.value?.vendor || profRes.value);
      }
      if (poRes.status === 'fulfilled' && Array.isArray(poRes.value)) {
        setOrders(poRes.value);
      }
      if (setRes.status === 'fulfilled' && setRes.value?.fruitProcurementRates) {
        const r = setRes.value.fruitProcurementRates;
        setRates((prev) => ({
          ...prev,
          apples: {
            layer4L: Number(r.apples?.layer4L) || prev.apples.layer4L,
            layer5L: Number(r.apples?.layer5L) || prev.apples.layer5L,
            roll: Number(r.apples?.roll) || prev.apples.roll,
          },
          pomegranate: Number(r.pomegranate) || prev.pomegranate,
          watermelon: Number(r.watermelon) || prev.watermelon,
          muskmelon: Number(r.muskmelon) || prev.muskmelon,
          banana: Number(r.banana) || prev.banana,
          orange: normalizeOrangeRates(r.orange, prev.orange),
          plum: Number(r.plum) || prev.plum,
        }));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVendorData();
    const sync = () => loadVendorData();
    window.addEventListener('safal_live_sync', sync);
    return () => window.removeEventListener('safal_live_sync', sync);
  }, [loadVendorData]);

  const activeOrders = useMemo(
    () => orders.filter((o) => !isPORejected(o) && o.status !== 'CANCELLED' && o.status !== 'DRAFT'),
    [orders]
  );

  const metrics = useMemo(() => {
    let grossVal = 0;
    let advCredited = 0;
    let inTransit = 0;
    let pendingAdv = 0;
    let reachedHub = 0;
    let settledCleared = 0;
    let balancePayable = 0;
    for (const po of activeOrders) {
      const settle: any = (po as any).settlementDetails;
      const tot = Number(po.grandTotal || (po as any).totalAmount || 0);
      const adv = Number(settle?.advanceAmount ?? po.advanceAmount ?? 0);
      const isPaid = Boolean(settle?.advanceDisbursed || settle?.advanceProofUrl || po.paymentProofUrl);
      const hasSafalSettlement = Boolean(settle?.hasSettlementEntry || settle?.settlementCompleted);
      const finalBal = Number(settle?.finalBalanceDue ?? 0);
      const isClosedOrCancelled = po.status === 'CLOSED' || po.status === 'CANCELLED';
      grossVal += tot;
      if (isPaid) advCredited += adv;
      else if (!isClosedOrCancelled) pendingAdv += adv;
      if (['DISPATCHED', 'IN_TRANSIT', 'APPROVED', 'OPEN'].includes(po.status)) inTransit += 1;
      if ((po as any).dispatchStatus === 'DELIVERED_AT_HUB') reachedHub += 1;
      if ((hasSafalSettlement && finalBal <= 0) || isClosedOrCancelled) settledCleared += 1;
      else if (hasSafalSettlement) balancePayable += finalBal;
      else balancePayable += Math.max(0, tot - (isPaid ? adv : 0));
    }
    return {
      grossVal,
      advCredited,
      pendingAdv,
      inTransit,
      reachedHub,
      settledCleared,
      balancePayable,
      count: activeOrders.length,
    };
  }, [activeOrders]);

  const supplyTrendData = useMemo(() => {
    return [...activeOrders]
      .slice(0, 8)
      .reverse()
      .map((po: any) => {
        const settle = po.settlementDetails;
        const tot = Number(po.grandTotal || po.totalAmount || 0);
        const adv = Number(settle?.advanceAmount ?? po.advanceAmount ?? 0);
        const isPaid = Boolean(settle?.advanceDisbursed || settle?.advanceProofUrl || po.paymentProofUrl);
        return {
          name: (po.poNumber || 'PO').split('/').slice(-1)[0] || po.poNumber,
          value: Math.round(tot / 1000),
          advance: isPaid ? Math.round(adv / 1000) : 0,
        };
      });
  }, [activeOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.toLowerCase();
    const base =
      tab === 'dispatch'
        ? activeOrders.filter((o: any) => Boolean(o.dispatchVehicleNumber || o.dispatchDetails?.vehicleNumber || o.status === 'APPROVED'))
        : activeOrders;
    if (!q) return base;
    return base.filter((o: any) => {
      const hub = getDestinationHub(o);
      const fruit = o.items?.[0]?.fruitName || '';
      const truck = o.dispatchVehicleNumber || o.dispatchDetails?.vehicleNumber || '';
      return (
        o.poNumber?.toLowerCase().includes(q) ||
        fruit.toLowerCase().includes(q) ||
        hub.toLowerCase().includes(q) ||
        truck.toLowerCase().includes(q)
      );
    });
  }, [activeOrders, tab, search]);

  const businessName = profile?.businessName || user?.name || 'SAFAL Supply Partner';
  const vendorCode = profile?.vendorId || 'PARTNER';

  return (
    <div className="space-y-3.5 pb-6">
      {/* 1. Executive White Glass Partner Welcome Hero */}
      <section className="safal-glass-hero rounded-[26px] p-4 space-y-3.5 text-[#12472D]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EDF5EF] border border-[#CFE2D5] text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#064D2B]">
                <BadgeCheck size={11} className="text-[#087A3E]" />
                {vendorCode} · Partner
              </span>
              {profile?.isKycLocked && (
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-emerald-50 text-[#087A3E] text-[9.5px] font-bold border border-emerald-200">
                  <ShieldCheck size={10} /> KYC Verified
                </span>
              )}
            </div>
            <h1 className="font-editorial text-[21px] font-bold leading-snug text-[#12472D] truncate mt-1">
              {businessName}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadVendorData}
              className="w-9 h-9 rounded-[13px] bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center shadow-2xs cursor-pointer active:scale-95 transition"
              title="Refresh Partner Data"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onOpenFullPortal}
              className="w-9 h-9 rounded-[13px] bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center shadow-2xs cursor-pointer active:scale-95 transition"
              title="Open Classic Upload & Action Forms"
            >
              <SlidersHorizontal size={14} />
            </button>
          </div>
        </div>

        {/* Partner Portfolio Highlight */}
        <div className="flex items-end justify-between gap-2 pt-0.5">
          <div>
            <div className="text-[10.5px] font-semibold text-[#6B8275]">
              Active Supply Portfolio ({metrics.count} POs)
            </div>
            <div className="font-['Manrope'] text-[27px] font-extrabold tracking-tight text-[#064D2B] tabular-nums leading-tight">
              ₹{fmtNum(metrics.grossVal)}
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenCreatePO}
            className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#064D2B] to-[#087A3E] text-white text-xs font-['Manrope'] font-extrabold flex items-center gap-1.5 shadow-md cursor-pointer active:scale-95 transition shrink-0"
          >
            <Plus size={15} strokeWidth={2.8} />
            <span>New Supply PO</span>
          </button>
        </div>

        {/* 3 Frosted Partner Metric Tiles */}
        <div className="grid grid-cols-3 gap-2">
          <div className="safal-glass-subtile rounded-2xl px-2.5 py-2">
            <div className="text-[9px] font-bold uppercase text-[#6B8275]">Adv Credited</div>
            <div className="font-['Manrope'] text-xs font-extrabold text-[#087A3E] tabular-nums truncate mt-0.5">
              ₹{fmtNum(metrics.advCredited)}
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-2.5 py-2">
            <div className="text-[9px] font-bold uppercase text-[#6B8275]">Active Fleet</div>
            <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D] tabular-nums mt-0.5">
              {metrics.inTransit} Loads
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-2.5 py-2">
            <div className="text-[9px] font-bold uppercase text-[#6B8275]">Pending Adv</div>
            <div className="font-['Manrope'] text-xs font-extrabold text-amber-700 tabular-nums truncate mt-0.5">
              ₹{fmtNum(metrics.pendingAdv)}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Sleek Segmented Partner Tabs */}
      <div className="safal-glass-card rounded-2xl p-1.5 grid grid-cols-5 gap-1">
        {[
          { id: 'analytics' as const, label: 'Analytics', icon: BarChart3 },
          { id: 'consignments' as const, label: 'Orders', icon: Package },
          { id: 'dispatch' as const, label: 'Dispatch', icon: Truck },
          { id: 'qc' as const, label: 'QC & Rates', icon: Scale },
          { id: 'kyc' as const, label: 'KYC', icon: ShieldCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`py-2 px-1 rounded-xl text-[10px] font-['Manrope'] font-bold flex flex-col items-center justify-center gap-1 cursor-pointer transition active:scale-95 ${
                active ? 'bg-[#064D2B] text-white shadow-xs' : 'bg-transparent text-[#4D6B58] hover:bg-white/60'
              }`}
            >
              <Icon size={13} />
              <span className="truncate max-w-full">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* 3. Tab Content */}
      {tab === 'analytics' && (
        <div className="space-y-3.5">
          {/* Partner Settlement Telemetry Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="safal-glass-card rounded-[22px] p-3.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#6B8275]">
                  Reached Hub
                </span>
                <CheckCircle2 size={14} className="text-[#087A3E]" />
              </div>
              <div className="font-['Manrope'] text-[22px] font-extrabold text-[#12472D] tabular-nums leading-none">
                {metrics.reachedHub}
                <span className="text-[11px] font-bold text-[#6B8275] ml-1">/ {metrics.count}</span>
              </div>
              <div className="text-[10.5px] font-semibold text-[#087A3E]">Ready for hub sell</div>
            </div>

            <div className="safal-glass-card rounded-[22px] p-3.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#6B8275]">
                  Settlement Est.
                </span>
                <TrendingUp size={14} className="text-[#064D2B]" />
              </div>
              <div className="font-['Manrope'] text-[20px] font-extrabold text-[#064D2B] tabular-nums leading-none truncate">
                ₹{fmtNum(metrics.balancePayable)}
              </div>
              <div className="text-[10.5px] font-semibold text-[#5A7566]">
                {metrics.settledCleared} cleared · net due
              </div>
            </div>
          </div>

          {/* Partner Supply Value vs Advance Chart */}
          <section className="safal-glass-card rounded-[24px] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E] block">
                  PARTNER SUPPLY TELEMETRY
                </span>
                <h2 className="font-editorial text-[18px] font-bold text-[#12472D] leading-tight">
                  Consignment Value vs Advance (₹K)
                </h2>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#EDF5EF] border border-[#CFE2D5] text-[10px] font-['Manrope'] font-extrabold text-[#064D2B]">
                Live POs
              </span>
            </div>

            {supplyTrendData.length > 0 ? (
              <div className="h-[168px] w-full pt-1">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={supplyTrendData} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id="vendorGrossGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#087A3E" stopOpacity={0.34} />
                        <stop offset="95%" stopColor="#087A3E" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="vendorAdvGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: '#5A7566', fontWeight: 700 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 9.5, fill: '#8CA194', fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(255,255,255,0.96)',
                        borderRadius: '14px',
                        border: '1px solid #CFE2D5',
                        fontSize: '11px',
                        fontWeight: 700,
                      }}
                      formatter={(val: any, key: any) => [
                        `₹${Number(val || 0).toLocaleString('en-IN')}K`,
                        key === 'value' ? 'Total Value' : 'Advance Credited',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      stroke="#064D2B"
                      strokeWidth={2.4}
                      fillOpacity={1}
                      fill="url(#vendorGrossGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="advance"
                      stroke="#0284C7"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#vendorAdvGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-8 text-center text-xs font-semibold text-[#6B8275]">
                Supply analytics will appear once your first PO is recorded.
              </div>
            )}
          </section>

          {/* Active Consignments Overview — Executive Partner Desk */}
          <section className="safal-glass-card rounded-[26px] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E3EFE6]">
              <div className="min-w-0">
                <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E] block">
                  RECENT SUPPLY ACTIVITY
                </span>
                <h2 className="font-editorial text-[19px] font-bold text-[#12472D] leading-tight">
                  Active Consignments Overview
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setTab('consignments')}
                className="px-3 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[10.5px] font-['Manrope'] font-extrabold inline-flex items-center gap-1 shadow-xs shrink-0 whitespace-nowrap cursor-pointer active:scale-95 transition"
              >
                <span>Full Desk</span>
                <ArrowRight size={12} />
              </button>
            </div>

            {loading ? (
              <div className="py-8 text-center text-xs font-semibold text-[#6B8275]">
                Loading partner overview...
              </div>
            ) : activeOrders.length === 0 ? (
              <div className="py-8 text-center text-xs font-semibold text-[#6B8275]">
                No active consignments currently in progress.
              </div>
            ) : (
              <div className="space-y-2.5">
                {activeOrders.slice(0, 5).map((po: any) => {
                  const settle = po.settlementDetails;
                  const total = Number(po.grandTotal || po.totalAmount || 0);
                  const advAmount = Number(settle?.advanceAmount ?? po.advanceAmount ?? 0);
                  const isAdvDisbursed = Boolean(
                    settle?.advanceDisbursed || settle?.advanceProofUrl || po.paymentProofUrl
                  );
                  const hasSafalSettlement = Boolean(
                    settle?.hasSettlementEntry || settle?.settlementCompleted
                  );
                  const finalBalanceDue = Number(settle?.finalBalanceDue ?? 0);
                  const isWriteOffPO =
                    Number(po.closureLossAmount || 0) > 0 && po.status === 'CLOSED';
                  const hub = getDestinationHub(po);
                  const fruitLabel = po.fruitName || po.items?.[0]?.fruitName || 'Kashmir Apples';
                  const dd = po.dispatchDetails || {};
                  const vehicle = po.dispatchVehicleNumber || dd.vehicleNumber;
                  const dispatchStatus = po.dispatchStatus;

                  const stageChip =
                    dispatchStatus === 'DELIVERED_AT_HUB'
                      ? {
                          text: 'Reached Hub · Ready for Sell',
                          cls: 'bg-emerald-50 text-[#064D2B] border-emerald-200',
                          icon: CheckCircle2,
                        }
                      : dispatchStatus === 'LOADED_AND_DISPATCHED' || dispatchStatus === 'IN_TRANSIT'
                      ? {
                          text: 'In Cold Reefer Transit',
                          cls: 'bg-sky-50 text-sky-900 border-sky-200',
                          icon: Truck,
                        }
                      : vehicle && vehicle !== '-'
                      ? {
                          text: 'Vehicle Allotted · Load Dispatch',
                          cls: 'bg-[#EDF5EF] text-[#087A3E] border-[#CFE2D5]',
                          icon: Truck,
                        }
                      : {
                          text: 'Awaiting Vehicle Allotment',
                          cls: 'bg-amber-50 text-amber-900 border-amber-200',
                          icon: Clock,
                        };
                  const StageIcon = stageChip.icon;

                  return (
                    <article
                      key={po.id}
                      onClick={() => setSelectedOrder(po)}
                      className="rounded-2xl bg-white/95 border border-[#DCEADF] p-3.5 space-y-2.5 shadow-[0_6px_18px_rgba(6,77,43,0.04)] hover:border-[#087A3E] transition cursor-pointer active:scale-[0.99]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[11px] font-extrabold text-[#064D2B] bg-[#EDF5EF] px-2 py-0.5 rounded-lg">
                              {po.poNumber}
                            </span>
                            {vehicle && vehicle !== '-' && (
                              <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 font-mono text-[10px] font-bold text-slate-700 inline-flex items-center gap-1">
                                <Truck size={10} className="text-[#064D2B]" />
                                <span className="truncate max-w-[125px]">{vehicle}</span>
                              </span>
                            )}
                          </div>
                          <h3 className="font-editorial text-[16px] font-bold text-[#12472D] leading-snug mt-1">
                            {fruitLabel}
                          </h3>
                          <div className="flex items-center gap-1 text-[11px] text-[#5A7566] mt-0.5 flex-wrap">
                            <MapPin size={11} className="text-[#087A3E] shrink-0" />
                            <span>{po.orderPersonPlace || 'Origin Farm'}</span>
                            <span className="text-[#8CA194]">→</span>
                            <strong className="font-['Manrope'] font-bold text-[#1E40AF]">
                              {hub}
                            </strong>
                          </div>
                        </div>
                        <ChevronRight size={16} className="text-[#6B8275] shrink-0 mt-1" />
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <div className="rounded-xl bg-[#F7FAF8] border border-[#E4EFE7] px-2.5 py-2">
                          <div className="text-[9px] font-['Manrope'] font-bold uppercase text-[#6B8275]">
                            Total Value
                          </div>
                          <div className="font-['Manrope'] text-[12px] font-extrabold text-[#12472D] tabular-nums truncate mt-0.5">
                            ₹{fmtNum(total)}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#F7FAF8] border border-[#E4EFE7] px-2.5 py-2">
                          <div className="text-[9px] font-['Manrope'] font-bold uppercase text-[#6B8275]">
                            Advance
                          </div>
                          <div
                            className={`font-['Manrope'] text-[11.5px] font-extrabold tabular-nums truncate mt-0.5 ${
                              isAdvDisbursed ? 'text-[#087A3E]' : 'text-[#6B8275]'
                            }`}
                          >
                            {isAdvDisbursed ? `₹${fmtNum(advAmount)}` : 'Pending'}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#F7FAF8] border border-[#E4EFE7] px-2.5 py-2">
                          <div className="text-[9px] font-['Manrope'] font-bold uppercase text-[#6B8275]">
                            Balance Due
                          </div>
                          <div
                            className={`font-['Manrope'] text-[11.5px] font-extrabold tabular-nums truncate mt-0.5 ${
                              (po.status === 'CLOSED' && !isWriteOffPO) || (hasSafalSettlement && finalBalanceDue <= 0 && !isWriteOffPO)
                                ? 'text-[#087A3E]'
                                : 'text-amber-700'
                            }`}
                          >
                            {isWriteOffPO
                              ? 'Closed'
                              : po.status === 'CLOSED' || (hasSafalSettlement && finalBalanceDue <= 0)
                              ? 'Cleared ✓'
                              : hasSafalSettlement
                              ? `₹${fmtNum(finalBalanceDue)}`
                              : 'Awaiting'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                        <span
                          className={`px-2.5 py-1 rounded-full border text-[10.5px] font-['Manrope'] font-bold inline-flex items-center gap-1 ${stageChip.cls}`}
                        >
                          <StageIcon size={11} />
                          <span>{stageChip.text}</span>
                        </span>
                        {onOpenLoadDispatch &&
                        vehicle &&
                        vehicle !== '-' &&
                        dispatchStatus !== 'DELIVERED_AT_HUB' &&
                        po.status !== 'CLOSED' &&
                        po.status !== 'CANCELLED' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenLoadDispatch(po);
                            }}
                            className="px-2.5 py-1 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[10.5px] font-['Manrope'] font-extrabold inline-flex items-center gap-1 shadow-2xs cursor-pointer active:scale-95 transition"
                          >
                            <Truck size={11} />
                            <span>Load &amp; Enter Boxes</span>
                          </button>
                        ) : (
                          <span className="text-[10.5px] font-['Manrope'] font-bold text-[#087A3E]">
                            Open Dossier →
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {(tab === 'consignments' || tab === 'dispatch') && (
        <div className="space-y-3">
          {/* Frosted Search Input */}
          <div className="h-10 px-3.5 rounded-2xl safal-glass-card flex items-center gap-2">
            <Search size={15} className="text-[#6B8275]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO#, fruit, hub or truck..."
              className="flex-1 bg-transparent border-0 outline-none text-xs font-medium text-[#12472D]"
            />
          </div>

          {loading ? (
            <div className="safal-glass-card rounded-2xl p-8 text-center">
              <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-[#087A3E] mx-auto mb-2" />
              <p className="text-xs font-semibold text-[#6B8275]">Syncing partner consignments...</p>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="safal-glass-card rounded-2xl p-7 text-center space-y-2.5">
              <p className="text-xs font-semibold text-[#6B8275]">No matching consignments found.</p>
              <button
                type="button"
                onClick={onOpenCreatePO}
                className="px-4 py-2 rounded-xl bg-[#064D2B] text-white text-xs font-bold cursor-pointer"
              >
                + Create Supply PO
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((po: any) => {
                const settle = po.settlementDetails;
                const adv = Number(settle?.advanceAmount ?? po.advanceAmount ?? 0);
                const isPaid = Boolean(settle?.advanceDisbursed || settle?.advanceProofUrl || po.paymentProofUrl);
                const receiptUrl = settle?.advanceProofUrl || po.paymentProofUrl;
                const hub = getDestinationHub(po);
                const firstItem = po.items?.[0];
                const fruitName = firstItem?.fruitName || 'Fresh Fruits';
                const totalBoxes = (po.items || []).reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
                const dd = po.dispatchDetails || {};
                const vehicle = po.dispatchVehicleNumber || dd.vehicleNumber;
                const driver = po.transporterName || dd.transporterName || 'SAFAL Cold-Chain';
                const phone = po.driverPhone || dd.driverPhone;
                const photoProof = dd.photoUrl || po.dispatchPhotoUrl;
                const biltyProof = dd.biltyUrl || po.dispatchBiltyUrl;

                return (
                  <article
                    key={po.id}
                    className="safal-glass-card rounded-[24px] p-4 space-y-3 hover:border-[#087A3E] transition"
                  >
                    {/* Header: PO# + Date + Status */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[11px] font-extrabold text-[#064D2B] bg-[#EDF5EF] px-2 py-0.5 rounded-lg">
                            {po.poNumber}
                          </span>
                          {po.poDate && (
                            <span className="text-[10.5px] font-medium text-[#6B8275] inline-flex items-center gap-1">
                              <Clock size={10} />
                              {new Date(po.poDate).toLocaleDateString('en-IN')}
                            </span>
                          )}
                        </div>
                        <h3 className="font-editorial text-[17px] font-bold text-[#12472D] leading-snug mt-1.5">
                          {fruitName}
                        </h3>
                        <div className="flex items-center gap-1 text-[11px] text-[#5A7566] mt-0.5">
                          <MapPin size={11} className="text-[#087A3E] shrink-0" />
                          <span className="truncate">{hub}</span>
                          <span>·</span>
                          <strong className="text-[#064D2B] font-['Manrope']">{fmtNum(totalBoxes)} Boxes</strong>
                        </div>
                      </div>
                      <StatusBadge status={po.status} />
                    </div>

                    {/* Apple Box Grades Breakdown if present */}
                    {(po.items || []).length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {po.items.map((it: any, idx: number) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-lg bg-[#F4FAF6] border border-[#DCE8DF] text-[10px] font-['Manrope'] font-bold text-[#12472D]"
                          >
                            {it.varietyGrade || it.fruitName}: {fmtNum(it.quantity)}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Vehicle & Dispatch Proofs Strip */}
                    <div className="safal-glass-subtile rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-mono font-extrabold text-[#12472D]">
                          <Truck size={13} className="text-[#087A3E] shrink-0" />
                          <span className="truncate">{vehicle || 'Awaiting Allotment'}</span>
                        </div>
                        <div className="text-[10px] text-[#6B8275] truncate mt-0.5">
                          {driver}
                          {phone ? ` · ${phone}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {photoProof && (
                          <button
                            type="button"
                            onClick={() => setProofPreviewUrl(resolvePhotoUrl(photoProof))}
                            className="px-2 py-1 rounded-lg bg-emerald-50 text-[#064D2B] border border-emerald-200 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Camera size={10} /> Photo ✓
                          </button>
                        )}
                        {biltyProof && (
                          <button
                            type="button"
                            onClick={() => setProofPreviewUrl(resolvePhotoUrl(biltyProof))}
                            className="px-2 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText size={10} /> Bilty ✓
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Financial Settlement Footer & Dossier */}
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EAF2EC]">
                      <div className="min-w-0">
                        <div className="text-[9.5px] font-bold uppercase text-[#6B8275]">Advance Status</div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span className="font-['Manrope'] text-sm font-extrabold text-[#064D2B] tabular-nums">
                            ₹{fmtNum(adv)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-bold ${
                              isPaid
                                ? 'bg-emerald-50 text-[#087A3E] border border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {isPaid ? `Paid${hub ? ` · ${hub.split(' ')[0]}` : ''} ✓` : 'Pending Slip'}
                          </span>
                          {receiptUrl && (
                            <button
                              type="button"
                              onClick={() => setProofPreviewUrl(resolvePhotoUrl(receiptUrl))}
                              className="px-1.5 py-0.5 rounded-md bg-white border border-[#DCE8DF] text-[9.5px] font-bold text-[#064D2B] inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              <Eye size={9} /> Receipt
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {onOpenLoadDispatch &&
                          vehicle &&
                          vehicle !== '-' &&
                          po.dispatchStatus !== 'DELIVERED_AT_HUB' &&
                          po.status !== 'CLOSED' &&
                          po.status !== 'CANCELLED' && (
                            <button
                              type="button"
                              onClick={() => onOpenLoadDispatch(po)}
                              className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-950 text-[11px] font-['Manrope'] font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition shrink-0"
                            >
                              <Truck size={12} />
                              <span>{po.vehiclePhotoUrl ? 'Edit Load' : 'Load & Dispatch'}</span>
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => setSelectedOrder(po)}
                          className="px-3.5 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-['Manrope'] font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition shrink-0"
                        >
                          <span>Dossier</span>
                          <ChevronRight size={13} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'qc' && (
        <div className="space-y-3">
          {/* Live Fixed Procurement Rates Card */}
          <section className="safal-glass-card rounded-[24px] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                  Live Admin Rates
                </span>
                <h2 className="font-editorial text-[17px] font-bold text-[#12472D]">Today&apos;s Procurement Rates</h2>
              </div>
              <button
                type="button"
                onClick={onOpenFullPortal}
                className="px-2.5 py-1 rounded-xl bg-[#EDF5EF] text-[#064D2B] text-[10.5px] font-bold border border-[#CBE0D1] cursor-pointer"
              >
                Upload QC Slip →
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="safal-glass-subtile rounded-2xl p-3">
                <div className="text-[10px] font-bold text-[#6B8275]">Kashmir Apples</div>
                <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D] mt-1">
                  5L: ₹{rates.apples.layer5L} · 4L: ₹{rates.apples.layer4L}
                </div>
                <div className="text-[10px] text-[#087A3E] font-semibold">Roll: ₹{rates.apples.roll} / Box</div>
              </div>

              <div className="safal-glass-subtile rounded-2xl p-3">
                <div className="text-[10px] font-bold text-[#6B8275]">Pomegranate</div>
                <div className="font-['Manrope'] text-sm font-extrabold text-[#064D2B] mt-1">
                  ₹{rates.pomegranate} <span className="text-[10px] font-bold">/ Kg</span>
                </div>
                <div className="text-[10px] text-[#5A7566]">Weight-verified rate</div>
              </div>

              <div className="safal-glass-subtile rounded-2xl p-3">
                <div className="text-[10px] font-bold text-[#6B8275]">Watermelon / Muskmelon</div>
                <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D] mt-1">
                  ₹{rates.watermelon} · ₹{rates.muskmelon} / Kg
                </div>
              </div>

              <div className="safal-glass-subtile rounded-2xl p-3">
                <div className="text-[10px] font-bold text-[#6B8275]">Banana / Plum</div>
                <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D] mt-1">
                  ₹{rates.banana} · ₹{rates.plum} / Unit
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === 'kyc' && (
        <section className="safal-glass-card rounded-[24px] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                Partner Business Identity
              </span>
              <h2 className="font-editorial text-[18px] font-bold text-[#12472D]">{businessName}</h2>
            </div>
            {profile?.isKycLocked ? (
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-[#064D2B] text-[10px] font-bold border border-emerald-200 inline-flex items-center gap-1">
                <Lock size={10} /> KYC Locked
              </span>
            ) : (
              <button
                type="button"
                onClick={onOpenFullPortal}
                className="px-2.5 py-1 rounded-xl bg-[#064D2B] text-white text-[10.5px] font-bold cursor-pointer"
              >
                Update KYC
              </button>
            )}
          </div>

          <div className="space-y-2">
            <div className="safal-glass-subtile rounded-2xl p-3 flex items-center gap-2.5">
              <Building2 size={15} className="text-[#087A3E] shrink-0" />
              <div className="min-w-0">
                <div className="text-[9.5px] font-bold uppercase text-[#6B8275]">Primary Supply Mandi</div>
                <div className="text-xs font-bold text-[#12472D] truncate">
                  {profile?.primaryLocation || 'Not configured'}
                </div>
              </div>
            </div>
            <div className="safal-glass-subtile rounded-2xl p-3 flex items-center gap-2.5">
              <Phone size={15} className="text-[#087A3E] shrink-0" />
              <div className="min-w-0">
                <div className="text-[9.5px] font-bold uppercase text-[#6B8275]">Contact &amp; Registered Person</div>
                <div className="text-xs font-bold text-[#12472D] truncate">
                  {profile?.contactPerson || user?.name} · {profile?.phone || 'On file'}
                </div>
              </div>
            </div>
            {profile?.bankAccountNumber && (
              <div className="safal-glass-subtile rounded-2xl p-3 flex items-center gap-2.5">
                <CheckCircle2 size={15} className="text-[#087A3E] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[9.5px] font-bold uppercase text-[#6B8275]">Settlement Bank</div>
                  <div className="text-xs font-mono font-bold text-[#12472D] truncate">
                    {profile.bankName || 'Bank'} · {profile.bankAccountNumber} ({profile.ifscCode})
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Real PO Dossier Modal */}
      {selectedOrder && (
        <PODetailModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onRefresh={() => {
            loadVendorData();
            onNotify('PO Dossier updated');
          }}
          onNotify={onNotify}
          onOpenVendorDispatch={(po) => {
            setSelectedOrder(null);
            onOpenLoadDispatch?.(po);
          }}
        />
      )}

      {/* Clean Lightbox for Receipt / Photo / Bilty */}
      {proofPreviewUrl && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1F14]/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setProofPreviewUrl(null)}
        >
          <div className="w-full max-w-[440px] safal-glass-chrome rounded-[24px] p-3 space-y-2.5">
            <img src={proofPreviewUrl} alt="Dispatch Proof" className="w-full max-h-[70vh] object-contain rounded-xl bg-white" />
            <button
              type="button"
              onClick={() => setProofPreviewUrl(null)}
              className="w-full py-2.5 rounded-xl bg-[#064D2B] text-white text-xs font-bold cursor-pointer"
            >
              Close Preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
