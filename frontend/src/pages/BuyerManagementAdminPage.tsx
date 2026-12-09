import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserPlus,
  ShieldCheck,
  ShoppingCart,
  FileText,
  CreditCard,
  AlertCircle,
  FileSpreadsheet,
  BarChart3,
  Search,
  Download,
  Eye,
  Edit3,
  KeyRound,
  Power,
  Plus,
  Trash2,
  X,
  RefreshCw,
  IndianRupee,
  CheckCircle2,
  Calendar,
  Image as ImageIcon,
  Upload,
  ArrowRightLeft,
  History,
  MapPin,
  Layers,
  AlertTriangle,
  UserCheck,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ProofViewerModal } from '../components/ProofViewerModal';

export type BuyerAdminSection =
  | 'All Buyers'
  | 'Area Management'
  | 'Transfer History'
  | 'Add Buyer'
  | 'Buyer Accounts'
  | 'Buyer Transactions'
  | 'Buyer Bills & Invoices'
  | 'Buyer Payments'
  | 'Outstanding Dues'
  | 'Buyer Business Reports'
  | 'Buyer Analytics';

interface BuyerManagementAdminPageProps {
  onNotify: (msg: string) => void;
  initialSection?: BuyerAdminSection;
}

const SECTIONS: Array<{ key: BuyerAdminSection; label: string; icon: any }> = [
  { key: 'All Buyers', label: 'All Customers (Buyers)', icon: Users },
  { key: 'Area Management', label: 'Area Management', icon: MapPin },
  { key: 'Transfer History', label: 'Transfer History', icon: History },
  { key: 'Add Buyer', label: 'Add Buyer', icon: UserPlus },
  { key: 'Buyer Accounts', label: 'Buyer Accounts', icon: ShieldCheck },
  { key: 'Buyer Transactions', label: 'Buyer Transactions', icon: ShoppingCart },
  { key: 'Buyer Bills & Invoices', label: 'Buyer Bills & Invoices', icon: FileText },
  { key: 'Buyer Payments', label: 'Buyer Payments', icon: CreditCard },
  { key: 'Outstanding Dues', label: 'Outstanding Dues', icon: AlertCircle },
  { key: 'Buyer Business Reports', label: 'Buyer Business Reports', icon: FileSpreadsheet },
  { key: 'Buyer Analytics', label: 'Buyer Analytics', icon: BarChart3 },
];

const fmtCurrency = (v?: number | string | null) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const badgeClass = (status: string) => {
  const s = String(status || '').toUpperCase();
  if (s === 'ACTIVE' || s === 'PAID' || s === 'COMPLETED') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (s === 'PARTIAL' || s === 'PARTIALLY_PAID') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (s === 'INACTIVE' || s === 'OVERDUE' || s === 'CANCELLED') return 'bg-red-50 text-red-700 border-red-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
};

