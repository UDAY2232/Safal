import React, { useState, useEffect } from 'react';
import {
  FileText,
  Hourglass,
  CheckCircle,
  CheckCircle2,
  Coins,
  Search,
  Calendar,
  Filter,
  ArrowRight,
  TrendingUp,
  Download,
  Plus,
  ShoppingCart,
  ArrowDownToLine,
  SlidersHorizontal,
  CreditCard,
  AlertCircle,
  XCircle,
  Clock,
  User,
  MapPin,
  Image as ImageIcon,
  Building2,
  ShieldCheck,
  Percent,
  Layers,
  Truck,
  ArrowRightLeft,
  History,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { PurchaseOrder } from '../types';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { PODetailModal } from '../components/PODetailModal';
import { POFinancialsModal } from '../components/POFinancialsModal';
import { CreatePOModal } from '../components/CreatePOModal';
import { SubmitDuePaymentModal } from '../components/SubmitDuePaymentModal';
import { AddDuePOModal } from '../components/AddDuePOModal';
import { ProofViewerModal } from '../components/ProofViewerModal';
import { getDestinationHub } from '../utils/hubHelpers';

interface PurchaseOrdersPageProps {
  onNotify: (msg: string) => void;
  showCreateModal: boolean;
  setShowCreateModal: (show: boolean) => void;
  mode?: 'PO' | 'CD';
  initialOrderId?: string | null;
  initialSearch?: string | null;
  initialOpenProof?: boolean;
  onClearInitialAction?: () => void;
}

export const PurchaseOrdersPage: React.FC<PurchaseOrdersPageProps> = ({
  onNotify,
  showCreateModal,
  setShowCreateModal,
  mode,
  initialOrderId,
  initialSearch,
  initialOpenProof,
  onClearInitialAction,
}) => {
  const { user } = useAuth();
  const isEmployee = user?.role === 'EMPLOYEE' || user?.role === 'SALES_EMPLOYEE';
  const isAdmin = user?.role === 'ADMIN';
  const isAccountant = user?.role === 'ACCOUNTANT';
  const isVendor = user?.role === 'VENDOR';
  const isCD = mode === 'CD' || isEmployee;

  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [staffEmployees, setStaffEmployees] = useState<any[]>([]);
  const [selectedCDIds, setSelectedCDIds] = useState<string[]>([]);
  const [cdTransferTargets, setCdTransferTargets] = useState<PurchaseOrder[] | null>(null);
  const [cdTransferEmpId, setCdTransferEmpId] = useState('');
  const [cdTransferReason, setCdTransferReason] = useState('');
  const [transferringCD, setTransferringCD] = useState(false);
  const [cdTransferError, setCdTransferError] = useState('');
  const [showCDHistoryModal, setShowCDHistoryModal] = useState(false);
  const [cdHistoryRows, setCdHistoryRows] = useState<any[]>([]);
  const [cdHistoryLoading, setCdHistoryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [status, setStatus] = useState('All');
  const [financialStatus, setFinancialStatus] = useState('All');
  const [viewMode, setViewMode] = useState<'reference' | 'financial'>('reference');
  const [activeSection, setActiveSection] = useState<
    'all' | 'vendor' | 'admin' | 'pending_verification' | 'amount_update_pending' | 'due'
  >('all');
  const [selectedPO, setSelectedPO] = useState<PurchaseOrder | null>(null);
  const [financialPO, setFinancialPO] = useState<PurchaseOrder | null>(null);
  const [duePaymentPO, setDuePaymentPO] = useState<PurchaseOrder | null>(null);
  const [proofViewerOrder, setProofViewerOrder] = useState<PurchaseOrder | null>(null);
  const [showAddDueModal, setShowAddDueModal] = useState(false);

  const loadOrders = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      let query = '?';
      if (status !== 'All') query += `status=${status}&`;
      if (financialStatus !== 'All') query += `financialStatus=${financialStatus}&`;
      if (search) query += `search=${encodeURIComponent(search)}&`;
      if (fromDate) query += `fromDate=${encodeURIComponent(fromDate)}&`;
      if (toDate) query += `toDate=${encodeURIComponent(toDate)}&`;
      if (isEmployee) {
        query += `myOrders=true&type=CD&`;
      } else if (isCD) {
        query += `type=CD&`;
      } else {
        query += `type=PO&`;
      }

      const list = await api.getPurchaseOrders(query);
      const scopedList = isEmployee ? list.filter((o: any) => o.createdById === user?.id) : list;
      setOrders(scopedList);
    } catch (err: any) {
      if (!silent) onNotify(err.message || 'Failed to fetch records');
    } finally {
      if (!silent) setLoading(false);
    }
  };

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

  const openCDTransferModal = (targets: PurchaseOrder[]) => {
    if (!isAdmin) {
      onNotify('Only Admin can transfer CD responsibility.');
      return;
    }
    if (!targets || targets.length === 0) return;
    const singleOwnerUid = targets.length === 1 ? (targets[0] as any).createdById : null;
    const defaultEmp =
      staffEmployees.find((e: any) => e.userId !== singleOwnerUid)?.id ||
      staffEmployees[0]?.id ||
      '';
    setCdTransferEmpId(defaultEmp);
    setCdTransferReason('');
    setCdTransferError('');
    setCdTransferTargets(targets);
  };

  const handleConfirmCDTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cdTransferTargets || cdTransferTargets.length === 0) return;
    if (!cdTransferEmpId) {
      setCdTransferError('Please select a target employee.');
      return;
    }
    try {
      setTransferringCD(true);
      setCdTransferError('');
      const res = await api.transferCDResponsibility({
        poIds: cdTransferTargets.map((o) => o.id),
        employeeId: cdTransferEmpId,
        reason: cdTransferReason.trim() || undefined,
      });
      onNotify(res?.message || 'CD responsibility transferred cleanly!');
      setCdTransferTargets(null);
      setSelectedCDIds([]);
      await loadOrders();
    } catch (err: any) {
      setCdTransferError(err.message || 'Failed to transfer CD responsibility');
    } finally {
      setTransferringCD(false);
    }
  };

  const openCDTransferHistory = async () => {
    setShowCDHistoryModal(true);
    setCdHistoryLoading(true);
    try {
      const res = await api.getCDTransferHistory();
      setCdHistoryRows(res?.history || []);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load CD transfer history');
    } finally {
      setCdHistoryLoading(false);
    }
  };

  // Instant Realtime Live Sync Listener
  useEffect(() => {
    const handleLiveSync = () => {
      loadOrders(true);
    };
    window.addEventListener('safal_live_sync', handleLiveSync);
    return () => window.removeEventListener('safal_live_sync', handleLiveSync);
  }, [status, financialStatus, search, fromDate, toDate]);

  useEffect(() => {
    loadOrders();
    const interval = setInterval(() => {
      loadOrders();
    }, 4000);
    return () => clearInterval(interval);
  }, [status, financialStatus]);

  useEffect(() => {
    if (isVendor && (activeSection === 'vendor' || activeSection === 'admin')) {
      setActiveSection('all');
    }
  }, [isVendor, activeSection]);

  // Deep-link from System Notifications: auto-search and open modal
  useEffect(() => {
    if (initialOpenProof) {
      setActiveSection('amount_update_pending');
    }
    if (initialSearch) {
      setSearch(initialSearch);
    }
    if (initialOrderId) {
      api
        .getPurchaseOrderById(initialOrderId)
        .then((ord) => {
          if (initialOpenProof && ord.paymentProofUrl) {
            setProofViewerOrder(ord);
          } else {
            setSelectedPO(ord);
          }
        })
        .catch((err) => {
          console.warn('Could not auto-open order from notification:', err);
        })
        .finally(() => {
          if (onClearInitialAction) onClearInitialAction();
        });
    }
  }, [initialOrderId, initialSearch, initialOpenProof]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadOrders();
  };

  const isOrderRejected = (o: any) =>
    o.status === 'REJECTED' || Boolean(o.rejectionReason && String(o.rejectionReason).trim() !== '');

  const isVendorOrder = (o: any) =>
    o.creatorRole === 'VENDOR' ||
    Boolean(o.vendorProfileId) ||
    Boolean(o.isVendor) ||
    (o.supplier?.supplierCode && o.supplier.supplierCode.startsWith('VND-')) ||
    (o.notes && o.notes.includes('Vendor Consignment'));

  const vendorOrders = orders.filter((o) => isVendorOrder(o));
  const adminOrders = orders.filter((o) => !isVendorOrder(o));

  // Vendor PO Aggregations (SAFAL 5%, APMC 1%, Total 6%, Net 94%)
  const nonRejectedVendorOrders = vendorOrders.filter((o) => !isOrderRejected(o) && o.status !== 'CANCELLED');
  const vendorTotalAmount = nonRejectedVendorOrders.reduce((sum, o) => sum + Number(o.grandTotal || 0), 0);
  const vendorTotalSafalComm = nonRejectedVendorOrders.reduce((sum, o) => {
    const val = o.safalCommissionAmount !== undefined && o.safalCommissionAmount !== null && Number(o.safalCommissionAmount) > 0
      ? Number(o.safalCommissionAmount)
      : Math.round(Number(o.grandTotal || 0) * 0.05);
    return sum + val;
  }, 0);
  const vendorTotalApmcComm = nonRejectedVendorOrders.reduce((sum, o) => {
    const val = o.apmcCommissionAmount !== undefined && o.apmcCommissionAmount !== null && Number(o.apmcCommissionAmount) > 0
      ? Number(o.apmcCommissionAmount)
      : Math.round(Number(o.grandTotal || 0) * 0.01);
    return sum + val;
  }, 0);
  const vendorTotalCommission = vendorTotalSafalComm + vendorTotalApmcComm;
  const vendorNetPayable = Math.max(0, vendorTotalAmount - vendorTotalCommission);

  // Admin PO Aggregations (SAFAL 0%, APMC 0%, Total 0%, Net = PO Amount)
  const nonRejectedAdminOrders = adminOrders.filter((o) => !isOrderRejected(o) && o.status !== 'CANCELLED');
  const adminTotalAmount = nonRejectedAdminOrders.reduce((sum, o) => sum + Number(o.grandTotal || 0), 0);

  const handleExportCSV = async () => {
    try {
      if (activeSection === 'vendor') {
        const headers = ['S.No', 'PO Number', 'Vendor', 'Area', 'Commodity', 'PO Amount (₹)', 'SAFAL 5% (₹)', 'APMC 1% (₹)', 'Total Commission (₹)', 'Net Amount (₹)', 'Date', 'Status'];
        const rows = vendorOrders.map((o, idx) => {
          const grand = Number(o.grandTotal || 0);
          const safal = Number(o.safalCommissionAmount || 0) > 0 ? Number(o.safalCommissionAmount) : Math.round(grand * 0.05);
          const apmc = Number(o.apmcCommissionAmount || 0) > 0 ? Number(o.apmcCommissionAmount) : Math.round(grand * 0.01);
          const comm = safal + apmc;
          const net = Math.max(0, grand - comm);
          const itemsDesc = o.items && o.items.length > 0 ? o.items.map((i: any) => `${i.fruitName} (${i.quantity} ${i.unit})`).join('; ') : 'Wholesale Fruits';
          return [
            idx + 1,
            `"${o.poNumber}"`,
            `"${(o.supplierName || 'Vendor').replace(/"/g, '""')}"`,
            `"${(o.orderPersonPlace || 'Warangal').replace(/"/g, '""')}"`,
            `"${itemsDesc.replace(/"/g, '""')}"`,
            grand,
            safal,
            apmc,
            comm,
            net,
            o.poDate ? new Date(o.poDate).toISOString().split('T')[0] : '',
            o.status,
          ].join(',');
        });
        const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent([headers.join(','), ...rows].join('\n'));
        const link = document.createElement('a');
        link.setAttribute('href', csvContent);
        link.setAttribute('download', `vendor_created_pos_${new Date().toISOString().split('T')[0]}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        onNotify('Vendor-created POs exported to CSV');
        return;
      }

      if (activeSection === 'admin') {
        const headers = ['S.No', 'PO Number', 'Supplier', 'Created By', 'PO Amount (₹)', 'Cleared (₹)', 'Due Before Closure (₹)', 'Closure Adjustment (₹)', 'Current Due (₹)', 'Status', 'Date', 'Area'];
        const rows = adminOrders.map((o, idx) => {
          const grand = Number(o.grandTotal || 0);
          const cleared = Number(o.advanceAmount || 0);
          const isClosed = o.status === 'CLOSED';
          const dueBefore = isClosed
            ? Number(o.dueBeforeClosure != null ? o.dueBeforeClosure : (o.closureLossAmount || 0))
            : Math.max(0, grand - cleared);
          const closureAdj = isClosed ? Number(o.closureLossAmount || 0) : 0;
          const currentDue = isClosed ? 0 : Math.max(0, grand - cleared);
          return [
            idx + 1,
            `"${o.poNumber}"`,
            `"${(o.supplierName || 'Supplier').replace(/"/g, '""')}"`,
            `"${(o.createdByName || 'Admin').replace(/"/g, '""')}"`,
            grand,
            cleared,
            dueBefore,
            closureAdj,
            currentDue,
            o.status,
            o.poDate ? new Date(o.poDate).toISOString().split('T')[0] : '',
            `"${(o.orderPersonPlace || 'Warangal').replace(/"/g, '""')}"`,
          ].join(',');
        });
        const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent([headers.join(','), ...rows].join('\n'));
        const link = document.createElement('a');
        link.setAttribute('href', csvContent);
        link.setAttribute('download', `admin_created_pos_${new Date().toISOString().split('T')[0]}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        onNotify('Admin-created POs exported to CSV');
        return;
      }

      await api.downloadReportCSV('purchase-orders');
      onNotify('Purchase orders report downloaded as CSV');
    } catch {
      onNotify('Failed to download report');
    }
  };

  // Calculations for All POs (Strict Rule: If due is pending > 0, status is OPEN, unless explicitly REJECTED/CANCELLED!)
  const rejectedCount = orders.filter((o) => isOrderRejected(o)).length;
  const nonRejectedOrders = orders.filter((o) => !isOrderRejected(o) && o.status !== 'CANCELLED');
  const totalAmount = nonRejectedOrders.reduce((sum, o) => sum + Number(o.grandTotal), 0);
  const isVendorSettledWithoutSlips = (o: any) => {
    const isVendorPO = isVendorOrder(o);
    const isCreatedByShanker = Boolean(
      o.createdByName?.toLowerCase().includes('shanker') ||
      (!isVendorPO && (o.creatorRole === 'ADMIN' || !o.creatorRole))
    );
    if (isCreatedByShanker || !isVendorPO) return false;
    const settle = (o as any).settlementDetails;
    const isSettled = Boolean(settle?.settlementCompleted && Number(settle?.finalBalanceDue || 0) === 0);
    const isWriteOffOnly =
      o.status === 'CLOSED' &&
      (Number(o.closureLossAmount || 0) > 0 || o.closureType === 'WRITE_OFF_BALANCE') &&
      !isSettled;
    if (isWriteOffOnly) return false;
    const hasSafalSlips = Boolean(
      (settle?.finalSettlementProofUrls && settle.finalSettlementProofUrls.length > 0) ||
      settle?.finalSettlementProofUrl ||
      settle?.hasSafalSettlementImages
    );
    return !hasSafalSlips && (
      isSettled ||
      (o.status === 'CLOSED' && Number(o.closureLossAmount || 0) === 0 && o.closureType !== 'WRITE_OFF_BALANCE')
    );
  };

  const openCount = orders.filter((o) => {
    if (isOrderRejected(o) || o.status === 'CANCELLED') return false;
    const isVendorPO = isVendorOrder(o);
    const isCreatedByShanker = Boolean(
      o.createdByName?.toLowerCase().includes('shanker') ||
      (!isVendorPO && (o.creatorRole === 'ADMIN' || !o.creatorRole))
    );
    const settle = (o as any).settlementDetails;
    const isSafalSettled = Boolean(settle?.settlementCompleted && Number(settle?.finalBalanceDue || 0) === 0);
    const isWriteOffOnlyVendorPO =
      !isCreatedByShanker &&
      o.status === 'CLOSED' &&
      (Number(o.closureLossAmount || 0) > 0 || o.closureType === 'WRITE_OFF_BALANCE') &&
      !isSafalSettled;
    if (isWriteOffOnlyVendorPO || isVendorSettledWithoutSlips(o)) return true;
    if (o.status === 'CLOSED') return false;
    const pend = Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0));
    return pend > 0 || o.status === 'OPEN';
  }).length;
  const closedCount = orders.filter((o) => {
    if (isOrderRejected(o)) return false;
    const isVendorPO = isVendorOrder(o);
    const isCreatedByShanker = Boolean(
      o.createdByName?.toLowerCase().includes('shanker') ||
      (!isVendorPO && (o.creatorRole === 'ADMIN' || !o.creatorRole))
    );
    const settle = (o as any).settlementDetails;
    const isSafalSettled = Boolean(settle?.settlementCompleted && Number(settle?.finalBalanceDue || 0) === 0);
    const isWriteOffOnlyVendorPO =
      !isCreatedByShanker &&
      o.status === 'CLOSED' &&
      (Number(o.closureLossAmount || 0) > 0 || o.closureType === 'WRITE_OFF_BALANCE') &&
      !isSafalSettled;
    if (isWriteOffOnlyVendorPO || isVendorSettledWithoutSlips(o)) return false;
    return o.status === 'CLOSED';
  }).length;

  // 1-Day Window Grace Period for Customer Dues (CD):
  // Employee creates CD with 1-day time to settle. If not closed within 1 day (24 hours), it automatically moves into Due CD Tracker!
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  const dueOrders = orders.filter((o) => {
    if (isOrderRejected(o) || o.status === 'CANCELLED' || o.status === 'CLOSED') return false;
    const pend = Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0));
    if (pend <= 0) return false;

    if (isCD) {
      const orderTime = new Date(o.poDate || o.createdAt).getTime();
      const isOverOneDay = (Date.now() - orderTime) >= ONE_DAY_MS;
      return isOverOneDay;
    }
    return true;
  });

  // Active CDs still within the 1-day grace period
  const activeGraceCDs = isCD ? orders.filter((o) => {
    if (isOrderRejected(o)) return false;
    const pend = Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0));
    if (pend <= 0) return false;
    const orderTime = new Date(o.poDate || o.createdAt).getTime();
    return (Date.now() - orderTime) < ONE_DAY_MS;
  }) : [];

  const isProofVerified = (o: any) =>
    Boolean(o.paymentProofNotes?.includes('[ADMIN_VERIFIED]') || o.paymentProofNotes?.includes('adminVerified'));

  // Amount Update Pending Verification: CDs where payment settlement proof was uploaded and awaiting Admin verification & closure
  const amountUpdatePendingOrders = orders.filter((o) => {
    if (isOrderRejected(o) || o.status === 'CLOSED' || o.status === 'CANCELLED') return false;
    return Boolean(o.paymentProofUrl) && !isProofVerified(o);
  });

  // New Orders awaiting initial approval (created but not yet approved)
  const newApprovalOrders = orders.filter((o) => {
    if (isOrderRejected(o) || o.status === 'CLOSED' || o.status === 'CANCELLED') return false;
    return o.status === 'PENDING_APPROVAL';
  });

  // Pending verification records (awaiting Admin/Accountant approval or with unverified proof)
  const pendingVerificationOrders = orders.filter((o) => {
    if (isOrderRejected(o) || o.status === 'CLOSED' || o.status === 'CANCELLED') return false;
    if (o.status === 'PENDING_APPROVAL') return true;
    if (Boolean(o.paymentProofUrl) && !isProofVerified(o)) return true;
    return false;
  });

  const displayedOrders =
    activeSection === 'amount_update_pending'
      ? amountUpdatePendingOrders
      : activeSection === 'pending_verification'
      ? (isCD ? newApprovalOrders : pendingVerificationOrders)
      : activeSection === 'due'
      ? dueOrders
      : activeSection === 'vendor'
      ? vendorOrders
      : activeSection === 'admin'
      ? adminOrders
      : orders;

  const totalDueAmount = dueOrders.reduce((sum, o) => {
    return sum + Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0));
  }, 0);

  const totalCompletedAmount = dueOrders.reduce((sum, o) => sum + Number(o.advanceAmount || 0), 0);
  const totalDueCommitment = dueOrders.reduce((sum, o) => sum + Number(o.grandTotal || 0), 0);

  const pendingVerificationTotalValue = pendingVerificationOrders.reduce((sum, o) => sum + Number(o.grandTotal || 0), 0);
  const pendingVerificationDueBalance = pendingVerificationOrders.reduce((sum, o) => {
    return sum + Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0));
  }, 0);
  const pendingVerificationWithProof = pendingVerificationOrders.filter((o) => Boolean(o.paymentProofUrl)).length;

  const amountUpdateTotalValue = amountUpdatePendingOrders.reduce((sum, o) => sum + Number(o.grandTotal || 0), 0);
  const amountUpdatePaidAmount = amountUpdatePendingOrders.reduce((sum, o) => sum + Number(o.advanceAmount || 0), 0);
  const amountUpdateDueBalance = amountUpdatePendingOrders.reduce((sum, o) => {
    return sum + Math.max(0, Number(o.grandTotal || 0) - Number(o.advanceAmount || 0));
  }, 0);

  return (
    <div className="space-y-5">
      {/* 1. Page Title & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#E7F5E9] rounded-xl text-[#064D2B]">
              <ShoppingCart size={26} strokeWidth={2.4} />
            </div>
            <h1 className="text-2xl lg:text-3xl font-extrabold text-[#064D2B] font-['Manrope'] tracking-tight">
              {isCD ? (isEmployee ? 'My Customer Dues (CD)' : 'Customer Due (CD) Management') : 'Purchase Order (PO) Management'}
            </h1>
          </div>
          {/* Green accent underline bar */}
          <div className="h-1 w-64 bg-[#087A3E] rounded-full mt-2 ml-1" />
        </div>

        <div className={`grid ${isVendor ? 'grid-cols-1' : 'grid-cols-2'} gap-2 w-full sm:w-auto sm:flex sm:items-center sm:gap-2.5`}>
          {/* Direct Settle Due POs / CDs Button - ONLY for ADMIN / ACCOUNTANT / EMPLOYEE, NEVER FOR VENDORS */}
          {!isVendor && (
            <button
              onClick={() => {
                setActiveSection('due');
                if (dueOrders.length === 1) {
                  setDuePaymentPO(dueOrders[0]);
                }
              }}
              className={`inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition border ${
                activeSection === 'due'
                  ? 'bg-rose-50 text-rose-800 border-rose-300 ring-2 ring-rose-200'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <CreditCard size={16} />
              <span className="truncate">{isCD ? 'Due CD Tracker' : 'Due Tracker'}</span>
              {dueOrders.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-xs bg-rose-600 text-white font-extrabold ml-0.5">
                  {dueOrders.length}
                </span>
              )}
            </button>
          )}

          {/* Create CD / PO Button (Hidden for Vendors - Vendors only create Supply PO from their dashboard) */}
          {!isVendor && (
            <button
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-5 py-2.5 bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs sm:text-sm font-bold rounded-xl shadow-md transition"
            >
              <Plus size={16} /> <span className="truncate">{isCD ? 'Create CD' : 'Create PO'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Primary Section Switcher Tabs: All POs / CDs vs Vendor-Created POs vs Admin-Created POs vs Due Tracker */}
      <div className="bg-white p-2 rounded-2xl border border-[#D5E3D8] shadow-xs overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-2 min-w-max">
          {/* Tab 1: All Purchase Orders */}
          <button
            type="button"
            onClick={() => setActiveSection('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap ${
              activeSection === 'all'
                ? 'bg-[#064D2B] text-white shadow-sm'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <ShoppingCart size={15} /> {isCD ? `All Customer Dues (${orders.length})` : (isVendor ? `My Purchase Orders (${orders.length})` : `All Purchase Orders (${orders.length})`)}
          </button>

          {/* Tab 2: Vendor-Created POs Section (Admin / Accountant Only) */}
          {!isCD && !isVendor && (
            <button
              type="button"
              onClick={() => setActiveSection('vendor')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap ${
                activeSection === 'vendor'
                  ? 'bg-emerald-800 text-white shadow-md ring-2 ring-emerald-500'
                  : 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 border border-emerald-300'
              }`}
            >
              <Building2 size={15} /> Vendor-Created POs ({vendorOrders.length})
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-gray-950">
                5% SAFAL + 1% APMC
              </span>
            </button>
          )}

          {/* Tab 3: Admin-Created POs Section (Admin / Accountant Only) */}
          {!isCD && !isVendor && (
            <button
              type="button"
              onClick={() => setActiveSection('admin')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap ${
                activeSection === 'admin'
                  ? 'bg-[#064D2B] text-white shadow-md ring-2 ring-emerald-600'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-300'
              }`}
            >
              <ShieldCheck size={15} /> Admin-Created POs ({adminOrders.length})
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                0% Comm (₹0)
              </span>
            </button>
          )}

          {/* Tab 4: Pending Approval */}
          {(isCD ? newApprovalOrders.length > 0 : pendingVerificationOrders.length > 0) && (
            <button
              type="button"
              onClick={() => setActiveSection('pending_verification')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap ${
                activeSection === 'pending_verification'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-200'
              }`}
              title="New orders awaiting initial approval"
            >
              <Clock size={15} /> {isCD ? 'Pending Approval' : 'Pending Approval'}
              {(isCD ? newApprovalOrders.length : pendingVerificationOrders.length) > 0 && (
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-black rounded-full bg-amber-500 text-white">
                  {isCD ? newApprovalOrders.length : pendingVerificationOrders.length}
                </span>
              )}
            </button>
          )}

          {/* Tab 5: Dedicated CD Amount Update Pending Verification Button */}
          {isCD && (
            <button
              type="button"
              onClick={() => setActiveSection('amount_update_pending')}
              className={`px-3.5 py-2 rounded-xl text-xs font-black transition flex items-center gap-2 whitespace-nowrap ${
                activeSection === 'amount_update_pending'
                  ? 'bg-emerald-700 text-white shadow-md ring-2 ring-emerald-500'
                  : 'bg-emerald-50 text-emerald-950 hover:bg-emerald-100 border-2 border-emerald-400'
              }`}
              title="Customer Dues with submitted payment amount & proof awaiting verification"
            >
              <CreditCard size={15} />
              <span>CD Amount Update Pending Verification</span>
              {amountUpdatePendingOrders.length > 0 ? (
                <span className="inline-flex items-center justify-center px-2 py-0.5 text-[10px] font-black rounded-full bg-red-600 text-white animate-pulse">
                  {amountUpdatePendingOrders.length}
                </span>
              ) : (
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-emerald-200 text-emerald-800">
                  0
                </span>
              )}
            </button>
          )}

          {/* Tab 6: Due CDs/POs Section (Hidden for Vendors) */}
          {!isVendor && (
            <button
              type="button"
              onClick={() => setActiveSection('due')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap ${
                activeSection === 'due'
                  ? 'bg-rose-700 text-white shadow-sm'
                  : 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
              }`}
              title="Orders requiring due payment collection"
            >
              <CreditCard size={15} /> {isCD ? `Due CDs Section (${dueOrders.length})` : `Due POs Section (${dueOrders.length})`}
            </button>
          )}
        </div>

        {!isVendor && activeSection === 'vendor' && (
          <div className="text-xs text-emerald-900 font-bold px-3 py-1.5 bg-emerald-50/80 rounded-xl border border-emerald-300 flex items-center justify-between gap-2 whitespace-nowrap mt-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-pulse" />
              <span>
                Vendor-Created Purchase Orders: <strong>{vendorOrders.length} Records</strong> (Auto 5% SAFAL &amp; 1% APMC Commission Deductions Applied)
              </span>
            </div>
            <span className="text-[11px] text-emerald-700 font-semibold hidden sm:inline">
              Net Vendor Settlement = 94% of Gross Consignment Value
            </span>
          </div>
        )}
        {!isVendor && activeSection === 'admin' && (
          <div className="text-xs text-gray-800 font-bold px-3 py-1.5 bg-gray-50 rounded-xl border border-gray-300 flex items-center justify-between gap-2 whitespace-nowrap mt-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-gray-600" />
              <span>
                Admin-Created Purchase Orders: <strong>{adminOrders.length} Records</strong> (Direct company procurement; SAFAL 0% &amp; APMC 0% Exempt)
              </span>
            </div>
            <span className="text-[11px] text-gray-600 font-semibold hidden sm:inline">
              Net Payable = Full PO Amount (₹0 Commission)
            </span>
          </div>
        )}
        {activeSection === 'due' && (
          <div className="text-xs text-rose-800 font-bold px-2 flex items-center gap-1.5 whitespace-nowrap mt-1">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            <span>Total Outstanding Due: <strong>₹{totalDueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
          </div>
        )}
        {activeSection === 'pending_verification' && (
          <div className="text-xs text-amber-800 font-bold px-2 flex items-center gap-1.5 whitespace-nowrap mt-1">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span>Pending Initial Approval: <strong>{isCD ? newApprovalOrders.length : pendingVerificationOrders.length} Records</strong></span>
          </div>
        )}
        {activeSection === 'amount_update_pending' && (
          <div className="text-xs text-emerald-950 font-bold px-3 py-1.5 bg-emerald-50 rounded-xl border border-emerald-300 flex items-center justify-between gap-2 whitespace-nowrap mt-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-pulse" />
              <span>
                {isCD ? 'CD' : 'PO'} Amount Update Pending Verification: <strong>{amountUpdatePendingOrders.length} Records</strong> (Awaiting Admin review of submitted proof)
              </span>
            </div>
            <span className="text-[11px] text-emerald-700 font-semibold hidden sm:inline">
              Only CDs where payment settlements &amp; proofs were submitted
            </span>
          </div>
        )}
      </div>

      {/* 2. Stat Cards Dynamic Based on Section - Side by Side (5-Columns on Large Screens) */}
      {!isVendor && activeSection === 'vendor' ? (
        /* VENDOR POs DEDICATED STAT CARDS */
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3.5 lg:gap-4">
          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-[#EEF5FF] border border-[#D4E5FB] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate">Vendor Orders</span>
              <div className="w-8 h-8 rounded-lg bg-[#DCEBFF] flex items-center justify-center text-[#1564B7] flex-shrink-0">
                <Building2 size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#0F172A] font-['Manrope'] block leading-none">
                {vendorOrders.length}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Vendor-Created POs</small>
            </div>
          </div>

          <div className="stat-card gold flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF9E6] border border-[#FCEBB5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-gray-800 truncate">Total Vendor PO Value</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEEBB0] flex items-center justify-center text-[#B68100] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-gray-900 font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹{vendorTotalAmount.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Gross Consignment Total</small>
            </div>
          </div>

          <div className="stat-card amber flex flex-col justify-between p-3.5 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-amber-900 truncate">SAFAL 5% Commission</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEF3C7] flex items-center justify-center text-amber-700 flex-shrink-0">
                <Percent size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-amber-800 font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹{vendorTotalSafalComm.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-amber-700 block mt-1 truncate">SAFAL Platform Share</small>
            </div>
          </div>

          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-[#EFF6FF] border border-[#BFDBFE] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-blue-900 truncate">APMC 1% Mandi Cess</span>
              <div className="w-8 h-8 rounded-lg bg-[#DBEAFE] flex items-center justify-center text-blue-700 flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-blue-800 font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹{vendorTotalApmcComm.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-blue-700 block mt-1 truncate">Mandi Market Cess</small>
            </div>
          </div>

          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">Net Vendor Payable (94%)</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <CheckCircle2 size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-[#064D2B] font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹{vendorNetPayable.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">Net Settlement Payable</small>
            </div>
          </div>
        </section>
      ) : activeSection === 'admin' ? (
        /* ADMIN POs DEDICATED STAT CARDS */
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3.5 lg:gap-4">
          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-[#EEF5FF] border border-[#D4E5FB] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate">Admin Orders</span>
              <div className="w-8 h-8 rounded-lg bg-[#DCEBFF] flex items-center justify-center text-[#1564B7] flex-shrink-0">
                <ShieldCheck size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#0F172A] font-['Manrope'] block leading-none">
                {adminOrders.length}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Direct Company Procurement</small>
            </div>
          </div>

          <div className="stat-card gold flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF9E6] border border-[#FCEBB5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-gray-800 truncate">Total Admin PO Value</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEEBB0] flex items-center justify-center text-[#B68100] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-gray-900 font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹{adminTotalAmount.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Gross Direct PO Total</small>
            </div>
          </div>

          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">SAFAL Commission</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <Percent size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-[#064D2B] font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹0
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">0% Applied (Exempt)</small>
            </div>
          </div>

          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">APMC Commission</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-[#064D2B] font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹0
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">0% Applied (Exempt)</small>
            </div>
          </div>

          <div className="stat-card emerald flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">Net PO Amount</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <CheckCircle2 size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl font-black text-[#064D2B] font-['Manrope'] tracking-tight block whitespace-nowrap">
                ₹{adminTotalAmount.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">Full Base Commitment</small>
            </div>
          </div>
        </section>
      ) : activeSection === 'all' ? (
        /* ALL POs STAT CARDS */
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3.5 lg:gap-4">
          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-[#EEF5FF] border border-[#D4E5FB] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate">
                {isCD ? (isEmployee ? 'My Total CDs' : 'Total Customer Dues') : 'Total PO'}
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#DCEBFF] flex items-center justify-center text-[#1564B7] flex-shrink-0">
                <FileText size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#0F172A] font-['Manrope'] block leading-none">
                {orders.length}
              </strong>
            </div>
          </div>

          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate">
                {isCD ? (isEmployee ? 'Within 1-Day Window' : 'Due Today (<1 Day)') : 'Open PO'}
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <Hourglass size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#064D2B] font-['Manrope'] block leading-none">
                {isCD ? activeGraceCDs.length : openCount}
              </strong>
            </div>
          </div>

          <div className="stat-card rose flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEEFEF] border border-[#FCD8D8] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate">
                {isCD ? (isEmployee ? 'Due CD (>1 Day)' : 'Due Tracker (>1 Day)') : 'Closed PO'}
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#FFDADA] flex items-center justify-center text-[#D32F2F] flex-shrink-0">
                <CreditCard size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#991B1B] font-['Manrope'] block leading-none">
                {isCD ? dueOrders.length : closedCount}
              </strong>
            </div>
          </div>

          {/* Card 4: Rejected Orders KPI Card */}
          <div className="stat-card rose flex flex-col justify-between p-3.5 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate">
                {isCD ? 'Rejected CD' : 'Rejected PO'}
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#FFE4E6] flex items-center justify-center text-[#E11D48] flex-shrink-0">
                <XCircle size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#BE123C] font-['Manrope'] block leading-none">
                {rejectedCount}
              </strong>
            </div>
          </div>

          {/* Card 5: Total Amount KPI Card - Beautifully formatted, never truncated */}
          <div className="stat-card gold flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF9E6] border border-[#FCEBB5] shadow-2xs min-w-0 col-span-2 sm:col-span-1">
            <div className="flex items-center justify-between gap-1.5">
              <span
                className="text-[11px] sm:text-xs font-bold text-[#1E293B] truncate"
                title={isCD ? (isEmployee ? 'My Total CD Amount' : 'Total CD Amount') : 'Total PO Amount'}
              >
                {isCD ? (isEmployee ? 'My Total CD Amount' : 'Total CD Amount') : 'Total PO Amount'}
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#FEEBB0] flex items-center justify-center text-[#B68100] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong
                className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-[#1F2937] font-['Manrope'] tracking-tight block whitespace-nowrap"
                title={`₹ ${totalAmount.toLocaleString('en-IN')}`}
              >
                ₹ {totalAmount.toLocaleString('en-IN')}
              </strong>
            </div>
          </div>
        </section>
      ) : activeSection === 'amount_update_pending' ? (
        /* CD AMOUNT UPDATE PENDING VERIFICATION DEDICATED STAT CARDS */
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 lg:gap-4">
          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-emerald-50 border border-emerald-300 shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-950 truncate">Amount Updates Pending</span>
              <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-800 flex-shrink-0">
                <CreditCard size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-emerald-900 font-['Manrope'] block leading-none">
                {amountUpdatePendingOrders.length}
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">Awaiting Admin Closure</small>
            </div>
          </div>

          <div className="stat-card gold flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF9E6] border border-[#FCEBB5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-gray-800 truncate">Total Settlement Paid</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEEBB0] flex items-center justify-center text-[#B68100] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-emerald-800 font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${amountUpdatePaidAmount.toLocaleString('en-IN')}`}>
                ₹ {amountUpdatePaidAmount.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Recorded by staff</small>
            </div>
          </div>

          <div className="stat-card rose flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF2F2] border border-[#FCA5A5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-red-900 truncate">Remaining Due Balance</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEE2E2] flex items-center justify-center text-red-600 flex-shrink-0">
                <AlertCircle size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-red-700 font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${amountUpdateDueBalance.toLocaleString('en-IN')}`}>
                ₹ {amountUpdateDueBalance.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-red-600 block mt-1 truncate">Pending settlement</small>
            </div>
          </div>

          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">Proofs Attached</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <CheckCircle2 size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#064D2B] font-['Manrope'] block leading-none">
                {amountUpdatePendingOrders.length}
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">Ready to verify</small>
            </div>
          </div>
        </section>
      ) : activeSection === 'pending_verification' ? (
        /* PENDING VERIFICATION DEDICATED STAT CARDS (Count, Total Value, Due Balance, Proof Attached) */
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 lg:gap-4">
          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-amber-900 truncate">Pending Review</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEF3C7] flex items-center justify-center text-amber-700 flex-shrink-0">
                <Clock size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-amber-900 font-['Manrope'] block leading-none">
                {pendingVerificationOrders.length}
              </strong>
              <small className="text-[10px] text-amber-700 block mt-1 truncate">Requires Decision</small>
            </div>
          </div>

          <div className="stat-card gold flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF9E6] border border-[#FCEBB5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-gray-800 truncate">Total Pending Value</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEEBB0] flex items-center justify-center text-[#B68100] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-gray-900 font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${pendingVerificationTotalValue.toLocaleString('en-IN')}`}>
                ₹ {pendingVerificationTotalValue.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Gross commitment</small>
            </div>
          </div>

          <div className="stat-card rose flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF2F2] border border-[#FCA5A5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-red-900 truncate">Pending Due Balance</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEE2E2] flex items-center justify-center text-red-600 flex-shrink-0">
                <AlertCircle size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-red-700 font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${pendingVerificationDueBalance.toLocaleString('en-IN')}`}>
                ₹ {pendingVerificationDueBalance.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-red-600 block mt-1 truncate">Awaiting collection</small>
            </div>
          </div>

          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">Proofs Attached</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <CheckCircle2 size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-[#064D2B] font-['Manrope'] block leading-none">
                {pendingVerificationWithProof}
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">Receipts uploaded</small>
            </div>
          </div>
        </section>
      ) : (
        /* DUE POs DEDICATED STAT CARDS (Avaru thiskunaru, Due antha undhi, Antha complete chesaru) */
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 lg:gap-4">
          {/* Card 1: Due POs Count */}
          <div className="stat-card blue flex flex-col justify-between p-3.5 rounded-2xl bg-[#FFF5F5] border border-[#FED7D7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-gray-700 truncate">Pending Due Orders</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEE2E2] flex items-center justify-center text-rose-700 flex-shrink-0">
                <CreditCard size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-xl sm:text-2xl lg:text-3xl font-black text-rose-800 font-['Manrope'] block leading-none">
                {dueOrders.length}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Orders requiring settlement</small>
            </div>
          </div>

          {/* Card 2: Total Due Balance */}
          <div className="stat-card rose flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF2F2] border border-[#FCA5A5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-red-900 truncate">Pending Due Balance</span>
              <div className="w-8 h-8 rounded-lg bg-[#FEE2E2] flex items-center justify-center text-red-600 flex-shrink-0">
                <AlertCircle size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-red-700 font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${totalDueAmount.toLocaleString('en-IN')}`}>
                ₹ {totalDueAmount.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-red-600 block mt-1 truncate">Total outstanding due</small>
            </div>
          </div>

          {/* Card 3: Advance Paid */}
          <div className="stat-card green flex flex-col justify-between p-3.5 rounded-2xl bg-[#EAF8EE] border border-[#CEEED7] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-emerald-900 truncate">Advance Paid / Cleared</span>
              <div className="w-8 h-8 rounded-lg bg-[#CEF2D8] flex items-center justify-center text-[#15813E] flex-shrink-0">
                <CheckCircle2 size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-[#064D2B] font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${totalCompletedAmount.toLocaleString('en-IN')}`}>
                ₹ {totalCompletedAmount.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-emerald-700 block mt-1 truncate">Cleared / Paid upfront</small>
            </div>
          </div>

          {/* Card 4: Total Commitment */}
          <div className="stat-card gold flex flex-col justify-between p-3.5 rounded-2xl bg-[#FEF9E6] border border-[#FCEBB5] shadow-2xs min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-bold text-gray-800 truncate">
                {isCD ? 'Total Due CD Value' : 'Total Due PO Value'}
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#FEEBB0] flex items-center justify-center text-[#B68100] flex-shrink-0">
                <Coins size={17} strokeWidth={2.2} />
              </div>
            </div>
            <div className="mt-2.5 min-w-0">
              <strong className="text-base sm:text-lg lg:text-xl xl:text-2xl font-black text-gray-900 font-['Manrope'] tracking-tight block whitespace-nowrap" title={`₹ ${totalDueCommitment.toLocaleString('en-IN')}`}>
                ₹ {totalDueCommitment.toLocaleString('en-IN')}
              </strong>
              <small className="text-[10px] text-gray-500 block mt-1 truncate">Gross total commitment</small>
            </div>
          </div>
        </section>
      )}

      {/* 3. Search & Filter Bar */}
      <section className="bg-white rounded-2xl border border-[#D5E3D8] shadow-sm p-4">
        <form onSubmit={handleSearchSubmit} className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
          {/* Search PO Number / Supplier */}
          <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 bg-white border border-[#CBD9CE] rounded-xl text-xs text-[#274837] focus-within:border-[#087A3E] focus-within:ring-2 focus-within:ring-emerald-100 transition">
            <Search size={16} className="text-gray-400 flex-shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isCD ? "Search CD Number / Customer / Buyer / Employee" : "Search PO Number / Supplier / Order Person"}
              className="w-full bg-transparent outline-none text-xs text-gray-800 placeholder-gray-400 font-medium"
            />
          </div>

          {/* Date Range: From Date -> To Date */}
          <div className="flex items-center gap-2 px-3 py-2 bg-white border border-[#CBD9CE] rounded-xl text-xs text-gray-600">
            <Calendar size={16} className="text-gray-400 flex-shrink-0" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="bg-transparent outline-none text-xs text-gray-700 font-medium"
              placeholder="From Date"
              title="From Date"
            />
            <ArrowRight size={13} className="text-gray-400 flex-shrink-0" />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="bg-transparent outline-none text-xs text-gray-700 font-medium"
              placeholder="To Date"
              title="To Date"
            />
          </div>

          {/* Status Dropdown */}
          <div className="flex items-center gap-2 px-3.5 py-2.5 bg-white border border-[#CBD9CE] rounded-xl text-xs text-gray-700 min-w-[150px]">
            <span className="font-semibold text-gray-500 whitespace-nowrap">Status :</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="bg-transparent outline-none font-bold text-gray-800 flex-1 cursor-pointer"
            >
              <option value="All">All</option>
              <option value="OPEN">Open</option>
              <option value="CLOSED">Closed</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
              <option value="REJECTED">Rejected</option>
              <option value="DRAFT">Draft</option>
            </select>
          </div>

          {/* Search Button */}
          <button
            type="submit"
            className="px-6 py-2.5 bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center justify-center gap-2"
          >
            <Search size={15} /> Search
          </button>
        </form>

        {/* View Toggle Bar & Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-4 pt-3.5 border-t border-gray-100">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">View Style:</span>
            <button
              onClick={() => setViewMode('reference')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                viewMode === 'reference'
                  ? 'bg-[#087A3E] text-white shadow-sm'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              Standard (Reference View)
            </button>
            <button
              onClick={() => setViewMode('financial')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                viewMode === 'financial'
                  ? 'bg-[#087A3E] text-white shadow-sm'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              Extended Financial P&amp;L View
            </button>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-gray-500">
              Showing <strong>{displayedOrders.length}</strong> {isCD ? 'customer dues' : 'purchase orders'}
            </span>
            {isCD && isAdmin && (
              <button
                type="button"
                onClick={openCDTransferHistory}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#0A2540] hover:bg-[#133b63] text-white rounded-lg text-xs font-bold transition cursor-pointer"
              >
                <History size={13} /> CD Transfer History
              </button>
            )}
            <button
              onClick={handleExportCSV}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-50 hover:bg-emerald-100 text-[#087A3E] border border-emerald-200 rounded-lg text-xs font-bold transition"
            >
              <ArrowDownToLine size={14} /> Export CSV
            </button>
          </div>
        </div>
      </section>

      {/* 4. Main Tables: Either Due POs Section OR All POs Table */}
      {activeSection === 'due' ? (
        /* DEDICATED DUE POs SECTION (Supplier, Due Balance, Advance Paid, Submit Due Payment) */
        <section className="bg-white rounded-2xl border border-[#D5E3D8] shadow-sm overflow-hidden">
          <div className="p-4 bg-gradient-to-r from-rose-50/80 via-amber-50/50 to-emerald-50/40 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CreditCard className="text-rose-700" size={20} />
                <h2 className="text-base font-black text-gray-900">
                  {isCD ? 'Due CD Tracker' : 'Due POs Settlement Tracker'}
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">
                  {dueOrders.length} {isCD ? 'Due CDs' : 'Dues'}
                </span>
              </div>
              <p className="text-xs text-gray-600 mt-1">
                {isCD
                  ? 'Customer & staff details, payment received, and pending due balance. Click Submit Due Payment to record settlements.'
                  : 'Supplier & staff details, advance paid, and pending balance. Click Submit Due Payment to record settlements.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <span className="px-3.5 py-1.5 bg-rose-700 text-white rounded-xl text-xs font-black shadow-xs">
                Total Due: ₹{totalDueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          <div className="table-scroll-wrap overflow-x-auto w-full">
            <table className="w-full border-collapse min-w-[960px]">
              <thead>
                <tr className="bg-[#064D2B] text-white">
                  <th className="py-3 px-3 text-center text-xs font-bold w-12 border-r border-[#085A33]">S.No.</th>
                  <th className="py-3 px-4 text-center text-xs font-bold border-r border-[#085A33]">
                    {isCD ? 'CD Number' : 'PO Number'}
                  </th>
                  <th className="py-3 px-5 text-left text-xs font-bold border-r border-[#085A33]">
                    {isCD ? 'Customer & Staff' : 'Supplier & Staff'}
                  </th>
                  <th className="py-3 px-4 text-center text-xs font-bold border-r border-[#085A33]">Order Date</th>
                  <th className="py-3 px-4 text-right text-xs font-bold border-r border-[#085A33]">
                    {isCD ? 'Total CD Value' : 'Total PO Value'}
                  </th>
                  <th className="py-3 px-4 text-right text-xs font-bold border-r border-[#085A33]">
                    {isCD ? 'Payed Amount' : 'Advance Paid'}
                  </th>
                  <th className="py-3 px-4 text-right text-xs font-bold border-r border-[#085A33]">
                    {isCD ? 'Pending CD Balance' : 'Pending Due Balance'}
                  </th>
                  <th className="py-3 px-4 text-center text-xs font-bold border-r border-[#085A33]">Status</th>
                  <th className="py-3 px-4 text-center text-xs font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 text-xs">
                {dueOrders.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center py-14 text-gray-500">
                      <CreditCard size={38} className="mx-auto text-rose-500 mb-2" />
                      <p className="font-bold text-gray-800 text-sm">
                        {isCD ? 'No Overdue Customer Dues (>1 Day)' : 'No Pending Dues Recorded Yet'}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        {isCD
                          ? 'Customer Dues exceeding the 1-day settlement period will appear here automatically.'
                          : 'Pending dues requiring settlement will appear here automatically.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  dueOrders.map((order, index) => {
                    const grand = Number(order.grandTotal);
                    const adv = Number(order.advanceAmount || 0);
                    const pending = order.status === 'CLOSED' ? 0 : Math.max(0, grand - adv);
                    const pct = grand > 0 ? Math.min(100, Math.round((adv / grand) * 100)) : 100;

                    return (
                      <tr key={order.id} className="hover:bg-rose-50/25 transition">
                        <td className="text-center py-3.5 px-3 font-bold text-gray-600 border-r border-gray-100">
                          {index + 1}
                        </td>
                        <td className="text-center py-3.5 px-4 font-black text-[#087A3E] border-r border-gray-100 whitespace-nowrap">
                          <button
                            onClick={() => setSelectedPO(order)}
                            className="hover:underline font-extrabold"
                            title="View Full PO Dossier"
                          >
                            {order.poNumber}
                          </button>
                        </td>
                        <td className="py-3.5 px-5 border-r border-gray-100">
                          <div className="font-bold text-gray-900 flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" />
                            <span>{order.supplierName}</span>
                          </div>
                          <div className="text-[11px] text-gray-500 flex items-center gap-1.5 mt-1">
                            <span className="font-semibold text-gray-700">{order.createdByName}</span>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                              📍 {order.orderPersonPlace || 'Hyderabad'}
                            </span>
                          </div>
                        </td>
                        <td className="text-center py-3.5 px-4 text-gray-600 border-r border-gray-100 font-medium whitespace-nowrap">
                          {new Date(order.poDate).toLocaleDateString('en-GB')}
                        </td>
                        <td className="text-right py-3.5 px-4 font-bold text-gray-900 border-r border-gray-100 whitespace-nowrap">
                          ₹{grand.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="text-right py-3.5 px-4 border-r border-gray-100 whitespace-nowrap">
                          <div className="font-bold text-[#087A3E]">
                            ₹{adv.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                          <div className="flex items-center justify-end gap-1.5 mt-1">
                            <div className="w-16 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 rounded-full"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-bold text-emerald-700">{pct}%</span>
                          </div>
                        </td>
                        <td className="text-right py-3.5 px-4 border-r border-gray-100 whitespace-nowrap">
                          <span className="inline-block px-3 py-1 rounded-lg text-xs font-black bg-rose-100 text-rose-800 border border-rose-300 shadow-xs">
                            ₹{pending.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                        </td>
                        <td className="text-center py-3.5 px-4 border-r border-gray-100 whitespace-nowrap">
                          <StatusBadge status={order.status} />
                        </td>
                        <td className="text-center py-3.5 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-2">
                            {!isVendor ? (
                              <button
                                type="button"
                                onClick={() => setDuePaymentPO(order)}
                                className="px-3 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg font-bold text-xs shadow-xs inline-flex items-center gap-1.5 transition cursor-pointer"
                                title="Submit Due Payment for this PO"
                              >
                                <CreditCard size={13} /> Submit Due Payment
                              </button>
                            ) : (
                              <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                Awaiting Mandi Payout
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedPO(order)}
                              className="p-1.5 text-gray-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition"
                              title="View Details"
                            >
                              <FileText size={15} />
                            </button>
                            {isCD && isAdmin && (
                              <button
                                type="button"
                                onClick={() => openCDTransferModal([order])}
                                className="px-2.5 py-1.5 bg-emerald-50 hover:bg-[#064D2B] text-[#064D2B] hover:text-white border border-emerald-300 rounded-lg font-bold text-xs inline-flex items-center gap-1 transition cursor-pointer"
                                title="Transfer CD Responsibility to another Employee"
                              >
                                <ArrowRightLeft size={13} /> Transfer
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (!isVendor && activeSection === 'vendor') ? (
        /* VENDOR-CREATED PO TABLE (SAFAL 5%, APMC 1%, Total 6%, Net Amount) */
        <section className="bg-white rounded-2xl border border-[#D5E3D8] shadow-sm overflow-hidden">
          <div className="p-4 bg-gradient-to-r from-emerald-50 via-teal-50/40 to-white border-b border-[#D5E3D8] flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold flex-shrink-0">
                <Building2 size={18} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-[#064D2B] font-['Manrope']">
                  Vendor-Created Purchase Orders
                </h3>
                <p className="text-[11px] text-gray-500">
                  Fruit supply consignment orders submitted by registered vendors. Automatically applied with 5% SAFAL &amp; 1% APMC mandi deductions.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-bold">
                {displayedOrders.length} Orders
              </span>
              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-emerald-50 text-[#087A3E] border border-emerald-300 rounded-lg text-xs font-bold transition shadow-xs cursor-pointer"
              >
                <ArrowDownToLine size={13} /> Export Vendor CSV
              </button>
            </div>
          </div>

          <div className="table-scroll-wrap overflow-x-auto w-full">
            <table className="w-full border-collapse min-w-[1100px]">
              <thead>
                <tr className="bg-[#064D2B] text-white">
                  <th className="py-3 px-3 text-center text-xs font-bold w-12 border-r border-[#085A33]">S.No</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">PO Number</th>
                  <th className="py-3 px-4 text-left text-xs font-bold border-r border-[#085A33]">Vendor</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Area</th>
                  <th className="py-3 px-4 text-left text-xs font-bold border-r border-[#085A33]">Commodity</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33]">PO Amount</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33] bg-[#075932]">SAFAL 5%</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33] bg-[#075932]">APMC 1%</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33] bg-[#086337]">Total Commission</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33] bg-[#096d3d]">Net Amount</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Date</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Status</th>
                  <th className="py-3 px-3 text-center text-xs font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 text-xs">
                {displayedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="text-center py-10 text-gray-400 text-xs">
                      No vendor-created purchase orders found matching your search and filter criteria.
                    </td>
                  </tr>
                ) : (
                  displayedOrders.map((order, idx) => {
                    const grand = Number(order.grandTotal || 0);
                    const safal = order.safalCommissionAmount ? Number(order.safalCommissionAmount) : Math.round(grand * 0.05);
                    const apmc = order.apmcCommissionAmount ? Number(order.apmcCommissionAmount) : Math.round(grand * 0.01);
                    const totalComm = order.totalCommissionAmount ? Number(order.totalCommissionAmount) : (safal + apmc);
                    const net = order.netPayableAmount ? Number(order.netPayableAmount) : Math.max(0, grand - totalComm);
                    const commodityDesc = order.items && order.items.length > 0
                      ? order.items.map((it: any) => `${it.fruitName} (${Number(it.quantity || 1).toLocaleString('en-IN')} ${it.unit})`).join(', ')
                      : 'Wholesale Fruits';

                    return (
                      <tr key={order.id} className="hover:bg-emerald-50/40 transition">
                        <td className="py-3 px-3 text-center text-gray-600 font-semibold">{idx + 1}</td>
                        <td className="py-3 px-3 text-center font-mono font-bold">
                          <button
                            type="button"
                            onClick={() => setSelectedPO(order)}
                            className="text-[#087A3E] hover:underline font-bold"
                          >
                            {order.poNumber}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-left">
                          <div className="font-bold text-gray-900">{order.supplierName || 'Registered Vendor'}</div>
                          {order.vendorProfile?.vendorId && (
                            <span className="text-[10px] text-gray-500 font-mono">{order.vendorProfile.vendorId}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center text-gray-700 font-medium">
                          {order.orderPersonPlace || 'Warangal'}
                        </td>
                        <td className="py-3 px-4 text-left text-gray-800 truncate max-w-[200px]" title={commodityDesc}>
                          {commodityDesc}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-gray-900">
                          ₹{grand.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-amber-700 bg-amber-50/40">
                          -₹{safal.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-blue-700 bg-blue-50/40">
                          -₹{apmc.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-rose-700 bg-rose-50/40">
                          -₹{totalComm.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-black text-emerald-800 bg-emerald-50/60 text-sm">
                          ₹{net.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-center text-gray-600">
                          {order.poDate ? new Date(order.poDate).toLocaleDateString('en-GB') : '-'}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <StatusBadge status={order.status} />
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedPO(order)}
                              className="px-2 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded font-bold text-xs transition cursor-pointer"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  onNotify(`Downloading ${order.poNumber} PDF...`);
                                  await api.downloadPurchaseOrderPDF(order.id, order.poNumber);
                                  onNotify(`Order ${order.poNumber} PDF downloaded!`);
                                } catch {
                                  window.open(api.downloadPOPDFUrl(order.id), '_blank');
                                }
                              }}
                              className="px-2 py-1 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded border border-gray-200 text-xs transition cursor-pointer"
                              title="Download PDF"
                            >
                              <Download size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : activeSection === 'admin' ? (
        /* ADMIN-CREATED PO TABLE (SAFAL Commission ₹0, APMC Commission ₹0, Net Amount = Base) */
        <section className="bg-white rounded-2xl border border-[#D5E3D8] shadow-sm overflow-hidden">
          <div className="p-4 bg-gradient-to-r from-gray-50 via-emerald-50/20 to-white border-b border-[#D5E3D8] flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-gray-100 text-gray-800 flex items-center justify-center font-bold flex-shrink-0">
                <ShieldCheck size={18} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-[#064D2B] font-['Manrope']">
                  Admin-Created Purchase Orders
                </h3>
                <p className="text-[11px] text-gray-500">
                  Direct procurement orders created by Administrators &amp; Accounts. Commission rates are 0% (SAFAL ₹0, APMC ₹0).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-gray-100 text-gray-800 border border-gray-300 text-xs font-bold">
                {displayedOrders.length} Orders
              </span>
              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 rounded-lg text-xs font-bold transition shadow-xs cursor-pointer"
              >
                <ArrowDownToLine size={13} /> Export Admin CSV
              </button>
            </div>
          </div>

          <div className="table-scroll-wrap overflow-x-auto w-full">
            <table className="w-full border-collapse min-w-[1100px]">
              <thead>
                <tr className="bg-[#064D2B] text-white">
                  <th className="py-3 px-3 text-center text-xs font-bold w-12 border-r border-[#085A33]">S.No</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">PO Number</th>
                  <th className="py-3 px-4 text-left text-xs font-bold border-r border-[#085A33]">Supplier</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Area</th>
                  <th className="py-3 px-4 text-left text-xs font-bold border-r border-[#085A33]">Commodity</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33]">PO Amount</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">SAFAL Commission</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">APMC Commission</th>
                  <th className="py-3 px-3 text-right text-xs font-bold border-r border-[#085A33] bg-[#096d3d]">Net Amount</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Created By</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Date</th>
                  <th className="py-3 px-3 text-center text-xs font-bold border-r border-[#085A33]">Status</th>
                  <th className="py-3 px-3 text-center text-xs font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 text-xs">
                {displayedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="text-center py-10 text-gray-400 text-xs">
                      No admin-created purchase orders found matching your search and filter criteria.
                    </td>
                  </tr>
                ) : (
                  displayedOrders.map((order, idx) => {
                    const grand = Number(order.grandTotal || 0);
                    const commodityDesc = order.items && order.items.length > 0
                      ? order.items.map((it: any) => `${it.fruitName} (${Number(it.quantity || 1).toLocaleString('en-IN')} ${it.unit})`).join(', ')
                      : 'Direct Wholesale Procurement';

                    return (
                      <tr key={order.id} className="hover:bg-gray-50 transition">
                        <td className="py-3 px-3 text-center text-gray-600 font-semibold">{idx + 1}</td>
                        <td className="py-3 px-3 text-center font-mono font-bold">
                          <button
                            type="button"
                            onClick={() => setSelectedPO(order)}
                            className="text-[#087A3E] hover:underline font-bold"
                          >
                            {order.poNumber}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-left font-bold text-gray-900">
                          {order.supplierName || 'Wholesale Supplier'}
                        </td>
                        <td className="py-3 px-3 text-center text-gray-700 font-medium">
                          {order.orderPersonPlace || 'Warangal'}
                        </td>
                        <td className="py-3 px-4 text-left text-gray-800 truncate max-w-[200px]" title={commodityDesc}>
                          {commodityDesc}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-gray-900">
                          ₹{grand.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-center font-mono">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                            ₹0 (0%)
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center font-mono">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                            ₹0 (0%)
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-black text-emerald-800 bg-emerald-50/60 text-sm">
                          ₹{grand.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="px-2 py-0.5 rounded-lg bg-gray-100 text-gray-800 text-[11px] font-semibold">
                            {order.createdByName || 'Admin'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center text-gray-600">
                          {order.poDate ? new Date(order.poDate).toLocaleDateString('en-GB') : '-'}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <StatusBadge status={order.status} />
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedPO(order)}
                              className="px-2 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded font-bold text-xs transition cursor-pointer"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  onNotify(`Downloading ${order.poNumber} PDF...`);
                                  await api.downloadPurchaseOrderPDF(order.id, order.poNumber);
                                  onNotify(`Order ${order.poNumber} PDF downloaded!`);
                                } catch {
                                  window.open(api.downloadPOPDFUrl(order.id), '_blank');
                                }
                              }}
                              className="px-2 py-1 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded border border-gray-200 text-xs transition cursor-pointer"
                              title="Download PDF"
                            >
                              <Download size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        /* MASTER PURCHASE ORDER TABLE (All POs) */
        <section className="bg-white rounded-2xl border border-[#D5E3D8] shadow-sm overflow-hidden">
          {isCD && isAdmin && selectedCDIds.length > 0 && (
            <div className="px-4 py-3 bg-emerald-50 border-b-2 border-emerald-300 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-[#064D2B] text-white font-black">
                  {selectedCDIds.length} CD(s) Selected
                </span>
                <span className="font-bold text-emerald-950">
                  Transfer selected Customer Due responsibility to another Employee (amounts &amp; due balance stay intact).
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCDIds([])}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => openCDTransferModal(displayedOrders.filter((o) => selectedCDIds.includes(o.id)))}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  <ArrowRightLeft size={14} /> Transfer Selected CDs ({selectedCDIds.length})
                </button>
              </div>
            </div>
          )}
          {viewMode === 'reference' ? (
            /* STANDARD REFERENCE VIEW */
            <div className="table-scroll-wrap overflow-x-auto w-full">
              <table className="w-full border-collapse min-w-[920px]">
                <thead>
                  <tr className="bg-[#064D2B] text-white">
                    {isCD && isAdmin && (
                      <th className="text-center py-3.5 px-2.5 font-bold text-xs w-9 border-r border-[#085A33]">
                        <input
                          type="checkbox"
                          aria-label="Select all visible CDs"
                          checked={displayedOrders.length > 0 && displayedOrders.every((o) => selectedCDIds.includes(o.id))}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedCDIds(displayedOrders.map((o) => o.id));
                            else setSelectedCDIds([]);
                          }}
                          className="rounded cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="text-center py-3.5 px-3 font-bold text-xs uppercase tracking-wider w-12 border-r border-[#085A33]">
                      S.No.
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      {isCD ? 'CD (Customer Due)' : 'PO (Purchase Order)'}
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      {isCD ? 'Buyer / Customer & Area' : 'Supplier & Area'}
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      Commodity & Volume
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      {isCD ? 'Delivery Destination' : 'Destination Hub'}
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      {isCD ? 'Employee (Staff)' : 'Created By'}
                    </th>
                    <th className="text-center py-3.5 px-3 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      Date
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      {isCD ? 'CD Amount (₹)' : 'PO Amount (₹)'}
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      Due Amount (₹)
                    </th>
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                      Status
                    </th>
                    {isCD && (
                      <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider border-r border-[#085A33]">
                        Due Tracker
                      </th>
                    )}
                    <th className="text-center py-3.5 px-4 font-bold text-xs uppercase tracking-wider">
                      Settlement / Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {displayedOrders.length === 0 ? (
                    <tr>
                      <td colSpan={isCD ? (isAdmin ? 13 : 12) : 11} className="text-center py-10 text-gray-400 text-xs">
                        {activeSection === 'amount_update_pending'
                          ? 'No CD amount updates awaiting verification. All submitted settlements are verified!'
                          : activeSection === 'pending_verification'
                          ? 'No new pending approval records found.'
                          : isCD
                          ? 'No customer dues (CD) found matching criteria.'
                          : 'No purchase orders found matching criteria.'}
                      </td>
                    </tr>
                  ) : (
                    displayedOrders.map((order, index) => {
                      const isRejected = isOrderRejected(order);
                      const isPending = !isRejected && (order.status === 'PENDING_APPROVAL' || order.status === 'DRAFT');
                      const isCancelled = order.status === 'CANCELLED';
                      const isWholesalePO = String(order.poNumber || '').startsWith('PO/');
                      const total = Number(order.grandTotal || 0);
                      const adv = Number(order.advanceAmount || 0);
                      // Universal Due Calculation: Balance Due is strictly Total minus Paid (Advance) across entire platform
                      const potentialDue = Math.max(0, total - adv);
                      const settle = (order as any).settlementDetails;
                      const isSafalSettled = Boolean(settle?.settlementCompleted && Number(settle?.finalBalanceDue || 0) === 0);
                      const isVendorPO = isVendorOrder(order);
                      const isCreatedByShanker = Boolean(
                        order.createdByName?.toLowerCase().includes('shanker') ||
                        (!isVendorPO && (order.creatorRole === 'ADMIN' || !order.creatorRole))
                      );
                      // Strict Business Rule:
                      // Created by Shanker = Admin internal procurement. Ethaniki due anedhi undadhu, vakkasari close chestadu -> Closed (Cleared) with loss recorded.
                      // Remaining Creators (Vendors like Khursheed Aalum): Ready for sell tap chesina ventane clear kadhu!
                      // Manam official Mandi settlement chesi close chestene status Cleared ravali! Edhi loss kadhu, manaki adhi DUE!
                      const isWriteOffOnlyVendorPO =
                        !isCreatedByShanker &&
                        order.status === 'CLOSED' &&
                        (Number(order.closureLossAmount || 0) > 0 || order.closureType === 'WRITE_OFF_BALANCE') &&
                        !isSafalSettled;
                      const isSettledAwaitingSlips = isVendorSettledWithoutSlips(order);
                      const isClosed = !isPending && !isRejected && !isCancelled && order.status === 'CLOSED' && !isWriteOffOnlyVendorPO && !isSettledAwaitingSlips;
                      const pendingDue = isRejected ? 0 : (isClosed || isSettledAwaitingSlips) ? 0 : potentialDue;

                      return (
                        <tr
                          key={order.id}
                          className={`hover:bg-[#F4F9F5] transition cursor-pointer text-xs ${selectedCDIds.includes(order.id) ? 'bg-emerald-50/70' : ''}`}
                          onClick={() => setSelectedPO(order)}
                        >
                          {isCD && isAdmin && (
                            <td className="text-center py-3 px-2.5 border-r border-gray-200" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedCDIds.includes(order.id)}
                                onChange={(e) =>
                                  setSelectedCDIds((prev) =>
                                    e.target.checked
                                      ? Array.from(new Set([...prev, order.id]))
                                      : prev.filter((id) => id !== order.id)
                                  )
                                }
                                className="rounded border-gray-300 text-[#064D2B] cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="text-center py-3 px-3 font-bold text-gray-700 border-r border-gray-200">
                            {index + 1}
                          </td>
                          <td className="text-center py-3 px-4 font-extrabold text-[#087A3E] border-r border-gray-200 whitespace-nowrap">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedPO(order);
                              }}
                              className="hover:underline"
                            >
                              {order.poNumber}
                            </button>
                          </td>
                          {/* Buyer / Customer & Area */}
                          <td className="text-center py-3 px-4 text-gray-800 border-r border-gray-200">
                            <span className="font-bold text-gray-900 block truncate max-w-[170px] mx-auto" title={order.supplierName}>
                              {order.supplierName || (isCD ? 'Retail Customer' : 'Supplier')}
                            </span>
                            <span className="inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 shadow-2xs">
                              📍 {order.orderPersonPlace || 'Warangal'}
                            </span>
                          </td>
                          {/* Commodity & Volume */}
                          <td className="py-3 px-4 border-r border-gray-200">
                            {(() => {
                              const items = order.items || [];
                              const totalQty = items.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0);
                              const firstFruit = items[0]?.fruitName || ((order as any).fruitName || 'Fresh Fruits');
                              const cleanFruit = firstFruit.replace(/\s*(4L|5L|Roll|4-Layer|5-Layer|Roller|\(.*?\)).*/i, '').trim() || 'Kashmir Apples';
                              const isRouteRequested = items.some((it: any) =>
                                String(it.varietyGrade || '').includes('Route Allotment') ||
                                String(it.fruitName || '').includes('Route Allotment')
                              );

                              if (items.length === 0 || (isRouteRequested && totalQty === 0)) {
                                return (
                                  <div className="space-y-1">
                                    <strong className="font-extrabold text-gray-900 block text-xs truncate max-w-[160px]">
                                      {cleanFruit}
                                    </strong>
                                    <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                                      Route Allotment (0 BOX)
                                    </span>
                                  </div>
                                );
                              }

                              return (
                                <div className="space-y-1">
                                  <strong className="font-extrabold text-gray-900 block text-xs truncate max-w-[170px]" title={cleanFruit}>
                                    {cleanFruit}
                                  </strong>
                                  <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                    {items.map((it: any, i: number) => {
                                      const label = it.varietyGrade?.includes('4-Layer') || it.fruitName?.includes('4L')
                                        ? '4L'
                                        : it.varietyGrade?.includes('5-Layer') || it.fruitName?.includes('5L')
                                        ? '5L'
                                        : it.varietyGrade?.includes('Roller') || it.fruitName?.includes('Roll')
                                        ? 'Roll'
                                        : it.varietyGrade || it.fruitName;
                                      const qty = Number(it.quantity) || 0;
                                      if (qty <= 0) return null;
                                      return (
                                        <span
                                          key={i}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-[#EAF8EE] text-[#064D2B] border border-[#CEEED7] shadow-2xs whitespace-nowrap"
                                          title={`${it.varietyGrade || it.fruitName}: ${qty.toLocaleString('en-IN')} BOX`}
                                        >
                                          <span className="text-emerald-700 font-black">{label}:</span>
                                          <span>{qty.toLocaleString('en-IN')}</span>
                                        </span>
                                      );
                                    })}
                                    <span className="text-[10px] text-gray-500 font-bold font-mono whitespace-nowrap">
                                      ({totalQty.toLocaleString('en-IN')} BOXs)
                                    </span>
                                  </div>
                                </div>
                              );
                            })()}
                          </td>
                          {/* Delivery Destination / Destination Hub */}
                          <td className="text-center py-3 px-4 border-r border-gray-200 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-black bg-blue-50 text-blue-900 border border-blue-200 shadow-2xs">
                              <MapPin size={12} className="text-blue-700" />
                              <span>{getDestinationHub(order, 'Warangal Regional Hub')}</span>
                            </span>
                          </td>
                          {/* Employee (Staff) */}
                          <td className="text-center py-3 px-4 border-r border-gray-200 whitespace-nowrap">
                            <span className="font-bold text-[#064D2B] block truncate" title={order.createdByName}>
                              {order.createdByName || 'Staff'}
                            </span>
                            <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[9px] font-bold bg-gray-100 text-gray-600 border border-gray-200 uppercase">
                              {isCD ? 'Employee' : 'Creator'}
                            </span>
                          </td>
                          <td className="text-center py-3 px-3 font-medium text-gray-700 border-r border-gray-200 whitespace-nowrap">
                            {new Date(order.poDate).toLocaleDateString('en-GB')}
                          </td>
                          <td className="text-center py-3 px-4 font-extrabold text-gray-900 border-r border-gray-200 whitespace-nowrap">
                            <div className="font-black text-sm">₹{order.grandTotal.toLocaleString('en-IN')}</div>
                            {isCD && adv > 0 && pendingDue > 0 && (
                              <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                                Paid: ₹{adv.toLocaleString('en-IN')}
                              </div>
                            )}
                          </td>
                          <td className="text-center py-3 px-4 border-r border-gray-200 whitespace-nowrap">
                            {isRejected ? (
                              <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                ₹0 (Rejected)
                              </span>
                            ) : isCancelled ? (
                              <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-gray-100 text-gray-500 border border-gray-200">
                                ₹0 (Cancelled)
                              </span>
                            ) : pendingDue > 0 ? (
                              <div className="inline-flex flex-col items-center gap-1">
                                <span className="inline-block px-2.5 py-0.5 rounded-lg text-xs font-black bg-rose-50 text-rose-700 border border-rose-200 shadow-xs">
                                  Due: ₹{pendingDue.toLocaleString('en-IN')}
                                </span>
                                {adv > 0 && (
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200" title={`Paid so far: ₹${adv.toLocaleString('en-IN')}`}>
                                    Cleared: ₹{adv.toLocaleString('en-IN')}
                                  </span>
                                )}
                              </div>
                            ) : isClosed ? (
                              Number(order.closureLossAmount || 0) > 0 && !isVendor ? (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className="inline-block px-2.5 py-0.5 rounded-lg text-xs font-black bg-emerald-50 text-emerald-800 border border-emerald-300">
                                    Current Due: ₹0
                                  </span>
                                  <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200" title={`Historical write-off: ₹${Number(order.closureLossAmount).toLocaleString('en-IN')}`}>
                                    Loss Adj: ₹{Number(order.closureLossAmount).toLocaleString('en-IN')}
                                  </span>
                                </div>
                              ) : (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    ₹0 (Cleared ✓)
                                  </span>
                                  <span className="text-[10px] text-gray-500 font-semibold">
                                    {(order as any).settlementDetails?.hasSettlementEntry && !isCD
                                      ? `Net Settled: ₹${Number((order as any).settlementDetails.netVendorPayable ?? order.grandTotal).toLocaleString('en-IN')}`
                                      : `Full ₹${Number(order.grandTotal).toLocaleString('en-IN')} Settled`}
                                  </span>
                                </div>
                              )
                            ) : isSettledAwaitingSlips ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  ₹0 (Settled ✓)
                                </span>
                                <span className="text-[10px] text-amber-800 font-bold">
                                  Awaiting Safal Settlement Images
                                </span>
                              </div>
                            ) : (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300">
                                  ₹0 (Awaiting Closure)
                                </span>
                                <span className="text-[10px] text-emerald-700 font-bold">
                                  Cleared: ₹{Number(order.grandTotal).toLocaleString('en-IN')}
                                </span>
                              </div>
                            )}
                            {(order.paymentProofUrl || (order.paymentProofs && order.paymentProofs.length > 0)) && (
                              <div className="mt-1 flex items-center justify-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setProofViewerOrder(order);
                                  }}
                                  className="inline-flex items-center gap-1.5 text-[10px] font-extrabold text-emerald-800 hover:text-emerald-950 bg-emerald-100 hover:bg-emerald-200 px-2 py-0.5 rounded-md border border-emerald-300 transition shadow-2xs cursor-pointer active:scale-95"
                                  title="Tap to View Verified Payment Proof Images"
                                >
                                  <ImageIcon size={12} className="text-emerald-700" />
                                  <span>
                                    {order.paymentProofs && order.paymentProofs.length > 1
                                      ? `${order.paymentProofs.length} Proofs Attached`
                                      : 'Proof Attached'}
                                  </span>
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="text-center py-3 px-4 border-r border-gray-200">
                            {isClosed ? (
                              <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-[#D8F6D4] text-[#1E7438] border border-[#BCECC5] shadow-xs">
                                Closed (Cleared)
                              </span>
                            ) : isSettledAwaitingSlips ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-teal-50 text-teal-900 border border-teal-300 shadow-2xs">
                                  Settled (Open)
                                </span>
                                <span className="text-[10px] text-amber-800 font-semibold whitespace-nowrap">
                                  Upload Safal Slips to Close
                                </span>
                              </div>
                            ) : isRejected ? (
                              <div className="inline-flex flex-col items-center">
                                <span className="inline-block px-3 py-1 rounded-full text-xs font-black bg-rose-100 text-rose-800 border border-rose-300 shadow-xs">
                                  Rejected
                                </span>
                                {order.rejectionReason && (
                                  <span className="text-[10px] text-rose-600 font-semibold max-w-[130px] truncate mt-0.5" title={order.rejectionReason}>
                                    {order.rejectionReason}
                                  </span>
                                )}
                              </div>
                            ) : isCancelled ? (
                              <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-gray-100 text-gray-700 border border-gray-300">
                                Cancelled
                              </span>
                            ) : order.paymentProofUrl ? (
                              <div className="inline-flex flex-col items-center">
                                {isWriteOffOnlyVendorPO ? (
                                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                                    Awaiting Settlement (Open)
                                  </span>
                                ) : isProofVerified(order) ? (
                                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-900 border border-emerald-300 shadow-2xs">
                                    Payment Verified (Open)
                                  </span>
                                ) : (
                                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                                    {isCD ? 'CD' : 'PO'} Amount Update Pending Verification
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setProofViewerOrder(order);
                                  }}
                                  className="text-[10px] text-emerald-700 hover:text-emerald-900 font-bold underline cursor-pointer mt-0.5"
                                  title="View Uploaded Payment Proof"
                                >
                                  Proof Attached
                                </button>
                              </div>
                            ) : order.status === 'PENDING_APPROVAL' ? (
                              <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                                Pending Approval
                              </span>
                            ) : isPending ? (
                              <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-[#FFF2C9] text-[#986B0C] border border-[#FBE39A]">
                                Pending
                              </span>
                            ) : (
                              <span className="inline-block px-4 py-1 rounded-full text-xs font-bold bg-[#FFE0DF] text-[#C53030] border border-[#FDC4C4] shadow-xs">
                                Open
                              </span>
                            )}
                          </td>
                          {isCD && (
                            <td className="text-center py-3 px-4 border-r border-gray-200">
                              {isClosed ? (
                                <span className="inline-block px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Cleared ✓
                                </span>
                              ) : !order.paymentProofNotes?.includes('[ADMIN_VERIFIED]') && (order.paymentProofUrl || pendingDue <= 0) ? (
                                <div className="inline-flex flex-col items-center">
                                  <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                                    Awaiting Admin Closure
                                  </span>
                                  <span className="text-[10px] text-amber-700 font-semibold">Proof Submitted</span>
                                </div>
                              ) : (
                                (() => {
                                  const orderTime = new Date(order.poDate || order.createdAt).getTime();
                                  const isOverOneDay = (Date.now() - orderTime) >= ONE_DAY_MS;
                                  return isOverOneDay ? (
                                    <div className="inline-flex flex-col items-center">
                                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-100 text-rose-800 border border-rose-300 shadow-2xs">
                                        Due Tracker
                                      </span>
                                      <span className="text-[10px] text-rose-600 font-bold">&gt;1 Day Overdue</span>
                                    </div>
                                  ) : (
                                    <div className="inline-flex flex-col items-center">
                                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-800 border border-blue-200 shadow-2xs">
                                        Due Today
                                      </span>
                                      <span className="text-[10px] text-emerald-700 font-semibold">1-Day Window</span>
                                    </div>
                                  );
                                })()
                              )}
                            </td>
                          )}
                          <td className="text-center py-3 px-4 border-l border-gray-200 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              {isCD && isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openCDTransferModal([order])}
                                  className="px-2.5 py-1 bg-emerald-50 hover:bg-[#064D2B] text-[#064D2B] hover:text-white border border-emerald-400 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                  title="Transfer CD Responsibility to another Employee"
                                >
                                  <ArrowRightLeft size={12} /> Transfer
                                </button>
                              )}
                              {isCD && !isRejected && !isCancelled && pendingDue > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setDuePaymentPO(order)}
                                  className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                  title="Submit Due Payment"
                                >
                                  <CreditCard size={12} /> Pay Due
                                </button>
                              )}
                              {isRejected ? (
                                <span className="px-2 py-0.5 bg-rose-100 text-rose-800 rounded text-[10px] font-black border border-rose-200">
                                  Order Rejected
                                </span>
                              ) : isCD && ((order.status === 'PENDING_APPROVAL' || order.paymentProofUrl) && !isClosed && (isAdmin || isAccountant)) ? (
                                pendingDue > 0 ? (
                                  <button
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      try {
                                        onNotify(`Verifying payment for ${order.poNumber}...`);
                                        await api.verifyDuePaymentProof(order.id);
                                        onNotify(`Payment for ${order.poNumber} verified & approved! Remaining Due: ₹${pendingDue.toLocaleString('en-IN')}`);
                                        loadOrders();
                                      } catch (err: any) {
                                        alert(err.message || 'Failed to verify payment');
                                      }
                                    }}
                                    className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                    title="Verify & approve this installment payment (status remains Open)"
                                  >
                                    <CheckCircle2 size={12} /> Approve Payment
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      try {
                                        onNotify(`Approving proof & closing ${order.poNumber}...`);
                                        await api.closePurchaseOrder(order.id);
                                        onNotify(`Customer Due ${order.poNumber} verified and formally CLOSED!`);
                                        loadOrders();
                                      } catch (err: any) {
                                        alert(err.message || 'Failed to close CD');
                                      }
                                    }}
                                    className="px-2.5 py-1 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                    title="Approve proof and close CD (due is ₹0)"
                                  >
                                    <CheckCircle2 size={12} /> Verify &amp; Close CD
                                  </button>
                                )
                              ) : isCD && pendingDue === 0 && !isClosed && isAdmin ? (
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                      onNotify(`Closing ${order.poNumber}...`);
                                      await api.closePurchaseOrder(order.id);
                                      onNotify(`Customer Due ${order.poNumber} verified and formally CLOSED!`);
                                      loadOrders();
                                    } catch (err: any) {
                                      alert(err.message || 'Failed to close CD');
                                    }
                                  }}
                                  className="px-2.5 py-1 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                  title="Approve proof and close CD"
                                >
                                  <CheckCircle2 size={12} /> Close CD
                                </button>
                              ) : !isCD && !isClosed && isAdmin ? (
                                <>
                                  {order.paymentProofUrl && !isProofVerified(order) && (
                                    <button
                                      type="button"
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        try {
                                          onNotify(`Verifying payment proof for ${order.poNumber}...`);
                                          await api.verifyDuePaymentProof(order.id);
                                          onNotify(`Payment proof on ${order.poNumber} verified!`);
                                          loadOrders();
                                        } catch (err: any) {
                                          alert(err.message || 'Failed to verify payment proof');
                                        }
                                      }}
                                      className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                      title="Verify and approve this payment proof"
                                    >
                                      <CheckCircle2 size={12} /> Verify Proof
                                    </button>
                                  )}
                                  {!isCD && isAdmin && !isClosed && (!order.dispatchVehicleNumber || order.dispatchVehicleNumber === '-') && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedPO(order);
                                      }}
                                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                      title="Allot vehicle or restore/shift vehicle to this PO"
                                    >
                                      <Truck size={12} /> Allot Vehicle
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedPO(order);
                                    }}
                                    className="px-2.5 py-1 bg-slate-900 hover:bg-black text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                    title="Settle and close this Purchase Order"
                                  >
                                    <CheckCircle2 size={12} /> Close PO / Settle
                                  </button>
                                </>
                              ) : null}
                              {order.paymentProofUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setProofViewerOrder(order);
                                  }}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-[#087A3E] border border-emerald-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer active:scale-95 shadow-2xs"
                                  title="Tap to View Payment Proof Image"
                                >
                                  <ImageIcon size={12} /> Proof
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    onNotify(`Downloading ${order.poNumber} PDF...`);
                                    await api.downloadPurchaseOrderPDF(order.id, order.poNumber);
                                    onNotify(`Order ${order.poNumber} PDF downloaded!`);
                                  } catch (err: any) {
                                    window.open(api.downloadPOPDFUrl(order.id), '_blank');
                                  }
                                }}
                                className="px-2 py-1 bg-gray-50 hover:bg-emerald-50 text-gray-700 hover:text-emerald-800 border border-gray-200 hover:border-emerald-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                title="Download PDF"
                              >
                                <Download size={13} /> PDF
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            /* EXTENDED FINANCIAL AUDIT & P&L VIEW */
            <div className="table-scroll-wrap overflow-x-auto w-full">
              <table className="w-full border-collapse min-w-[980px]">
                <thead>
                  <tr className="bg-[#064D2B] text-white">
                    <th className="py-3 px-3 text-left font-bold text-xs">S.No.</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">PO Number</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">Supplier</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">PO Date</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">Created By</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">PO Amount</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">Verified Cost</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">Linked Revenue</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">Profit / Loss</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">Fin. Status</th>
                    <th className="py-3 px-3 text-left font-bold text-xs">PO Status</th>
                    <th className="py-3 px-3 text-center font-bold text-xs">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="text-center py-10 text-gray-400 font-medium">
                        No purchase orders recorded yet. Click "+ Create Purchase Order" to begin.
                      </td>
                    </tr>
                  ) : (
                    orders.map((order, index) => {
                      const isRejected = isOrderRejected(order);
                      const isCancelled = order.status === 'CANCELLED';
                      const fin = order.financial || (order as any).financialRecord || {
                        financialStatus: 'NOT_RECORDED',
                        realizedProfitLoss: null,
                        verifiedCost: null,
                        linkedRevenue: null,
                      };
                      const profitLoss = fin.realizedProfitLoss;
                      const adv = Number(order.advanceAmount || 0);
                      const potentialDue = Math.max(0, Number(order.grandTotal || 0) - adv);
                      const isSettledAwaitingSlips = isVendorSettledWithoutSlips(order);
                      const isClosed = !isRejected && !isCancelled && potentialDue <= 0 && order.status === 'CLOSED' && !isSettledAwaitingSlips;
                      const pendingDue = isRejected ? 0 : (isClosed || isSettledAwaitingSlips) ? 0 : potentialDue;

                      return (
                        <tr key={order.id} className="hover:bg-emerald-50/20 text-xs">
                          <td className="py-3 px-3 text-gray-500 font-bold">{index + 1}</td>
                          <td className="py-3 px-3">
                            <button
                              className="font-bold text-[#087A3E] hover:underline"
                              onClick={() => setSelectedPO(order)}
                            >
                              {order.poNumber}
                            </button>
                          </td>
                          <td className="py-3 px-3 font-medium text-gray-800">{order.supplierName}</td>
                          <td className="py-3 px-3 text-gray-600">
                            {new Date(order.poDate).toLocaleDateString('en-GB')}
                          </td>
                          <td className="py-3 px-3 text-gray-600">{order.createdByName}</td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-gray-900">₹{Number(order.grandTotal || 0).toLocaleString('en-IN')}</div>
                            <div className="text-[10px] text-gray-500 font-normal mt-0.5">
                              <span className="text-emerald-700 font-semibold">Adv: ₹{adv.toLocaleString('en-IN')}</span>
                              {' • '}
                              <span className="text-amber-800 font-semibold">Due: ₹{pendingDue.toLocaleString('en-IN')}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-gray-700">
                            {fin.verifiedCost !== null && fin.verifiedCost !== undefined
                              ? `₹${Number(fin.verifiedCost).toLocaleString('en-IN')}`
                              : 'Pending'}
                          </td>
                          <td className="py-3 px-3 text-gray-700">
                            {fin.linkedRevenue !== null && fin.linkedRevenue !== undefined
                              ? `₹${Number(fin.linkedRevenue).toLocaleString('en-IN')}`
                              : 'Pending'}
                          </td>
                          <td className="py-3 px-3">
                            {profitLoss !== null && profitLoss !== undefined ? (
                              <strong className={profitLoss >= 0 ? 'text-green-700 font-bold' : 'text-red-700 font-bold'}>
                                {profitLoss >= 0 ? '+' : ''}₹{Number(profitLoss).toLocaleString('en-IN')}
                              </strong>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <StatusBadge status={fin.financialStatus} />
                          </td>
                          <td className="py-3 px-3">
                            <StatusBadge status={isRejected ? 'REJECTED' : isCancelled ? 'CANCELLED' : pendingDue > 0 ? 'OPEN' : order.status} />
                          </td>
                          <td className="py-3 px-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              {isCD && isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openCDTransferModal([order])}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-[#064D2B] text-[#064D2B] hover:text-white border border-emerald-400 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                  title="Transfer CD Responsibility to another Employee"
                                >
                                  <ArrowRightLeft size={12} /> Transfer
                                </button>
                              )}
                              {isRejected ? (
                                <span className="px-2 py-0.5 bg-rose-100 text-rose-800 rounded text-[10px] font-black border border-rose-200">
                                  Order Rejected
                                </span>
                              ) : (
                                <>
                                  {pendingDue > 0 && isCD && (
                                    <button
                                      type="button"
                                      onClick={() => setDuePaymentPO(order)}
                                      className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                      title="Submit Due Payment"
                                    >
                                      <CreditCard size={12} /> Pay Due
                                    </button>
                                  )}
                                  {pendingDue === 0 && order.status !== 'CLOSED' && isAdmin && (
                                    <button
                                      type="button"
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        try {
                                          onNotify(`Closing ${order.poNumber}...`);
                                          await api.closePurchaseOrder(order.id);
                                          onNotify(`Order ${order.poNumber} verified and CLOSED!`);
                                          loadOrders();
                                        } catch (err: any) {
                                          alert(err.message || 'Failed to close order');
                                        }
                                      }}
                                      className="px-2 py-1 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
                                      title="Approve & Close"
                                    >
                                      <CheckCircle2 size={12} /> Close
                                    </button>
                                  )}
                                  <button
                                    className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                    onClick={() => setFinancialPO(order)}
                                    title="Update Verified Profit / Loss"
                                  >
                                    <TrendingUp size={12} /> P&amp;L
                                  </button>
                                </>
                              )}
                              {order.paymentProofUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setProofViewerOrder(order);
                                  }}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-[#087A3E] border border-emerald-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer active:scale-95 shadow-2xs"
                                  title="Tap to View Payment Proof Image"
                                >
                                  <ImageIcon size={12} /> Proof
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  try {
                                    onNotify(`Downloading PDF for ${order.poNumber}...`);
                                    await api.downloadPurchaseOrderPDF(order.id, order.poNumber);
                                    onNotify(`Order ${order.poNumber} PDF downloaded successfully!`);
                                  } catch (err: any) {
                                    window.open(api.downloadPOPDFUrl(order.id), '_blank');
                                  }
                                }}
                                className="px-2 py-1 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                title="Download PDF"
                              >
                                <Download size={12} /> PDF
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Footer info note */}
          <div className="p-3.5 bg-gray-50 border-t border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-gray-500 gap-2">
            <span>
              💡 Click on any purchase order row to view fruit line items, supplier contacts, invoice receipts, and print official PDF.
            </span>
            <div className="flex items-center gap-1 font-semibold text-gray-600">
              <span>Page 1 of 1</span>
            </div>
          </div>
        </section>
      )}

      {/* Detail Modal */}
      {selectedPO && (
        <PODetailModal
          order={selectedPO}
          onClose={() => setSelectedPO(null)}
          onRefresh={loadOrders}
          onNotify={onNotify}
          onOpenDuePayment={(po) => setDuePaymentPO(po)}
        />
      )}

      {/* Financials Modal */}
      {financialPO && (
        <POFinancialsModal
          order={financialPO}
          onClose={() => setFinancialPO(null)}
          onSuccess={(msg) => {
            onNotify(msg);
            loadOrders();
          }}
        />
      )}

      {/* Submit Due Payment Modal */}
      {duePaymentPO && (
        <SubmitDuePaymentModal
          order={duePaymentPO}
          onClose={() => setDuePaymentPO(null)}
          onSuccess={(msg) => {
            onNotify(msg);
            loadOrders();
          }}
        />
      )}

      {/* Enter / Add Pre-Existing Due PO / CD Modal */}
      {showAddDueModal && (
        <AddDuePOModal
          mode={isCD ? 'CD' : 'PO'}
          onClose={() => setShowAddDueModal(false)}
          onSuccess={(msg) => {
            onNotify(msg);
            loadOrders();
          }}
        />
      )}

      {/* CD RESPONSIBILITY TRANSFER MODAL */}
      {cdTransferTargets && cdTransferTargets.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCDTransfer}
            className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-emerald-200 text-xs"
          >
            <div className="p-4 bg-[#064D2B] text-white flex items-center justify-between">
              <h3 className="font-extrabold text-sm flex items-center gap-2">
                <ArrowRightLeft size={17} />
                {cdTransferTargets.length === 1
                  ? `Transfer CD Responsibility (${cdTransferTargets[0].poNumber})`
                  : `Transfer ${cdTransferTargets.length} Selected CDs`}
              </h3>
              <button
                type="button"
                onClick={() => setCdTransferTargets(null)}
                className="p-1 rounded-full hover:bg-white/20 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {cdTransferError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{cdTransferError}</span>
                </div>
              )}

              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-gray-500">
                  Selected CD(s) &amp; Current Employee
                </div>
                <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                  {cdTransferTargets.map((ord) => {
                    const pend = Math.max(0, Number(ord.grandTotal || 0) - Number(ord.advanceAmount || 0));
                    return (
                      <div key={ord.id} className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-2.5 py-1.5">
                        <div className="min-w-0">
                          <div className="font-bold text-[#064D2B]">{ord.poNumber} · {ord.supplierName || 'Customer'}</div>
                          <div className="text-[10px] text-gray-500">
                            CD: ₹{Number(ord.grandTotal || 0).toLocaleString('en-IN')} · Due: ₹{pend.toLocaleString('en-IN')}
                          </div>
                        </div>
                        <span className="text-[11px] font-bold text-gray-800 shrink-0">
                          {ord.createdByName || 'Staff'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">
                  New Responsible Employee <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={cdTransferEmpId}
                  onChange={(e) => setCdTransferEmpId(e.target.value)}
                  className="w-full h-10 px-3 border border-gray-300 rounded-xl font-bold text-gray-900 bg-white focus:border-[#064D2B] focus:outline-none"
                >
                  <option value="">-- Select Employee --</option>
                  {staffEmployees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeId}) · {emp.designation || emp.department || 'Staff'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">Transfer Reason (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g., Reassigned to local field employee for due follow-up..."
                  value={cdTransferReason}
                  onChange={(e) => setCdTransferReason(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-gray-900 focus:border-[#064D2B] focus:outline-none"
                />
              </div>

              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] text-amber-950">
                Only the <strong>Employee (Staff)</strong> responsibility on the selected CD(s) will transfer. All CD amounts, paid amounts, due balances, items, and dates remain unchanged. The previous employee will lose active access and the new employee will immediately see it under <strong>Customer Due (CD)</strong>.
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setCdTransferTargets(null)}
                  className="px-4 py-2 rounded-xl border border-gray-300 hover:bg-gray-50 font-bold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transferringCD}
                  className="px-5 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-extrabold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 size={14} />
                  {transferringCD ? 'Transferring...' : 'Confirm Transfer'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* CD TRANSFER AUDIT HISTORY MODAL */}
      {showCDHistoryModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl border border-gray-200 text-xs">
            <div className="p-4 bg-[#0A2540] text-white flex items-center justify-between">
              <h3 className="font-extrabold text-sm flex items-center gap-2">
                <History size={17} /> Customer Due (CD) Responsibility Transfer History
              </h3>
              <button type="button" onClick={() => setShowCDHistoryModal(false)} className="p-1 rounded-full hover:bg-white/20 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {cdHistoryLoading ? (
                <div className="py-10 text-center text-gray-500">Loading CD transfer history...</div>
              ) : cdHistoryRows.length === 0 ? (
                <div className="py-10 text-center text-gray-500">No CD transfers recorded yet.</div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 text-gray-700 font-bold border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2">Date &amp; Time</th>
                      <th className="px-3 py-2">CD Number</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Current Employee</th>
                      <th className="px-3 py-2">Transferred By</th>
                      <th className="px-3 py-2">Details &amp; Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {cdHistoryRows.map((h: any) => (
                      <tr key={h.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 font-mono whitespace-nowrap">{new Date(h.transferredAt).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 font-bold text-[#064D2B]">{h.poNumber}</td>
                        <td className="px-3 py-2">{h.customerName}</td>
                        <td className="px-3 py-2 font-bold text-emerald-900">{h.currentOwnerName}</td>
                        <td className="px-3 py-2">{h.transferredBy}</td>
                        <td className="px-3 py-2 text-gray-600">{h.comment}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Payment Proof Image Viewer Modal */}
      {proofViewerOrder && (proofViewerOrder.paymentProofUrl || (proofViewerOrder.paymentProofs && proofViewerOrder.paymentProofs.length > 0)) && (
        <ProofViewerModal
          proofUrl={proofViewerOrder.paymentProofUrl}
          proofs={proofViewerOrder.paymentProofs}
          orderNumber={proofViewerOrder.poNumber}
          supplierName={proofViewerOrder.supplier?.name}
          amount={proofViewerOrder.grandTotal}
          pendingAmount={proofViewerOrder.pendingAmount}
          notes={proofViewerOrder.paymentProofNotes || ''}
          canApprove={(isAdmin || isAccountant) && proofViewerOrder.status !== 'CLOSED'}
          canDelete={Boolean(isAdmin && proofViewerOrder.status !== 'REJECTED')}
          onClose={() => setProofViewerOrder(null)}
          onDeleteProof={async (prf) => {
            try {
              const res = await api.deletePurchaseOrderProof(proofViewerOrder.id, { proofId: prf.id, proofUrl: prf.url });
              const remaining = res.paymentProofs || res.purchaseOrder?.paymentProofs || [];
              if (remaining.length === 0) {
                setProofViewerOrder(null);
              } else {
                setProofViewerOrder(res.purchaseOrder);
              }
              onNotify(res.message || 'Payment proof removed successfully.');
              loadOrders();
            } catch (err: any) {
              onNotify(err.message || 'Failed to delete payment proof');
            }
          }}
          onApprove={async () => {
            try {
              const total = Number(proofViewerOrder.grandTotal || 0);
              const adv = Number(proofViewerOrder.advanceAmount || 0);
              const pend = Number(proofViewerOrder.pendingAmount ?? Math.max(0, total - adv));
              if (pend > 0) {
                await api.verifyDuePaymentProof(proofViewerOrder.id);
                onNotify(`Payment proof on ${proofViewerOrder.poNumber} verified & approved! Remaining Due: ₹${pend.toLocaleString('en-IN')}`);
              } else {
                await api.closePurchaseOrder(proofViewerOrder.id, { closureAction: 'CLOSE_FULLY_SETTLED', confirmWriteOff: true });
                onNotify(`${isCD ? 'Customer Due' : 'Purchase Order'} ${proofViewerOrder.poNumber} verified and formally CLOSED!`);
              }
              setProofViewerOrder(null);
              loadOrders();
            } catch (err: any) {
              onNotify(err.message || 'Failed to approve proof');
            }
          }}
          onCloseOrder={isAdmin && proofViewerOrder.status !== 'CLOSED' ? () => {
            const orderToClose = proofViewerOrder;
            setProofViewerOrder(null);
            setSelectedPO(orderToClose);
          } : undefined}
        />
      )}
    </div>
  );
};
