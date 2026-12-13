import React, { useState, useEffect, useCallback } from 'react';
import {
  Warehouse,
  PackagePlus,
  PackageMinus,
  Boxes,
  ClipboardCheck,
  ShieldCheck,
  ArrowRightLeft,
  AlertTriangle,
  History,
  LayoutDashboard,
  Search,
  Plus,
  CheckCircle2,
  XCircle,
  Truck,
  PackageCheck,
  RefreshCw,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export type InventorySection =
  | 'Inventory Overview'
  | 'Stock Inward'
  | 'Stock Outward'
  | 'Stock Availability'
  | 'Stock Verification'
  | 'Quality Control'
  | 'Stock Transfer'
  | 'Damage & Wastage'
  | 'My Stock History'
  | 'Admin Supervision';

interface InventoryManagementPageProps {
  onNotify: (msg: string) => void;
  initialSection?: InventorySection;
}

const SECTIONS: Array<{ key: InventorySection; label: string; icon: any; adminOnly?: boolean; strictAdminOnly?: boolean }> = [
  { key: 'Inventory Overview', label: 'Inventory Overview', icon: LayoutDashboard },
  { key: 'Stock Inward', label: 'Stock Inward', icon: PackagePlus, strictAdminOnly: true },
  { key: 'Stock Outward', label: 'Sales / Stock Outward', icon: PackageMinus },
  { key: 'Stock Availability', label: 'Stock Availability', icon: Boxes },
  { key: 'Stock Verification', label: 'Stock Verification', icon: ClipboardCheck },
  { key: 'Quality Control', label: 'Quality Control', icon: ShieldCheck },
  { key: 'Stock Transfer', label: 'Stock Transfer', icon: ArrowRightLeft },
  { key: 'Damage & Wastage', label: 'Damage & Wastage', icon: AlertTriangle },
  { key: 'My Stock History', label: 'My Stock History', icon: History },
  { key: 'Admin Supervision', label: 'Admin Supervision', icon: Warehouse, adminOnly: true },
];

const fmtNum = (n?: number | string | null) =>
  Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export const InventoryManagementPage: React.FC<InventoryManagementPageProps> = ({
  onNotify,
  initialSection = 'Inventory Overview',
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const isAdminOrAcc = user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [section, setSection] = useState<InventorySection>(initialSection);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (!isAdmin && section === 'Stock Inward') {
      setSection('Inventory Overview');
    }
  }, [isAdmin, section]);

  const [loadTrackerFilter, setLoadTrackerFilter] = useState<'ALL' | 'ACTIVE' | 'COMPLETED'>('ALL');
  const [expandedLoadId, setExpandedLoadId] = useState<string | null>(null);

  const notifyRef = React.useRef(onNotify);
  notifyRef.current = onNotify;

  const [overview, setOverview] = useState<any>(null);
  const [refs, setRefs] = useState<any>({ purchaseOrders: [], buyers: [], invoices: [], warehouses: [], inwardEntries: [] });
  const [availabilityResp, setAvailabilityResp] = useState<any>(null);
  const [availFilter, setAvailFilter] = useState({ warehouseId: 'ALL', search: '' });
  const [availView, setAvailView] = useState<'cards' | 'table'>('cards');

  const [myHistoryResp, setMyHistoryResp] = useState<any>(null);
  const [myHistFilter, setMyHistFilter] = useState({ type: 'ALL', status: 'ALL', search: '', fromDate: '', toDate: '', page: 1 });

  const [adminData, setAdminData] = useState<any>(null);
  const [adminFilter, setAdminFilter] = useState({ employeeId: 'ALL', warehouseId: 'ALL', fruitName: 'ALL', type: 'ALL', status: 'ALL', fromDate: '', toDate: '', search: '' });
  const [rejectModalTxn, setRejectModalTxn] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [showAddWhModal, setShowAddWhModal] = useState(false);
  const [whForm, setWhForm] = useState({ name: '', location: '', district: '', state: 'Telangana' });

  // Form States
  const [inwardForm, setInwardForm] = useState({
    purchaseOrderId: '',
    vendorName: '',
    fruitName: '',
    variety: 'Standard',
    receivedDate: new Date().toISOString().split('T')[0],
    boxes: '',
    acceptedBoxes: '',
    damagedBoxes: '0',
    grossWeightKg: '',
    netWeightKg: '',
    warehouseId: '',
    vehicleNumber: '',
    consignmentRef: '',
    receiptRef: '',
    notes: '',
  });
  const [inwardPhoto, setInwardPhoto] = useState<File | null>(null);

  const createEmptyOutwardRow = (whId = '', fruitName = '', variety = 'Standard') => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    salesOrderRef: '',
    customerName: '',
    buyerPhone: '',
    fruitName,
    variety,
    warehouseId: whId,
    requestedBoxes: '',
    actualBoxes: '',
    ratePerBox: '',
    saleAmount: '',
    paymentMode: 'CASH',
    weightKg: '',
    vehicleNumber: '',
    dispatchDate: new Date().toISOString().split('T')[0],
    notes: '',
  });
  const [outwardRows, setOutwardRows] = useState<Array<any>>([createEmptyOutwardRow()]);
  const [myOutwardRecent, setMyOutwardRecent] = useState<any[]>([]);

  const [verifyForm, setVerifyForm] = useState({
    warehouseId: '',
    fruitName: '',
    variety: 'Standard',
    physicalBoxes: '',
    reason: '',
    notes: '',
  });
  const [verifyPhoto, setVerifyPhoto] = useState<File | null>(null);

  const [qcForm, setQcForm] = useState({
    warehouseId: '',
    purchaseOrderId: '',
    purchaseOrderNumber: '',
    linkedInwardId: '',
    fruitName: '',
    variety: 'Standard',
    qcDate: new Date().toISOString().split('T')[0],
    totalInspectedBoxes: '',
    goodBoxes: '',
    damagedBoxes: '0',
    rejectedBoxes: '0',
    rottenBoxes: '0',
    weightKg: '',
    qcStatus: 'ACCEPTED',
    notes: '',
  });
  const [qcPhoto, setQcPhoto] = useState<File | null>(null);

  const [transferForm, setTransferForm] = useState({
    sourceWarehouseId: '',
    destinationWarehouseId: '',
    fruitName: '',
    variety: 'Standard',
    boxes: '',
    weightKg: '',
    reason: '',
    notes: '',
  });
  const [transferList, setTransferList] = useState<any[]>([]);

  const [damageForm, setDamageForm] = useState({
    warehouseId: '',
    fruitName: '',
    variety: 'Standard',
    boxes: '',
    weightKg: '',
    damageCategory: 'SPOILAGE',
    reason: '',
    purchaseOrderId: '',
    purchaseOrderNumber: '',
    notes: '',
  });
  const [damagePhoto, setDamagePhoto] = useState<File | null>(null);

  const loadBaseData = useCallback(async () => {
    try {
      const [ov, refRes, av] = await Promise.all([
        api.getInventoryOverview(),
        api.getInventoryReferences(),
        api.getStockAvailability(),
      ]);
      setOverview(ov);
      setRefs(refRes);
      setAvailabilityResp(av);
      const firstWh = refRes?.warehouses?.[0]?.id || '';
      const secondWh = refRes?.warehouses?.[1]?.id || '';
      setInwardForm((f) => (f.warehouseId ? f : { ...f, warehouseId: firstWh }));
      setOutwardRows((rows) =>
        rows.map((r) => (r.warehouseId ? r : { ...r, warehouseId: firstWh }))
      );
      setVerifyForm((f) => (f.warehouseId ? f : { ...f, warehouseId: firstWh }));
      setQcForm((f) => (f.warehouseId ? f : { ...f, warehouseId: firstWh }));
      setDamageForm((f) => (f.warehouseId ? f : { ...f, warehouseId: firstWh }));
      setTransferForm((f) =>
        f.sourceWarehouseId ? f : { ...f, sourceWarehouseId: firstWh, destinationWarehouseId: secondWh }
      );
    } catch (err: any) {
      if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load inventory data');
    }
  }, []);

  const loadSectionData = useCallback(async () => {
    setLoading(true);
    try {
      if (section === 'Stock Outward') {
        const [, histRes] = await Promise.allSettled([
          loadBaseData(),
          api.getMyInventoryHistory({ type: 'OUTWARD', limit: '15' }),
        ]);
        if (histRes.status === 'fulfilled') {
          setMyOutwardRecent(histRes.value?.history || []);
        }
      } else if (section === 'Stock Availability') {
        const p: Record<string, string> = {};
        if (availFilter.warehouseId !== 'ALL') p.warehouseId = availFilter.warehouseId;
        if (availFilter.search.trim()) p.search = availFilter.search.trim();
        const res = await api.getStockAvailability(p);
        setAvailabilityResp(res);
      } else if (section === 'My Stock History') {
        const p: Record<string, string> = { page: String(myHistFilter.page), limit: '20' };
        if (myHistFilter.type !== 'ALL') p.type = myHistFilter.type;
        if (myHistFilter.status !== 'ALL') p.status = myHistFilter.status;
        if (myHistFilter.search.trim()) p.search = myHistFilter.search.trim();
        if (myHistFilter.fromDate) p.fromDate = myHistFilter.fromDate;
        if (myHistFilter.toDate) p.toDate = myHistFilter.toDate;
        const res = await api.getMyInventoryHistory(p);
        setMyHistoryResp(res);
      } else if (section === 'Stock Transfer') {
        const p: Record<string, string> = { type: 'TRANSFER', limit: '50' };
        const res = isAdminOrAcc
          ? await api.getAdminInventoryTransactions(p)
          : await api.getMyInventoryHistory(p);
        setTransferList(res?.transactions || res?.history || []);
      } else if (section === 'Admin Supervision' && isAdminOrAcc) {
        const p: Record<string, string> = {};
        if (adminFilter.employeeId !== 'ALL') p.employeeId = adminFilter.employeeId;
        if (adminFilter.warehouseId !== 'ALL') p.warehouseId = adminFilter.warehouseId;
        if (adminFilter.fruitName !== 'ALL') p.fruitName = adminFilter.fruitName;
        if (adminFilter.type !== 'ALL') p.type = adminFilter.type;
        if (adminFilter.status !== 'ALL') p.status = adminFilter.status;
        if (adminFilter.fromDate) p.fromDate = adminFilter.fromDate;
        if (adminFilter.toDate) p.toDate = adminFilter.toDate;
        if (adminFilter.search.trim()) p.search = adminFilter.search.trim();
        const res = await api.getAdminInventoryTransactions(p);
        setAdminData(res);
      } else {
        await loadBaseData();
      }
    } catch (err: any) {
      if (err?.status !== 401) notifyRef.current(err.message || 'Failed to refresh section');
    } finally {
      setLoading(false);
    }
  }, [section, availFilter, myHistFilter, adminFilter, isAdminOrAcc, loadBaseData]);

  useEffect(() => {
    loadBaseData();
  }, [loadBaseData]);

  useEffect(() => {
    loadSectionData();
  }, [loadSectionData]);

  useEffect(() => {
    const handler = (e: any) => {
      if (e?.detail?.type === 'INVENTORY_UPDATED') {
        loadBaseData();
        loadSectionData();
      }
    };
    window.addEventListener('safal_live_sync', handler);
    return () => window.removeEventListener('safal_live_sync', handler);
  }, [loadBaseData, loadSectionData]);

  const lookupAvailableBoxes = (whId: string, fruit: string, variety = 'Standard') => {
    const list = availabilityResp?.availability || [];
    const cleanFruit = String(fruit || '').trim().toLowerCase();
    const cleanVar = String(variety || 'Standard').trim().toLowerCase();
    const hit = list.find(
      (b: any) =>
        b.warehouseId === whId &&
        b.fruitName.toLowerCase() === cleanFruit &&
        b.variety.toLowerCase() === cleanVar
    );
    if (hit) return Number(hit.availableBoxes || 0);
    if (cleanVar === 'standard' && cleanFruit) {
      const candidates = list.filter(
        (b: any) => b.warehouseId === whId && b.fruitName.toLowerCase() === cleanFruit && Number(b.availableBoxes || 0) > 0
      );
      if (candidates.length === 1) return Number(candidates[0].availableBoxes || 0);
    }
    return 0;
  };

  const lookupTotalFruitAvailableBoxes = (fruit: string) => {
    const cleanFruit = String(fruit || '').trim().toLowerCase();
    if (!cleanFruit) return 0;
    return (availabilityResp?.availability || [])
      .filter((b: any) => b.fruitName.toLowerCase() === cleanFruit)
      .reduce((s: number, b: any) => s + Number(b.availableBoxes || 0), 0);
  };

  const handleSubmitInward = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let payload: any;
      if (inwardPhoto) {
        const fd = new FormData();
        Object.entries(inwardForm).forEach(([k, v]) => {
          if (v !== '') fd.append(k, String(v));
        });
        fd.append('photo', inwardPhoto);
        payload = fd;
      } else {
        payload = inwardForm;
      }
      const res = await api.submitStockInward(payload);
      onNotify(res?.message || 'Stock inward submitted!');
      setInwardForm((f) => ({ ...f, boxes: '', acceptedBoxes: '', damagedBoxes: '0', grossWeightKg: '', netWeightKg: '', receiptRef: '', notes: '' }));
      setInwardPhoto(null);
      await loadBaseData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to submit stock inward');
    } finally {
      setSubmitting(false);
    }
  };

  const updateOutwardRow = (rowId: string, field: string, value: string) => {
    setOutwardRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const next = { ...r, [field]: value };
        if (field === 'actualBoxes' || field === 'ratePerBox') {
          const boxes = Number(field === 'actualBoxes' ? value : next.actualBoxes);
          const rate = Number(field === 'ratePerBox' ? value : next.ratePerBox);
          if (!isNaN(boxes) && !isNaN(rate) && boxes > 0 && rate > 0) {
            next.saleAmount = String(Math.round(boxes * rate * 100) / 100);
          } else if (value === '' && (next.actualBoxes === '' || next.ratePerBox === '')) {
            next.saleAmount = '';
          }
        }
        return next;
      })
    );
  };

  const addAnotherOutwardRow = () => {
    const last = outwardRows[outwardRows.length - 1] || {};
    const defaultWh = last.warehouseId || refs?.warehouses?.[0]?.id || '';
    setOutwardRows((prev) => [
      ...prev,
      createEmptyOutwardRow(defaultWh, last.fruitName || '', last.variety || 'Standard'),
    ]);
  };

  const removeOutwardRow = (rowId: string) => {
    setOutwardRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== rowId) : prev));
  };

  const handleSubmitOutward = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const cleanRows = outwardRows.map((r) => ({ ...r, warehouseId: '' }));
      const payload =
        cleanRows.length === 1
          ? cleanRows[0]
          : { entries: cleanRows };
      const res = await api.submitStockOutward(payload);
      onNotify(res?.message || 'Stock outward submitted!');
      const firstWh = outwardRows[0]?.warehouseId || refs?.warehouses?.[0]?.id || '';
      setOutwardRows([createEmptyOutwardRow(firstWh)]);
      await loadBaseData();
      const histRes = await api.getMyInventoryHistory({ type: 'OUTWARD', limit: '15' }).catch(() => null);
      if (histRes?.history) setMyOutwardRecent(histRes.history);
    } catch (err: any) {
      onNotify(err.message || 'Failed to submit stock outward');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let payload: any;
      if (verifyPhoto) {
        const fd = new FormData();
        Object.entries(verifyForm).forEach(([k, v]) => {
          if (v !== '') fd.append(k, String(v));
        });
        fd.append('photo', verifyPhoto);
        payload = fd;
      } else {
        payload = verifyForm;
      }
      const res = await api.submitStockVerification(payload);
      onNotify(res?.message || 'Verification report submitted!');
      setVerifyForm((f) => ({ ...f, physicalBoxes: '', reason: '', notes: '' }));
      setVerifyPhoto(null);
      await loadBaseData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to submit verification');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitQC = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let payload: any;
      if (qcPhoto) {
        const fd = new FormData();
        Object.entries(qcForm).forEach(([k, v]) => {
          if (v !== '') fd.append(k, String(v));
        });
        fd.append('photo', qcPhoto);
        payload = fd;
      } else {
        payload = qcForm;
      }
      const res = await api.submitInventoryQC(payload);
      onNotify(res?.message || 'QC report submitted!');
      setQcForm((f) => ({ ...f, totalInspectedBoxes: '', goodBoxes: '', damagedBoxes: '0', rejectedBoxes: '0', rottenBoxes: '0', weightKg: '', notes: '' }));
      setQcPhoto(null);
      await loadBaseData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to submit QC report');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.submitStockTransfer(transferForm);
      onNotify(res?.message || 'Transfer request submitted!');
      setTransferForm((f) => ({ ...f, boxes: '', weightKg: '', reason: '', notes: '' }));
      await loadSectionData();
      await loadBaseData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to submit transfer request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDamage = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let payload: any;
      if (damagePhoto) {
        const fd = new FormData();
        Object.entries(damageForm).forEach(([k, v]) => {
          if (v !== '') fd.append(k, String(v));
        });
        fd.append('photo', damagePhoto);
        payload = fd;
      } else {
        payload = damageForm;
      }
      const res = await api.submitInventoryDamage(payload);
      onNotify(res?.message || 'Damage report submitted!');
      setDamageForm((f) => ({ ...f, boxes: '', weightKg: '', reason: '', notes: '' }));
      setDamagePhoto(null);
      await loadBaseData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to submit damage report');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveTxn = async (id: string) => {
    try {
      const res = await api.approveInventoryTransactionAdmin(id);
      onNotify(res?.message || 'Approved & ledger updated!');
      await Promise.all([loadSectionData(), loadBaseData()]);
    } catch (err: any) {
      onNotify(err.message || 'Failed to approve transaction');
    }
  };

  const handleRejectTxn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalTxn || !rejectReason.trim()) return;
    try {
      const res = await api.rejectInventoryTransactionAdmin(rejectModalTxn.id, rejectReason.trim());
      onNotify(res?.message || 'Submission rejected');
      setRejectModalTxn(null);
      setRejectReason('');
      await Promise.all([loadSectionData(), loadBaseData()]);
    } catch (err: any) {
      onNotify(err.message || 'Failed to reject submission');
    }
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createInventoryWarehouse(whForm);
      onNotify(`Warehouse "${whForm.name}" created cleanly!`);
      setShowAddWhModal(false);
      setWhForm({ name: '', location: '', district: '', state: 'Telangana' });
      await Promise.all([loadBaseData(), loadSectionData()]);
    } catch (err: any) {
      onNotify(err.message || 'Failed to create warehouse');
    }
  };

  const selectedVerifySystem = lookupAvailableBoxes(verifyForm.warehouseId, verifyForm.fruitName, verifyForm.variety);
  const selectedTransferAvail = lookupAvailableBoxes(transferForm.sourceWarehouseId, transferForm.fruitName, transferForm.variety);
  const selectedDamageAvail = lookupAvailableBoxes(damageForm.warehouseId, damageForm.fruitName, damageForm.variety);

  const visibleSections = SECTIONS.filter(
    (s) => (!s.strictAdminOnly || isAdmin) && (!s.adminOnly || isAdminOrAcc)
  );

  return (
    <div className="space-y-5 pb-12">
      {/* Header */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#064D2B]">
            SAFAL ERP · Centralized Inventory &amp; Stock Ledger
          </span>
          <h1 className="text-xl font-bold text-gray-900 mt-0.5">{section}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { loadBaseData(); loadSectionData(); }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer"
          >
            <RefreshCw size={13} /> Refresh Ledger
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowAddWhModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg bg-[#0A2540] hover:bg-[#133b63] text-white cursor-pointer"
            >
              <Plus size={14} /> Add Warehouse
            </button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="bg-white border border-gray-200 rounded-xl p-2 flex flex-wrap gap-1.5">
        {visibleSections.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              section === key
                ? 'bg-[#064D2B] text-white'
                : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
            }`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      {/* 1. INVENTORY OVERVIEW */}
      {section === 'Inventory Overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-gray-500 font-semibold">Current Available Stock</span>
              <p className="text-2xl font-extrabold text-[#064D2B] mt-1">{fmtNum(overview?.kpis?.currentAvailableBoxes)} Boxes</p>
              <span className="text-[11px] text-gray-500">{fmtNum(overview?.kpis?.totalWeightKg)} kg total · {overview?.kpis?.warehousesCount || 0} hubs</span>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-gray-500 font-semibold">Today&apos;s Inward / Outward</span>
              <p className="text-xl font-extrabold text-gray-900 mt-1">
                +{overview?.kpis?.todayInwardBoxes || 0} / -{overview?.kpis?.todayOutwardBoxes || 0} Boxes
              </p>
              <span className="text-[11px] text-gray-500">{overview?.kpis?.todayInwardCount || 0} inward · {overview?.kpis?.todayOutwardCount || 0} outward entries</span>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-gray-500 font-semibold">Pending Submissions / Approvals</span>
              <p className="text-2xl font-extrabold text-amber-700 mt-1">
                {overview?.kpis?.pendingSubmissionsCount || 0} / {overview?.kpis?.pendingApprovalsCount || 0}
              </p>
              <span className="text-[11px] text-gray-500">Your open · Total queue</span>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-gray-500 font-semibold">Damaged Stock / Discrepancies</span>
              <p className="text-2xl font-extrabold text-rose-700 mt-1">
                {fmtNum(overview?.kpis?.totalDamagedBoxes)} / {overview?.kpis?.discrepanciesCount || 0}
              </p>
              <span className="text-[11px] text-gray-500">Damaged boxes · Audit flags</span>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-900">Recent Inventory Activities</h2>
              <button
                type="button"
                onClick={() => setSection('Stock Availability')}
                className="text-xs font-bold text-[#064D2B] hover:underline cursor-pointer"
              >
                View Live Stock Availability →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">Txn #</th>
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-3 py-2.5">Warehouse</th>
                    <th className="px-3 py-2.5">Fruit &amp; Variety</th>
                    <th className="px-3 py-2.5 text-right">Boxes</th>
                    <th className="px-3 py-2.5">Submitted By</th>
                    <th className="px-3 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(overview?.recentActivities || []).length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">No inventory movements recorded yet.</td></tr>
                  ) : (
                    (overview?.recentActivities || []).map((t: any) => (
                      <tr key={t.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 font-mono font-bold text-[#064D2B]">{t.transactionNumber}</td>
                        <td className="px-3 py-2 font-bold">{t.transactionType}</td>
                        <td className="px-3 py-2">{t.warehouseName}{t.destinationWarehouseName ? ` → ${t.destinationWarehouseName}` : ''}</td>
                        <td className="px-3 py-2">{t.fruitName} ({t.variety})</td>
                        <td className="px-3 py-2 text-right font-bold">{fmtNum(t.boxes)}</td>
                        <td className="px-3 py-2">{t.createdByName} {t.createdByEmpCode ? `(${t.createdByEmpCode})` : ''}</td>
                        <td className="px-3 py-2"><StatusBadge status={t.status} /></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. STOCK INWARD (ADMIN ONLY — LOAD DETAILS ENTRY & CUT TRACKER) */}
      {section === 'Stock Inward' && isAdmin && (() => {
        const inwardTracker = refs?.inwardLoads || overview?.inwardLoads || { loads: [], summary: {} };
        const allLoads: any[] = inwardTracker.loads || [];
        const filteredLoads = allLoads.filter((l) =>
          loadTrackerFilter === 'ALL'
            ? true
            : loadTrackerFilter === 'COMPLETED'
            ? l.loadStatus === 'COMPLETED'
            : l.loadStatus !== 'COMPLETED'
        );

        return (
          <div className="space-y-5">
            <form onSubmit={handleSubmitInward} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
                <div>
                  <h2 className="text-base font-bold text-gray-900">Add Load / Stock Inward (Admin Entry)</h2>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    Loads entered by Admin go live immediately so Employees can cut boxes through Sales / Stock Outward.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#064D2B] font-bold text-[11px]">
                  Admin Only · Goes Live Immediately
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Vendor Name</label>
                  <input
                    value={inwardForm.vendorName}
                    onChange={(e) => setInwardForm({ ...inwardForm, vendorName: e.target.value })}
                    placeholder="Supplier / Vendor Name"
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Fruit Name *</label>
                  <input
                    required
                    value={inwardForm.fruitName}
                    onChange={(e) => setInwardForm({ ...inwardForm, fruitName: e.target.value })}
                    placeholder="e.g. Kashmir Apples, Pomegranate"
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Received Date</label>
                  <input
                    type="date"
                    value={inwardForm.receivedDate}
                    onChange={(e) => setInwardForm({ ...inwardForm, receivedDate: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Total Received Boxes *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={inwardForm.boxes}
                    onChange={(e) => setInwardForm({ ...inwardForm, boxes: e.target.value, acceptedBoxes: inwardForm.acceptedBoxes || e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Accepted Quantity (Boxes) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={inwardForm.acceptedBoxes}
                    onChange={(e) => setInwardForm({ ...inwardForm, acceptedBoxes: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Damaged Quantity (Boxes)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={inwardForm.damagedBoxes}
                    onChange={(e) => setInwardForm({ ...inwardForm, damagedBoxes: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Vehicle / Consignment Ref</label>
                  <input
                    value={inwardForm.vehicleNumber}
                    onChange={(e) => setInwardForm({ ...inwardForm, vehicleNumber: e.target.value })}
                    placeholder="e.g. JK 02CU 2177"
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Photo / Weighing Slip</label>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setInwardPhoto(e.target.files?.[0] || null)}
                    className="w-full border border-gray-300 rounded-lg px-2 py-1.5 bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Notes</label>
                  <input
                    value={inwardForm.notes}
                    onChange={(e) => setInwardForm({ ...inwardForm, notes: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold cursor-pointer disabled:opacity-50">
                  {submitting ? 'Saving Load...' : 'Add Load & Make Stock Live'}
                </button>
              </div>
            </form>

            {/* Admin View: Live Inward Loads Cutting Status -> Completed */}
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Inward Loads &amp; Employee Sales Cut Status</h3>
                  <p className="text-[11px] text-gray-500">
                    Active: <strong>{inwardTracker.summary?.activeLoadsCount || 0}</strong> · Completed (0 Left): <strong>{inwardTracker.summary?.completedLoadsCount || 0}</strong> · Remaining: <strong>{fmtNum(inwardTracker.summary?.totalRemainingBoxes)} Boxes</strong>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {(['ALL', 'ACTIVE', 'COMPLETED'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setLoadTrackerFilter(tab)}
                      className={`px-2.5 py-1 rounded-full font-bold text-[11px] cursor-pointer ${
                        loadTrackerFilter === tab
                          ? 'bg-[#064D2B] text-white'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      {tab === 'ALL' ? `All (${allLoads.length})` : tab === 'ACTIVE' ? 'Active / Cutting' : 'Completed'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2.5">Load # &amp; Date</th>
                      <th className="px-3 py-2.5">Hub · Fruit &amp; Vendor</th>
                      <th className="px-3 py-2.5 text-right">Inward Boxes</th>
                      <th className="px-3 py-2.5 text-right">Cut / Sold</th>
                      <th className="px-3 py-2.5 text-right">Remaining</th>
                      <th className="px-3 py-2.5">Progress &amp; Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredLoads.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400">No inward loads recorded yet.</td></tr>
                    ) : (
                      filteredLoads.map((l: any) => {
                        const isExpanded = expandedLoadId === l.id;
                        return (
                          <React.Fragment key={l.id}>
                            <tr
                              onClick={() => setExpandedLoadId(isExpanded ? null : l.id)}
                              className="hover:bg-gray-50 cursor-pointer"
                            >
                              <td className="px-3 py-2.5">
                                <div className="font-mono font-bold text-[#064D2B]">{l.transactionNumber}</div>
                                <div className="text-[10px] text-gray-500">{new Date(l.receivedDate).toLocaleDateString('en-IN')}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-bold text-gray-900">{l.fruitName} ({l.variety})</div>
                                <div className="text-[10px] text-gray-500">
                                  {l.warehouseName}{l.vendorName ? ` · ${l.vendorName}` : ''}{l.vehicleNumber ? ` · Truck: ${l.vehicleNumber}` : ''}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold">{fmtNum(l.totalBoxes)}</td>
                              <td className="px-3 py-2.5 text-right font-bold text-blue-800">
                                -{fmtNum(l.soldBoxes)}
                                {l.totalSalesAmount > 0 && <div className="text-[10px] text-[#064D2B]">₹{fmtNum(l.totalSalesAmount)}</div>}
                              </td>
                              <td className="px-3 py-2.5 text-right font-extrabold text-[#064D2B]">{fmtNum(l.remainingBoxes)}</td>
                              <td className="px-3 py-2.5 min-w-[150px]">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                    l.loadStatus === 'COMPLETED'
                                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                      : l.loadStatus === 'CUTTING'
                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                      : 'bg-blue-50 text-blue-800 border border-blue-200'
                                  }`}>
                                    {l.loadStatus === 'COMPLETED' ? 'COMPLETED (0 LEFT)' : l.loadStatus === 'CUTTING' ? 'CUTTING LIVE' : 'LIVE / OPEN'}
                                  </span>
                                  <span className="text-[10px] font-bold text-gray-600">{l.progressPct}%</span>
                                </div>
                                <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${l.loadStatus === 'COMPLETED' ? 'bg-emerald-600' : 'bg-[#064D2B]'}`}
                                    style={{ width: `${l.progressPct}%` }}
                                  />
                                </div>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-emerald-50/30">
                                <td colSpan={6} className="px-4 py-2.5">
                                  <div className="text-[11px] font-bold text-gray-700 mb-1">
                                    Buyers Cut From Load {l.transactionNumber} ({l.buyersCount || 0}):
                                  </div>
                                  {(l.buyers || []).length === 0 ? (
                                    <span className="text-[11px] text-gray-400">No sales cut from this load yet.</span>
                                  ) : (
                                    <div className="flex flex-wrap gap-2">
                                      {(l.buyers || []).map((b: any, bi: number) => (
                                        <span key={`${l.id}-b-${bi}`} className="px-2.5 py-1 rounded-lg bg-white border border-gray-200 text-[11px]">
                                          <strong>{b.buyerName}</strong> ({fmtNum(b.boxes)} boxes{b.saleAmount ? ` · ₹${fmtNum(b.saleAmount)}` : ''}) — <span className="text-gray-500">by {b.employeeName}</span>
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 3. SALES / STOCK OUTWARD (PURE MANUAL BUYER ENTRY + LIVE INWARD CUT PROGRESS) */}
      {section === 'Stock Outward' && (() => {
        const inwardTracker = refs?.inwardLoads || overview?.inwardLoads || { loads: [], summary: {} };
        const allLoads: any[] = inwardTracker.loads || [];
        const filteredLoads = allLoads.filter((l) =>
          loadTrackerFilter === 'ALL'
            ? true
            : loadTrackerFilter === 'COMPLETED'
            ? l.loadStatus === 'COMPLETED'
            : l.loadStatus !== 'COMPLETED'
        );
        const totalOutBoxes = outwardRows.reduce((s, r) => s + Number(r.actualBoxes || 0), 0);
        const totalOutAmt = outwardRows.reduce((s, r) => s + Number(r.saleAmount || 0), 0);

        return (
          <div className="space-y-5">
            {/* Live Inward Loads Tracker showing remaining vs cut vs Completed (Read-only status, zero input suggestions) */}
            <div className="bg-white border border-gray-200 rounded-xl p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Inward Load Stock Status (Cut Live as You Enter Sales)</h3>
                  <p className="text-[11px] text-gray-500">
                    Active Loads: <strong>{inwardTracker.summary?.activeLoadsCount || 0}</strong> · Completed: <strong>{inwardTracker.summary?.completedLoadsCount || 0}</strong> · Total Remaining: <strong>{fmtNum(inwardTracker.summary?.totalRemainingBoxes)} Boxes</strong>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {(['ALL', 'ACTIVE', 'COMPLETED'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setLoadTrackerFilter(tab)}
                      className={`px-2.5 py-1 rounded-full font-bold text-[11px] cursor-pointer ${
                        loadTrackerFilter === tab
                          ? 'bg-[#064D2B] text-white'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      {tab === 'ALL' ? `All (${allLoads.length})` : tab === 'ACTIVE' ? 'Open / Cutting' : 'Completed'}
                    </button>
                  ))}
                </div>
              </div>
              {filteredLoads.length === 0 ? (
                <p className="text-center text-gray-400 py-3">No inward loads available in this filter.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {filteredLoads.map((l: any) => (
                    <div
                      key={l.id}
                      className={`border rounded-lg p-3 ${
                        l.loadStatus === 'COMPLETED'
                          ? 'bg-emerald-50/40 border-emerald-200'
                          : 'bg-gray-50/60 border-gray-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#064D2B] text-[11px]">{l.transactionNumber}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          l.loadStatus === 'COMPLETED'
                            ? 'bg-emerald-600 text-white'
                            : l.loadStatus === 'CUTTING'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-blue-50 text-blue-800 border border-blue-200'
                        }`}>
                          {l.loadStatus === 'COMPLETED' ? 'COMPLETED' : `${fmtNum(l.remainingBoxes)} LEFT`}
                        </span>
                      </div>
                      <div className="font-bold text-gray-900 mt-1">
                        {l.fruitName} ({l.variety})
                      </div>
                      <div className="text-[10px] text-gray-500 truncate">
                        {l.warehouseName}{l.vehicleNumber ? ` · ${l.vehicleNumber}` : ''}
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-gray-600">In: {fmtNum(l.totalBoxes)}</span>
                        <span className="text-blue-800">Cut: {fmtNum(l.soldBoxes)}</span>
                        <span className="text-[#064D2B] font-extrabold">Left: {fmtNum(l.remainingBoxes)}</span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden mt-1">
                        <div
                          className={`h-full rounded-full ${l.loadStatus === 'COMPLETED' ? 'bg-emerald-600' : 'bg-[#064D2B]'}`}
                          style={{ width: `${l.progressPct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleSubmitOutward} autoComplete="off" className="bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2.5">
                <div>
                  <h2 className="text-base font-bold text-gray-900">Record Daily Sales &amp; Stock Outward</h2>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    Pure manual entry — type Buyer name, Fruit &amp; Boxes sold. Stock automatically cuts from live Inward load.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#064D2B] font-bold">
                    {outwardRows.length} {outwardRows.length === 1 ? 'Sale' : 'Sales'} · {fmtNum(totalOutBoxes)} Boxes{totalOutAmt > 0 ? ` · ₹${fmtNum(totalOutAmt)}` : ''}
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                {outwardRows.map((row, idx) => {
                  const availForRow = lookupTotalFruitAvailableBoxes(row.fruitName);
                  return (
                    <div key={row.id} className="border border-gray-200 rounded-xl p-4 bg-gray-50/50 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
                        <span className="font-extrabold text-[#064D2B] text-xs uppercase tracking-wide">
                          Sale / Buyer Entry #{idx + 1}
                        </span>
                        <div className="flex items-center gap-2">
                          {row.fruitName.trim() && (
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#064D2B] font-bold text-[11px]">
                              Remaining Stock: {fmtNum(availForRow)} Boxes
                            </span>
                          )}
                          {outwardRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeOutwardRow(row.id)}
                              className="px-2 py-0.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px] cursor-pointer"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Buyer / Taker Name *</label>
                          <input
                            required
                            autoComplete="off"
                            value={row.customerName}
                            onChange={(e) => updateOutwardRow(row.id, 'customerName', e.target.value)}
                            placeholder="Type buyer name manually"
                            className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Buyer Phone (Optional)</label>
                          <input
                            autoComplete="off"
                            value={row.buyerPhone || ''}
                            onChange={(e) => updateOutwardRow(row.id, 'buyerPhone', e.target.value)}
                            placeholder="e.g. 9876543210"
                            className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Fruit Name *</label>
                          <input
                            required
                            autoComplete="off"
                            value={row.fruitName}
                            onChange={(e) => updateOutwardRow(row.id, 'fruitName', e.target.value)}
                            placeholder="Type fruit name manually"
                            className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Boxes Sold / Dispatched *</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={row.actualBoxes}
                            onChange={(e) => updateOutwardRow(row.id, 'actualBoxes', e.target.value)}
                            placeholder="No. of boxes"
                            className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white font-bold"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Sale Rate (₹ / Box)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.ratePerBox || ''}
                            onChange={(e) => updateOutwardRow(row.id, 'ratePerBox', e.target.value)}
                            placeholder="e.g. 1200"
                            className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Total Sale Amount (₹)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.saleAmount || ''}
                            onChange={(e) => updateOutwardRow(row.id, 'saleAmount', e.target.value)}
                            placeholder="Auto or manual ₹"
                            className="w-full border border-emerald-300 rounded-lg px-2.5 py-2 bg-emerald-50/40 font-bold text-[#064D2B]"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-gray-700 mb-1">Payment Mode</label>
                          <select
                            value={row.paymentMode || 'CASH'}
                            onChange={(e) => updateOutwardRow(row.id, 'paymentMode', e.target.value)}
                            className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
                          >
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI / PhonePe</option>
                            <option value="BANK_TRANSFER">Bank Transfer</option>
                            <option value="CREDIT_DUE">Credit / Buyer Due</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={addAnotherOutwardRow}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border-2 border-dashed border-[#064D2B] bg-emerald-50/70 hover:bg-emerald-100 text-[#064D2B] font-extrabold cursor-pointer"
                >
                  <Plus size={15} /> Add Another Buyer / Sale
                </button>
                <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold cursor-pointer disabled:opacity-50">
                  {submitting
                    ? 'Cutting Stock...'
                    : outwardRows.length === 1
                    ? 'Submit Sale & Cut Stock'
                    : `Submit All ${outwardRows.length} Sales & Cut Stock`}
                </button>
              </div>
            </form>

            {/* Employee's Recent Sales Entries right below for instant visibility */}
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900">My Recent Sales &amp; Stock Outward Entries</h3>
                <span className="text-[11px] text-gray-500">Entered by {user?.name}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2.5">Txn # &amp; Date</th>
                      <th className="px-3 py-2.5">Buyer / Taker</th>
                      <th className="px-3 py-2.5">Fruit &amp; Warehouse</th>
                      <th className="px-3 py-2.5 text-right">Boxes Sold</th>
                      <th className="px-3 py-2.5 text-right">Sale Amount</th>
                      <th className="px-3 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {myOutwardRecent.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400">No sales / outward entries submitted by you yet.</td></tr>
                    ) : (
                      myOutwardRecent.map((t: any) => (
                        <tr key={t.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2">
                            <div className="font-mono font-bold text-[#064D2B]">{t.transactionNumber}</div>
                            <div className="text-[10px] text-gray-500">{new Date(t.transactionDate || t.createdAt).toLocaleDateString('en-IN')}</div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-bold text-gray-900">{t.customerName || 'Walk-in Buyer'}</div>
                            {t.buyerPhone && <div className="text-[10px] text-gray-500">{t.buyerPhone}</div>}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-semibold">{t.fruitName} ({t.variety})</div>
                            <div className="text-[10px] text-gray-500">{t.warehouseName}</div>
                          </td>
                          <td className="px-3 py-2 text-right font-bold">{fmtNum(t.boxes)}</td>
                          <td className="px-3 py-2 text-right">
                            {t.saleAmount ? (
                              <>
                                <div className="font-bold text-[#064D2B]">₹{fmtNum(t.saleAmount)}</div>
                                <div className="text-[10px] text-gray-500">
                                  {t.ratePerBox ? `₹${fmtNum(t.ratePerBox)}/box` : ''}{t.paymentMode ? ` · ${t.paymentMode}` : ''}
                                </div>
                              </>
                            ) : (
                              <span className="text-gray-400">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2"><StatusBadge status={t.status} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. STOCK AVAILABILITY */}
      {section === 'Stock Availability' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap gap-3 text-xs items-end">
            <div className="flex-1 min-w-[200px]">
              <label className="block font-semibold text-gray-600 mb-1">Search Fruit / Variety / Hub</label>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2.5 text-gray-400" />
                <input
                  value={availFilter.search}
                  onChange={(e) => setAvailFilter({ ...availFilter, search: e.target.value })}
                  placeholder="Apple, Pomegranate, Hub..."
                  className="w-full border border-gray-300 rounded-lg pl-7 pr-2.5 py-1.5"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Warehouse</label>
              <select
                value={availFilter.warehouseId}
                onChange={(e) => setAvailFilter({ ...availFilter, warehouseId: e.target.value })}
                className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">All Warehouses</option>
                {(refs?.warehouses || []).map((w: any) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-gray-500 font-semibold">
              {(availabilityResp?.availability || []).length} product{(availabilityResp?.availability || []).length === 1 ? '' : 's'} in stock
            </p>
            <div className="flex items-center gap-1 bg-white border border-gray-200 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setAvailView('cards')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  availView === 'cards' ? 'bg-[#064D2B] text-white' : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <Boxes size={12} /> Cards
              </button>
              <button
                type="button"
                onClick={() => setAvailView('table')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  availView === 'table' ? 'bg-[#064D2B] text-white' : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <History size={12} /> Table
              </button>
            </div>
          </div>

          {availView === 'cards' && (
            loading ? (
              <div className="text-center text-gray-500 text-xs py-8">Loading stock availability...</div>
            ) : (availabilityResp?.availability || []).length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-gray-400 text-xs">
                No approved stock balances in inventory yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                {(availabilityResp?.availability || []).map((b: any) => {
                  const net = Number(b.netAvailableBoxes || 0);
                  const isOut = net <= 0;
                  const isLow = !isOut && net < 20;
                  const statusLabel = isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'In Stock';
                  const statusClass = isOut
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : isLow
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200';
                  return (
                    <div
                      key={b.id}
                      className="bg-white border border-gray-200 rounded-2xl p-3.5 flex flex-col gap-2 hover:shadow-lg hover:border-emerald-300 transition-shadow"
                    >
                      <div className="w-full h-16 rounded-xl bg-gradient-to-br from-emerald-100 via-emerald-50 to-amber-50 flex items-center justify-center flex-shrink-0 overflow-hidden">
                        <PackageCheck size={26} className="text-[#087a3e]/70" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-gray-900 truncate">{b.fruitName}</p>
                        <p className="text-[11px] text-gray-500 truncate">{b.variety} · {b.warehouseName}</p>
                      </div>
                      <div className="flex items-end justify-between gap-1 mt-auto">
                        <div>
                          <span className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Net Available</span>
                          <strong className="text-base text-[#064D2B] leading-none">{fmtNum(net)} <span className="text-[10px] font-semibold text-gray-500">boxes</span></strong>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold flex-shrink-0 ${statusClass}`}>
                          {statusLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {availView === 'table' && (
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Fruit &amp; Variety</th>
                    <th className="px-3 py-3">Warehouse</th>
                    <th className="px-3 py-3 text-right">Available Boxes</th>
                    <th className="px-3 py-3 text-right">Reserved Boxes</th>
                    <th className="px-3 py-3 text-right">Dispatched Boxes</th>
                    <th className="px-3 py-3 text-right">Damaged Boxes</th>
                    <th className="px-3 py-3 text-right">Net Available</th>
                    <th className="px-3 py-3">Last Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-500">Loading stock availability...</td></tr>
                  ) : (availabilityResp?.availability || []).length === 0 ? (
                    <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-400">No approved stock balances in inventory yet.</td></tr>
                  ) : (
                    (availabilityResp?.availability || []).map((b: any) => (
                      <tr key={b.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-bold text-gray-900">{b.fruitName} <span className="font-normal text-gray-500">({b.variety})</span></td>
                        <td className="px-3 py-2.5">{b.warehouseName}</td>
                        <td className="px-3 py-2.5 text-right font-extrabold text-[#064D2B]">{fmtNum(b.availableBoxes)}</td>
                        <td className="px-3 py-2.5 text-right text-amber-700 font-semibold">{fmtNum(b.reservedBoxes)}</td>
                        <td className="px-3 py-2.5 text-right">{fmtNum(b.dispatchedBoxes)}</td>
                        <td className="px-3 py-2.5 text-right text-rose-700 font-semibold">{fmtNum(b.damagedBoxes)}</td>
                        <td className="px-3 py-2.5 text-right font-extrabold">{fmtNum(b.netAvailableBoxes)}</td>
                        <td className="px-3 py-2.5 text-gray-500">{new Date(b.lastUpdatedAt).toLocaleString('en-IN')}</td>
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

      {/* 5. STOCK VERIFICATION */}
      {section === 'Stock Verification' && (
        <form onSubmit={handleSubmitVerify} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="text-base font-bold text-gray-900 border-b border-gray-200 pb-2">
            Physical Stock Count &amp; Verification (Discrepancies Require Admin Approval)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Warehouse *</label>
              <select
                required
                value={verifyForm.warehouseId}
                onChange={(e) => setVerifyForm({ ...verifyForm, warehouseId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
              >
                {(refs?.warehouses || []).map((w: any) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Fruit *</label>
              <input
                required
                value={verifyForm.fruitName}
                onChange={(e) => setVerifyForm({ ...verifyForm, fruitName: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Variety</label>
              <input
                value={verifyForm.variety}
                onChange={(e) => setVerifyForm({ ...verifyForm, variety: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
              />
            </div>
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <span className="text-[10px] font-semibold text-gray-500 block">System Stock</span>
              <strong className="text-base text-gray-900">{fmtNum(selectedVerifySystem)} Boxes</strong>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Actual Physical Count (Boxes) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={verifyForm.physicalBoxes}
                onChange={(e) => setVerifyForm({ ...verifyForm, physicalBoxes: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
              />
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <span className="text-[10px] font-semibold text-amber-800 block">Calculated Difference</span>
              <strong className="text-base text-amber-950">
                {verifyForm.physicalBoxes !== ''
                  ? `${Number(verifyForm.physicalBoxes) - selectedVerifySystem >= 0 ? '+' : ''}${fmtNum(Number(verifyForm.physicalBoxes) - selectedVerifySystem)} Boxes`
                  : '—'}
              </strong>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Reason for Discrepancy</label>
              <input
                value={verifyForm.reason}
                onChange={(e) => setVerifyForm({ ...verifyForm, reason: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Evidence Photo</label>
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={(e) => setVerifyPhoto(e.target.files?.[0] || null)}
                className="w-full border border-gray-300 rounded-lg px-2 py-1.5 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Notes</label>
              <input
                value={verifyForm.notes}
                onChange={(e) => setVerifyForm({ ...verifyForm, notes: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold cursor-pointer disabled:opacity-50">
              {submitting ? 'Submitting...' : 'Submit Discrepancy for Admin Review'}
            </button>
          </div>
        </form>
      )}

      {/* 6. QUALITY CONTROL */}
      {section === 'Quality Control' && (
        <form onSubmit={handleSubmitQC} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="text-base font-bold text-gray-900 border-b border-gray-200 pb-2">
            Fruit Quality Control (QC) Inspection
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Linked Stock Inward (Optional)</label>
              <select
                value={qcForm.linkedInwardId}
                onChange={(e) => {
                  const inw = (refs?.inwardEntries || []).find((x: any) => x.id === e.target.value);
                  setQcForm({
                    ...qcForm,
                    linkedInwardId: e.target.value,
                    warehouseId: inw?.warehouseId || qcForm.warehouseId,
                    fruitName: inw?.fruitName || qcForm.fruitName,
                    variety: inw?.variety || qcForm.variety,
                    purchaseOrderNumber: inw?.purchaseOrderNumber || qcForm.purchaseOrderNumber,
                  });
                }}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="">-- Optional Stock Inward --</option>
                {(refs?.inwardEntries || []).map((inw: any) => (
                  <option key={inw.id} value={inw.id}>
                    {inw.transactionNumber} · {inw.fruitName} ({inw.boxes} boxes)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Warehouse *</label>
              <select
                required
                value={qcForm.warehouseId}
                onChange={(e) => setQcForm({ ...qcForm, warehouseId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
              >
                {(refs?.warehouses || []).map((w: any) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">QC Status *</label>
              <select
                value={qcForm.qcStatus}
                onChange={(e) => setQcForm({ ...qcForm, qcStatus: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white font-bold"
              >
                <option value="PENDING">Pending</option>
                <option value="ACCEPTED">Accepted</option>
                <option value="PARTIALLY_ACCEPTED">Partially Accepted</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Fruit Name *</label>
              <input required value={qcForm.fruitName} onChange={(e) => setQcForm({ ...qcForm, fruitName: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Variety</label>
              <input value={qcForm.variety} onChange={(e) => setQcForm({ ...qcForm, variety: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Inspection Date</label>
              <input type="date" value={qcForm.qcDate} onChange={(e) => setQcForm({ ...qcForm, qcDate: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Total Inspected Boxes *</label>
              <input type="number" step="0.01" min="0.01" required value={qcForm.totalInspectedBoxes} onChange={(e) => setQcForm({ ...qcForm, totalInspectedBoxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Good Boxes *</label>
              <input type="number" step="0.01" min="0" required value={qcForm.goodBoxes} onChange={(e) => setQcForm({ ...qcForm, goodBoxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Damaged Boxes</label>
              <input type="number" step="0.01" min="0" value={qcForm.damagedBoxes} onChange={(e) => setQcForm({ ...qcForm, damagedBoxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Rejected Boxes</label>
              <input type="number" step="0.01" min="0" value={qcForm.rejectedBoxes} onChange={(e) => setQcForm({ ...qcForm, rejectedBoxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Rotten Quantity</label>
              <input type="number" step="0.01" min="0" value={qcForm.rottenBoxes} onChange={(e) => setQcForm({ ...qcForm, rottenBoxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Supporting Photo</label>
              <input type="file" accept="image/*" onChange={(e) => setQcPhoto(e.target.files?.[0] || null)} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 bg-white" />
            </div>
            <div className="sm:col-span-3">
              <label className="block font-semibold text-gray-700 mb-1">Inspection Notes</label>
              <input value={qcForm.notes} onChange={(e) => setQcForm({ ...qcForm, notes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold cursor-pointer disabled:opacity-50">
              {submitting ? 'Submitting...' : 'Submit QC Report'}
            </button>
          </div>
        </form>
      )}

      {/* 7. STOCK TRANSFER */}
      {section === 'Stock Transfer' && (
        <div className="space-y-5">
          <form onSubmit={handleSubmitTransfer} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-200 pb-2">
              <h2 className="text-base font-bold text-gray-900">Request Inter-Warehouse Stock Transfer</h2>
              {transferForm.sourceWarehouseId && transferForm.fruitName && (
                <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#064D2B] font-bold">
                  Source Available: {fmtNum(selectedTransferAvail)} Boxes
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Source Location *</label>
                <select
                  required
                  value={transferForm.sourceWarehouseId}
                  onChange={(e) => setTransferForm({ ...transferForm, sourceWarehouseId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  {(refs?.warehouses || []).map((w: any) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Destination Location *</label>
                <select
                  required
                  value={transferForm.destinationWarehouseId}
                  onChange={(e) => setTransferForm({ ...transferForm, destinationWarehouseId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">-- Select Destination --</option>
                  {(refs?.warehouses || []).map((w: any) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Fruit *</label>
                <input required value={transferForm.fruitName} onChange={(e) => setTransferForm({ ...transferForm, fruitName: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Variety</label>
                <input value={transferForm.variety} onChange={(e) => setTransferForm({ ...transferForm, variety: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Boxes *</label>
                <input type="number" step="0.01" min="0.01" required value={transferForm.boxes} onChange={(e) => setTransferForm({ ...transferForm, boxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Transfer Reason</label>
                <input value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold cursor-pointer disabled:opacity-50">
                {submitting ? 'Submitting...' : 'Submit Transfer Request'}
              </button>
            </div>
          </form>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-gray-100 font-bold text-sm text-gray-900">
              Active Stock Transfers Pipeline (Approve → Confirm Dispatch → Confirm Receipt)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0A2540] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">Txn #</th>
                    <th className="px-3 py-2.5">Route</th>
                    <th className="px-3 py-2.5">Fruit</th>
                    <th className="px-3 py-2.5 text-right">Boxes</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {transferList.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No stock transfers found.</td></tr>
                  ) : (
                    transferList.map((tr: any) => (
                      <tr key={tr.id}>
                        <td className="px-3 py-2 font-mono font-bold">{tr.transactionNumber}</td>
                        <td className="px-3 py-2">{tr.warehouseName} → <strong>{tr.destinationWarehouseName}</strong></td>
                        <td className="px-3 py-2">{tr.fruitName} ({tr.variety})</td>
                        <td className="px-3 py-2 text-right font-bold">{fmtNum(tr.boxes)}</td>
                        <td className="px-3 py-2"><StatusBadge status={tr.status} /></td>
                        <td className="px-3 py-2 text-center space-x-1">
                          {isAdmin && tr.status === 'PENDING_APPROVAL' && (
                            <button type="button" onClick={() => handleApproveTxn(tr.id)} className="px-2.5 py-1 rounded bg-[#064D2B] text-white font-bold text-[11px] cursor-pointer">
                              Approve Transfer
                            </button>
                          )}
                          {tr.status === 'APPROVED' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const res = await api.confirmInventoryTransferDispatch(tr.id);
                                  onNotify(res?.message || 'Dispatch confirmed');
                                  loadSectionData();
                                } catch (err: any) { onNotify(err.message); }
                              }}
                              className="px-2.5 py-1 rounded bg-amber-600 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Truck size={11} /> Confirm Dispatch
                            </button>
                          )}
                          {tr.status === 'DISPATCHED' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const res = await api.confirmInventoryTransferReceive(tr.id);
                                  onNotify(res?.message || 'Receipt confirmed');
                                  await Promise.all([loadSectionData(), loadBaseData()]);
                                } catch (err: any) { onNotify(err.message); }
                              }}
                              className="px-2.5 py-1 rounded bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <PackageCheck size={11} /> Confirm Receipt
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

      {/* 8. DAMAGE & WASTAGE */}
      {section === 'Damage & Wastage' && (
        <form onSubmit={handleSubmitDamage} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-gray-200 pb-2">
            <h2 className="text-base font-bold text-gray-900">Report Stock Damage / Wastage</h2>
            {damageForm.warehouseId && damageForm.fruitName && (
              <span className="px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                Current Available: {fmtNum(selectedDamageAvail)} Boxes
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Warehouse *</label>
              <select required value={damageForm.warehouseId} onChange={(e) => setDamageForm({ ...damageForm, warehouseId: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white">
                {(refs?.warehouses || []).map((w: any) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Fruit Name *</label>
              <input required value={damageForm.fruitName} onChange={(e) => setDamageForm({ ...damageForm, fruitName: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Variety</label>
              <input value={damageForm.variety} onChange={(e) => setDamageForm({ ...damageForm, variety: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Damaged Boxes *</label>
              <input type="number" step="0.01" min="0.01" required value={damageForm.boxes} onChange={(e) => setDamageForm({ ...damageForm, boxes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Damage Category *</label>
              <select value={damageForm.damageCategory} onChange={(e) => setDamageForm({ ...damageForm, damageCategory: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2 bg-white">
                <option value="SPOILAGE">Natural Spoilage / Rot</option>
                <option value="TRANSIT_DAMAGE">Transit / Crushing Damage</option>
                <option value="COLD_STORAGE">Cold Storage Temp Issue</option>
                <option value="HANDLING">Loading / Unloading Handling</option>
                <option value="PEST">Pest / Moisture</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Reason *</label>
              <input required value={damageForm.reason} onChange={(e) => setDamageForm({ ...damageForm, reason: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Damage Photo</label>
              <input type="file" accept="image/*" onChange={(e) => setDamagePhoto(e.target.files?.[0] || null)} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 bg-white" />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-gray-700 mb-1">Notes</label>
              <input value={damageForm.notes} onChange={(e) => setDamageForm({ ...damageForm, notes: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2" />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-50">
              {submitting ? 'Submitting...' : 'Submit Damage Report for Review'}
            </button>
          </div>
        </form>
      )}

      {/* 9. MY STOCK HISTORY */}
      {section === 'My Stock History' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs items-end">
            <input
              placeholder="Search Txn #, fruit, PO, customer..."
              value={myHistFilter.search}
              onChange={(e) => setMyHistFilter({ ...myHistFilter, search: e.target.value, page: 1 })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            />
            <select value={myHistFilter.type} onChange={(e) => setMyHistFilter({ ...myHistFilter, type: e.target.value, page: 1 })} className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white">
              <option value="ALL">All Types</option>
              <option value="INWARD">Inward</option>
              <option value="OUTWARD">Outward</option>
              <option value="VERIFICATION">Verification</option>
              <option value="QC">Quality Control</option>
              <option value="TRANSFER">Stock Transfer</option>
              <option value="DAMAGE">Damage &amp; Wastage</option>
            </select>
            <select value={myHistFilter.status} onChange={(e) => setMyHistFilter({ ...myHistFilter, status: e.target.value, page: 1 })} className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white">
              <option value="ALL">All Statuses</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="DISPATCHED">Dispatched</option>
              <option value="COMPLETED">Completed</option>
              <option value="REJECTED">Rejected</option>
            </select>
            <input type="date" value={myHistFilter.fromDate} onChange={(e) => setMyHistFilter({ ...myHistFilter, fromDate: e.target.value, page: 1 })} className="border border-gray-300 rounded-lg px-2.5 py-1.5" />
            <input type="date" value={myHistFilter.toDate} onChange={(e) => setMyHistFilter({ ...myHistFilter, toDate: e.target.value, page: 1 })} className="border border-gray-300 rounded-lg px-2.5 py-1.5" />
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Txn #</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3">Warehouse</th>
                    <th className="px-3 py-3">Fruit</th>
                    <th className="px-3 py-3 text-right">Boxes</th>
                    <th className="px-3 py-3">Created</th>
                    <th className="px-3 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(myHistoryResp?.history || []).length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">No stock history entries found.</td></tr>
                  ) : (
                    (myHistoryResp?.history || []).map((h: any) => (
                      <tr key={h.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-mono font-bold text-[#064D2B]">{h.transactionNumber}</td>
                        <td className="px-3 py-2.5 font-bold">{h.transactionType}</td>
                        <td className="px-3 py-2.5">{h.warehouseName}{h.destinationWarehouseName ? ` → ${h.destinationWarehouseName}` : ''}</td>
                        <td className="px-3 py-2.5">{h.fruitName} ({h.variety})</td>
                        <td className="px-3 py-2.5 text-right font-bold">{fmtNum(h.boxes)}</td>
                        <td className="px-3 py-2.5 text-gray-500">{new Date(h.createdAt).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={h.status} />
                          {h.rejectionReason && <div className="text-[10px] text-rose-700 mt-0.5">{h.rejectionReason}</div>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {myHistoryResp?.totalPages > 1 && (
              <div className="p-3 border-t border-gray-100 flex items-center justify-between text-xs">
                <span>Page {myHistoryResp.page} of {myHistoryResp.totalPages} ({myHistoryResp.total} items)</span>
                <div className="space-x-2">
                  <button disabled={myHistFilter.page <= 1} onClick={() => setMyHistFilter((f) => ({ ...f, page: f.page - 1 }))} className="px-3 py-1 border rounded disabled:opacity-40 cursor-pointer">Prev</button>
                  <button disabled={myHistFilter.page >= myHistoryResp.totalPages} onClick={() => setMyHistFilter((f) => ({ ...f, page: f.page + 1 }))} className="px-3 py-1 border rounded disabled:opacity-40 cursor-pointer">Next</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 10. ADMIN SUPERVISION (ALL EMPLOYEES' SALES & INVENTORY OPERATIONS) */}
      {section === 'Admin Supervision' && isAdminOrAcc && (() => {
        const totals = adminData?.operationsTotals || {
          totalOps: (adminData?.transactions || []).length,
          totalInwardBoxes: 0,
          totalOutwardBoxes: 0,
          totalSalesAmount: 0,
          pendingApprovals: 0,
          totalAvailableBoxes: 0,
        };
        const selectedEmpLabel = adminFilter.employeeId !== 'ALL'
          ? (adminData?.employees || []).find((e: any) => e.id === adminFilter.employeeId)?.fullName || 'Filtered Employee'
          : null;

        return (
          <div className="space-y-5">
            {/* Top Operations Summary KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="bg-white border border-gray-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-gray-500">All Operations</div>
                <div className="text-xl font-black text-gray-900 mt-0.5">{totals.totalOps}</div>
                <div className="text-[10px] text-gray-500">Total employee entries</div>
              </div>
              <div className="bg-white border border-emerald-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-emerald-700">Stock Inward</div>
                <div className="text-xl font-black text-[#064D2B] mt-0.5">+{fmtNum(totals.totalInwardBoxes)}</div>
                <div className="text-[10px] text-emerald-700">Boxes received</div>
              </div>
              <div className="bg-white border border-blue-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-blue-700">Employee Sales (Outward)</div>
                <div className="text-xl font-black text-blue-900 mt-0.5">-{fmtNum(totals.totalOutwardBoxes)} Boxes</div>
                <div className="text-[10px] text-blue-700 font-bold">
                  {totals.totalSalesAmount > 0 ? `₹${fmtNum(totals.totalSalesAmount)} Sold` : 'Dispatched by staff'}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setAdminFilter((f) => ({
                    ...f,
                    status: f.status === 'PENDING_APPROVAL' ? 'ALL' : 'PENDING_APPROVAL',
                  }))
                }
                className={`text-left border rounded-xl p-3.5 transition cursor-pointer ${
                  adminFilter.status === 'PENDING_APPROVAL'
                    ? 'bg-amber-100 border-amber-400'
                    : 'bg-amber-50/70 border-amber-200 hover:border-amber-400'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-amber-800">Pending Approvals</div>
                <div className="text-xl font-black text-amber-950 mt-0.5">{totals.pendingApprovals}</div>
                <div className="text-[10px] text-amber-800 font-semibold">Tap to filter pending</div>
              </button>
              <div className="bg-white border border-gray-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-gray-500">Available Stock</div>
                <div className="text-xl font-black text-gray-900 mt-0.5">{fmtNum(totals.totalAvailableBoxes)}</div>
                <div className="text-[10px] text-gray-500">Current boxes in hubs</div>
              </div>
            </div>

            {/* Admin Supervision: Inward Loads Cut & Completion Summary */}
            {(adminData?.inwardLoads?.loads || []).length > 0 && (
              <div className="bg-white border border-gray-200 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">Inward Loads Progress (Cut Live by Sales &amp; Completed)</h3>
                    <p className="text-[11px] text-gray-500">
                      Active / Cutting: <strong>{adminData?.inwardLoads?.summary?.activeLoadsCount || 0}</strong> · Completed: <strong>{adminData?.inwardLoads?.summary?.completedLoadsCount || 0}</strong> · Remaining: <strong>{fmtNum(adminData?.inwardLoads?.summary?.totalRemainingBoxes)} Boxes</strong>
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1 text-xs">
                  {(adminData?.inwardLoads?.loads || []).map((l: any) => (
                    <div key={l.id} className={`border rounded-lg p-3 ${l.loadStatus === 'COMPLETED' ? 'bg-emerald-50/40 border-emerald-200' : 'bg-gray-50/70 border-gray-200'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#064D2B] text-[11px]">{l.transactionNumber}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          l.loadStatus === 'COMPLETED'
                            ? 'bg-emerald-600 text-white'
                            : l.loadStatus === 'CUTTING'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-blue-50 text-blue-800 border border-blue-200'
                        }`}>
                          {l.loadStatus === 'COMPLETED' ? 'COMPLETED' : `${fmtNum(l.remainingBoxes)} LEFT`}
                        </span>
                      </div>
                      <div className="font-bold text-gray-900 mt-1">{l.fruitName} ({l.variety})</div>
                      <div className="text-[10px] text-gray-500 truncate">{l.warehouseName}{l.vendorName ? ` · ${l.vendorName}` : ''}</div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] font-semibold">
                        <span>In: {fmtNum(l.totalBoxes)}</span>
                        <span className="text-blue-800">Sold: {fmtNum(l.soldBoxes)}</span>
                        <span className="text-[#064D2B] font-extrabold">Left: {fmtNum(l.remainingBoxes)}</span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden mt-1">
                        <div className={`h-full rounded-full ${l.loadStatus === 'COMPLETED' ? 'bg-emerald-600' : 'bg-[#064D2B]'}`} style={{ width: `${l.progressPct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Employee-Wise All Operations Summary (Click any employee to view all their operations) */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Employee-Wise All Operations &amp; Sales</h3>
                  <p className="text-[11px] text-gray-500">Click any employee row to filter all sales &amp; inventory operations entered by them.</p>
                </div>
                {selectedEmpLabel && (
                  <button
                    type="button"
                    onClick={() => setAdminFilter({ ...adminFilter, employeeId: 'ALL' })}
                    className="px-2.5 py-1 rounded-full bg-emerald-100 text-[#064D2B] font-bold text-[11px] cursor-pointer"
                  >
                    Showing: {selectedEmpLabel} × Clear
                  </button>
                )}
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Employee</th>
                      <th className="px-2.5 py-2 text-right">All Ops</th>
                      <th className="px-2.5 py-2 text-right">Inward</th>
                      <th className="px-2.5 py-2 text-right">Sold / Outward</th>
                      <th className="px-2.5 py-2 text-right">Sales Value (₹)</th>
                      <th className="px-2.5 py-2">Buyers Sold To</th>
                      <th className="px-2.5 py-2 text-center">QC / Verify / Trans / Dmg</th>
                      <th className="px-2.5 py-2 text-right">Pending</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(adminData?.employeeActivitySummary || []).length === 0 ? (
                      <tr><td colSpan={8} className="px-3 py-4 text-center text-gray-400">No employee operations recorded yet.</td></tr>
                    ) : (
                      (adminData?.employeeActivitySummary || []).map((ea: any) => {
                        const isSelected = adminFilter.employeeId === ea.employeeId;
                        return (
                          <tr
                            key={ea.employeeId}
                            onClick={() => setAdminFilter({ ...adminFilter, employeeId: isSelected ? 'ALL' : ea.employeeId })}
                            className={`cursor-pointer transition ${isSelected ? 'bg-emerald-50/80' : 'hover:bg-gray-50'}`}
                          >
                            <td className="px-2.5 py-2 font-bold text-gray-900">
                              {ea.fullName}
                              <div className="text-[10px] font-mono text-gray-500">{ea.employeeCode}</div>
                            </td>
                            <td className="px-2.5 py-2 text-right font-extrabold">{ea.totalSubmissions}</td>
                            <td className="px-2.5 py-2 text-right text-[#064D2B] font-semibold">+{fmtNum(ea.inwardBoxes)}</td>
                            <td className="px-2.5 py-2 text-right text-blue-800 font-bold">-{fmtNum(ea.outwardBoxes)}</td>
                            <td className="px-2.5 py-2 text-right font-extrabold text-[#064D2B]">
                              {ea.totalSalesAmount > 0 ? `₹${fmtNum(ea.totalSalesAmount)}` : '-'}
                            </td>
                            <td className="px-2.5 py-2 max-w-[200px]">
                              {Array.isArray(ea.buyersList) && ea.buyersList.length > 0 ? (
                                <span className="text-[11px] text-gray-700 truncate block" title={ea.buyersList.join(', ')}>
                                  {ea.buyersList.slice(0, 3).join(', ')}{ea.buyersList.length > 3 ? ` +${ea.buyersList.length - 3}` : ''}
                                </span>
                              ) : (
                                <span className="text-gray-400">-</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-center font-mono text-[11px] text-gray-600">
                              {ea.qcCount || 0} / {ea.verificationCount || 0} / {ea.transferCount || 0} / {ea.damageCount || 0}
                            </td>
                            <td className="px-2.5 py-2 text-right text-amber-700 font-bold">{ea.pendingCount}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Filters for All Operations Log */}
            <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs items-end">
              <input placeholder="Search Txn#, employee, buyer, fruit..." value={adminFilter.search} onChange={(e) => setAdminFilter({ ...adminFilter, search: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5" />
              <select value={adminFilter.employeeId} onChange={(e) => setAdminFilter({ ...adminFilter, employeeId: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white">
                <option value="ALL">All Employees</option>
                {(adminData?.employees || []).map((emp: any) => (
                  <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeId})</option>
                ))}
              </select>
              <select value={adminFilter.warehouseId} onChange={(e) => setAdminFilter({ ...adminFilter, warehouseId: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white">
                <option value="ALL">All Warehouses</option>
                {(adminData?.warehouses || []).map((w: any) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <select value={adminFilter.type} onChange={(e) => setAdminFilter({ ...adminFilter, type: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white">
                <option value="ALL">All Operations</option>
                <option value="OUTWARD">Sales / Outward</option>
                <option value="INWARD">Inward</option>
                <option value="VERIFICATION">Verification</option>
                <option value="QC">QC</option>
                <option value="TRANSFER">Transfer</option>
                <option value="DAMAGE">Damage</option>
              </select>
              <select value={adminFilter.status} onChange={(e) => setAdminFilter({ ...adminFilter, status: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white">
                <option value="ALL">All Statuses</option>
                <option value="PENDING_APPROVAL">Pending Approval</option>
                <option value="APPROVED">Approved</option>
                <option value="DISPATCHED">Dispatched</option>
                <option value="COMPLETED">Completed</option>
                <option value="REJECTED">Rejected</option>
              </select>
              <input type="date" value={adminFilter.fromDate} onChange={(e) => setAdminFilter({ ...adminFilter, fromDate: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5" />
            </div>

            {/* All Operations Table */}
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#064D2B] text-white font-semibold">
                    <tr>
                      <th className="px-3 py-3">Txn # &amp; Operation</th>
                      <th className="px-3 py-3">Employee (Entered By)</th>
                      <th className="px-3 py-3">Buyer / Vendor / Hub</th>
                      <th className="px-3 py-3">Fruit &amp; Details</th>
                      <th className="px-3 py-3 text-right">Qty / Sale Value</th>
                      <th className="px-3 py-3">Status</th>
                      {isAdmin && <th className="px-3 py-3 text-center">Approve / Reject</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(adminData?.transactions || []).length === 0 ? (
                      <tr><td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-gray-400">No inventory operations match current filters.</td></tr>
                    ) : (
                      (adminData?.transactions || []).map((t: any) => (
                        <tr key={t.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-bold text-[#064D2B]">{t.transactionNumber}</div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                t.transactionType === 'OUTWARD'
                                  ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                  : 'bg-slate-100 text-slate-800'
                              }`}>
                                {t.transactionType === 'OUTWARD' ? 'SALE / OUTWARD' : t.transactionType}
                              </span>
                              <span className="text-[10px] text-gray-500">
                                {new Date(t.transactionDate || t.createdAt).toLocaleDateString('en-IN')}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-gray-900">{t.createdByName}</div>
                            <div className="text-[10px] font-mono text-gray-500">{t.createdByEmpCode || 'STAFF'}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            {t.transactionType === 'OUTWARD' ? (
                              <div>
                                <div className="font-bold text-gray-900">Buyer: {t.customerName || 'Walk-in'}</div>
                                <div className="text-[10px] text-gray-500">
                                  {t.buyerPhone ? `${t.buyerPhone} · ` : ''}{t.warehouseName}
                                </div>
                              </div>
                            ) : t.transactionType === 'INWARD' ? (
                              <div>
                                <div className="font-bold text-gray-900">{t.vendorName ? `Vendor: ${t.vendorName}` : t.warehouseName}</div>
                                <div className="text-[10px] text-gray-500">{t.warehouseName}{t.purchaseOrderNumber ? ` · PO: ${t.purchaseOrderNumber}` : ''}</div>
                              </div>
                            ) : (
                              <div>
                                <div>{t.warehouseName}{t.destinationWarehouseName ? ` → ${t.destinationWarehouseName}` : ''}</div>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold">{t.fruitName} ({t.variety})</div>
                            <div className="text-[10px] text-gray-500">
                              {t.salesOrderRef ? `Ref: ${t.salesOrderRef} · ` : ''}
                              {t.qcStatus ? `QC: ${t.qcStatus} · ` : ''}
                              {t.reason || t.notes || ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="font-bold">
                              {t.transactionType === 'VERIFICATION'
                                ? `Sys ${t.systemBoxes} / Phys ${t.physicalBoxes} (${t.discrepancyBoxes >= 0 ? '+' : ''}${t.discrepancyBoxes})`
                                : `${fmtNum(t.boxes)} boxes`}
                            </div>
                            {t.saleAmount ? (
                              <div className="text-[10px] font-bold text-[#064D2B]">
                                ₹{fmtNum(t.saleAmount)} {t.ratePerBox ? `(₹${fmtNum(t.ratePerBox)}/box)` : ''} {t.paymentMode ? `· ${t.paymentMode}` : ''}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5"><StatusBadge status={t.status} /></td>
                          {isAdmin && (
                            <td className="px-3 py-2.5 text-center whitespace-nowrap space-x-1">
                              {t.status === 'PENDING_APPROVAL' ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleApproveTxn(t.id)}
                                    className="px-2.5 py-1 rounded bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <CheckCircle2 size={11} /> Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setRejectModalTxn(t); setRejectReason(''); }}
                                    className="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <XCircle size={11} /> Reject
                                  </button>
                                </>
                              ) : (
                                <span className="text-[10px] text-gray-500">{t.approvedByName || 'Processed'}</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Warehouse-Wise Inventory Summary */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Warehouse-Wise Inventory Summary</h3>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Warehouse / Hub</th>
                      <th className="px-2.5 py-2 text-right">Available</th>
                      <th className="px-2.5 py-2 text-right">Reserved</th>
                      <th className="px-2.5 py-2 text-right">Damaged</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(adminData?.warehouses || []).map((wh: any) => (
                      <tr key={wh.id}>
                        <td className="px-2.5 py-2 font-bold text-gray-900">
                          {wh.name} <span className="text-[10px] font-mono text-gray-500">({wh.code})</span>
                        </td>
                        <td className="px-2.5 py-2 text-right font-extrabold text-[#064D2B]">{fmtNum(wh.totalAvailableBoxes)}</td>
                        <td className="px-2.5 py-2 text-right text-amber-700">{fmtNum(wh.totalReservedBoxes)}</td>
                        <td className="px-2.5 py-2 text-right text-rose-700">{fmtNum(wh.totalDamagedBoxes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* REJECT SUBMISSION MODAL */}
      {rejectModalTxn && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleRejectTxn} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-xl">
            <h3 className="text-sm font-bold text-gray-900">Reject {rejectModalTxn.transactionNumber}</h3>
            <p className="text-gray-600">Official inventory stock balances will not change.</p>
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Enter clear reason for rejection..."
              className="w-full border border-gray-300 rounded-lg p-2.5"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejectModalTxn(null)} className="px-4 py-2 rounded-lg border font-semibold cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-rose-700 text-white font-bold cursor-pointer">Confirm Reject</button>
            </div>
          </form>
        </div>
      )}

      {/* ADD WAREHOUSE MODAL */}
      {showAddWhModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateWarehouse} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs shadow-xl">
            <h3 className="text-sm font-bold text-gray-900">Add New Warehouse / Storage Hub</h3>
            <input required placeholder="Warehouse Name *" value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className="w-full border border-gray-300 rounded-lg px-3 py-2" />
            <input placeholder="Location / Address" value={whForm.location} onChange={(e) => setWhForm({ ...whForm, location: e.target.value })} className="w-full border border-gray-300 rounded-lg px-3 py-2" />
            <input placeholder="District" value={whForm.district} onChange={(e) => setWhForm({ ...whForm, district: e.target.value })} className="w-full border border-gray-300 rounded-lg px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddWhModal(false)} className="px-4 py-2 rounded-lg border font-semibold cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer">Save Warehouse</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