export const BuyerManagementAdminPage: React.FC<BuyerManagementAdminPageProps> = ({
  onNotify,
  initialSection = 'All Buyers',
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [section, setSection] = useState<BuyerAdminSection>(initialSection);
  const [loading, setLoading] = useState(false);

  // Sync if user clicks a subsection in Sidebar
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const notifyRef = React.useRef(onNotify);
  notifyRef.current = onNotify;

  // Core Data States
  const [buyersResp, setBuyersResp] = useState<any>(null);
  const [buyerDirectory, setBuyerDirectory] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [transactionsResp, setTransactionsResp] = useState<any>(null);
  const [billsResp, setBillsResp] = useState<any>(null);
  const [paymentsResp, setPaymentsResp] = useState<any>(null);
  const [duesResp, setDuesResp] = useState<any>(null);
  const [analyticsResp, setAnalyticsResp] = useState<any>(null);

  // Filters for All Buyers
  const [buyerFilters, setBuyerFilters] = useState({
    search: '',
    area: 'ALL',
    assignedEmployeeId: 'ALL',
    status: 'ALL',
    outstandingOnly: false,
    fromDate: '',
    toDate: '',
    sortBy: 'lastPurchaseDate',
    sortOrder: 'desc',
  });

  // Customer Transfer & Audit History State
  const [selectedBuyerIds, setSelectedBuyerIds] = useState<string[]>([]);
  const [transferModalBuyers, setTransferModalBuyers] = useState<any[] | null>(null);
  const [transferForm, setTransferForm] = useState({
    newEmployeeId: '',
    reason: '',
    transferNotes: '',
    confirmBulk: false,
  });
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState('');
  const [transferHistoryResp, setTransferHistoryResp] = useState<any>(null);
  const [transferHistoryFilters, setTransferHistoryFilters] = useState({
    search: '',
    previousEmployeeId: 'ALL',
    newEmployeeId: 'ALL',
    transferType: 'ALL',
    fromDate: '',
    toDate: '',
  });

  // Area Management & Existing Customer Bulk Mapping State
  const [fieldAreasList, setFieldAreasList] = useState<any[]>([]);
  const [areaHistoryData, setAreaHistoryData] = useState<any>(null);
  const [areaFormModal, setAreaFormModal] = useState<any>(null); // { mode: 'create' | 'edit', ... }
  const [areaAssignModal, setAreaAssignModal] = useState<{ area: any; employeeId: string; isPrimary: boolean; replaceExisting: boolean; notes: string } | null>(null);
  const [areaReassignPrompt, setAreaReassignPrompt] = useState<{
    areaId: string;
    areaName: string;
    newEmployeeId: string;
    newEmployeeName: string;
    newEmployeeCode?: string;
    affectedBuyers: any[];
    selectedIds: string[];
    reason: string;
  } | null>(null);
  const [mapPreviewModalOpen, setMapPreviewModalOpen] = useState(false);
  const [mapPreviewLoading, setMapPreviewLoading] = useState(false);
  const [mapPreviewData, setMapPreviewData] = useState<any>(null);
  const [mapPreviewFilters, setMapPreviewFilters] = useState({ areaFilter: 'ALL', employeeFilter: 'ALL', statusFilter: 'ALL', search: '' });
  const [mapDecisions, setMapDecisions] = useState<Record<string, { included: boolean; targetEmployeeId: string; fieldAreaId: string; allowOverwrite: boolean }>>({});
  const [mapConfirming, setMapConfirming] = useState(false);
  const [mapReason, setMapReason] = useState('Area-wise Existing Customer Mapping confirmed by Admin');

  // Filters for Transactions/Bills/Payments
  const [txFilters, setTxFilters] = useState({ buyerId: 'ALL', fromDate: '', toDate: '', paymentStatus: 'ALL', search: '' });
  const [billFilters, setBillFilters] = useState({ buyerId: 'ALL', status: 'ALL', search: '' });
  const [payFilters, setPayFilters] = useState({ buyerId: 'ALL', paymentMode: 'ALL', search: '' });
  const [analyticsFilter, setAnalyticsFilter] = useState({ fromDate: '', toDate: '', area: 'ALL' });

  // Buyer Detail Drawer / Modal
  const [detailBuyerId, setDetailBuyerId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'purchases' | 'fruits' | 'bills' | 'payments' | 'dues' | 'timeline'>('overview');
  const [detailDateFilter, setDetailDateFilter] = useState({ fromDate: '', toDate: '' });

  // Registration Form State
  const emptyBuyerForm = {
    businessName: '',
    contactPerson: '',
    mobile: '',
    email: '',
    address: '',
    area: '',
    villageTown: '',
    mandal: '',
    district: '',
    city: '',
    fieldAreaId: '',
    gstNumber: '',
    aadharNumber: '',
    panNumber: '',
    marketCertNumber: '',
    category: 'WHOLESALER',
    status: 'ACTIVE',
    registrationDate: new Date().toISOString().split('T')[0],
    assignedEmployeeId: '',
    password: '',
    notes: '',
  };
  const [addForm, setAddForm] = useState(emptyBuyerForm);
  const [addAadharDoc, setAddAadharDoc] = useState<File | null>(null);
  const [addPanDoc, setAddPanDoc] = useState<File | null>(null);
  const [addMarketCertDoc, setAddMarketCertDoc] = useState<File | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);

  // Edit / Password Reset / Sale / Payment Modals
  const [editingBuyer, setEditingBuyer] = useState<any>(null);
  const [editAadharDoc, setEditAadharDoc] = useState<File | null>(null);
  const [editPanDoc, setEditPanDoc] = useState<File | null>(null);
  const [editMarketCertDoc, setEditMarketCertDoc] = useState<File | null>(null);
  const [resetPwdBuyer, setResetPwdBuyer] = useState<any>(null);
  const [newPwdValue, setNewPwdValue] = useState('');

  const [showSaleModal, setShowSaleModal] = useState(false);
  const [saleForm, setSaleForm] = useState({
    buyerId: '',
    invoiceDate: new Date().toISOString().split('T')[0],
    dueDate: new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0],
    taxRate: '0',
    freightShipping: '0',
    initialPaidAmount: '0',
    paymentMode: 'BANK_TRANSFER',
    paymentReference: '',
    notes: '',
    items: [{ fruitName: '', variety: 'Grade A', quantity: '10', unit: 'BOX', weightKg: '', rate: '1200' }],
  });

  const [showPayModal, setShowPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    buyerId: '',
    invoiceId: '',
    amountPaid: '',
    paymentDate: new Date().toISOString().split('T')[0],
    paymentMode: 'BANK_TRANSFER',
    referenceNumber: '',
    remarks: '',
  });
  const [payBuyerBills, setPayBuyerBills] = useState<any[]>([]);
  const [saleBillProof, setSaleBillProof] = useState<File | null>(null);
  const [salePaymentProof, setSalePaymentProof] = useState<File | null>(null);
  const [payProofFile, setPayProofFile] = useState<File | null>(null);
  const [payProofPreview, setPayProofPreview] = useState<string>('');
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

  const loadEmployeesAndDir = useCallback(async () => {
    try {
      const [empRes, dirRes, areasRes] = await Promise.all([
        api.getEmployees().catch(() => []),
        api.getBuyersDirectory().catch(() => ({ buyers: [] })),
        api.getFieldAreas().catch(() => []),
      ]);
      setEmployees(Array.isArray(empRes) ? empRes : empRes?.employees || []);
      setBuyerDirectory(dirRes?.buyers || []);
      setFieldAreasList(Array.isArray(areasRes) ? areasRes : []);
    } catch {}
  }, []);

  const loadBuyersList = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {
        sortBy: buyerFilters.sortBy,
        sortOrder: buyerFilters.sortOrder,
      };
      if (buyerFilters.search.trim()) params.search = buyerFilters.search.trim();
      if (buyerFilters.area !== 'ALL') params.area = buyerFilters.area;
      if (buyerFilters.assignedEmployeeId && buyerFilters.assignedEmployeeId !== 'ALL') {
        params.assignedEmployeeId = buyerFilters.assignedEmployeeId;
      }
      if (buyerFilters.status !== 'ALL') params.status = buyerFilters.status;
      if (buyerFilters.outstandingOnly) params.outstandingOnly = 'true';
      if (buyerFilters.fromDate) params.fromDate = buyerFilters.fromDate;
      if (buyerFilters.toDate) params.toDate = buyerFilters.toDate;
      const res = await api.getAllBuyersAdmin(params);
      setBuyersResp(res);
    } catch (err: any) {
      if (err?.status !== 401) {
        notifyRef.current(err.message || 'Failed to load buyers');
      }
    } finally {
      setLoading(false);
    }
  }, [buyerFilters]);

  const loadTransferHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (transferHistoryFilters.search.trim()) params.search = transferHistoryFilters.search.trim();
      if (transferHistoryFilters.previousEmployeeId !== 'ALL') params.previousEmployeeId = transferHistoryFilters.previousEmployeeId;
      if (transferHistoryFilters.newEmployeeId !== 'ALL') params.newEmployeeId = transferHistoryFilters.newEmployeeId;
      if (transferHistoryFilters.transferType !== 'ALL') params.transferType = transferHistoryFilters.transferType;
      if (transferHistoryFilters.fromDate) params.fromDate = transferHistoryFilters.fromDate;
      if (transferHistoryFilters.toDate) params.toDate = transferHistoryFilters.toDate;
      const res = await api.getCustomerTransferHistoryAdmin(params);
      setTransferHistoryResp(res);
    } catch (err: any) {
      if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load transfer history');
    } finally {
      setLoading(false);
    }
  }, [transferHistoryFilters]);

  const loadAreaManagementData = useCallback(async () => {
    setLoading(true);
    try {
      const [areasRes, histRes] = await Promise.all([
        api.getFieldAreas(),
        api.getAreaAssignmentHistory().catch(() => ({ history: [], employeeAllocations: [], conflicts: [] })),
      ]);
      setFieldAreasList(Array.isArray(areasRes) ? areasRes : []);
      setAreaHistoryData(histRes);
    } catch (err: any) {
      if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load Area Management data');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSectionData = useCallback(async () => {
    if (section === 'All Buyers' || section === 'Buyer Accounts') {
      await loadBuyersList();
    } else if (section === 'Area Management') {
      await loadAreaManagementData();
    } else if (section === 'Transfer History') {
      await loadTransferHistory();
    } else if (section === 'Add Buyer') {
      await loadEmployeesAndDir();
    } else if (section === 'Buyer Transactions') {
      setLoading(true);
      try {
        const params: Record<string, string> = {};
        if (txFilters.buyerId !== 'ALL') params.buyerId = txFilters.buyerId;
        if (txFilters.fromDate) params.fromDate = txFilters.fromDate;
        if (txFilters.toDate) params.toDate = txFilters.toDate;
        if (txFilters.paymentStatus !== 'ALL') params.paymentStatus = txFilters.paymentStatus;
        if (txFilters.search.trim()) params.search = txFilters.search.trim();
        const txRes = await api.getAllBuyerTransactionsAdmin(params);
        setTransactionsResp(txRes);
      } catch (err: any) {
        if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load transactions');
      } finally {
        setLoading(false);
      }
    } else if (section === 'Buyer Bills & Invoices') {
      setLoading(true);
      try {
        const params: Record<string, string> = {};
        if (billFilters.buyerId !== 'ALL') params.buyerId = billFilters.buyerId;
        if (billFilters.status !== 'ALL') params.status = billFilters.status;
        if (billFilters.search.trim()) params.search = billFilters.search.trim();
        const bRes = await api.getAllBuyerBillsAdmin(params);
        setBillsResp(bRes);
      } catch (err: any) {
        if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load bills');
      } finally {
        setLoading(false);
      }
    } else if (section === 'Buyer Payments') {
      setLoading(true);
      try {
        const params: Record<string, string> = {};
        if (payFilters.buyerId !== 'ALL') params.buyerId = payFilters.buyerId;
        if (payFilters.paymentMode !== 'ALL') params.paymentMode = payFilters.paymentMode;
        if (payFilters.search.trim()) params.search = payFilters.search.trim();
        const pRes = await api.getAllBuyerPaymentsAdmin(params);
        setPaymentsResp(pRes);
      } catch (err: any) {
        if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load payments');
      } finally {
        setLoading(false);
      }
    } else if (section === 'Outstanding Dues') {
      setLoading(true);
      try {
        const res = await api.getAllOutstandingDuesAdmin();
        setDuesResp(res);
      } catch (err: any) {
        if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load outstanding dues');
      } finally {
        setLoading(false);
      }
    } else if (section === 'Buyer Analytics' || section === 'Buyer Business Reports') {
      setLoading(true);
      try {
        const params: Record<string, string> = {};
        if (analyticsFilter.fromDate) params.fromDate = analyticsFilter.fromDate;
        if (analyticsFilter.toDate) params.toDate = analyticsFilter.toDate;
        if (analyticsFilter.area !== 'ALL') params.area = analyticsFilter.area;
        const aRes = await api.getBuyerAnalyticsAdmin(params);
        setAnalyticsResp(aRes);
      } catch (err: any) {
        if (err?.status !== 401) notifyRef.current(err.message || 'Failed to load analytics');
      } finally {
        setLoading(false);
      }
    }
  }, [section, loadBuyersList, loadAreaManagementData, loadTransferHistory, loadEmployeesAndDir, txFilters, billFilters, payFilters, analyticsFilter]);

  useEffect(() => {
    loadEmployeesAndDir();
  }, [loadEmployeesAndDir]);

  useEffect(() => {
    loadSectionData();
  }, [loadSectionData]);

  useEffect(() => {
    const onLiveSync = (e: any) => {
      if (e?.detail?.type === 'BUYER_UPDATED') {
        loadSectionData();
      }
    };
    window.addEventListener('safal_live_sync', onLiveSync);
    return () => window.removeEventListener('safal_live_sync', onLiveSync);
  }, [loadSectionData]);

  const openBuyerDetail = async (buyerId: string, dates = detailDateFilter) => {
    setDetailBuyerId(buyerId);
    setDetailLoading(true);
    try {
      const clean: Record<string, string> = {};
      if (dates.fromDate) clean.fromDate = dates.fromDate;
      if (dates.toDate) clean.toDate = dates.toDate;
      const res = await api.getBuyerDetailAdmin(buyerId, clean);
      setDetailData(res);
    } catch (err: any) {
      onNotify(err.message || 'Failed to fetch buyer detail view');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCreateBuyer = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAadhar = addForm.aadharNumber.replace(/\D/g, '');
    const cleanPan = addForm.panNumber.trim().toUpperCase();
    if (!/^\d{12}$/.test(cleanAadhar)) {
      onNotify('Valid 12-digit Aadhaar Card number is mandatory');
      return;
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      onNotify('Valid 10-character PAN Card number is mandatory (e.g. ABCDE1234F)');
      return;
    }
    setSubmitting(true);
    setCreatedCredentials(null);
    try {
      let payload: any;
      if (addAadharDoc || addPanDoc || addMarketCertDoc) {
        const fd = new FormData();
        Object.entries({ ...addForm, aadharNumber: cleanAadhar, panNumber: cleanPan }).forEach(([k, v]) => {
          if (v !== undefined && v !== null) fd.append(k, String(v));
        });
        if (addAadharDoc) fd.append('aadharDoc', addAadharDoc);
        if (addPanDoc) fd.append('panDoc', addPanDoc);
        if (addMarketCertDoc) fd.append('marketCertDoc', addMarketCertDoc);
        payload = fd;
      } else {
        payload = { ...addForm, aadharNumber: cleanAadhar, panNumber: cleanPan };
      }
      const res = await api.createBuyerAdmin(payload);
      setCreatedCredentials(res.credentials);
      onNotify(res.message || 'Buyer account created successfully!');
      setAddForm(emptyBuyerForm);
      setAddAadharDoc(null);
      setAddPanDoc(null);
      setAddMarketCertDoc(null);
      loadBuyersList();
    } catch (err: any) {
      onNotify(err.message || 'Failed to register buyer');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEditBuyer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBuyer) return;
    const cleanAadhar = String(editingBuyer.aadharNumber || '').replace(/\D/g, '');
    const cleanPan = String(editingBuyer.panNumber || '').trim().toUpperCase();
    if (cleanAadhar && !/^\d{12}$/.test(cleanAadhar)) {
      onNotify('Aadhaar Card number must be 12 digits');
      return;
    }
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      onNotify('PAN Card number must match 10-character format (e.g. ABCDE1234F)');
      return;
    }
    const cleanNewPassword = String(editingBuyer.newPassword || '').trim();
    if (cleanNewPassword && cleanNewPassword.length < 6) {
      onNotify('New password must be at least 6 characters');
      return;
    }
    setSubmitting(true);
    try {
      let payload: any;
      if (editAadharDoc || editPanDoc || editMarketCertDoc) {
        const fd = new FormData();
        const fields = [
          'businessName', 'contactPerson', 'mobile', 'email', 'address', 'area', 'villageTown', 'mandal', 'district', 'city', 'fieldAreaId',
          'gstNumber', 'marketCertNumber', 'category', 'status', 'assignedEmployeeId', 'notes',
        ];
        fields.forEach((f) => fd.append(f, String(editingBuyer[f] ?? '')));
        fd.append('aadharNumber', cleanAadhar);
        fd.append('panNumber', cleanPan);
        if (cleanNewPassword) fd.append('newPassword', cleanNewPassword);
        if (editAadharDoc) fd.append('aadharDoc', editAadharDoc);
        if (editPanDoc) fd.append('panDoc', editPanDoc);
        if (editMarketCertDoc) fd.append('marketCertDoc', editMarketCertDoc);
        payload = fd;
      } else {
        payload = {
          ...editingBuyer,
          aadharNumber: cleanAadhar,
          panNumber: cleanPan,
          ...(cleanNewPassword ? { newPassword: cleanNewPassword } : {}),
        };
      }
      await api.updateBuyerAdmin(editingBuyer.id, payload);
      onNotify('Buyer profile & KYC updated successfully');
      setEditingBuyer(null);
      setEditAadharDoc(null);
      setEditPanDoc(null);
      setEditMarketCertDoc(null);
      loadBuyersList();
      if (detailBuyerId === editingBuyer.id) openBuyerDetail(editingBuyer.id);
    } catch (err: any) {
      onNotify(err.message || 'Failed to update buyer');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (buyer: any) => {
    const next = buyer.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await api.toggleBuyerStatusAdmin(buyer.id, next);
      onNotify(`Buyer ${buyer.businessName} set to ${next}`);
      loadBuyersList();
      if (detailBuyerId === buyer.id) openBuyerDetail(buyer.id);
    } catch (err: any) {
      onNotify(err.message || 'Failed to change status');
    }
  };

  const handleDeleteBuyerOrder = async (opts: {
    id: string;
    label: string;
    buyerId?: string;
    sourceType?: string;
    amount?: number | string;
  }) => {
    if (
      !window.confirm(
        `Permanently delete order/bill "${opts.label}"${opts.amount ? ` (${fmtCurrency(opts.amount)})` : ''}? This will remove it from both Admin and the Buyer Dashboard.`
      )
    ) {
      return;
    }
    try {
      const res = await api.deleteBuyerOrderAdmin(opts.id, opts.sourceType);
      onNotify(res?.message || `Deleted ${opts.label}`);
      loadSectionData();
      loadBuyersList();
      if (detailBuyerId && (!opts.buyerId || detailBuyerId === opts.buyerId)) {
        openBuyerDetail(detailBuyerId);
      }
    } catch (err: any) {
      onNotify(err.message || 'Failed to delete order/bill');
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPwdBuyer || newPwdValue.trim().length < 6) {
      onNotify('Password must be at least 6 characters');
      return;
    }
    setSubmitting(true);
    try {
      await api.resetBuyerPasswordAdmin(resetPwdBuyer.id, newPwdValue.trim());
      onNotify(`Password reset for ${resetPwdBuyer.businessName}`);
      setResetPwdBuyer(null);
      setNewPwdValue('');
    } catch (err: any) {
      onNotify(err.message || 'Failed to reset password');
    } finally {
      setSubmitting(false);
    }
  };

  const openRecordSale = (preselectedBuyerId = '') => {
    setSaleForm({
      buyerId: preselectedBuyerId || buyersResp?.buyers?.[0]?.id || '',
      invoiceDate: new Date().toISOString().split('T')[0],
      dueDate: new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0],
      taxRate: '0',
      freightShipping: '0',
      initialPaidAmount: '0',
      paymentMode: 'BANK_TRANSFER',
      paymentReference: '',
      notes: '',
      items: [{ fruitName: '', variety: 'Grade A', quantity: '10', unit: 'BOX', weightKg: '', rate: '1200' }],
    });
    setSaleBillProof(null);
    setSalePaymentProof(null);
    setShowSaleModal(true);
  };

  const handleRecordSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const normalizedItems = saleForm.items.map((it) => ({
        ...it,
        quantity: Number(it.quantity || 0),
        weightKg: it.weightKg ? Number(it.weightKg) : undefined,
        rate: Number(it.rate || 0),
      }));
      let payload: any;
      if (saleBillProof || salePaymentProof) {
        const fd = new FormData();
        fd.append('buyerId', saleForm.buyerId);
        fd.append('invoiceDate', saleForm.invoiceDate);
        fd.append('dueDate', saleForm.dueDate);
        fd.append('taxRate', String(Number(saleForm.taxRate || 0)));
        fd.append('freightShipping', String(Number(saleForm.freightShipping || 0)));
        fd.append('initialPaidAmount', String(Number(saleForm.initialPaidAmount || 0)));
        fd.append('paymentMode', saleForm.paymentMode);
        fd.append('paymentReference', saleForm.paymentReference);
        fd.append('notes', saleForm.notes);
        fd.append('items', JSON.stringify(normalizedItems));
        if (saleBillProof) fd.append('billProof', saleBillProof);
        if (salePaymentProof) fd.append('paymentProof', salePaymentProof);
        payload = fd;
      } else {
        payload = {
          ...saleForm,
          taxRate: Number(saleForm.taxRate || 0),
          freightShipping: Number(saleForm.freightShipping || 0),
          initialPaidAmount: Number(saleForm.initialPaidAmount || 0),
          items: normalizedItems,
        };
      }
      const res = await api.recordBuyerSaleAdmin(payload);
      onNotify(res.message || 'Buyer sale & bill recorded!');
      setShowSaleModal(false);
      setSaleBillProof(null);
      setSalePaymentProof(null);
      loadSectionData();
      if (detailBuyerId === saleForm.buyerId) openBuyerDetail(saleForm.buyerId);
    } catch (err: any) {
      onNotify(err.message || 'Failed to record sale');
    } finally {
      setSubmitting(false);
    }
  };

  const openRecordPayment = async (preBuyerId = '', preInvoiceId = '', suggestedDue = '') => {
    setPayForm({
      buyerId: preBuyerId || buyersResp?.buyers?.[0]?.id || '',
      invoiceId: preInvoiceId,
      amountPaid: suggestedDue ? String(suggestedDue) : '',
      paymentDate: new Date().toISOString().split('T')[0],
      paymentMode: 'BANK_TRANSFER',
      referenceNumber: '',
      remarks: '',
    });
    setPayProofFile(null);
    setPayProofPreview('');
    setShowPayModal(true);
    if (preBuyerId) {
      try {
        const res = await api.getAllBuyerBillsAdmin({ buyerId: preBuyerId });
        setPayBuyerBills((res.bills || []).filter((b: any) => Number(b.balanceDue || 0) > 0.01));
      } catch {
        setPayBuyerBills([]);
      }
    }
  };

  useEffect(() => {
    if (!showPayModal || !payForm.buyerId) return;
    api
      .getAllBuyerBillsAdmin({ buyerId: payForm.buyerId })
      .then((res) => {
        setPayBuyerBills((res.bills || []).filter((b: any) => Number(b.balanceDue || 0) > 0.01));
      })
      .catch(() => setPayBuyerBills([]));
  }, [showPayModal, payForm.buyerId]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let payload: any;
      if (payProofFile) {
        const fd = new FormData();
        fd.append('buyerId', payForm.buyerId);
        if (payForm.invoiceId) fd.append('invoiceId', payForm.invoiceId);
        fd.append('amountPaid', String(Number(payForm.amountPaid || 0)));
        fd.append('paymentDate', payForm.paymentDate);
        fd.append('paymentMode', payForm.paymentMode);
        fd.append('referenceNumber', payForm.referenceNumber);
        fd.append('remarks', payForm.remarks);
        fd.append('proof', payProofFile);
        payload = fd;
      } else {
        payload = {
          ...payForm,
          invoiceId: payForm.invoiceId || undefined,
          amountPaid: Number(payForm.amountPaid || 0),
        };
      }
      const res = await api.recordBuyerPaymentAdmin(payload);
      onNotify(res.message || 'Payment recorded!');
      setShowPayModal(false);
      setPayProofFile(null);
      setPayProofPreview('');
      loadSectionData();
      if (detailBuyerId === payForm.buyerId) openBuyerDetail(payForm.buyerId);
    } catch (err: any) {
      onNotify(err.message || 'Failed to record payment');
    } finally {
      setSubmitting(false);
    }
  };

  const exportCsv = (filename: string, headers: string[], rows: any[][]) => {
    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`Exported ${filename}`);
  };

  const allBuyersList = buyersResp?.buyers || buyerDirectory || [];
  const activeSalesEmployees = (employees || []).filter((e: any) => e.status === 'ACTIVE');

  const openMapExistingModal = async (customFilters = mapPreviewFilters) => {
    setMapPreviewModalOpen(true);
    setMapPreviewLoading(true);
    try {
      const params: Record<string, string> = {};
      if (customFilters.areaFilter !== 'ALL') params.areaFilter = customFilters.areaFilter;
      if (customFilters.employeeFilter !== 'ALL') params.employeeFilter = customFilters.employeeFilter;
      if (customFilters.statusFilter !== 'ALL') params.statusFilter = customFilters.statusFilter;
      if (customFilters.search.trim()) params.search = customFilters.search.trim();
      const res = await api.previewExistingCustomerMappingAdmin(params);
      setMapPreviewData(res);
      setMapDecisions((prev) => {
        const next: Record<string, { included: boolean; targetEmployeeId: string; fieldAreaId: string; allowOverwrite: boolean }> = { ...prev };
        for (const r of res.rows || []) {
          if (!next[r.buyerId]) {
            next[r.buyerId] = {
              included: r.mappingStatus === 'READY',
              targetEmployeeId: r.suggestedEmployeeId || '',
              fieldAreaId: r.detectedAreaId || '',
              allowOverwrite: false,
            };
          }
        }
        return next;
      });
    } catch (err: any) {
      onNotify(err.message || 'Failed to generate area mapping preview');
    } finally {
      setMapPreviewLoading(false);
    }
  };

  const handleConfirmBulkMapExisting = async () => {
    const rows = mapPreviewData?.rows || [];
    const selectedDecisions = rows
      .map((r: any) => ({ row: r, dec: mapDecisions[r.buyerId] }))
      .filter(({ row, dec }: any) => dec?.included && (dec?.targetEmployeeId || row?.suggestedEmployeeId));

    if (selectedDecisions.length === 0) {
      onNotify('Select at least one customer with a target Sales Employee to confirm mapping.');
      return;
    }

    setMapConfirming(true);
    try {
      const payloadDecisions = selectedDecisions.map(({ row, dec }: any) => ({
        buyerId: row.buyerId,
        targetEmployeeId: dec.targetEmployeeId || row.suggestedEmployeeId,
        fieldAreaId: dec.fieldAreaId || row.detectedAreaId || null,
        allowOverwrite: Boolean(dec.allowOverwrite),
      }));
      const res = await api.confirmExistingCustomerMappingAdmin({
        decisions: payloadDecisions,
        reason: mapReason.trim() || 'Bulk Area-wise Customer Mapping',
      });
      onNotify(res.message || `Mapped ${res.assignedCount} customer(s) cleanly!`);
      setMapPreviewModalOpen(false);
      setMapDecisions({});
      await Promise.all([loadBuyersList(), loadTransferHistory(), loadAreaManagementData()]);
    } catch (err: any) {
      onNotify(err.message || 'Failed to confirm area mapping');
    } finally {
      setMapConfirming(false);
    }
  };

  const handleSaveAreaForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!areaFormModal?.name?.trim()) return;
    setSubmitting(true);
    try {
      if (areaFormModal.mode === 'edit' && areaFormModal.id) {
        await api.updateFieldArea(areaFormModal.id, {
          name: areaFormModal.name.trim(),
          district: areaFormModal.district?.trim() || null,
          state: areaFormModal.state?.trim() || 'Telangana',
          address: areaFormModal.address?.trim() || null,
          isActive: areaFormModal.isActive !== false,
        });
        onNotify(`Area "${areaFormModal.name.trim()}" updated successfully.`);
      } else {
        await api.createFieldArea({
          name: areaFormModal.name.trim(),
          district: areaFormModal.district?.trim() || null,
          state: areaFormModal.state?.trim() || 'Telangana',
          address: areaFormModal.address?.trim() || null,
        });
        onNotify(`Area "${areaFormModal.name.trim()}" added successfully.`);
      }
      setAreaFormModal(null);
      await loadAreaManagementData();
    } catch (err: any) {
      onNotify(err.message || 'Failed to save geographical area');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignAreaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!areaAssignModal?.area || !areaAssignModal.employeeId) return;
    setSubmitting(true);
    try {
      const res = await api.assignFieldArea({
        areaId: areaAssignModal.area.id,
        employeeId: areaAssignModal.employeeId,
        isPrimary: areaAssignModal.isPrimary,
        replaceExisting: areaAssignModal.replaceExisting,
        notes: areaAssignModal.notes.trim() || undefined,
      });
      onNotify(`Assigned "${areaAssignModal.area.name}" to employee cleanly.`);
      setAreaAssignModal(null);
      await loadAreaManagementData();
      if (res?.reassignmentPrompt && res.reassignmentPrompt.affectedBuyersCount > 0) {
        setAreaReassignPrompt({
          ...res.reassignmentPrompt,
          selectedIds: res.reassignmentPrompt.affectedBuyers.map((b: any) => b.id),
          reason: `Area "${res.reassignmentPrompt.areaName}" primary responsibility assigned to ${res.reassignmentPrompt.newEmployeeName}`,
        });
      }
    } catch (err: any) {
      onNotify(err.message || 'Failed to assign area to employee');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolveConflictPrimary = async (areaId: string, primaryEmployeeId: string, removeOthers: boolean) => {
    try {
      const res = await api.resolveAreaConflictPrimary(areaId, {
        primaryEmployeeId,
        removeOtherAssignments: removeOthers,
      });
      onNotify(res.message || 'Area conflict resolved cleanly.');
      await loadAreaManagementData();
      if (res?.reassignmentPrompt && res.reassignmentPrompt.affectedBuyersCount > 0) {
        setAreaReassignPrompt({
          ...res.reassignmentPrompt,
          selectedIds: res.reassignmentPrompt.affectedBuyers.map((b: any) => b.id),
          reason: `Area "${res.reassignmentPrompt.areaName}" conflict resolved; transferring existing customers`,
        });
      }
    } catch (err: any) {
      onNotify(err.message || 'Failed to resolve area conflict');
    }
  };

  const handleConfirmAreaCustomersReassign = async () => {
    if (!areaReassignPrompt || areaReassignPrompt.selectedIds.length === 0) {
      setAreaReassignPrompt(null);
      return;
    }
    setTransferring(true);
    try {
      const res = await api.reassignAreaCustomers(areaReassignPrompt.areaId, {
        employeeId: areaReassignPrompt.newEmployeeId,
        buyerIds: areaReassignPrompt.selectedIds,
        reason: areaReassignPrompt.reason.trim() || undefined,
      });
      onNotify(res.message || 'Existing area customers reassigned cleanly.');
      setAreaReassignPrompt(null);
      await Promise.all([loadAreaManagementData(), loadBuyersList(), loadTransferHistory()]);
    } catch (err: any) {
      onNotify(err.message || 'Failed to reassign existing customers');
    } finally {
      setTransferring(false);
    }
  };

  const openTransferModal = (targets: any[]) => {
    if (!isAdmin) {
      onNotify('Only Admin can transfer customers between employees.');
      return;
    }
    if (!targets || targets.length === 0) {
      onNotify('Select at least one customer to transfer.');
      return;
    }
    const currentSingleEmpId = targets.length === 1 ? targets[0]?.assignedEmployeeId : null;
    const defaultNewEmp =
      activeSalesEmployees.find((e: any) => e.id !== currentSingleEmpId)?.id ||
      activeSalesEmployees[0]?.id ||
      '';
    setTransferError('');
    setTransferForm({
      newEmployeeId: defaultNewEmp,
      reason: '',
      transferNotes: '',
      confirmBulk: targets.length === 1,
    });
    setTransferModalBuyers(targets);
  };

  const handleConfirmCustomerTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferModalBuyers || transferModalBuyers.length === 0) return;
    if (!transferForm.newEmployeeId) {
      setTransferError('Please select the new Sales Employee.');
      return;
    }
    if (transferModalBuyers.length > 1 && !transferForm.confirmBulk) {
      setTransferError('Please confirm the bulk customer transfer checkbox before proceeding.');
      return;
    }

    try {
      setTransferring(true);
      setTransferError('');
      const res = await api.transferCustomersAdmin({
        buyerIds: transferModalBuyers.map((b) => b.id),
        employeeId: transferForm.newEmployeeId,
        reason: transferForm.reason.trim() || undefined,
        transferNotes: transferForm.transferNotes.trim() || undefined,
        transferType: transferModalBuyers.length > 1 ? 'BULK' : 'INDIVIDUAL',
      });
      const failDetail =
        res?.failedBuyers?.length > 0
          ? ` (${res.failedBuyers.map((f: any) => `${f.buyerCode || f.buyerId}: ${f.reason}`).join('; ')})`
          : '';
      onNotify((res?.message || 'Customer transfer completed successfully!') + failDetail);
      setTransferModalBuyers(null);
      setSelectedBuyerIds([]);
      await Promise.all([loadBuyersList(), loadTransferHistory()]);
      if (detailBuyerId && transferModalBuyers.some((b) => b.id === detailBuyerId)) {
        openBuyerDetail(detailBuyerId);
      }
    } catch (err: any) {
      setTransferError(err.message || 'Failed to transfer selected customer(s)');
    } finally {
      setTransferring(false);
    }
  };

  return (
    <div className="space-y-5 pb-12">
      {/* Header + Top Actions */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#064D2B]">
            SAFAL ERP · Buyer Management
          </span>
          <h1 className="text-xl font-bold text-gray-900 mt-0.5">{section}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => openMapExistingModal()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg bg-[#0A2540] hover:bg-[#133b63] text-white cursor-pointer"
            >
              <Layers size={14} /> Map Existing Customers
            </button>
          )}
          <button
            onClick={() => openRecordSale()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white cursor-pointer"
          >
            <Plus size={14} /> Record Buyer Sale &amp; Bill
          </button>
          <button
            onClick={() => openRecordPayment()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#064D2B] text-[#064D2B] hover:bg-emerald-50 cursor-pointer"
          >
            <IndianRupee size={14} /> Record Payment
          </button>
          <button
            onClick={() => setSection('Add Buyer')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer"
          >
            <UserPlus size={14} /> Add Buyer
          </button>
        </div>
      </div>

      {/* Subsection Quick Tabs */}
      <div className="bg-white border border-gray-200 rounded-xl p-2 flex flex-wrap gap-1.5">
        {SECTIONS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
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

      {/* 1. ALL BUYERS */}
      {section === 'All Buyers' && (
        <div className="space-y-4">
          {/* Totals Bar */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl p-3.5">
              <span className="text-[11px] font-semibold text-gray-500">Registered Buyers</span>
              <p className="text-xl font-bold text-gray-900 mt-1">
                {buyersResp?.totals?.totalBuyers || 0}{' '}
                <span className="text-xs font-medium text-emerald-700">({buyersResp?.totals?.activeBuyers || 0} active)</span>
              </p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3.5">
              <span className="text-[11px] font-semibold text-gray-500">Total Purchases</span>
              <p className="text-xl font-bold text-gray-900 mt-1">{fmtCurrency(buyersResp?.totals?.totalPurchases)}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3.5">
              <span className="text-[11px] font-semibold text-gray-500">Total Collected</span>
              <p className="text-xl font-bold text-emerald-700 mt-1">{fmtCurrency(buyersResp?.totals?.totalPaid)}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3.5">
              <span className="text-[11px] font-semibold text-gray-500">Total Outstanding</span>
              <p className="text-xl font-bold text-red-700 mt-1">{fmtCurrency(buyersResp?.totals?.totalOutstanding)}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3.5">
              <span className="text-[11px] font-semibold text-gray-500">Total Boxes Sold</span>
              <p className="text-xl font-bold text-gray-900 mt-1">{Number(buyersResp?.totals?.totalBoxes || 0).toLocaleString('en-IN')}</p>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 text-xs">
            <div className="lg:col-span-2">
              <label className="block font-semibold text-gray-600 mb-1">Search Customer / Mobile / Code</label>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2.5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Name, BUY-001, mobile, city..."
                  value={buyerFilters.search}
                  onChange={(e) => setBuyerFilters({ ...buyerFilters, search: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg pl-7 pr-2.5 py-1.5"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Assigned Sales Employee</label>
              <select
                value={buyerFilters.assignedEmployeeId}
                onChange={(e) => {
                  setSelectedBuyerIds([]);
                  setBuyerFilters({ ...buyerFilters, assignedEmployeeId: e.target.value });
                }}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">All Employees</option>
                <option value="UNASSIGNED">Unassigned Customers Only</option>
                {activeSalesEmployees.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeId})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Area</label>
              <select
                value={buyerFilters.area}
                onChange={(e) => setBuyerFilters({ ...buyerFilters, area: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">All Areas</option>
                {(buyersResp?.areas || []).map((a: string) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Status</label>
              <select
                value={buyerFilters.status}
                onChange={(e) => setBuyerFilters({ ...buyerFilters, status: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">All</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Sort By</label>
              <select
                value={buyerFilters.sortBy}
                onChange={(e) => setBuyerFilters({ ...buyerFilters, sortBy: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="lastPurchaseDate">Last Purchase</option>
                <option value="totalPurchases">Total Purchases</option>
                <option value="totalOutstanding">Outstanding Due</option>
                <option value="totalPaid">Total Paid</option>
                <option value="businessName">Buyer Name</option>
              </select>
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 font-semibold text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={buyerFilters.outstandingOnly}
                  onChange={(e) => setBuyerFilters({ ...buyerFilters, outstandingOnly: e.target.checked })}
                />
                Outstanding Dues Only
              </label>
            </div>
          </div>

          {/* Bulk Selection Toolbar */}
          {isAdmin && selectedBuyerIds.length > 0 && (
            <div className="bg-emerald-50 border-2 border-emerald-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-[#064D2B] text-white font-black">
                  {selectedBuyerIds.length} Selected
                </span>
                <span className="font-bold text-emerald-950">
                  Ready to transfer customer ownership to a new Sales Employee (invoices, dues &amp; area stay intact).
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedBuyerIds([])}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer"
                >
                  Clear Selection
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openTransferModal(
                      allBuyersList.filter((b: any) => selectedBuyerIds.includes(b.id))
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  <ArrowRightLeft size={14} /> Transfer Selected Customers ({selectedBuyerIds.length})
                </button>
              </div>
            </div>
          )}

          {/* Buyers Table */}
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    {isAdmin && (
                      <th className="px-3 py-3 w-9 text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all visible customers"
                          checked={
                            allBuyersList.length > 0 &&
                            allBuyersList.every((b: any) => selectedBuyerIds.includes(b.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedBuyerIds(allBuyersList.map((b: any) => b.id));
                            } else {
                              setSelectedBuyerIds([]);
                            }
                          }}
                          className="rounded border-white/50 cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="px-3 py-3">Customer Name</th>
                    <th className="px-3 py-3">Mobile</th>
                    <th className="px-3 py-3">Village / Town</th>
                    <th className="px-3 py-3">Area</th>
                    <th className="px-3 py-3">Assigned Sales Employee</th>
                    <th className="px-3 py-3 text-right">Total Purchases</th>
                    <th className="px-3 py-3 text-right">Total Paid</th>
                    <th className="px-3 py-3 text-right">Total Outstanding</th>
                    <th className="px-3 py-3 text-right">Boxes</th>
                    <th className="px-3 py-3">Last Purchase</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr><td colSpan={isAdmin ? 13 : 12} className="px-4 py-8 text-center text-gray-500">Loading customers...</td></tr>
                  ) : allBuyersList.length === 0 ? (
                    <tr><td colSpan={isAdmin ? 13 : 12} className="px-4 py-8 text-center text-gray-500">No customers match the current filter.</td></tr>
                  ) : (
                    allBuyersList.map((b: any) => {
                      const isSelected = selectedBuyerIds.includes(b.id);
                      return (
                      <tr key={b.id} className={isSelected ? 'bg-emerald-50/70' : 'hover:bg-gray-50'}>
                        {isAdmin && (
                          <td className="px-3 py-2.5 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Select ${b.businessName}`}
                              checked={isSelected}
                              onChange={(e) => {
                                setSelectedBuyerIds((prev) =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, b.id]))
                                    : prev.filter((id) => id !== b.id)
                                );
                              }}
                              className="rounded border-gray-300 text-[#064D2B] cursor-pointer"
                            />
                          </td>
                        )}
                        <td className="px-3 py-2.5">
                          <button
                            onClick={() => openBuyerDetail(b.id)}
                            className="font-bold text-[#064D2B] hover:underline text-left cursor-pointer"
                          >
                            {b.businessName}
                          </button>
                          <div className="text-[10px] text-gray-500">{b.buyerCode} · {b.contactPerson}</div>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-gray-700">{b.mobile}</td>
                        <td className="px-3 py-2.5 text-gray-600">{b.villageTown || b.city || '—'}</td>
                        <td className="px-3 py-2.5 text-gray-700 font-medium">{b.fieldArea?.name || b.area || '—'}</td>
                        <td className="px-3 py-2.5">
                          {b.assignedEmployee ? (
                            <div>
                              <span className="font-bold text-emerald-900 block">{b.assignedEmployee.fullName}</span>
                              <span className="text-[10px] font-mono text-gray-500">{b.assignedEmployee.employeeId}</span>
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                              Unassigned
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold">{fmtCurrency(b.totalPurchases)}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{fmtCurrency(b.totalPaid)}</td>
                        <td className="px-3 py-2.5 text-right text-red-700 font-bold">{fmtCurrency(b.totalOutstanding)}</td>
                        <td className="px-3 py-2.5 text-right">{b.totalBoxesPurchased || 0}</td>
                        <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(b.lastPurchaseDate)}</td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(b.status)}`}>
                            {b.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => openTransferModal([b])}
                                title="Transfer customer to another Sales Employee"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-400 bg-emerald-50 hover:bg-[#064D2B] hover:text-white text-[#064D2B] font-bold text-[11px] transition cursor-pointer"
                              >
                                <ArrowRightLeft size={12} /> Transfer
                              </button>
                            )}
                            <button
                              onClick={() => openBuyerDetail(b.id)}
                              title="Full Buyer Detail View"
                              className="p-1.5 rounded border border-gray-300 hover:bg-gray-100 text-gray-700 cursor-pointer"
                            >
                              <Eye size={13} />
                            </button>
                            <button
                              onClick={() => {
                                setEditingBuyer({ ...b, assignedEmployeeId: b.assignedEmployeeId || '' });
                                setEditAadharDoc(null);
                                setEditPanDoc(null);
                                setEditMarketCertDoc(null);
                              }}
                              title="Edit Buyer & KYC"
                              className="p-1.5 rounded border border-gray-300 hover:bg-gray-100 text-gray-700 cursor-pointer"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              onClick={() => { setResetPwdBuyer(b); setNewPwdValue(''); }}
                              title="Change / Reset Password"
                              className="p-1.5 rounded border border-gray-300 hover:bg-gray-100 text-gray-700 cursor-pointer"
                            >
                              <KeyRound size={13} />
                            </button>
                            <button
                              onClick={() => openRecordSale(b.id)}
                              title="Record Sale"
                              className="p-1.5 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              onClick={() => openRecordPayment(b.id)}
                              title="Record Payment"
                              className="p-1.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                            >
                              <IndianRupee size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )})
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 1A. AREA MANAGEMENT VIEW */}
      {section === 'Area Management' && (
        <div className="space-y-5">
          <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <MapPin size={18} className="text-[#064D2B]" /> Geographical Area Allocation &amp; Customer Ownership
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Assign primary responsible Sales Employees per area, detect overlapping area conflicts, and map existing customers cleanly.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openMapExistingModal()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0A2540] hover:bg-[#133b63] text-white text-xs font-bold cursor-pointer"
                >
                  <Layers size={14} /> Map Existing Customers
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAreaFormModal({ mode: 'create', name: '', district: '', state: 'Telangana', address: '' })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus size={14} /> Add Area
                </button>
              )}
            </div>
          </div>

          {/* Conflict & Unassigned Area Alert Banner */}
          {(areaHistoryData?.conflicts || []).length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2 text-xs">
              <div className="font-extrabold text-amber-950 flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-700" />
                Area Assignment Attention Required ({areaHistoryData.conflicts.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {areaHistoryData.conflicts.map((c: any) => (
                  <div key={c.areaId} className="bg-white border border-amber-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-gray-900">{c.areaName}</span>{' '}
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-900">
                        {c.issueType === 'CONFLICT' ? 'Multiple Employees Overlap' : 'Unassigned Area'}
                      </span>
                      <div className="text-[11px] text-gray-600 mt-0.5">
                        {c.issueType === 'CONFLICT'
                          ? `Assigned: ${c.employees.map((e: any) => `${e.fullName} (${e.employeeId})`).join(', ')}`
                          : 'No Sales Employee assigned — new customers here remain unassigned.'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Areas Grid / Table */}
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Geographical Area</th>
                    <th className="px-3 py-3">Responsible Sales Employee(s)</th>
                    <th className="px-3 py-3 text-right">Total Customers</th>
                    <th className="px-3 py-3 text-right">Assigned</th>
                    <th className="px-3 py-3 text-right">Unassigned</th>
                    <th className="px-3 py-3">Assignment Status</th>
                    <th className="px-3 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">Loading geographical areas...</td></tr>
                  ) : fieldAreasList.length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">No geographical areas configured yet. Click "Add Area" to begin.</td></tr>
                  ) : (
                    fieldAreasList.map((area: any) => (
                      <tr key={area.id} className="hover:bg-gray-50 align-top">
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-gray-900">{area.name}</div>
                          <div className="text-[10px] text-gray-500">
                            {[area.district, area.state].filter(Boolean).join(', ') || '—'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 space-y-1">
                          {(area.assignedEmployees || []).length === 0 ? (
                            <span className="text-amber-700 font-semibold">No Responsible Employee</span>
                          ) : (
                            (area.assignedEmployees || []).map((ae: any) => (
                              <div key={ae.assignmentId} className="flex items-center gap-1.5 flex-wrap">
                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                  ae.isPrimary || area.assignedEmployees.length === 1
                                    ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                    : 'bg-slate-100 text-slate-700 border-slate-300'
                                }`}>
                                  {ae.employeeName} ({ae.employeeCode})
                                  {(ae.isPrimary || area.assignedEmployees.length === 1) ? ' · Primary' : ''}
                                </span>
                                {isAdmin && area.hasConflict && (
                                  <button
                                    type="button"
                                    onClick={() => handleResolveConflictPrimary(area.id, ae.employeeId, false)}
                                    className="text-[10px] font-bold text-[#0A2540] hover:underline cursor-pointer"
                                    title="Mark as primary responsible employee to resolve conflict"
                                  >
                                    Set Primary
                                  </button>
                                )}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await api.removeFieldAreaAssignment(ae.assignmentId);
                                        onNotify(`Removed ${ae.employeeName} from ${area.name}`);
                                        loadAreaManagementData();
                                      } catch (err: any) {
                                        onNotify(err.message || 'Failed to remove assignment');
                                      }
                                    }}
                                    className="text-rose-600 hover:text-rose-800 text-[10px] font-bold cursor-pointer"
                                  >
                                    ×
                                  </button>
                                )}
                              </div>
                            ))
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold">{area.customerMetrics?.totalCustomers ?? 0}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{area.customerMetrics?.assignedCustomers ?? 0}</td>
                        <td className="px-3 py-2.5 text-right text-amber-700 font-bold">{area.customerMetrics?.unassignedCustomers ?? 0}</td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            area.hasConflict
                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                              : area.responsibleEmployee
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}>
                            {area.hasConflict ? 'Conflict Overlap' : area.responsibleEmployee ? 'Assigned' : 'Unassigned'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap space-x-1">
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setAreaAssignModal({
                                    area,
                                    employeeId: area.responsibleEmployee?.id || activeSalesEmployees[0]?.id || '',
                                    isPrimary: true,
                                    replaceExisting: false,
                                    notes: '',
                                  })
                                }
                                className="px-2.5 py-1 rounded border border-emerald-400 bg-emerald-50 hover:bg-[#064D2B] hover:text-white text-[#064D2B] font-bold text-[11px] cursor-pointer"
                              >
                                Assign Employee
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setAreaFormModal({
                                    mode: 'edit',
                                    id: area.id,
                                    name: area.name,
                                    district: area.district || '',
                                    state: area.state || 'Telangana',
                                    address: area.address || '',
                                    isActive: area.isActive,
                                  })
                                }
                                className="p-1 rounded border border-gray-300 hover:bg-gray-100 text-gray-700 cursor-pointer"
                                title="Edit Area Details"
                              >
                                <Edit3 size={13} />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Employee-wise Area Allocation & Area Assignment History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-1.5">
                <UserCheck size={15} className="text-[#064D2B]" /> Employee-Wise Area Allocation
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Sales Employee</th>
                      <th className="px-2.5 py-2">Allocated Areas</th>
                      <th className="px-2.5 py-2 text-right">Active Customers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(areaHistoryData?.employeeAllocations || []).map((ea: any) => (
                      <tr key={ea.id}>
                        <td className="px-2.5 py-2 font-bold text-gray-900">
                          {ea.fullName}
                          <div className="text-[10px] font-mono text-gray-500">{ea.employeeId}</div>
                        </td>
                        <td className="px-2.5 py-2">
                          {ea.areas.length === 0 ? (
                            <span className="text-gray-400">No areas assigned</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {ea.areas.map((a: any) => (
                                <span key={a.assignmentId} className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10px] font-semibold">
                                  {a.areaName} ({a.customersInArea})
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-bold text-[#064D2B]">{ea.assignedBuyersCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-1.5">
                <History size={15} className="text-[#0A2540]" /> Area Assignment Change History
              </h3>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Date</th>
                      <th className="px-2.5 py-2">Area</th>
                      <th className="px-2.5 py-2">Change</th>
                      <th className="px-2.5 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(areaHistoryData?.history || []).slice(0, 30).map((h: any) => (
                      <tr key={h.id}>
                        <td className="px-2.5 py-2 font-mono text-[10px] text-gray-500 whitespace-nowrap">
                          {new Date(h.changedAt).toLocaleString('en-IN')}
                        </td>
                        <td className="px-2.5 py-2 font-bold text-gray-900">{h.area?.name || '—'}</td>
                        <td className="px-2.5 py-2 text-gray-700">
                          {h.previousEmployeeName || 'Unassigned'} → <strong>{h.newEmployeeName || 'Removed'}</strong>
                        </td>
                        <td className="px-2.5 py-2">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-bold">{h.action}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1B. TRANSFER HISTORY & AUDIT LOG VIEW */}
      {section === 'Transfer History' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs items-end">
            <div className="lg:col-span-2">
              <label className="block font-semibold text-gray-600 mb-1">Search Customer / Employee / Reason</label>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2.5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Customer code, business, previous/new employee..."
                  value={transferHistoryFilters.search}
                  onChange={(e) => setTransferHistoryFilters({ ...transferHistoryFilters, search: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg pl-7 pr-2.5 py-1.5"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">Previous Employee</label>
              <select
                value={transferHistoryFilters.previousEmployeeId}
                onChange={(e) => setTransferHistoryFilters({ ...transferHistoryFilters, previousEmployeeId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">All Previous</option>
                <option value="UNASSIGNED">Unassigned Only</option>
                {employees.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeId})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">New Employee</label>
              <select
                value={transferHistoryFilters.newEmployeeId}
                onChange={(e) => setTransferHistoryFilters({ ...transferHistoryFilters, newEmployeeId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">All New</option>
                {employees.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeId})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">From Date</label>
              <input
                type="date"
                value={transferHistoryFilters.fromDate}
                onChange={(e) => setTransferHistoryFilters({ ...transferHistoryFilters, fromDate: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <label className="block font-semibold text-gray-600 mb-1">To Date</label>
                <input
                  type="date"
                  value={transferHistoryFilters.toDate}
                  onChange={(e) => setTransferHistoryFilters({ ...transferHistoryFilters, toDate: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `safal-customer-transfer-history-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['Date & Time', 'Customer ID', 'Customer Name', 'Area', 'Previous Employee', 'New Employee', 'Type', 'Transferred By', 'Reason', 'Notes', 'Status'],
                    (transferHistoryResp?.history || []).map((h: any) => [
                      new Date(h.transferredAt).toLocaleString('en-IN'),
                      h.customerId,
                      h.customerName,
                      h.area,
                      `${h.previousEmployeeName}${h.previousEmployeeCode ? ` (${h.previousEmployeeCode})` : ''}`,
                      `${h.newEmployeeName}${h.newEmployeeCode ? ` (${h.newEmployeeCode})` : ''}`,
                      h.transferType || 'INDIVIDUAL',
                      h.transferredByAdmin,
                      h.reason,
                      h.transferNotes || '',
                      h.transferStatus,
                    ])
                  )
                }
                className="px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50 font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                title="Export Transfer Audit CSV"
              >
                <Download size={13} /> CSV
              </button>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Transfer Date &amp; Time</th>
                    <th className="px-3 py-3">Customer ID</th>
                    <th className="px-3 py-3">Area</th>
                    <th className="px-3 py-3">Previous Employee</th>
                    <th className="px-3 py-3">New Employee</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3">Transferred By Admin</th>
                    <th className="px-3 py-3">Transfer Reason &amp; Notes</th>
                    <th className="px-3 py-3 text-center">Transfer Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500">Loading transfer audit history...</td></tr>
                  ) : (transferHistoryResp?.history || []).length === 0 ? (
                    <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500">No customer transfers recorded yet.</td></tr>
                  ) : (
                    (transferHistoryResp?.history || []).map((h: any) => (
                      <tr key={h.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-mono text-gray-700 whitespace-nowrap">
                          {new Date(h.transferredAt).toLocaleString('en-IN')}
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => openBuyerDetail(h.buyerId)}
                            className="font-bold text-[#064D2B] hover:underline text-left cursor-pointer"
                          >
                            {h.customerName}
                          </button>
                          <div className="text-[10px] font-mono text-gray-500">{h.customerId}</div>
                        </td>
                        <td className="px-3 py-2.5 text-gray-600">{h.area}</td>
                        <td className="px-3 py-2.5 text-gray-700">
                          <span className="font-semibold block">{h.previousEmployeeName}</span>
                          {h.previousEmployeeCode && (
                            <span className="text-[10px] font-mono text-gray-400">{h.previousEmployeeCode}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="font-bold text-emerald-900 block">{h.newEmployeeName}</span>
                          {h.newEmployeeCode && (
                            <span className="text-[10px] font-mono text-gray-500">{h.newEmployeeCode}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold text-[10px]">
                            {h.transferType || 'INDIVIDUAL'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-gray-800">{h.transferredByAdmin}</td>
                        <td className="px-3 py-2.5 text-gray-600 max-w-xs">
                          <div>{h.reason}</div>
                          {h.transferNotes && (
                            <div className="text-[10px] text-gray-500 italic mt-0.5">{h.transferNotes}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(h.transferStatus)}`}>
                            {h.transferStatus}
                          </span>
                          <span className="block text-[9px] text-gray-500 mt-0.5 font-mono">
                            {h.isActive ? 'Current Owner' : h.assignmentStatus}
                          </span>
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

      {/* 2. ADD BUYER */}
      {section === 'Add Buyer' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateBuyer} className="lg:col-span-2 bg-white border border-gray-200 rounded-xl p-5 space-y-4 text-xs">
            <h2 className="text-base font-bold text-gray-900 border-b border-gray-200 pb-2">
              Register New SAFAL Buyer &amp; Issue Portal Login
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Buyer / Business Name *</label>
                <input
                  type="text"
                  required
                  value={addForm.businessName}
                  onChange={(e) => setAddForm({ ...addForm, businessName: e.target.value })}
                  placeholder="e.g. Sri Venkateswara Fruit Traders"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Owner / Contact Person *</label>
                <input
                  type="text"
                  required
                  value={addForm.contactPerson}
                  onChange={(e) => setAddForm({ ...addForm, contactPerson: e.target.value })}
                  placeholder="e.g. Srinivas Rao"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Mobile Number (Unique Login ID) *</label>
                <input
                  type="text"
                  required
                  value={addForm.mobile}
                  onChange={(e) => setAddForm({ ...addForm, mobile: e.target.value })}
                  placeholder="e.g. 9876543210"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  placeholder="buyer@company.com"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Registered Geographical Area (Auto-Assign)</label>
                <select
                  value={addForm.fieldAreaId}
                  onChange={(e) => {
                    const selected = fieldAreasList.find((a: any) => a.id === e.target.value);
                    setAddForm({
                      ...addForm,
                      fieldAreaId: e.target.value,
                      area: selected ? selected.name : addForm.area,
                      district: selected?.district || addForm.district,
                    });
                  }}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">-- Match automatically from Area / Village --</option>
                  {fieldAreasList.map((fa: any) => (
                    <option key={fa.id} value={fa.id}>
                      {fa.name}{fa.responsibleEmployee ? ` (${fa.responsibleEmployee.fullName})` : fa.hasConflict ? ' [Conflict Overlap]' : ' [Unassigned Area]'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Area / Market</label>
                <input
                  type="text"
                  value={addForm.area}
                  onChange={(e) => setAddForm({ ...addForm, area: e.target.value })}
                  placeholder="e.g. Batasingaram Fruit Market"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Village / Town</label>
                <input
                  type="text"
                  value={addForm.villageTown}
                  onChange={(e) => setAddForm({ ...addForm, villageTown: e.target.value })}
                  placeholder="e.g. Parkal"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">City</label>
                <input
                  type="text"
                  value={addForm.city}
                  onChange={(e) => setAddForm({ ...addForm, city: e.target.value })}
                  placeholder="e.g. Warangal"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Mandal</label>
                <input
                  type="text"
                  value={addForm.mandal}
                  onChange={(e) => setAddForm({ ...addForm, mandal: e.target.value })}
                  placeholder="e.g. Parkal Mandal"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">District</label>
                <input
                  type="text"
                  value={addForm.district}
                  onChange={(e) => setAddForm({ ...addForm, district: e.target.value })}
                  placeholder="e.g. Hanamkonda"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-gray-700 mb-1">Business Address</label>
                <input
                  type="text"
                  value={addForm.address}
                  onChange={(e) => setAddForm({ ...addForm, address: e.target.value })}
                  placeholder="Shop #, Mandi Yard, Road, Landmark"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">GST Number (Optional)</label>
                <input
                  type="text"
                  value={addForm.gstNumber}
                  onChange={(e) => setAddForm({ ...addForm, gstNumber: e.target.value.toUpperCase() })}
                  placeholder="e.g. 36AABCS1429M1Z5"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 uppercase"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Buyer Category</label>
                <select
                  value={addForm.category}
                  onChange={(e) => setAddForm({ ...addForm, category: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value="WHOLESALER">Wholesaler</option>
                  <option value="RETAILER">Retailer</option>
                  <option value="DISTRIBUTOR">Distributor</option>
                  <option value="SUPERMARKET">Supermarket / Chain</option>
                  <option value="EXPORTER">Exporter</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Account Status</label>
                <select
                  value={addForm.status}
                  onChange={(e) => setAddForm({ ...addForm, status: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value="ACTIVE">Active (Login Enabled)</option>
                  <option value="INACTIVE">Inactive (Suspended)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Registration Date</label>
                <input
                  type="date"
                  value={addForm.registrationDate}
                  onChange={(e) => setAddForm({ ...addForm, registrationDate: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Assigned Staff (Optional)</label>
                <select
                  value={addForm.assignedEmployeeId}
                  onChange={(e) => setAddForm({ ...addForm, assignedEmployeeId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value="">-- Central / Unassigned --</option>
                  {employees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Initial Portal Password (default: buyer1234)</label>
                <input
                  type="text"
                  minLength={6}
                  value={addForm.password}
                  onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                  placeholder="Min 6 chars or leave blank for buyer1234"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>

              {/* Mandatory KYC & Optional Market Certificate */}
              <div className="sm:col-span-2 bg-emerald-50/50 border border-emerald-200 rounded-xl p-4 space-y-3 mt-1">
                <h3 className="text-xs font-bold text-[#064D2B] uppercase tracking-wider">
                  KYC &amp; Market Verification Documents
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-gray-800 mb-1">Aadhaar Card Number (12 Digits) *</label>
                    <input
                      type="text"
                      required
                      maxLength={12}
                      value={addForm.aadharNumber}
                      onChange={(e) => setAddForm({ ...addForm, aadharNumber: e.target.value.replace(/\D/g, '').slice(0, 12) })}
                      placeholder="12-digit Aadhaar (Mandatory)"
                      className="w-full border border-gray-300 bg-white rounded-lg px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-gray-800 mb-1">Aadhaar Card Photo / PDF (Optional Copy)</label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setAddAadharDoc(e.target.files?.[0] || null)}
                      className="w-full border border-gray-300 bg-white rounded-lg px-2.5 py-1.5 text-[11px]"
                    />
                    {addAadharDoc && <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">Attached: {addAadharDoc.name}</p>}
                  </div>
                  <div>
                    <label className="block font-semibold text-gray-800 mb-1">PAN Card Number (10 Chars) *</label>
                    <input
                      type="text"
                      required
                      maxLength={10}
                      value={addForm.panNumber}
                      onChange={(e) => setAddForm({ ...addForm, panNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })}
                      placeholder="e.g. ABCDE1234F (Mandatory)"
                      className="w-full border border-gray-300 bg-white rounded-lg px-3 py-2 font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-gray-800 mb-1">PAN Card Photo / PDF (Optional Copy)</label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setAddPanDoc(e.target.files?.[0] || null)}
                      className="w-full border border-gray-300 bg-white rounded-lg px-2.5 py-1.5 text-[11px]"
                    />
                    {addPanDoc && <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">Attached: {addPanDoc.name}</p>}
                  </div>
                  <div>
                    <label className="block font-semibold text-gray-700 mb-1">Fruit / Agriculture Market Certificate # (Optional)</label>
                    <input
                      type="text"
                      value={addForm.marketCertNumber}
                      onChange={(e) => setAddForm({ ...addForm, marketCertNumber: e.target.value.toUpperCase() })}
                      placeholder="APMC / Mandi License # (Optional)"
                      className="w-full border border-gray-300 bg-white rounded-lg px-3 py-2 uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-gray-700 mb-1">Fruit / Agriculture Market Certificate Upload (Optional)</label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setAddMarketCertDoc(e.target.files?.[0] || null)}
                      className="w-full border border-gray-300 bg-white rounded-lg px-2.5 py-1.5 text-[11px]"
                    />
                    {addMarketCertDoc && <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">Attached: {addMarketCertDoc.name}</p>}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Creating Buyer...' : 'Register Buyer Account'}
              </button>
            </div>
          </form>

          <div className="space-y-4">
            {createdCredentials ? (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs space-y-2">
                <div className="font-bold text-[#064D2B] flex items-center gap-1.5 text-sm">
                  <CheckCircle2 size={16} /> Buyer Credentials Ready
                </div>
                <p className="text-gray-700">Share these read-only portal login details with the buyer:</p>
                <div className="bg-white border border-emerald-200 rounded-lg p-3 space-y-1 font-mono text-[11px]">
                  <div>Buyer Code: <strong>{createdCredentials.buyerCode}</strong></div>
                  <div>Login Email: <strong>{createdCredentials.loginEmail}</strong></div>
                  <div>Mobile Login: <strong>{createdCredentials.mobile}</strong></div>
                  <div>Password: <strong>{createdCredentials.temporaryPassword}</strong></div>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-gray-200 rounded-xl p-4 text-xs text-gray-600 space-y-2">
                <h3 className="font-bold text-gray-900">Duplicate Protection &amp; Access Rules</h3>
                <ul className="list-disc pl-4 space-y-1">
                  <li>Mobile numbers and login emails are checked for duplicates before account creation.</li>
                  <li>Buyers can log in using their Buyer Code (e.g. BUYER-450), mobile number, or email.</li>
                  <li>Buyers get read-only access strictly to their own bills, payments, dues, and fruit purchases.</li>
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. BUYER ACCOUNTS */}
      {section === 'Buyer Accounts' && (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900">Buyer Portal Credentials &amp; Account Status</h2>
            <button onClick={loadBuyersList} className="text-xs font-semibold text-[#064D2B] cursor-pointer flex items-center gap-1">
              <RefreshCw size={12} /> Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#064D2B] text-white font-semibold">
                <tr>
                  <th className="px-3 py-3">Buyer Code</th>
                  <th className="px-3 py-3">Business &amp; Owner</th>
                  <th className="px-3 py-3">Login Email / Mobile</th>
                  <th className="px-3 py-3">Assigned Staff</th>
                  <th className="px-3 py-3">Last Login</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-center">Account Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {allBuyersList.map((b: any) => (
                  <tr key={b.id} className="hover:bg-gray-50">
                    <td className="px-3 py-2.5 font-bold text-[#064D2B]">{b.buyerCode}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-gray-900">{b.businessName}</div>
                      <div className="text-[10px] text-gray-500">{b.contactPerson} · {b.category}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-gray-800">{b.user?.email || b.email || '—'}</div>
                      <div className="text-[10px] text-gray-500">{b.mobile}</div>
                    </td>
                    <td className="px-3 py-2.5 text-gray-700">{b.assignedEmployee?.fullName || 'Central Desk'}</td>
                    <td className="px-3 py-2.5 text-gray-600">{fmtDate(b.user?.lastLoginAt)}</td>
                    <td className="px-3 py-2.5">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(b.status)}`}>
                        {b.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => setEditingBuyer({ ...b, assignedEmployeeId: b.assignedEmployeeId || '' })}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-gray-300 hover:bg-gray-100 cursor-pointer"
                        >
                          <Edit3 size={11} /> Edit
                        </button>
                        <button
                          onClick={() => { setResetPwdBuyer(b); setNewPwdValue(''); }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-gray-300 hover:bg-gray-100 cursor-pointer"
                        >
                          <KeyRound size={11} /> Reset Password
                        </button>
                        <button
                          onClick={() => handleToggleStatus(b)}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                            b.status === 'ACTIVE'
                              ? 'border-red-300 text-red-700 hover:bg-red-50'
                              : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          <Power size={11} /> {b.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. BUYER TRANSACTIONS */}
      {section === 'Buyer Transactions' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
            <select
              value={txFilters.buyerId}
              onChange={(e) => setTxFilters({ ...txFilters, buyerId: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            >
              <option value="ALL">All Buyers</option>
              {allBuyersList.map((b: any) => (
                <option key={b.id} value={b.id}>{b.businessName} ({b.buyerCode})</option>
              ))}
            </select>
            <input type="date" value={txFilters.fromDate} onChange={(e) => setTxFilters({ ...txFilters, fromDate: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5" />
            <input type="date" value={txFilters.toDate} onChange={(e) => setTxFilters({ ...txFilters, toDate: e.target.value })} className="border border-gray-300 rounded-lg px-2.5 py-1.5" />
            <select
              value={txFilters.paymentStatus}
              onChange={(e) => setTxFilters({ ...txFilters, paymentStatus: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            >
              <option value="ALL">All Payment Statuses</option>
              <option value="PAID">Paid</option>
              <option value="PARTIAL">Partial</option>
              <option value="PENDING">Pending</option>
              <option value="OVERDUE">Overdue</option>
            </select>
            <input
              type="text"
              placeholder="Search bill # or fruit..."
              value={txFilters.search}
              onChange={(e) => setTxFilters({ ...txFilters, search: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            />
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Bill / Txn #</th>
                    <th className="px-3 py-3">Buyer</th>
                    <th className="px-3 py-3">Date</th>
                    <th className="px-3 py-3">Fruits</th>
                    <th className="px-3 py-3 text-right">Boxes</th>
                    <th className="px-3 py-3 text-right">Total</th>
                    <th className="px-3 py-3 text-right">Paid</th>
                    <th className="px-3 py-3 text-right">Due</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(transactionsResp?.transactions || []).map((t: any) => (
                    <tr key={`${t.buyerId}-${t.id}`} className="hover:bg-gray-50">
                      <td className="px-3 py-2.5 font-bold text-[#064D2B] whitespace-nowrap">{t.billNumber}</td>
                      <td className="px-3 py-2.5">
                        <button onClick={() => openBuyerDetail(t.buyerId)} className="font-semibold text-gray-900 hover:underline cursor-pointer">
                          {t.buyerName}
                        </button>
                        <div className="text-[10px] text-gray-500">{t.buyerCode}</div>
                      </td>
                      <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(t.date)}</td>
                      <td className="px-3 py-2.5 max-w-[180px] truncate">{t.fruitsSummary}</td>
                      <td className="px-3 py-2.5 text-right">{t.totalBoxes}</td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="font-bold">{fmtCurrency(t.totalAmount)}</div>
                        {Number(t.safalMarkupAmount || 0) > 0 && (
                          <div className="text-[10px] text-emerald-800 whitespace-nowrap">
                            Base {fmtCurrency(t.baseSubtotal)} + 3% ({fmtCurrency(t.safalMarkupAmount)})
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{fmtCurrency(t.amountPaid)}</td>
                      <td className="px-3 py-2.5 text-right text-red-700 font-bold">{fmtCurrency(t.outstandingBalance)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(t.paymentStatus)}`}>{t.paymentStatus}</span>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {(t.billProofUrl || (t.payments || []).some((p: any) => p.proofUrl)) && (
                            <button
                              onClick={() => {
                                const list: any[] = [];
                                if (t.billProofUrl) {
                                  list.push({
                                    id: `bill-${t.id}`,
                                    url: t.billProofUrl,
                                    amount: t.totalAmount,
                                    paymentMode: 'BILL_COPY',
                                    notes: `Bill Proof for ${t.billNumber}`,
                                    submittedBy: t.recordedBy || 'SAFAL Billing',
                                    submittedAt: t.date,
                                  });
                                }
                                for (const p of t.payments || []) {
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
                                  orderNumber: t.billNumber,
                                  supplierName: t.buyerName,
                                  amount: t.amountPaid,
                                  pendingAmount: t.outstandingBalance,
                                  proofs: list,
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                            >
                              <ImageIcon size={11} /> Proof
                            </button>
                          )}
                          {t.outstandingBalance > 0.01 && t.invoiceId && (
                            <button
                              onClick={() => openRecordPayment(t.buyerId, t.invoiceId, String(t.outstandingBalance))}
                              className="px-2 py-1 text-[11px] font-semibold rounded bg-[#064D2B] text-white hover:bg-[#087A3E] cursor-pointer"
                            >
                              Collect Pay
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleDeleteBuyerOrder({
                                id: t.invoiceId || t.fieldOrderId || t.purchaseOrderId || t.id,
                                label: t.billNumber,
                                buyerId: t.buyerId,
                                sourceType: t.sourceType,
                                amount: t.totalAmount,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                            title="Delete order/bill from Admin & Buyer Portal"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 5. BUYER BILLS & INVOICES */}
      {section === 'Buyer Bills & Invoices' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <select
              value={billFilters.buyerId}
              onChange={(e) => setBillFilters({ ...billFilters, buyerId: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            >
              <option value="ALL">All Buyers</option>
              {allBuyersList.map((b: any) => (
                <option key={b.id} value={b.id}>{b.businessName} ({b.buyerCode})</option>
              ))}
            </select>
            <select
              value={billFilters.status}
              onChange={(e) => setBillFilters({ ...billFilters, status: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            >
              <option value="ALL">All Invoice Statuses</option>
              <option value="PENDING">Pending</option>
              <option value="PARTIALLY_PAID">Partially Paid</option>
              <option value="PAID">Paid</option>
              <option value="OVERDUE">Overdue</option>
            </select>
            <input
              type="text"
              placeholder="Search Invoice # or Party..."
              value={billFilters.search}
              onChange={(e) => setBillFilters({ ...billFilters, search: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            />
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Invoice #</th>
                    <th className="px-3 py-3">Buyer</th>
                    <th className="px-3 py-3">Bill Date</th>
                    <th className="px-3 py-3">Due Date</th>
                    <th className="px-3 py-3 text-right">Grand Total</th>
                    <th className="px-3 py-3 text-right">Paid</th>
                    <th className="px-3 py-3 text-right">Balance Due</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(billsResp?.bills || []).map((inv: any) => (
                    <tr key={inv.id} className="hover:bg-gray-50">
                      <td className="px-3 py-2.5 font-bold text-[#064D2B]">{inv.invoiceNumber}</td>
                      <td className="px-3 py-2.5 font-semibold text-gray-800">{inv.buyer?.businessName || inv.partyName}</td>
                      <td className="px-3 py-2.5 text-gray-600">{fmtDate(inv.invoiceDate)}</td>
                      <td className="px-3 py-2.5 text-gray-600">{fmtDate(inv.dueDate)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="font-bold">{fmtCurrency(inv.grandTotal)}</div>
                        {Number(inv.safalMarkupAmount || 0) > 0 && (
                          <div className="text-[10px] text-emerald-800 whitespace-nowrap">
                            Base {fmtCurrency(inv.baseSubtotal)} + 3% ({fmtCurrency(inv.safalMarkupAmount)})
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{fmtCurrency(inv.amountPaid)}</td>
                      <td className="px-3 py-2.5 text-right text-red-700 font-bold">{fmtCurrency(inv.balanceDue)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(inv.status)}`}>{inv.status}</span>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {(inv.billProofUrl || (inv.payments || []).some((p: any) => p.proofUrl)) && (
                            <button
                              onClick={() => {
                                const list: any[] = [];
                                if (inv.billProofUrl) {
                                  list.push({
                                    id: `bill-${inv.id}`,
                                    url: inv.billProofUrl,
                                    amount: inv.grandTotal,
                                    paymentMode: 'BILL_COPY',
                                    notes: `Bill Proof for ${inv.invoiceNumber}`,
                                    submittedBy: inv.createdByName || 'SAFAL Billing',
                                    submittedAt: inv.invoiceDate,
                                  });
                                }
                                for (const p of inv.payments || []) {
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
                                  orderNumber: inv.invoiceNumber,
                                  supplierName: inv.buyer?.businessName || inv.partyName,
                                  amount: inv.amountPaid,
                                  pendingAmount: inv.balanceDue,
                                  proofs: list,
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                            >
                              <ImageIcon size={11} /> Proof
                            </button>
                          )}
                          <button
                            onClick={() => window.open(api.downloadBuyerBillPdfUrl(inv.id, true), '_blank', 'noopener,noreferrer')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-gray-300 hover:bg-gray-100 cursor-pointer"
                          >
                            <Download size={11} /> PDF
                          </button>
                          {Number(inv.balanceDue || 0) > 0.01 && (
                            <button
                              onClick={() => openRecordPayment(inv.buyerId, inv.id, String(inv.balanceDue))}
                              className="px-2 py-1 text-[11px] font-semibold rounded bg-[#064D2B] text-white cursor-pointer"
                            >
                              Record Pay
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleDeleteBuyerOrder({
                                id: inv.id,
                                label: inv.invoiceNumber,
                                buyerId: inv.buyerId,
                                sourceType: 'INVOICE',
                                amount: inv.grandTotal,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                            title="Delete bill/invoice from Admin & Buyer Portal"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. BUYER PAYMENTS */}
      {section === 'Buyer Payments' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <select
              value={payFilters.buyerId}
              onChange={(e) => setPayFilters({ ...payFilters, buyerId: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            >
              <option value="ALL">All Buyers</option>
              {allBuyersList.map((b: any) => (
                <option key={b.id} value={b.id}>{b.businessName} ({b.buyerCode})</option>
              ))}
            </select>
            <select
              value={payFilters.paymentMode}
              onChange={(e) => setPayFilters({ ...payFilters, paymentMode: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            >
              <option value="ALL">All Payment Modes</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="UPI">UPI</option>
              <option value="CASH">Cash</option>
              <option value="CHEQUE">Cheque</option>
              <option value="RTGS">RTGS</option>
              <option value="NEFT">NEFT</option>
            </select>
            <input
              type="text"
              placeholder="Search ref, bill #, or buyer..."
              value={payFilters.search}
              onChange={(e) => setPayFilters({ ...payFilters, search: e.target.value })}
              className="border border-gray-300 rounded-lg px-2.5 py-1.5"
            />
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-200 flex justify-between items-center">
              <h2 className="text-sm font-bold text-gray-900">Buyer Payments Ledger</h2>
              <span className="text-xs font-bold text-emerald-700">Total Collected: {fmtCurrency(paymentsResp?.totalCollected)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Date</th>
                    <th className="px-3 py-3">Payment Ref</th>
                    <th className="px-3 py-3">Buyer</th>
                    <th className="px-3 py-3">Related Bill</th>
                    <th className="px-3 py-3 text-right">Amount Paid</th>
                    <th className="px-3 py-3">Mode</th>
                    <th className="px-3 py-3">Recorded By</th>
                    <th className="px-3 py-3">Remarks</th>
                    <th className="px-3 py-3 text-center">Proof</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(paymentsResp?.payments || []).map((p: any) => (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(p.paymentDate)}</td>
                      <td className="px-3 py-2.5">
                        <span className="font-bold text-gray-900">{p.paymentRef}</span>
                        {p.referenceNumber && <div className="text-[10px] text-gray-500">UTR: {p.referenceNumber}</div>}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-gray-800">{p.buyerName} ({p.buyerCode})</td>
                      <td className="px-3 py-2.5 font-semibold text-[#064D2B]">{p.relatedBill}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-emerald-700">{fmtCurrency(p.amountPaid)}</td>
                      <td className="px-3 py-2.5">{p.paymentMode}</td>
                      <td className="px-3 py-2.5">{p.recordedByName}</td>
                      <td className="px-3 py-2.5 text-gray-600">{p.remarks || '—'}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {p.proofUrl ? (
                          <button
                            onClick={() =>
                              setProofViewer({
                                proofUrl: p.proofUrl,
                                orderNumber: `${p.paymentRef} (${p.relatedBill})`,
                                supplierName: `${p.buyerName} (${p.buyerCode})`,
                                amount: p.amountPaid,
                                paymentMode: p.paymentMode,
                                notes: p.remarks || `UTR / Ref: ${p.referenceNumber || p.paymentRef}`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                          >
                            <ImageIcon size={11} /> View Proof
                          </button>
                        ) : (
                          <span className="text-[11px] text-gray-400">—</span>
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

      {/* 7. OUTSTANDING DUES */}
      {section === 'Outstanding Dues' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-5 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold uppercase text-gray-500">Consolidated Buyer Outstanding Dues</span>
              <p className="text-3xl font-extrabold text-red-700 mt-1">{fmtCurrency(duesResp?.totalOutstanding)}</p>
              <p className="text-xs text-gray-500 mt-1">Across {duesResp?.buyersWithDuesCount || 0} buyers with unpaid balances</p>
            </div>
            <button
              onClick={() => openRecordPayment()}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#064D2B] text-white hover:bg-[#087A3E] cursor-pointer"
            >
              + Record Payment
            </button>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#064D2B] text-white font-semibold">
                  <tr>
                    <th className="px-3 py-3">Bill #</th>
                    <th className="px-3 py-3">Buyer</th>
                    <th className="px-3 py-3">Bill Date</th>
                    <th className="px-3 py-3">Due Date</th>
                    <th className="px-3 py-3 text-right">Original Amount</th>
                    <th className="px-3 py-3 text-right">Paid</th>
                    <th className="px-3 py-3 text-right">Outstanding</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(duesResp?.dueBills || []).map((d: any) => (
                    <tr key={`${d.buyerId}-${d.id}`} className="hover:bg-gray-50">
                      <td className="px-3 py-2.5 font-bold text-[#064D2B]">{d.billNumber}</td>
                      <td className="px-3 py-2.5 font-semibold">{d.buyerName} ({d.buyerCode})</td>
                      <td className="px-3 py-2.5 text-gray-600">{fmtDate(d.date)}</td>
                      <td className="px-3 py-2.5 text-gray-600">{fmtDate(d.dueDate)}</td>
                      <td className="px-3 py-2.5 text-right">{fmtCurrency(d.totalAmount)}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{fmtCurrency(d.amountPaid)}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-red-700">{fmtCurrency(d.outstandingBalance)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(d.paymentStatus)}`}>{d.paymentStatus}</span>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <button
                          onClick={() => openRecordPayment(d.buyerId, d.invoiceId || '', String(d.outstandingBalance))}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[#064D2B] text-white cursor-pointer"
                        >
                          Collect Payment
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 8. BUYER BUSINESS REPORTS & 9. BUYER ANALYTICS */}
      {(section === 'Buyer Business Reports' || section === 'Buyer Analytics') && (
        <div className="space-y-5">
          {/* Date & Area Filters */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div>
                <label className="block font-semibold text-gray-600 mb-1">From Date</label>
                <input
                  type="date"
                  value={analyticsFilter.fromDate}
                  onChange={(e) => setAnalyticsFilter({ ...analyticsFilter, fromDate: e.target.value })}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">To Date</label>
                <input
                  type="date"
                  value={analyticsFilter.toDate}
                  onChange={(e) => setAnalyticsFilter({ ...analyticsFilter, toDate: e.target.value })}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">Area</label>
                <select
                  value={analyticsFilter.area}
                  onChange={(e) => setAnalyticsFilter({ ...analyticsFilter, area: e.target.value })}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5"
                >
                  <option value="ALL">All Areas</option>
                  {(buyersResp?.areas || []).map((a: string) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() =>
                  exportCsv(
                    'SAFAL_Buyer_Ledger_Report.csv',
                    ['Code', 'Business Name', 'Owner', 'Mobile', 'Area', 'Status', 'Total Sales', 'Total Paid', 'Outstanding', 'Boxes', 'Orders', 'Last Purchase'],
                    (analyticsResp?.buyerMetrics || []).map((b: any) => [
                      b.buyerCode, b.businessName, b.contactPerson, b.mobile, b.area, b.status,
                      b.totalPurchases, b.totalPaid, b.outstandingBalance, b.totalBoxes, b.transactionsCount, fmtDate(b.lastPurchaseDate),
                    ])
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#064D2B] text-white font-semibold cursor-pointer"
              >
                <Download size={13} /> Export Buyers CSV
              </button>
              <button
                onClick={() =>
                  exportCsv(
                    'SAFAL_Fruit_Demand_Report.csv',
                    ['Fruit', 'Variety', 'Boxes Sold', 'Weight (kg)', 'Total Value', 'Buyers Count'],
                    (analyticsResp?.fruitWiseDemand || []).map((f: any) => [
                      f.fruitName, f.variety, f.totalBoxes, f.totalWeightKg, f.totalValue, f.buyersCount,
                    ])
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-700 font-semibold cursor-pointer"
              >
                <Download size={13} /> Export Fruit Report CSV
              </button>
            </div>
          </div>

          {/* KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-xs font-semibold text-gray-500">Total Buyer Sales</span>
              <p className="text-2xl font-bold text-gray-900 mt-1">{fmtCurrency(analyticsResp?.kpis?.totalBuyerSales)}</p>
              <p className="text-[11px] text-gray-500 mt-1">{analyticsResp?.kpis?.totalBoxesSold || 0} boxes supplied</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-xs font-semibold text-gray-500">Total Collected</span>
              <p className="text-2xl font-bold text-emerald-700 mt-1">{fmtCurrency(analyticsResp?.kpis?.totalCollected)}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-xs font-semibold text-gray-500">Total Outstanding</span>
              <p className="text-2xl font-bold text-red-700 mt-1">{fmtCurrency(analyticsResp?.kpis?.totalOutstanding)}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <span className="text-xs font-semibold text-gray-500">Buyers Status Mix</span>
              <p className="text-xl font-bold text-gray-900 mt-1">
                {analyticsResp?.kpis?.activeBuyers || 0} Active / {analyticsResp?.kpis?.inactiveBuyersCount || 0} Inactive
              </p>
              <p className="text-[11px] text-gray-500 mt-1">{analyticsResp?.kpis?.repeatBuyersCount || 0} repeat buyers</p>
            </div>
          </div>

          {/* Allocation & Ownership KPIs (Phase 9 Real DB Metrics) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl p-3">
              <span className="text-[11px] font-semibold text-gray-500">Assigned Customers</span>
              <p className="text-xl font-bold text-emerald-800 mt-0.5">{analyticsResp?.kpis?.assignedBuyersCount || 0}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3">
              <span className="text-[11px] font-semibold text-gray-500">Unassigned</span>
              <p className="text-xl font-bold text-amber-700 mt-0.5">{analyticsResp?.kpis?.unassignedBuyersCount || 0}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3">
              <span className="text-[11px] font-semibold text-gray-500">Awaiting Area Map</span>
              <p className="text-xl font-bold text-[#0A2540] mt-0.5">{analyticsResp?.kpis?.awaitingMappingCount || 0}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3">
              <span className="text-[11px] font-semibold text-gray-500">Newly Assigned (30d)</span>
              <p className="text-xl font-bold text-gray-900 mt-0.5">{analyticsResp?.kpis?.newlyAssignedCount || 0}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3">
              <span className="text-[11px] font-semibold text-gray-500">Transfers Recorded</span>
              <p className="text-xl font-bold text-gray-900 mt-0.5">{analyticsResp?.kpis?.transferredBuyersCount || 0}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-3">
              <span className="text-[11px] font-semibold text-gray-500">Area Alerts (Unass / Conf)</span>
              <p className="text-xl font-bold text-rose-700 mt-0.5">
                {analyticsResp?.kpis?.areasWithoutEmployeesCount || 0} / {analyticsResp?.kpis?.areasWithConflictsCount || 0}
              </p>
            </div>
          </div>

          {/* Charts / Tables Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Top Buyers */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Top Buyers by Purchase Value</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Buyer</th>
                      <th className="px-2.5 py-2">Area</th>
                      <th className="px-2.5 py-2 text-right">Sales</th>
                      <th className="px-2.5 py-2 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.topBuyers || []).map((b: any) => (
                      <tr key={b.id} className="hover:bg-gray-50">
                        <td className="px-2.5 py-2 font-semibold text-[#064D2B] cursor-pointer" onClick={() => openBuyerDetail(b.id)}>
                          {b.businessName}
                        </td>
                        <td className="px-2.5 py-2 text-gray-600">{b.area}</td>
                        <td className="px-2.5 py-2 text-right font-bold">{fmtCurrency(b.totalPurchases)}</td>
                        <td className="px-2.5 py-2 text-right text-red-700">{fmtCurrency(b.outstandingBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Area-Wise Buyers & Sales */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Area-Wise Buyers &amp; Sales</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Area / Market</th>
                      <th className="px-2.5 py-2 text-right">Buyers</th>
                      <th className="px-2.5 py-2 text-right">Sales</th>
                      <th className="px-2.5 py-2 text-right">Collected</th>
                      <th className="px-2.5 py-2 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.areaWiseSales || []).map((a: any) => (
                      <tr key={a.area}>
                        <td className="px-2.5 py-2 font-semibold text-gray-900">{a.area}</td>
                        <td className="px-2.5 py-2 text-right">{a.buyersCount}</td>
                        <td className="px-2.5 py-2 text-right font-bold">{fmtCurrency(a.totalSales)}</td>
                        <td className="px-2.5 py-2 text-right text-emerald-700">{fmtCurrency(a.totalCollected)}</td>
                        <td className="px-2.5 py-2 text-right text-red-700">{fmtCurrency(a.outstanding)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Fruit-Wise Sales Breakdown */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Fruit-Wise Sales Breakdown</h3>
              <div className="space-y-2.5">
                {(() => {
                  const list = analyticsResp?.fruitWiseDemand || [];
                  const max = Math.max(...list.map((f: any) => f.totalValue), 1);
                  return list.slice(0, 10).map((f: any, idx: number) => (
                    <div key={idx} className="text-xs">
                      <div className="flex justify-between font-medium mb-1">
                        <span>{f.fruitName} ({f.variety}) · {f.totalBoxes} boxes · {f.buyersCount} buyers</span>
                        <span className="font-bold text-[#064D2B]">{fmtCurrency(f.totalValue)}</span>
                      </div>
                      <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
                        <div className="h-full bg-[#087A3E] rounded-full" style={{ width: `${Math.max(3, (f.totalValue / max) * 100)}%` }} />
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {/* Monthly Sales Trend */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Monthly Buyer Sales Trend</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Month</th>
                      <th className="px-2.5 py-2 text-right">Boxes</th>
                      <th className="px-2.5 py-2 text-right">Sales Value</th>
                      <th className="px-2.5 py-2 text-right">Collected</th>
                      <th className="px-2.5 py-2 text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.monthlySalesTrend || []).map((m: any) => (
                      <tr key={m.month}>
                        <td className="px-2.5 py-2 font-semibold">{m.label}</td>
                        <td className="px-2.5 py-2 text-right">{m.boxes}</td>
                        <td className="px-2.5 py-2 text-right font-bold">{fmtCurrency(m.sales)}</td>
                        <td className="px-2.5 py-2 text-right text-emerald-700">{fmtCurrency(m.collected)}</td>
                        <td className="px-2.5 py-2 text-right text-red-700">{fmtCurrency(m.outstanding)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Area-Wise Customer Allocation Distribution */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Area-Wise Customer Allocation &amp; Ownership</h3>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Area</th>
                      <th className="px-2.5 py-2">Responsible Owner</th>
                      <th className="px-2.5 py-2 text-right">Assigned / Unass</th>
                      <th className="px-2.5 py-2 text-right">Sales</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.areaWiseDistribution || []).map((a: any) => (
                      <tr key={a.areaId}>
                        <td className="px-2.5 py-2 font-bold text-gray-900">{a.area}</td>
                        <td className="px-2.5 py-2">
                          <span className={a.hasConflict ? 'text-rose-700 font-bold' : a.responsibleEmployeeName === 'Unassigned' ? 'text-amber-700 font-semibold' : 'text-emerald-800 font-semibold'}>
                            {a.responsibleEmployeeName}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-right">{a.assignedCount} / {a.unassignedCount}</td>
                        <td className="px-2.5 py-2 text-right font-bold">{fmtCurrency(a.totalSales)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Employee-Wise Customer Distribution & Verified Purchase Value */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Employee-Wise Customer &amp; Verified Purchase Report</h3>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Employee</th>
                      <th className="px-2.5 py-2 text-right">Customers</th>
                      <th className="px-2.5 py-2 text-right">Boxes</th>
                      <th className="px-2.5 py-2 text-right">Verified Sales</th>
                      <th className="px-2.5 py-2 text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.employeeWiseDistribution || []).map((e: any) => (
                      <tr key={e.employeeId}>
                        <td className="px-2.5 py-2 font-bold text-gray-900">
                          {e.fullName}
                          <div className="text-[10px] font-mono text-gray-500">{e.employeeCode}</div>
                        </td>
                        <td className="px-2.5 py-2 text-right font-bold text-[#064D2B]">{e.assignedCustomersCount}</td>
                        <td className="px-2.5 py-2 text-right">{e.boxesSold}</td>
                        <td className="px-2.5 py-2 text-right font-bold">{fmtCurrency(e.verifiedPurchaseValue)}</td>
                        <td className="px-2.5 py-2 text-right text-red-700">{fmtCurrency(e.outstandingBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Unassigned Customers Report */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-gray-900">Unassigned Customers Report ({(analyticsResp?.unassignedCustomersReport || []).length})</h3>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openMapExistingModal()}
                    className="text-[11px] font-bold text-[#0A2540] hover:underline cursor-pointer"
                  >
                    Map via Area →
                  </button>
                )}
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Customer</th>
                      <th className="px-2.5 py-2">Area</th>
                      <th className="px-2.5 py-2 text-right">Total Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.unassignedCustomersReport || []).length === 0 ? (
                      <tr><td colSpan={3} className="px-3 py-4 text-center text-gray-400">All customers are assigned!</td></tr>
                    ) : (
                      (analyticsResp?.unassignedCustomersReport || []).map((u: any) => (
                        <tr key={u.id}>
                          <td className="px-2.5 py-2 font-semibold text-gray-900">
                            {u.businessName} <span className="text-[10px] font-mono text-gray-500">({u.buyerCode})</span>
                          </td>
                          <td className="px-2.5 py-2 text-gray-600">{u.area}</td>
                          <td className="px-2.5 py-2 text-right font-bold">{fmtCurrency(u.totalPurchases)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Monthly Customer Acquisition & Recent Assignments */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Monthly Customer Acquisition Report</h3>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-2">Month</th>
                      <th className="px-2.5 py-2 text-right">New Customers</th>
                      <th className="px-2.5 py-2 text-right">Assigned</th>
                      <th className="px-2.5 py-2 text-right">Unassigned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsResp?.monthlyAcquisitionReport || []).map((m: any) => (
                      <tr key={m.month}>
                        <td className="px-2.5 py-2 font-semibold">{m.label}</td>
                        <td className="px-2.5 py-2 text-right font-bold">{m.newCustomers}</td>
                        <td className="px-2.5 py-2 text-right text-emerald-700 font-semibold">{m.assignedCount}</td>
                        <td className="px-2.5 py-2 text-right text-amber-700">{m.unassignedCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BUYER FULL DETAIL VIEW MODAL / DRAWER */}
      {detailBuyerId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white rounded-xl max-w-5xl w-full p-5 shadow-2xl border border-gray-200 my-6 max-h-[92vh] overflow-y-auto">
            {detailLoading && !detailData ? (
              <div className="p-10 text-center text-sm text-gray-500">Loading complete buyer dossier...</div>
            ) : detailData ? (
              <div className="space-y-4">
                {/* Top Header */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-gray-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-bold text-gray-900">{detailData.buyer.businessName}</h2>
                      <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-emerald-50 text-[#064D2B] border border-emerald-200">
                        {detailData.buyer.buyerCode}
                      </span>
                      <span className={`px-2 py-0.5 text-[11px] font-bold rounded border ${badgeClass(detailData.buyer.status)}`}>
                        {detailData.buyer.status}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Owner: {detailData.buyer.contactPerson} · {detailData.buyer.mobile} ·{' '}
                      {[detailData.buyer.area, detailData.buyer.city].filter(Boolean).join(', ')}
                      {detailData.buyer.assignedEmployee
                        ? ` · Assigned Staff: ${detailData.buyer.assignedEmployee.fullName}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => {
                        setEditingBuyer({ ...detailData.buyer, assignedEmployeeId: detailData.buyer.assignedEmployeeId || '' });
                        setEditAadharDoc(null);
                        setEditPanDoc(null);
                        setEditMarketCertDoc(null);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-100 cursor-pointer"
                    >
                      <Edit3 size={12} /> Edit Buyer &amp; KYC
                    </button>
                    <button
                      onClick={() => { setResetPwdBuyer(detailData.buyer); setNewPwdValue(''); }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-100 cursor-pointer"
                    >
                      <KeyRound size={12} /> Change Password
                    </button>
                    <button
                      onClick={() => openRecordSale(detailData.buyer.id)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#064D2B] text-white cursor-pointer"
                    >
                      + Sale / Bill
                    </button>
                    <button
                      onClick={() => openRecordPayment(detailData.buyer.id)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#064D2B] text-[#064D2B] cursor-pointer"
                    >
                      + Payment
                    </button>
                    <button onClick={() => setDetailBuyerId(null)} className="p-1.5 text-gray-400 hover:text-gray-700 cursor-pointer">
                      <X size={18} />
                    </button>
                  </div>
                </div>

                {/* Date Range Filter for this Buyer */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['overview', 'Overview & Monthly/Yearly'],
                        ['purchases', 'Purchase History'],
                        ['fruits', 'Fruit-Wise Breakdown'],
                        ['bills', 'Bills & Invoices'],
                        ['payments', 'Payments'],
                        ['dues', 'Outstanding Dues'],
                        ['timeline', 'Timeline & Activity Logs'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        onClick={() => setDetailTab(k)}
                        className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                          detailTab === k ? 'bg-[#064D2B] text-white' : 'text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Calendar size={12} className="text-gray-400" />
                    <input
                      type="date"
                      value={detailDateFilter.fromDate}
                      onChange={(e) => {
                        const next = { ...detailDateFilter, fromDate: e.target.value };
                        setDetailDateFilter(next);
                        openBuyerDetail(detailData.buyer.id, next);
                      }}
                      className="border border-gray-300 rounded px-2 py-1 text-[11px]"
                    />
                    <span>-</span>
                    <input
                      type="date"
                      value={detailDateFilter.toDate}
                      onChange={(e) => {
                        const next = { ...detailDateFilter, toDate: e.target.value };
                        setDetailDateFilter(next);
                        openBuyerDetail(detailData.buyer.id, next);
                      }}
                      className="border border-gray-300 rounded px-2 py-1 text-[11px]"
                    />
                  </div>
                </div>

                {/* Buyer KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div className="border border-gray-200 rounded-lg p-3">
                    <span className="text-gray-500">Purchase Value</span>
                    <p className="text-base font-bold text-gray-900 mt-0.5">{fmtCurrency(detailData.summary.totalPurchaseValue)}</p>
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3">
                    <span className="text-gray-500">Total Paid</span>
                    <p className="text-base font-bold text-emerald-700 mt-0.5">{fmtCurrency(detailData.summary.totalAmountPaid)}</p>
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3">
                    <span className="text-gray-500">Outstanding Due</span>
                    <p className="text-base font-bold text-red-700 mt-0.5">{fmtCurrency(detailData.summary.outstandingBalance)}</p>
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3">
                    <span className="text-gray-500">Boxes / Txns</span>
                    <p className="text-base font-bold text-gray-900 mt-0.5">
                      {detailData.summary.totalBoxesPurchased} / {detailData.summary.totalTransactions}
                    </p>
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3">
                    <span className="text-gray-500">Last Purchase</span>
                    <p className="text-sm font-bold text-gray-900 mt-0.5">{fmtDate(detailData.summary.lastPurchaseDate)}</p>
                  </div>
                </div>

                {detailTab === 'overview' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="border border-gray-200 rounded-lg p-3">
                      <h4 className="font-bold text-gray-900 mb-2">Monthly Business Summary</h4>
                      <table className="w-full text-left">
                        <thead className="bg-gray-50 border-b border-gray-200">
                          <tr>
                            <th className="py-1.5 px-2">Month</th>
                            <th className="py-1.5 px-2 text-right">Billed</th>
                            <th className="py-1.5 px-2 text-right">Paid</th>
                            <th className="py-1.5 px-2 text-right">Due</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {detailData.monthlySummary.map((m: any) => (
                            <tr key={m.month}>
                              <td className="py-1.5 px-2 font-medium">{m.label}</td>
                              <td className="py-1.5 px-2 text-right font-semibold">{fmtCurrency(m.purchases)}</td>
                              <td className="py-1.5 px-2 text-right text-emerald-700">{fmtCurrency(m.paid)}</td>
                              <td className="py-1.5 px-2 text-right text-red-700">{fmtCurrency(m.outstanding)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="border border-gray-200 rounded-lg p-3">
                      <h4 className="font-bold text-gray-900 mb-2">Yearly Business &amp; Assigned Staff</h4>
                      <table className="w-full text-left mb-3">
                        <thead className="bg-gray-50 border-b border-gray-200">
                          <tr>
                            <th className="py-1.5 px-2">Year</th>
                            <th className="py-1.5 px-2 text-right">Orders</th>
                            <th className="py-1.5 px-2 text-right">Purchases</th>
                            <th className="py-1.5 px-2 text-right">Due</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {detailData.yearlySummary.map((y: any) => (
                            <tr key={y.year}>
                              <td className="py-1.5 px-2 font-bold">{y.year}</td>
                              <td className="py-1.5 px-2 text-right">{y.ordersCount}</td>
                              <td className="py-1.5 px-2 text-right font-semibold">{fmtCurrency(y.purchases)}</td>
                              <td className="py-1.5 px-2 text-right text-red-700">{fmtCurrency(y.outstanding)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="bg-gray-50 rounded p-2.5 space-y-1.5">
                        <div><strong>Address:</strong> {detailData.buyer.address || '—'}</div>
                        <div><strong>GSTIN:</strong> {detailData.buyer.gstNumber || 'Not Provided'}</div>
                        <div><strong>Email:</strong> {detailData.buyer.email || detailData.buyer.user?.email}</div>
                        <div className="pt-1 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                          <span><strong>Aadhaar:</strong> {detailData.buyer.aadharNumber || 'Not Provided'}</span>
                          {detailData.buyer.aadharDocUrl && (
                            <button
                              type="button"
                              onClick={() => setProofViewer({ proofUrl: detailData.buyer.aadharDocUrl, orderNumber: `Aadhaar Card - ${detailData.buyer.buyerCode}`, supplierName: detailData.buyer.businessName })}
                              className="text-[11px] font-semibold text-[#064D2B] underline cursor-pointer"
                            >
                              View Aadhaar Copy
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span><strong>PAN:</strong> {detailData.buyer.panNumber || 'Not Provided'}</span>
                          {detailData.buyer.panDocUrl && (
                            <button
                              type="button"
                              onClick={() => setProofViewer({ proofUrl: detailData.buyer.panDocUrl, orderNumber: `PAN Card - ${detailData.buyer.buyerCode}`, supplierName: detailData.buyer.businessName })}
                              className="text-[11px] font-semibold text-[#064D2B] underline cursor-pointer"
                            >
                              View PAN Copy
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span><strong>Market Cert:</strong> {detailData.buyer.marketCertNumber || 'Optional / Not Provided'}</span>
                          {detailData.buyer.marketCertUrl && (
                            <button
                              type="button"
                              onClick={() => setProofViewer({ proofUrl: detailData.buyer.marketCertUrl, orderNumber: `Market Certificate - ${detailData.buyer.buyerCode}`, supplierName: detailData.buyer.businessName })}
                              className="text-[11px] font-semibold text-[#064D2B] underline cursor-pointer"
                            >
                              View Certificate
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {detailTab === 'purchases' && (
                  <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Bill #</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Fruits</th>
                          <th className="px-3 py-2 text-right">Boxes</th>
                          <th className="px-3 py-2 text-right">Total</th>
                          <th className="px-3 py-2 text-right">Paid</th>
                          <th className="px-3 py-2 text-right">Balance</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2 text-center">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {detailData.transactions.map((t: any) => (
                          <tr key={t.id}>
                            <td className="px-3 py-2 font-bold text-[#064D2B]">{t.billNumber}</td>
                            <td className="px-3 py-2">{fmtDate(t.date)}</td>
                            <td className="px-3 py-2">{t.fruitsSummary}</td>
                            <td className="px-3 py-2 text-right">{t.totalBoxes}</td>
                            <td className="px-3 py-2 text-right font-bold">{fmtCurrency(t.totalAmount)}</td>
                            <td className="px-3 py-2 text-right text-emerald-700">{fmtCurrency(t.amountPaid)}</td>
                            <td className="px-3 py-2 text-right text-red-700 font-bold">{fmtCurrency(t.outstandingBalance)}</td>
                            <td className="px-3 py-2">{t.paymentStatus}</td>
                            <td className="px-3 py-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  handleDeleteBuyerOrder({
                                    id: t.invoiceId || t.fieldOrderId || t.purchaseOrderId || t.id,
                                    label: t.billNumber,
                                    buyerId: detailData.buyer?.id,
                                    sourceType: t.sourceType,
                                    amount: t.totalAmount,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                              >
                                <Trash2 size={11} /> Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'fruits' && (
                  <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Fruit</th>
                          <th className="px-3 py-2">Variety</th>
                          <th className="px-3 py-2 text-right">Boxes</th>
                          <th className="px-3 py-2 text-right">Weight (kg)</th>
                          <th className="px-3 py-2 text-right">Purchase Value</th>
                          <th className="px-3 py-2 text-right">Orders</th>
                          <th className="px-3 py-2">Last Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {detailData.fruitBreakdown.map((f: any, idx: number) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-bold">{f.fruitName}</td>
                            <td className="px-3 py-2">{f.variety}</td>
                            <td className="px-3 py-2 text-right">{f.totalBoxes}</td>
                            <td className="px-3 py-2 text-right">{f.totalWeightKg}</td>
                            <td className="px-3 py-2 text-right font-bold text-[#064D2B]">{fmtCurrency(f.totalPurchaseValue)}</td>
                            <td className="px-3 py-2 text-right">{f.purchaseCount}</td>
                            <td className="px-3 py-2">{fmtDate(f.lastPurchaseDate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'bills' && (
                  <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Invoice #</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2 text-right">Total</th>
                          <th className="px-3 py-2 text-right">Paid</th>
                          <th className="px-3 py-2 text-right">Balance</th>
                          <th className="px-3 py-2 text-center">PDF</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {detailData.bills.map((b: any) => (
                          <tr key={b.id}>
                            <td className="px-3 py-2 font-bold text-[#064D2B]">{b.billNumber}</td>
                            <td className="px-3 py-2">{fmtDate(b.date)}</td>
                            <td className="px-3 py-2 text-right font-bold">{fmtCurrency(b.totalAmount)}</td>
                            <td className="px-3 py-2 text-right text-emerald-700">{fmtCurrency(b.amountPaid)}</td>
                            <td className="px-3 py-2 text-right text-red-700 font-bold">{fmtCurrency(b.outstandingBalance)}</td>
                            <td className="px-3 py-2 text-center">
                              <button
                                onClick={() => window.open(api.downloadBuyerBillPdfUrl(b.id, true), '_blank', 'noopener,noreferrer')}
                                className="px-2 py-0.5 rounded bg-[#064D2B] text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Download PDF
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'payments' && (
                  <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Payment Ref</th>
                          <th className="px-3 py-2">Bill</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                          <th className="px-3 py-2">Mode</th>
                          <th className="px-3 py-2">Recorded By</th>
                          <th className="px-3 py-2 text-center">Proof</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {detailData.payments.map((p: any) => (
                          <tr key={p.id}>
                            <td className="px-3 py-2">{fmtDate(p.paymentDate)}</td>
                            <td className="px-3 py-2 font-bold">{p.paymentRef}</td>
                            <td className="px-3 py-2 text-[#064D2B]">{p.relatedBill}</td>
                            <td className="px-3 py-2 text-right font-bold text-emerald-700">{fmtCurrency(p.amountPaid)}</td>
                            <td className="px-3 py-2">{p.paymentMode}</td>
                            <td className="px-3 py-2">{p.recordedByName}</td>
                            <td className="px-3 py-2 text-center">
                              {p.proofUrl ? (
                                <button
                                  onClick={() =>
                                    setProofViewer({
                                      proofUrl: p.proofUrl,
                                      orderNumber: `${p.paymentRef} (${p.relatedBill})`,
                                      supplierName: detailData.buyer.businessName,
                                      amount: p.amountPaid,
                                      paymentMode: p.paymentMode,
                                      notes: p.remarks || p.referenceNumber || '',
                                    })
                                  }
                                  className="px-2 py-0.5 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                                >
                                  Proof
                                </button>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'dues' && (
                  <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 font-semibold border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Bill #</th>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2 text-right">Original</th>
                          <th className="px-3 py-2 text-right">Paid</th>
                          <th className="px-3 py-2 text-right">Due</th>
                          <th className="px-3 py-2 text-center">Collect</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {detailData.outstandingBills.map((d: any) => (
                          <tr key={d.id}>
                            <td className="px-3 py-2 font-bold text-[#064D2B]">{d.billNumber}</td>
                            <td className="px-3 py-2">{fmtDate(d.date)}</td>
                            <td className="px-3 py-2 text-right">{fmtCurrency(d.totalAmount)}</td>
                            <td className="px-3 py-2 text-right text-emerald-700">{fmtCurrency(d.amountPaid)}</td>
                            <td className="px-3 py-2 text-right font-bold text-red-700">{fmtCurrency(d.outstandingBalance)}</td>
                            <td className="px-3 py-2 text-center">
                              <button
                                onClick={() => openRecordPayment(detailData.buyer.id, d.invoiceId || '', String(d.outstandingBalance))}
                                className="px-2 py-0.5 rounded bg-[#064D2B] text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Record Pay
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'timeline' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="border border-gray-200 rounded-lg p-3 space-y-2 max-h-72 overflow-y-auto">
                      <h4 className="font-bold text-gray-900">Business Timeline</h4>
                      {detailData.timeline.map((ev: any) => (
                        <div key={ev.id} className="border-l-2 border-[#064D2B] pl-2.5 py-0.5">
                          <div className="font-semibold text-gray-900">{ev.title}</div>
                          <div className="text-[11px] text-gray-600">{ev.detail}</div>
                          <div className="text-[10px] text-gray-400">{fmtDate(ev.date)}</div>
                        </div>
                      ))}
                    </div>
                    <div className="border border-gray-200 rounded-lg p-3 space-y-2 max-h-72 overflow-y-auto">
                      <h4 className="font-bold text-gray-900">Audit Activity History</h4>
                      {(detailData.activityLogs || []).map((log: any) => (
                        <div key={log.id} className="border-b border-gray-100 pb-1.5">
                          <div className="font-semibold text-gray-800">{log.action} · {log.userName}</div>
                          <div className="text-[11px] text-gray-600">{log.details}</div>
                          <div className="text-[10px] text-gray-400">{fmtDate(log.createdAt)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* EDIT BUYER MODAL */}
      {editingBuyer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleSaveEditBuyer} className="bg-white rounded-xl max-w-2xl w-full p-5 space-y-3 text-xs shadow-xl my-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-200 pb-2">
              <h3 className="text-sm font-bold text-gray-900">Edit Buyer Profile &amp; KYC ({editingBuyer.buyerCode})</h3>
              <button type="button" onClick={() => setEditingBuyer(null)} className="text-gray-400 cursor-pointer"><X size={16} /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Business Name *</label>
                <input required value={editingBuyer.businessName} onChange={(e) => setEditingBuyer({ ...editingBuyer, businessName: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Owner / Contact *</label>
                <input required value={editingBuyer.contactPerson} onChange={(e) => setEditingBuyer({ ...editingBuyer, contactPerson: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Mobile *</label>
                <input required value={editingBuyer.mobile} onChange={(e) => setEditingBuyer({ ...editingBuyer, mobile: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Email</label>
                <input type="email" value={editingBuyer.email || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, email: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Registered Area (Match)</label>
                <select
                  value={editingBuyer.fieldAreaId || ''}
                  onChange={(e) => {
                    const fa = fieldAreasList.find((a: any) => a.id === e.target.value);
                    setEditingBuyer({
                      ...editingBuyer,
                      fieldAreaId: e.target.value,
                      ...(fa ? { area: fa.name, district: fa.district || editingBuyer.district } : {}),
                    });
                  }}
                  className="w-full border border-gray-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="">-- Match by Area Text --</option>
                  {fieldAreasList.map((fa: any) => (
                    <option key={fa.id} value={fa.id}>{fa.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Area</label>
                <input value={editingBuyer.area || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, area: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Village / Town</label>
                <input value={editingBuyer.villageTown || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, villageTown: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">City</label>
                <input value={editingBuyer.city || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, city: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">GSTIN</label>
                <input value={editingBuyer.gstNumber || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, gstNumber: e.target.value.toUpperCase() })} className="w-full border border-gray-300 rounded px-2.5 py-1.5 uppercase" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Category</label>
                <select value={editingBuyer.category || 'WHOLESALER'} onChange={(e) => setEditingBuyer({ ...editingBuyer, category: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5">
                  <option value="WHOLESALER">Wholesaler</option>
                  <option value="RETAILER">Retailer</option>
                  <option value="DISTRIBUTOR">Distributor</option>
                  <option value="SUPERMARKET">Supermarket / Chain</option>
                  <option value="EXPORTER">Exporter</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Account Status</label>
                <select value={editingBuyer.status || 'ACTIVE'} onChange={(e) => setEditingBuyer({ ...editingBuyer, status: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5">
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Assigned Staff</label>
                <select value={editingBuyer.assignedEmployeeId || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, assignedEmployeeId: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5">
                  <option value="">Central Desk</option>
                  {employees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeId})</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Address</label>
                <input value={editingBuyer.address || ''} onChange={(e) => setEditingBuyer({ ...editingBuyer, address: e.target.value })} className="w-full border border-gray-300 rounded px-2.5 py-1.5" />
              </div>

              {/* Editable KYC & Market Certificate */}
              <div className="sm:col-span-2 bg-emerald-50/50 border border-emerald-200 rounded-lg p-3 space-y-2.5">
                <div className="font-bold text-[#064D2B]">KYC &amp; Market Documents</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold mb-1">Aadhaar Card Number (12 Digits) *</label>
                    <input
                      required
                      maxLength={12}
                      value={editingBuyer.aadharNumber || ''}
                      onChange={(e) => setEditingBuyer({ ...editingBuyer, aadharNumber: e.target.value.replace(/\D/g, '').slice(0, 12) })}
                      placeholder="12-digit Aadhaar"
                      className="w-full border border-gray-300 bg-white rounded px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">
                      Replace Aadhaar Copy {editingBuyer.aadharDocUrl ? '(Uploaded)' : '(None)'}
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setEditAadharDoc(e.target.files?.[0] || null)}
                      className="w-full border border-gray-300 bg-white rounded px-2 py-1 text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">PAN Card Number (10 Chars) *</label>
                    <input
                      required
                      maxLength={10}
                      value={editingBuyer.panNumber || ''}
                      onChange={(e) => setEditingBuyer({ ...editingBuyer, panNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })}
                      placeholder="ABCDE1234F"
                      className="w-full border border-gray-300 bg-white rounded px-2.5 py-1.5 font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">
                      Replace PAN Copy {editingBuyer.panDocUrl ? '(Uploaded)' : '(None)'}
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setEditPanDoc(e.target.files?.[0] || null)}
                      className="w-full border border-gray-300 bg-white rounded px-2 py-1 text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Fruit / Agriculture Market Certificate # (Optional)</label>
                    <input
                      value={editingBuyer.marketCertNumber || ''}
                      onChange={(e) => setEditingBuyer({ ...editingBuyer, marketCertNumber: e.target.value.toUpperCase() })}
                      placeholder="APMC / Mandi Cert #"
                      className="w-full border border-gray-300 bg-white rounded px-2.5 py-1.5 uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">
                      Market Certificate File {editingBuyer.marketCertUrl ? '(Uploaded)' : '(Optional)'}
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setEditMarketCertDoc(e.target.files?.[0] || null)}
                      className="w-full border border-gray-300 bg-white rounded px-2 py-1 text-[11px]"
                    />
                  </div>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">
                  Change Portal Password (Optional — leave blank to keep current password)
                </label>
                <input
                  type="text"
                  minLength={6}
                  value={editingBuyer.newPassword || ''}
                  onChange={(e) => setEditingBuyer({ ...editingBuyer, newPassword: e.target.value })}
                  placeholder="Enter new password (min 6 chars) to update login password"
                  className="w-full border border-gray-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingBuyer(null)} className="px-3 py-1.5 rounded border border-gray-300 cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-4 py-1.5 rounded bg-[#064D2B] text-white font-semibold cursor-pointer">
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RESET BUYER PASSWORD MODAL */}
      {resetPwdBuyer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAdminResetPassword} className="bg-white rounded-xl max-w-sm w-full p-5 space-y-3 text-xs shadow-xl">
            <h3 className="text-sm font-bold text-gray-900">Reset Password: {resetPwdBuyer.businessName}</h3>
            <input
              type="text"
              required
              minLength={6}
              placeholder="Enter new password (min 6 chars)"
              value={newPwdValue}
              onChange={(e) => setNewPwdValue(e.target.value)}
              className="w-full border border-gray-300 rounded px-3 py-2"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResetPwdBuyer(null)} className="px-3 py-1.5 rounded border border-gray-300 cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-3 py-1.5 rounded bg-[#064D2B] text-white font-semibold cursor-pointer">Reset Password</button>
            </div>
          </form>
        </div>
      )}

      {/* RECORD BUYER SALE & BILL MODAL */}
      {showSaleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleRecordSale} className="bg-white rounded-xl max-w-2xl w-full p-5 space-y-3 text-xs shadow-xl my-6">
            <div className="flex items-center justify-between border-b border-gray-200 pb-2">
              <h3 className="text-base font-bold text-gray-900">Record Buyer Sale &amp; Auto-Generate Bill</h3>
              <button type="button" onClick={() => setShowSaleModal(false)} className="text-gray-400 cursor-pointer"><X size={16} /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-3">
                <label className="block font-semibold mb-1">Registered Buyer *</label>
                <select required value={saleForm.buyerId} onChange={(e) => setSaleForm({ ...saleForm, buyerId: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2">
                  <option value="">-- Select Buyer --</option>
                  {allBuyersList.map((b: any) => (
                    <option key={b.id} value={b.id}>{b.businessName} ({b.buyerCode}) - {b.mobile}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Bill Date</label>
                <input type="date" required value={saleForm.invoiceDate} onChange={(e) => setSaleForm({ ...saleForm, invoiceDate: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Due Date</label>
                <input type="date" required value={saleForm.dueDate} onChange={(e) => setSaleForm({ ...saleForm, dueDate: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">GST %</label>
                <input type="number" step="0.5" value={saleForm.taxRate} onChange={(e) => setSaleForm({ ...saleForm, taxRate: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
            </div>

            <div className="border border-gray-200 rounded-lg p-3 space-y-2 bg-gray-50">
              <div className="flex justify-between items-center">
                <span className="font-bold text-gray-800">Fruit-Wise Items</span>
                <button
                  type="button"
                  onClick={() => setSaleForm({
                    ...saleForm,
                    items: [...saleForm.items, { fruitName: '', variety: 'Grade A', quantity: '10', unit: 'BOX', weightKg: '', rate: '1000' }],
                  })}
                  className="text-[#064D2B] font-bold hover:underline cursor-pointer"
                >
                  + Add Fruit Row
                </button>
              </div>
              {saleForm.items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <input required placeholder="Fruit Name" value={it.fruitName} onChange={(e) => {
                    const arr = [...saleForm.items]; arr[idx].fruitName = e.target.value; setSaleForm({ ...saleForm, items: arr });
                  }} className="col-span-3 border border-gray-300 rounded px-2 py-1 bg-white" />
                  <input placeholder="Variety" value={it.variety} onChange={(e) => {
                    const arr = [...saleForm.items]; arr[idx].variety = e.target.value; setSaleForm({ ...saleForm, items: arr });
                  }} className="col-span-2 border border-gray-300 rounded px-2 py-1 bg-white" />
                  <input required type="number" step="0.01" placeholder="Qty" value={it.quantity} onChange={(e) => {
                    const arr = [...saleForm.items]; arr[idx].quantity = e.target.value; setSaleForm({ ...saleForm, items: arr });
                  }} className="col-span-2 border border-gray-300 rounded px-2 py-1 bg-white" />
                  <select value={it.unit} onChange={(e) => {
                    const arr = [...saleForm.items]; arr[idx].unit = e.target.value; setSaleForm({ ...saleForm, items: arr });
                  }} className="col-span-2 border border-gray-300 rounded px-1.5 py-1 bg-white">
                    <option value="BOX">BOX</option>
                    <option value="KG">KG</option>
                    <option value="CRATE">CRATE</option>
                    <option value="TON">TON</option>
                  </select>
                  <input required type="number" step="0.01" placeholder="Base Rate ₹" value={it.rate} onChange={(e) => {
                    const arr = [...saleForm.items]; arr[idx].rate = e.target.value; setSaleForm({ ...saleForm, items: arr });
                  }} className="col-span-2 border border-gray-300 rounded px-2 py-1 bg-white" />
                  {saleForm.items.length > 1 && (
                    <button type="button" onClick={() => setSaleForm({ ...saleForm, items: saleForm.items.filter((_, i) => i !== idx) })} className="col-span-1 text-red-600 cursor-pointer flex justify-center">
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {(() => {
              const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
              const baseSub = r2(saleForm.items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.rate || 0), 0));
              const taxAmt = r2((baseSub * Number(saleForm.taxRate || 0)) / 100);
              const freight = r2(Number(saleForm.freightShipping || 0));
              const buyerGrandTotal = r2(baseSub + taxAmt + freight);
              return (
                <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-3 space-y-1 text-xs">
                  <div className="flex justify-between text-gray-700">
                    <span>Order Subtotal:</span>
                    <strong>{fmtCurrency(baseSub)}</strong>
                  </div>
                  {taxAmt > 0 && (
                    <div className="flex justify-between text-gray-600">
                      <span>GST ({saleForm.taxRate}%):</span>
                      <span>{fmtCurrency(taxAmt)}</span>
                    </div>
                  )}
                  {freight > 0 && (
                    <div className="flex justify-between text-gray-600">
                      <span>Freight / Shipping:</span>
                      <span>{fmtCurrency(freight)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-extrabold text-gray-900 border-t border-emerald-200 pt-1">
                    <span>Final Buyer Bill Total:</span>
                    <span>{fmtCurrency(buyerGrandTotal)}</span>
                  </div>
                </div>
              );
            })()}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Upfront Amount Paid (₹)</label>
                <input type="number" step="0.01" value={saleForm.initialPaidAmount} onChange={(e) => setSaleForm({ ...saleForm, initialPaidAmount: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Payment Mode</label>
                <select value={saleForm.paymentMode} onChange={(e) => setSaleForm({ ...saleForm, paymentMode: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5">
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="UPI">UPI</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Ref / UTR (Optional)</label>
                <input value={saleForm.paymentReference} onChange={(e) => setSaleForm({ ...saleForm, paymentReference: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-emerald-50/50 border border-emerald-200 rounded-lg p-3">
              <div>
                <label className="block font-semibold text-[#064D2B] mb-1">
                  <Upload size={12} className="inline mr-1" /> Bill / Slip Proof (Image or PDF)
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => setSaleBillProof(e.target.files?.[0] || null)}
                  className="w-full border border-gray-300 bg-white rounded px-2 py-1.5 text-[11px]"
                />
                {saleBillProof && <p className="text-[11px] text-emerald-700 font-semibold mt-1">Attached: {saleBillProof.name}</p>}
              </div>
              <div>
                <label className="block font-semibold text-[#064D2B] mb-1">
                  <ImageIcon size={12} className="inline mr-1" /> Payment / Transaction Screenshot
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => setSalePaymentProof(e.target.files?.[0] || null)}
                  className="w-full border border-gray-300 bg-white rounded px-2 py-1.5 text-[11px]"
                />
                {salePaymentProof && <p className="text-[11px] text-emerald-700 font-semibold mt-1">Attached: {salePaymentProof.name}</p>}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowSaleModal(false)} className="px-3 py-1.5 rounded-lg border border-gray-300 cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-4 py-1.5 rounded-lg bg-[#064D2B] text-white font-semibold cursor-pointer">
                {submitting ? 'Saving...' : 'Create Bill & Sync Buyer Ledger'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RECORD BUYER PAYMENT MODAL */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleRecordPayment} className="bg-white rounded-xl max-w-md w-full p-5 space-y-3 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-gray-200 pb-2">
              <h3 className="text-base font-bold text-gray-900">Record Buyer Payment</h3>
              <button type="button" onClick={() => setShowPayModal(false)} className="text-gray-400 cursor-pointer"><X size={16} /></button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Buyer *</label>
              <select required value={payForm.buyerId} onChange={(e) => setPayForm({ ...payForm, buyerId: e.target.value, invoiceId: '' })} className="w-full border border-gray-300 rounded-lg px-2.5 py-2">
                <option value="">-- Select Buyer --</option>
                {allBuyersList.map((b: any) => (
                  <option key={b.id} value={b.id}>{b.businessName} ({b.buyerCode})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Related Bill (Optional / Recommended)</label>
              <select value={payForm.invoiceId} onChange={(e) => {
                const inv = payBuyerBills.find((b) => b.id === e.target.value);
                setPayForm({ ...payForm, invoiceId: e.target.value, amountPaid: inv ? String(inv.balanceDue) : payForm.amountPaid });
              }} className="w-full border border-gray-300 rounded-lg px-2.5 py-2">
                <option value="">-- General Account Credit --</option>
                {payBuyerBills.map((inv: any) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} (Due: {fmtCurrency(inv.balanceDue)})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Amount Paid (₹) *</label>
                <input type="number" step="0.01" required min="1" value={payForm.amountPaid} onChange={(e) => setPayForm({ ...payForm, amountPaid: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Payment Date *</label>
                <input type="date" required value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Payment Mode</label>
                <select value={payForm.paymentMode} onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5">
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="UPI">UPI</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="RTGS">RTGS</option>
                  <option value="NEFT">NEFT</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">UTR / Ref #</label>
                <input value={payForm.referenceNumber} onChange={(e) => setPayForm({ ...payForm, referenceNumber: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Remarks</label>
              <input value={payForm.remarks} onChange={(e) => setPayForm({ ...payForm, remarks: e.target.value })} className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5" />
            </div>
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-3 space-y-2">
              <label className="block font-semibold text-[#064D2B]">
                <ImageIcon size={12} className="inline mr-1" /> Attach Payment / PR / Transaction Proof (Bill, PhonePe, UPI, Bank Slip)
              </label>
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setPayProofFile(file);
                  if (file && file.type.startsWith('image/')) {
                    setPayProofPreview(URL.createObjectURL(file));
                  } else {
                    setPayProofPreview('');
                  }
                }}
                className="w-full border border-gray-300 bg-white rounded px-2 py-1.5 text-[11px]"
              />
              {payProofPreview && (
                <img src={payProofPreview} alt="Payment proof preview" className="h-28 rounded border border-emerald-300 object-contain bg-white p-1" />
              )}
              {payProofFile && !payProofPreview && (
                <p className="text-[11px] font-semibold text-emerald-700">Attached: {payProofFile.name}</p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPayModal(false)} className="px-3 py-1.5 rounded-lg border border-gray-300 cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-4 py-1.5 rounded-lg bg-[#064D2B] text-white font-semibold cursor-pointer">
                {submitting ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CUSTOMER TRANSFER MODAL (Single & Bulk) */}
      {transferModalBuyers && transferModalBuyers.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCustomerTransfer}
            className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-emerald-200"
          >
            <div className="p-4 bg-[#064D2B] text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <ArrowRightLeft size={18} />
                {transferModalBuyers.length === 1
                  ? 'Transfer Customer to Sales Employee'
                  : `Bulk Transfer ${transferModalBuyers.length} Customers`}
              </h3>
              <button
                type="button"
                onClick={() => setTransferModalBuyers(null)}
                className="p-1 rounded-full hover:bg-white/20 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {transferError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" />
                  <span>{transferError}</span>
                </div>
              )}

              {/* Selected Customer Summary */}
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-gray-700 uppercase text-[10px]">
                    Selected Customer(s)
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-extrabold text-[10px]">
                    {transferModalBuyers.length} customer{transferModalBuyers.length > 1 ? 's' : ''}
                  </span>
                </div>

                <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                  {transferModalBuyers.map((b: any) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-gray-200"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-gray-900 truncate block">{b.businessName}</span>
                        <span className="text-[10px] font-mono text-gray-500">
                          {b.buyerCode} · {b.area || b.city || 'No Area'}
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-gray-600 shrink-0">
                        Current: {b.assignedEmployee ? `${b.assignedEmployee.fullName}` : 'Unassigned'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-1 border-t border-gray-200 flex items-center justify-between text-[11px]">
                  <span className="text-gray-600 font-semibold">Current Assigned Employee:</span>
                  <span className="font-bold text-gray-900">
                    {(() => {
                      const prevNames = Array.from(
                        new Set(
                          transferModalBuyers.map((b) =>
                            b.assignedEmployee ? `${b.assignedEmployee.fullName} (${b.assignedEmployee.employeeId})` : 'Unassigned'
                          )
                        )
                      );
                      return prevNames.length === 1 ? prevNames[0] : `${prevNames.length} different assignees`;
                    })()}
                  </span>
                </div>
              </div>

              {/* New Sales Employee Dropdown */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">
                  New Sales Employee <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={transferForm.newEmployeeId}
                  onChange={(e) => setTransferForm({ ...transferForm, newEmployeeId: e.target.value })}
                  className="w-full h-10 px-3 border border-gray-300 rounded-xl font-bold text-gray-900 bg-white focus:border-[#064D2B] focus:outline-none"
                >
                  <option value="">-- Select New Sales Employee --</option>
                  {activeSalesEmployees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeId}) · {emp.designation || emp.department || 'Sales'}
                    </option>
                  ))}
                </select>
              </div>

              {/* Transfer Reason & Notes */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Transfer Reason</label>
                <input
                  type="text"
                  placeholder="e.g., Territory reassignment, employee leave coverage, portfolio rebalancing..."
                  value={transferForm.reason}
                  onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-gray-900 focus:border-[#064D2B] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Transfer Notes (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Additional handover instructions for the receiving employee..."
                  value={transferForm.transferNotes}
                  onChange={(e) => setTransferForm({ ...transferForm, transferNotes: e.target.value })}
                  className="w-full p-2.5 border border-gray-300 rounded-xl text-gray-900 focus:border-[#064D2B] focus:outline-none"
                />
              </div>

              {/* Business Rules & Exact Confirmation Banner */}
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] text-amber-950 space-y-2">
                <p>
                  {(() => {
                    const prevNames = Array.from(
                      new Set(
                        transferModalBuyers.map((b) =>
                          b.assignedEmployee ? b.assignedEmployee.fullName : 'Unassigned'
                        )
                      )
                    );
                    const prevLabel = prevNames.length === 1 ? prevNames[0] : 'their current employee(s)';
                    const nextEmp = activeSalesEmployees.find((emp: any) => emp.id === transferForm.newEmployeeId);
                    const nextLabel = nextEmp ? nextEmp.fullName : 'the selected employee';
                    return transferModalBuyers.length === 1
                      ? `You are transferring this customer from ${prevLabel} to ${nextLabel}. The customer's purchase history, invoices, payments, and outstanding balance will remain unchanged.`
                      : `You are transferring ${transferModalBuyers.length} customers from ${prevLabel} to ${nextLabel}. Existing purchase history, invoices, payments, and outstanding balance will remain unchanged.`;
                  })()}
                </p>
                {transferModalBuyers.length > 1 && (
                  <label className="flex items-start gap-2 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transferForm.confirmBulk}
                      onChange={(e) => setTransferForm({ ...transferForm, confirmBulk: e.target.checked })}
                      className="mt-0.5 rounded border-amber-400 text-[#064D2B]"
                    />
                    <span>
                      Confirm bulk transfer of {transferModalBuyers.length} selected customers to the chosen Sales Employee.
                    </span>
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setTransferModalBuyers(null)}
                  className="px-4 py-2 rounded-xl border border-gray-300 hover:bg-gray-50 font-bold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transferring}
                  className="px-5 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-extrabold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 size={14} />
                  {transferring ? 'Transferring...' : 'Confirm Transfer'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* MAP EXISTING CUSTOMERS PREVIEW & CONFIRMATION MODAL */}
      {mapPreviewModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-2xl max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-emerald-200">
            <div className="p-4 bg-[#064D2B] text-white flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-base flex items-center gap-2">
                  <Layers size={18} /> Map Existing Customers by Geographical Area
                </h3>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  Review matched geographical areas and suggested Sales Employees before applying bulk ownership updates. Existing assignments and financial histories stay untouched unless explicitly overridden.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMapPreviewModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/20 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Summary KPIs + Filters */}
            <div className="p-4 border-b border-gray-200 bg-gray-50 space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="bg-white border border-gray-200 rounded-lg p-2.5">
                  <span className="text-[10px] font-semibold text-gray-500">Total Customers</span>
                  <p className="text-lg font-extrabold text-gray-900">{mapPreviewData?.summary?.totalCustomers ?? 0}</p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
                  <span className="text-[10px] font-semibold text-emerald-700">Ready to Map</span>
                  <p className="text-lg font-extrabold text-emerald-900">{mapPreviewData?.summary?.readyCount ?? 0}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                  <span className="text-[10px] font-semibold text-slate-600">Already Assigned</span>
                  <p className="text-lg font-extrabold text-slate-800">{mapPreviewData?.summary?.alreadyAssignedCount ?? 0}</p>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                  <span className="text-[10px] font-semibold text-rose-700">Area Conflicts</span>
                  <p className="text-lg font-extrabold text-rose-900">{mapPreviewData?.summary?.conflictCount ?? 0}</p>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                  <span className="text-[10px] font-semibold text-amber-700">Needs Review</span>
                  <p className="text-lg font-extrabold text-amber-900">{mapPreviewData?.summary?.needsReviewCount ?? 0}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <input
                  type="text"
                  placeholder="Search customer, code, area..."
                  value={mapPreviewFilters.search}
                  onChange={(e) => {
                    const next = { ...mapPreviewFilters, search: e.target.value };
                    setMapPreviewFilters(next);
                    openMapExistingModal(next);
                  }}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
                <select
                  value={mapPreviewFilters.statusFilter}
                  onChange={(e) => {
                    const next = { ...mapPreviewFilters, statusFilter: e.target.value };
                    setMapPreviewFilters(next);
                    openMapExistingModal(next);
                  }}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="ALL">All Mapping Statuses</option>
                  <option value="READY">Ready Only</option>
                  <option value="ALREADY_ASSIGNED">Already Assigned Only</option>
                  <option value="CONFLICT">Conflicts Only</option>
                  <option value="NEEDS_REVIEW">Needs Review / Unmatched Only</option>
                </select>
                <select
                  value={mapPreviewFilters.areaFilter}
                  onChange={(e) => {
                    const next = { ...mapPreviewFilters, areaFilter: e.target.value };
                    setMapPreviewFilters(next);
                    openMapExistingModal(next);
                  }}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="ALL">All Areas</option>
                  {(mapPreviewData?.areas || []).map((a: any) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
                <select
                  value={mapPreviewFilters.employeeFilter}
                  onChange={(e) => {
                    const next = { ...mapPreviewFilters, employeeFilter: e.target.value };
                    setMapPreviewFilters(next);
                    openMapExistingModal(next);
                  }}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="ALL">All Employees</option>
                  <option value="UNASSIGNED">Currently Unassigned</option>
                  {(mapPreviewData?.employees || []).map((emp: any) => (
                    <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeId})</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Preview Table */}
            <div className="flex-1 overflow-y-auto p-4">
              {mapPreviewLoading ? (
                <div className="py-12 text-center text-sm text-gray-500">Inspecting customers and matching geographical areas...</div>
              ) : (mapPreviewData?.rows || []).length === 0 ? (
                <div className="py-12 text-center text-sm text-gray-500">No customers matched your preview filter.</div>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#0A2540] text-white font-semibold sticky top-0">
                    <tr>
                      <th className="px-2.5 py-2.5 w-8 text-center">Map</th>
                      <th className="px-2.5 py-2.5">Customer</th>
                      <th className="px-2.5 py-2.5">Detected Area</th>
                      <th className="px-2.5 py-2.5">Current Employee</th>
                      <th className="px-2.5 py-2.5">Suggested / Override Employee</th>
                      <th className="px-2.5 py-2.5">Mapping Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(mapPreviewData?.rows || []).map((row: any) => {
                      const dec = mapDecisions[row.buyerId] || {
                        included: row.mappingStatus === 'READY',
                        targetEmployeeId: row.suggestedEmployeeId || '',
                        fieldAreaId: row.detectedAreaId || '',
                        allowOverwrite: false,
                      };
                      const canCheck = Boolean(dec.targetEmployeeId || row.suggestedEmployeeId);
                      return (
                        <tr key={row.buyerId} className={dec.included ? 'bg-emerald-50/40' : 'hover:bg-gray-50'}>
                          <td className="px-2.5 py-2 text-center">
                            <input
                              type="checkbox"
                              disabled={!canCheck}
                              checked={dec.included && canCheck}
                              onChange={(e) =>
                                setMapDecisions((prev) => ({
                                  ...prev,
                                  [row.buyerId]: {
                                    ...dec,
                                    included: e.target.checked,
                                    allowOverwrite: Boolean(row.currentEmployeeId) && e.target.checked,
                                  },
                                }))
                              }
                              className="rounded border-gray-300 text-[#064D2B] cursor-pointer"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <div className="font-bold text-gray-900">{row.businessName}</div>
                            <div className="text-[10px] font-mono text-gray-500">{row.buyerCode} · {row.mobile}</div>
                          </td>
                          <td className="px-2.5 py-2">
                            <div className="font-semibold text-gray-800">{row.detectedAreaName}</div>
                            <div className="text-[10px] text-gray-500">{[row.villageTown, row.city, row.district].filter(Boolean).join(', ')}</div>
                          </td>
                          <td className="px-2.5 py-2">
                            {row.currentEmployeeId ? (
                              <span className="font-semibold text-gray-900">{row.currentEmployeeName} ({row.currentEmployeeCode})</span>
                            ) : (
                              <span className="text-amber-700 font-semibold">Unassigned</span>
                            )}
                          </td>
                          <td className="px-2.5 py-2">
                            <select
                              value={dec.targetEmployeeId}
                              onChange={(e) =>
                                setMapDecisions((prev) => ({
                                  ...prev,
                                  [row.buyerId]: {
                                    ...dec,
                                    targetEmployeeId: e.target.value,
                                    included: Boolean(e.target.value) && (!row.currentEmployeeId || dec.included),
                                  },
                                }))
                              }
                              className="w-full max-w-[220px] border border-gray-300 rounded px-2 py-1 bg-white text-xs"
                            >
                              <option value="">-- Select Employee --</option>
                              {(mapPreviewData?.employees || []).map((emp: any) => (
                                <option key={emp.id} value={emp.id}>
                                  {emp.fullName} ({emp.employeeId})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2.5 py-2">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-block ${
                              row.mappingStatus === 'READY'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : row.mappingStatus === 'ALREADY_ASSIGNED'
                                ? 'bg-slate-100 text-slate-700 border-slate-200'
                                : row.mappingStatus === 'CONFLICT'
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}>
                              {row.mappingStatus.replace(/_/g, ' ')}
                            </span>
                            <div className="text-[10px] text-gray-500 mt-0.5 max-w-[220px]">{row.statusReason}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="p-4 border-t border-gray-200 bg-gray-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex-1 flex items-center gap-2">
                <label className="font-semibold text-gray-700 shrink-0">Audit Note:</label>
                <input
                  type="text"
                  value={mapReason}
                  onChange={(e) => setMapReason(e.target.value)}
                  className="flex-1 border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMapPreviewModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-100 font-bold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={mapConfirming}
                  onClick={handleConfirmBulkMapExisting}
                  className="px-5 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {mapConfirming ? 'Applying Area Mapping...' : 'Confirm Area Mapping'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT AREA MODAL */}
      {areaFormModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveAreaForm} className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-xl border border-gray-200 text-xs">
            <div className="p-4 bg-[#064D2B] text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">{areaFormModal.mode === 'edit' ? 'Edit Geographical Area' : 'Add New Geographical Area'}</h3>
              <button type="button" onClick={() => setAreaFormModal(null)} className="cursor-pointer"><X size={16} /></button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Area Name *</label>
                <input
                  required
                  value={areaFormModal.name}
                  onChange={(e) => setAreaFormModal({ ...areaFormModal, name: e.target.value })}
                  placeholder="e.g. Parkal"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">District</label>
                  <input
                    value={areaFormModal.district}
                    onChange={(e) => setAreaFormModal({ ...areaFormModal, district: e.target.value })}
                    placeholder="e.g. Hanamkonda"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">State</label>
                  <input
                    value={areaFormModal.state}
                    onChange={(e) => setAreaFormModal({ ...areaFormModal, state: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Landmark / Coverage Notes</label>
                <input
                  value={areaFormModal.address}
                  onChange={(e) => setAreaFormModal({ ...areaFormModal, address: e.target.value })}
                  placeholder="Mandi / Market boundaries"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button type="button" onClick={() => setAreaFormModal(null)} className="px-4 py-2 rounded-lg border border-gray-300 font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-4 py-2 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer">
                  {submitting ? 'Saving...' : 'Save Area'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ASSIGN EMPLOYEE TO AREA MODAL */}
      {areaAssignModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAssignAreaSubmit} className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-xl border border-gray-200 text-xs">
            <div className="p-4 bg-[#0A2540] text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">Assign Responsible Employee — {areaAssignModal.area.name}</h3>
              <button type="button" onClick={() => setAreaAssignModal(null)} className="cursor-pointer"><X size={16} /></button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Select Sales Employee *</label>
                <select
                  required
                  value={areaAssignModal.employeeId}
                  onChange={(e) => setAreaAssignModal({ ...areaAssignModal, employeeId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">-- Select Sales Employee --</option>
                  {activeSalesEmployees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeId})</option>
                  ))}
                </select>
              </div>
              <label className="flex items-start gap-2 font-semibold text-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={areaAssignModal.replaceExisting}
                  onChange={(e) => setAreaAssignModal({ ...areaAssignModal, replaceExisting: e.target.checked })}
                  className="mt-0.5 rounded border-gray-300"
                />
                <span>Replace any existing assigned employee on this area (prevents multi-employee conflict)</span>
              </label>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Notes</label>
                <input
                  value={areaAssignModal.notes}
                  onChange={(e) => setAreaAssignModal({ ...areaAssignModal, notes: e.target.value })}
                  placeholder="Optional allocation notes..."
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button type="button" onClick={() => setAreaAssignModal(null)} className="px-4 py-2 rounded-lg border border-gray-300 font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-4 py-2 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer">
                  {submitting ? 'Assigning...' : 'Confirm Area Assignment'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* AREA REASSIGNMENT -> EXISTING CUSTOMERS REVIEW PROMPT MODAL (Phase 4) */}
      {areaReassignPrompt && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-amber-300 text-xs">
            <div className="p-4 bg-[#0A2540] text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">Review Existing Customers in &ldquo;{areaReassignPrompt.areaName}&rdquo;</h3>
              <button type="button" onClick={() => setAreaReassignPrompt(null)} className="cursor-pointer"><X size={16} /></button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-gray-700">
                Area responsibility changed to <strong>{areaReassignPrompt.newEmployeeName} ({areaReassignPrompt.newEmployeeCode})</strong>.{' '}
                <strong>{areaReassignPrompt.affectedBuyers.length}</strong> existing customer(s) in this area currently belong to other employees or are unassigned. Select customers you want to transfer now (existing customers are never transferred silently):
              </p>
              <div className="max-h-48 overflow-y-auto border border-gray-200 rounded-xl divide-y divide-gray-100">
                {areaReassignPrompt.affectedBuyers.map((b: any) => {
                  const checked = areaReassignPrompt.selectedIds.includes(b.id);
                  return (
                    <label key={b.id} className="flex items-center justify-between px-3 py-2 hover:bg-gray-50 cursor-pointer">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setAreaReassignPrompt({
                              ...areaReassignPrompt,
                              selectedIds: e.target.checked
                                ? [...areaReassignPrompt.selectedIds, b.id]
                                : areaReassignPrompt.selectedIds.filter((id) => id !== b.id),
                            });
                          }}
                        />
                        <span className="font-bold text-gray-900">{b.businessName}</span>
                        <span className="text-[10px] font-mono text-gray-500">{b.buyerCode}</span>
                      </span>
                      <span className="text-[11px] text-gray-600">{b.currentEmployeeName}</span>
                    </label>
                  );
                })}
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Transfer Reason</label>
                <input
                  value={areaReassignPrompt.reason}
                  onChange={(e) => setAreaReassignPrompt({ ...areaReassignPrompt, reason: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setAreaReassignPrompt(null)}
                  className="px-4 py-2 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Keep Existing Assignments
                </button>
                <button
                  type="button"
                  disabled={transferring || areaReassignPrompt.selectedIds.length === 0}
                  onClick={handleConfirmAreaCustomersReassign}
                  className="px-4 py-2 rounded-lg bg-[#064D2B] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {transferring ? 'Transferring...' : `Transfer ${areaReassignPrompt.selectedIds.length} Customer(s)`}
                </button>
              </div>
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
