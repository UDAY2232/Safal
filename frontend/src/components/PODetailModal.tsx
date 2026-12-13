import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ShoppingCart,
  Download,
  CheckCircle,
  XCircle,
  Clock,
  Check,
  TrendingUp,
  FileText,
  DollarSign,
  CreditCard,
  Trash2,
  Edit3,
  Lock,
  Truck,
  Eye,
  Scale,
  ShieldCheck,
  Image as ImageIcon,
  Calculator,
  CheckCircle2,
  MapPin,
  ArrowRightLeft,
  Plus,
} from 'lucide-react';
import { PurchaseOrder } from '../types';
import { StatusBadge } from './StatusBadge';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { POFinancialsModal } from './POFinancialsModal';
import { ProofViewerModal } from './ProofViewerModal';
import { resolvePhotoUrl, compressImageFile } from '../utils/imageUtils';
import { getDestinationHub } from '../utils/hubHelpers';
import { extractAllProofItems } from '../utils/proofHelpers';

interface PODetailModalProps {
  order: PurchaseOrder;
  onClose: () => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onOpenDuePayment?: (order: PurchaseOrder) => void;
  onOpenVendorDispatch?: (order: PurchaseOrder) => void;
}

export const PODetailModal: React.FC<PODetailModalProps> = ({
  order,
  onClose,
  onRefresh,
  onNotify,
  onOpenDuePayment,
  onOpenVendorDispatch,
}) => {
  const { user } = useAuth();
  const isVendor = user?.role === 'VENDOR';
  const triggerVendorDispatch = () => {
    if (onOpenVendorDispatch) {
      onOpenVendorDispatch(order);
    } else {
      window.dispatchEvent(
        new CustomEvent('safal_vendor_open_dispatch', {
          detail: { orderId: order.id, poNumber: order.poNumber },
        })
      );
    }
    onClose();
  };
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [showFinancials, setShowFinancials] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [showProofViewer, setShowProofViewer] = useState(false);
  const [activeDocPreview, setActiveDocPreview] = useState<{ url: string; title: string } | null>(null);

  // Edit Mode state
  const [isEditing, setIsEditing] = useState(false);
  const [editSupplierName, setEditSupplierName] = useState(order.supplierName || '');
  const [editOrderPlace, setEditOrderPlace] = useState(order.orderPersonPlace || '');
  const [editPoDate, setEditPoDate] = useState(order.poDate ? order.poDate.substring(0, 10) : '');
  const [editNotes, setEditNotes] = useState(order.notes || '');
  const [editGrandTotal, setEditGrandTotal] = useState(String(order.grandTotal || ''));
  const [editAdvanceAmount, setEditAdvanceAmount] = useState(String(order.advanceAmount || '0'));
  const [manualAdvInput, setManualAdvInput] = useState(String(order.advanceAmount || '0'));
  const [isSavingManualAdv, setIsSavingManualAdv] = useState(false);
  const [editVehicleNumber, setEditVehicleNumber] = useState(order.dispatchVehicleNumber || '');
  const [editTransporterName, setEditTransporterName] = useState(order.transporterName || '');
  const [editDriverPhone, setEditDriverPhone] = useState(order.driverPhone || '');
  const [editError, setEditError] = useState('');

  // Closure dialog state (Admin PO closure with write-off or full settlement)
  const [showClosureModal, setShowClosureModal] = useState(false);
  const [closureAction, setClosureAction] = useState<'CLOSE_WRITE_OFF' | 'CLOSE_FULLY_SETTLED'>('CLOSE_WRITE_OFF');
  const [closureAdjustmentCategory, setClosureAdjustmentCategory] = useState('PO_CLOSURE_WRITE_OFF');
  const [closureRemarks, setClosureRemarks] = useState('');
  const [closureConfirmChecked, setClosureConfirmChecked] = useState(false);

  // Edit Closed PO state (Admin-only audit-controlled edits)
  const [showEditClosedModal, setShowEditClosedModal] = useState(false);
  const [editClosedLossAmount, setEditClosedLossAmount] = useState('');
  const [editClosedCategory, setEditClosedCategory] = useState('PO_CLOSURE_WRITE_OFF');
  const [editClosedRemarks, setEditClosedRemarks] = useState('');
  const [editClosedCorrectionReason, setEditClosedCorrectionReason] = useState('');
  const [editClosedError, setEditClosedError] = useState('');

  // Manual Safal Settlement & Close PO Modal State (Lotwise Sales Statement fields)
  const [showSafalSettleModal, setShowSafalSettleModal] = useState(false);
  const [safalSaleValue, setSafalSaleValue] = useState('');
  const [safalTotalBoxes, setSafalTotalBoxes] = useState('');
  const [safalApmcComm, setSafalApmcComm] = useState('');
  const [safalPlatformComm, setSafalPlatformComm] = useState('');
  const [safalTransportRate, setSafalTransportRate] = useState('');
  const [safalTransportCost, setSafalTransportCost] = useState('');
  const [safalInsuranceCost, setSafalInsuranceCost] = useState('');
  const [safalOtherCost, setSafalOtherCost] = useState('0');
  const [safalAdvancePaid, setSafalAdvancePaid] = useState('');
  const [safalLotwiseRows, setSafalLotwiseRows] = useState<Array<{ itemGrade: string; boxes: string; ratePerBox: string }>>([]);
  const [showLotwiseEditor, setShowLotwiseEditor] = useState(false);
  const [safalSettlePaid, setSafalSettlePaid] = useState('');
  const [safalSettleMode, setSafalSettleMode] = useState('Bank Transfer (RTGS / NEFT)');
  const [safalSettleUtr, setSafalSettleUtr] = useState('');
  const [safalSettleHub, setSafalSettleHub] = useState('');
  const [safalSettleDate, setSafalSettleDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [safalSettleNotes, setSafalSettleNotes] = useState('');
  const [safalSettleClosePO, setSafalSettleClosePO] = useState(true);
  const [safalSettleSlipFiles, setSafalSettleSlipFiles] = useState<File[]>([]);
  const [isSubmittingSafalSettle, setIsSubmittingSafalSettle] = useState(false);

  // Shift Vehicle to another PO state
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [shiftCandidates, setShiftCandidates] = useState<any[]>([]);
  const [shiftTargetPoId, setShiftTargetPoId] = useState('');
  const [loadingShiftCandidates, setLoadingShiftCandidates] = useState(false);

  // Quick Apple / Fruit Box Counts (4L / 5L / Roll) Editor state
  const [showAllotForm, setShowAllotForm] = useState(false);
  const [allotPlate, setAllotPlate] = useState('');
  const [allotTransporter, setAllotTransporter] = useState('SAFAL Cold-Chain Express');
  const [allotDriverPhone, setAllotDriverPhone] = useState('');
  const [allotNotes, setAllotNotes] = useState('');
  const [allotBiltyFile, setAllotBiltyFile] = useState<File | null>(null);
  const [submittingAllot, setSubmittingAllot] = useState(false);

  const [showRestorePanel, setShowRestorePanel] = useState(false);
  const [removedVehiclesList, setRemovedVehiclesList] = useState<any[]>([]);
  const [activeVehiclePOList, setActiveVehiclePOList] = useState<any[]>([]);
  const [loadingRestoreList, setLoadingRestoreList] = useState(false);

  const openRestorePanel = async () => {
    setShowRestorePanel((prev) => !prev);
    if (showRestorePanel) return;
    try {
      setLoadingRestoreList(true);
      const [removedRes, poRes] = await Promise.all([
        api.getRemovedVehicles().catch(() => []),
        api.getPurchaseOrders('?type=PO').catch(() => []),
      ]);
      setRemovedVehiclesList(Array.isArray(removedRes) ? removedRes : []);
      const allPOs = Array.isArray(poRes) ? poRes : Array.isArray((poRes as any)?.orders) ? (poRes as any).orders : [];
      setActiveVehiclePOList(
        allPOs.filter(
          (p: any) =>
            p.id !== order.id &&
            p.status !== 'CANCELLED' &&
            !String(p.poNumber || '').startsWith('CD/') &&
            Boolean(p.dispatchVehicleNumber && p.dispatchVehicleNumber !== '-')
        )
      );
    } finally {
      setLoadingRestoreList(false);
    }
  };

  const handleSubmitAdminAllotVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allotPlate.trim()) {
      onNotify('Please enter Vehicle Registration Number (e.g. RJ09 GE 3831)');
      return;
    }
    try {
      setSubmittingAllot(true);
      const fd = new FormData();
      fd.append('dispatchVehicleNumber', allotPlate.trim().toUpperCase());
      if (allotTransporter.trim()) fd.append('transporterName', allotTransporter.trim());
      if (allotDriverPhone.trim()) fd.append('driverPhone', allotDriverPhone.trim());
      if (allotNotes.trim()) fd.append('allotmentNotes', allotNotes.trim());
      if (allotBiltyFile) fd.append('biltyFile', allotBiltyFile);
      const res = await api.allotVendorPOVehicle(order.id, fd);
      onNotify(res?.message || `Vehicle ${allotPlate.trim().toUpperCase()} allotted to ${order.poNumber}!`);
      setShowAllotForm(false);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message || 'Failed to allot vehicle');
    } finally {
      setSubmittingAllot(false);
    }
  };

  useEffect(() => {
    const needsVehicle =
      !String(order.poNumber || '').startsWith('CD/') &&
      user?.role === 'ADMIN' &&
      order.status !== 'CLOSED' &&
      order.status !== 'REJECTED' &&
      (!order.dispatchVehicleNumber || order.dispatchVehicleNumber === '-');
    if (!needsVehicle) return;
    api.getRemovedVehicles()
      .then((res) => {
        if (Array.isArray(res) && res.length > 0) {
          setRemovedVehiclesList(res);
        }
      })
      .catch(() => {});
  }, [order.id, order.dispatchVehicleNumber, order.status, order.poNumber, user?.role]);

  const [showBoxCountEditor, setShowBoxCountEditor] = useState(false);
  const [boxCountRows, setBoxCountRows] = useState<Array<{
    id?: string;
    fruitName: string;
    varietyGrade: string;
    quantity: string;
    unit: string;
    ratePerUnit: string;
  }>>([]);
  const [savingBoxCounts, setSavingBoxCounts] = useState(false);

  const openShiftModal = async () => {
    setShowShiftModal(true);
    setShiftTargetPoId('');
    try {
      setLoadingShiftCandidates(true);
      const res: any = await api.getPurchaseOrders('?type=PO');
      const list = Array.isArray(res) ? res : Array.isArray(res?.orders) ? res.orders : [];
      const filtered = list
        .filter((p: any) => p.id !== order.id && p.status !== 'CANCELLED' && !String(p.poNumber || '').startsWith('CD/'))
        .sort((a: any, b: any) => {
          const aFree = !a.dispatchVehicleNumber ? 0 : 1;
          const bFree = !b.dispatchVehicleNumber ? 0 : 1;
          if (aFree !== bFree) return aFree - bFree;
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        });
      setShiftCandidates(filtered);
      if (filtered.length > 0) setShiftTargetPoId(filtered[0].id);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load target POs');
    } finally {
      setLoadingShiftCandidates(false);
    }
  };

  const openBoxCountEditor = () => {
    const primaryFruit = order.items?.[0]?.fruitName || 'Kashmir Apples';
    const realExisting = (order.items || []).filter((it: any) => Number(it.quantity) > 0);
    if (realExisting.length > 0) {
      setBoxCountRows(
        realExisting.map((it: any) => ({
          id: it.id,
          fruitName: it.fruitName || primaryFruit,
          varietyGrade: it.varietyGrade || 'Grade A',
          quantity: String(it.quantity || ''),
          unit: it.unit || 'BOX',
          ratePerUnit: String(it.ratePerUnit || ''),
        }))
      );
    } else if (primaryFruit.toLowerCase().includes('apple')) {
      setBoxCountRows([
        { fruitName: 'Kashmir Apples', varietyGrade: '4L (4-Layer Large Size)', quantity: '', unit: 'BOX', ratePerUnit: '' },
        { fruitName: 'Kashmir Apples', varietyGrade: '5L (5-Layer Medium Size)', quantity: '', unit: 'BOX', ratePerUnit: '' },
        { fruitName: 'Kashmir Apples', varietyGrade: 'Roll', quantity: '', unit: 'BOX', ratePerUnit: '' },
      ]);
    } else {
      setBoxCountRows([
        { fruitName: primaryFruit, varietyGrade: 'Grade A', quantity: '', unit: 'BOX', ratePerUnit: '' },
        { fruitName: primaryFruit, varietyGrade: 'Grade B', quantity: '', unit: 'BOX', ratePerUnit: '' },
      ]);
    }
    setShowBoxCountEditor(true);
  };

  const handleSaveBoxCounts = async () => {
    const validRows = boxCountRows
      .filter((r) => r.fruitName.trim() && Number(r.quantity) > 0)
      .map((r) => {
        const qty = Number(r.quantity) || 0;
        const rate = Number(r.ratePerUnit) || 0;
        return {
          ...(r.id ? { id: r.id } : {}),
          fruitName: r.fruitName.trim(),
          category: 'Fresh Fruits',
          varietyGrade: r.varietyGrade.trim() || 'Grade A',
          quantity: qty,
          unit: r.unit || 'BOX',
          ratePerUnit: rate,
          lineTotal: Math.round(qty * rate),
        };
      });

    if (validRows.length === 0) {
      onNotify('Enter quantity (> 0 boxes) for at least one fruit/grade row.');
      return;
    }

    try {
      setSavingBoxCounts(true);
      await api.updatePurchaseOrder(order.id, {
        items: validRows,
        replaceItems: true,
      });
      onNotify(`Saved ${validRows.reduce((s, r) => s + r.quantity, 0)} boxes across ${validRows.length} grades for ${order.poNumber}!`);
      setShowBoxCountEditor(false);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message || 'Failed to save box counts');
    } finally {
      setSavingBoxCounts(false);
    }
  };

  // Editable items state
  const [editItems, setEditItems] = useState<any[]>(() => {
    return (order.items || []).map((it: any) => ({
      ...it,
      quantity: Number(it.quantity) || 0,
      ratePerUnit: Number(it.ratePerUnit) || 0,
      lineTotal: Number(it.lineTotal) || ((Number(it.quantity) || 0) * (Number(it.ratePerUnit) || 0)),
    }));
  });

  useEffect(() => {
    setEditSupplierName(order.supplierName || '');
    setEditOrderPlace(order.orderPersonPlace || '');
    setEditPoDate(order.poDate ? order.poDate.substring(0, 10) : '');
    setEditNotes(order.notes || '');
    setEditGrandTotal(String(order.grandTotal || ''));
    setEditAdvanceAmount(String(order.advanceAmount || '0'));
    setManualAdvInput(String(order.advanceAmount || '0'));
    setEditVehicleNumber(order.dispatchVehicleNumber || '');
    setEditTransporterName(order.transporterName || '');
    setEditDriverPhone(order.driverPhone || '');
    if (order.items) {
      setEditItems(
        order.items.map((it: any) => ({
          ...it,
          quantity: Number(it.quantity) || 0,
          ratePerUnit: Number(it.ratePerUnit) || 0,
          lineTotal: Number(it.lineTotal) || ((Number(it.quantity) || 0) * (Number(it.ratePerUnit) || 0)),
        }))
      );
    }
  }, [order]);

  const handleItemQtyChange = (index: number, newQtyVal: string) => {
    const newQty = Math.max(0, Number(newQtyVal) || 0);
    const updated = [...editItems];
    const item = { ...updated[index] };
    item.quantity = newQty;
    item.lineTotal = newQty * Number(item.ratePerUnit || 0);
    updated[index] = item;
    setEditItems(updated);

    const newGrand = updated.reduce((sum, it) => sum + (Number(it.lineTotal) || 0), 0);
    setEditGrandTotal(String(newGrand));
  };

  // Hub Weighbridge & QC Modal State
  const [showQCModal, setShowQCModal] = useState(false);
  const [qcGrossKg, setQcGrossKg] = useState<string>(order.weighbridgeGrossKg ? String(order.weighbridgeGrossKg) : '');
  const [qcTareKg, setQcTareKg] = useState<string>(order.weighbridgeTareKg ? String(order.weighbridgeTareKg) : '');
  const [qcStatus, setQcStatus] = useState<string>(order.qcInspectionStatus || 'PASSED');
  const [qcGradeA, setQcGradeA] = useState<string>(order.qcGradeARatio ? String(order.qcGradeARatio) : '95');
  const [qcGradeB, setQcGradeB] = useState<string>(order.qcGradeBRatio ? String(order.qcGradeBRatio) : '5');
  const [qcWastage, setQcWastage] = useState<string>(order.qcWastageKg ? String(order.qcWastageKg) : '0');
  const [qcInspector, setQcInspector] = useState<string>(order.qcInspectorName || user?.name || 'Safal QC Lead');
  const [qcRemarks, setQcRemarks] = useState<string>(order.qcInspectionRemarks || '');
  const [qcSlipFile, setQcSlipFile] = useState<File | null>(null);
  const [isSubmittingQC, setIsSubmittingQC] = useState(false);

  const handleSubmitQC = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qcGrossKg || !qcTareKg) {
      alert('Please enter both Gross Weight and Tare Weight.');
      return;
    }
    const gross = Number(qcGrossKg);
    const tare = Number(qcTareKg);
    if (gross <= tare) {
      alert('Gross Weight must be greater than Tare Weight.');
      return;
    }
    try {
      setIsSubmittingQC(true);
      const fd = new FormData();
      fd.append('weighbridgeGrossKg', qcGrossKg);
      fd.append('weighbridgeTareKg', qcTareKg);
      fd.append('qcInspectionStatus', qcStatus);
      fd.append('qcGradeARatio', qcGradeA);
      fd.append('qcGradeBRatio', qcGradeB);
      fd.append('qcWastageKg', qcWastage);
      fd.append('qcInspectorName', qcInspector);
      fd.append('qcInspectionRemarks', qcRemarks);
      if (qcSlipFile) {
        fd.append('weighbridgeSlip', qcSlipFile);
      }
      await api.submitHubQCInspection(order.id, fd);
      alert('Hub Weighbridge & QC Inspection recorded successfully!');
      setShowQCModal(false);
      onRefresh();
      onClose();
    } catch (err: any) {
      alert(err.message || 'Failed to submit QC inspection.');
    } finally {
      setIsSubmittingQC(false);
    }
  };

  const isAdmin = user?.role === 'ADMIN';
  const isAccountant = user?.role === 'ACCOUNTANT';
  const isEmployee = user?.role === 'EMPLOYEE';
  const isCD = String(order.poNumber || '').startsWith('CD/') || order.supplierCategory === 'Customer Due';
  // Strict Role Check: ONLY ADMIN can delete records. Employees cannot delete.
  const canDelete = isAdmin;

  const grandTotal = Number(order.grandTotal || 0);
  const adv = Number(order.advanceAmount || 0);
  const pendingDue = order.status === 'CLOSED' ? 0 : Math.max(0, grandTotal - adv);

  const supplierDisplayName = order.supplierName || (order as any).supplier?.name || (isCD ? 'Retail Customer' : 'Party / Supplier');
  const createdByDisplayName = order.createdByName || (order as any).createdBy?.name || 'Staff';
  const isRejected = order.status === 'REJECTED' || Boolean(order.rejectionReason && String(order.rejectionReason).trim() !== '');
  const isVendorPO =
    order.creatorRole === 'VENDOR' ||
    Boolean(order.vendorProfileId) ||
    Boolean((order as any).isVendor) ||
    Boolean(order.supplierName?.toLowerCase().includes('vendor')) ||
    (order.notes && order.notes.includes('Vendor Consignment'));
  const isCreatedByShanker = Boolean(
    order.createdByName?.toLowerCase().includes('shanker') ||
    (!isVendorPO && (order.creatorRole === 'ADMIN' || !order.creatorRole))
  );
  const hasSafalSettlementImages = Boolean(
    ((order as any).settlementDetails?.finalSettlementProofUrls &&
      (order as any).settlementDetails.finalSettlementProofUrls.length > 0) ||
    (order as any).settlementDetails?.finalSettlementProofUrl ||
    (order as any).settlementDetails?.hasSafalSettlementImages
  );
  const isSafalSettled = Boolean(
    (order as any).settlementDetails?.settlementCompleted &&
    Number((order as any).settlementDetails?.finalBalanceDue || 0) === 0
  );
  // Strict Rule: ONLY Shanker-created POs are closed with write-off loss.
  // Remaining creators (Vendors): not a loss, it is due awaiting Safal Mandi settlement!
  const isVendorWriteOffOnly =
    !isCreatedByShanker &&
    order.status === 'CLOSED' &&
    (Number(order.closureLossAmount || 0) > 0 || order.closureType === 'WRITE_OFF_BALANCE') &&
    !isSafalSettled;
  const isVendorSettledAwaitingSlips =
    isVendorPO &&
    !isCreatedByShanker &&
    !isVendorWriteOffOnly &&
    !hasSafalSettlementImages &&
    (isSafalSettled || (order.status === 'CLOSED' && Number(order.closureLossAmount || 0) === 0 && order.closureType !== 'WRITE_OFF_BALANCE'));
  const effectiveStatus = isRejected
    ? 'REJECTED'
    : isVendorWriteOffOnly || isVendorSettledAwaitingSlips
    ? 'APPROVED'
    : order.status;
  const financial = order.financial || (order as any).financialRecord || {
    financialStatus: 'NOT_RECORDED',
    realizedProfitLoss: null,
  };
  const vendorIdDisplay = (order as any).vendorProfile?.vendorId || (order as any).supplier?.supplierCode || (isVendorPO ? 'VND-REGISTERED' : '-');

  const handleSaveEdit = async () => {
    try {
      setIsProcessing(true);
      setEditError('');
      const payload: any = {
        supplierName: editSupplierName,
        orderPersonPlace: editOrderPlace,
        poDate: editPoDate,
        notes: editNotes,
        items: editItems,
      };
      if (!isEmployee) {
        payload.grandTotal = Number(editGrandTotal);
        payload.advanceAmount = Number(editAdvanceAmount);
        payload.pendingAmount = Math.max(0, Number(editGrandTotal) - Number(editAdvanceAmount));
      }
      if (isAdmin) {
        payload.dispatchVehicleNumber = editVehicleNumber.trim().toUpperCase();
        payload.transporterName = editTransporterName.trim();
        payload.driverPhone = editDriverPhone.trim();
      }
      await api.updatePurchaseOrder(order.id, payload);
      window.dispatchEvent(
        new CustomEvent('safal_live_sync', { detail: { type: 'PO_UPDATED', entityId: order.id } })
      );
      onNotify(`${isCD ? 'Customer Due' : 'Purchase Order'} ${order.poNumber} updated successfully!`);
      setIsEditing(false);
      onRefresh();
      onClose();
    } catch (err: any) {
      setEditError(err.message || 'Failed to update order');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleApprove = async () => {
    try {
      setIsProcessing(true);
      await api.approvePurchaseOrder(order.id);
      onNotify(`${isCD ? 'Customer Due' : 'Purchase Order'} ${order.poNumber} approved`);
      onRefresh();
      onClose();
    } catch (err: any) {
      onNotify(err.message || `Failed to approve ${isCD ? 'CD' : 'PO'}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!rejectReason) {
      onNotify('Please provide a rejection reason');
      return;
    }
    try {
      setIsProcessing(true);
      await api.rejectPurchaseOrder(order.id, rejectReason);
      onNotify(`${isCD ? 'Customer Due' : 'Purchase Order'} ${order.poNumber} rejected`);
      onRefresh();
      onClose();
    } catch (err: any) {
      onNotify(err.message || 'Failed to reject PO');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleOpenClosureModal = () => {
    if (pendingDue > 0) {
      setClosureAction('CLOSE_WRITE_OFF');
    } else {
      setClosureAction('CLOSE_FULLY_SETTLED');
    }
    setClosureAdjustmentCategory('PO_CLOSURE_WRITE_OFF');
    setClosureRemarks('');
    setClosureConfirmChecked(false);
    setShowClosureModal(true);
  };

  const computeSafalNetPayable = (
    saleVal: number,
    apmcVal: number,
    safalVal: number,
    transVal: number,
    insVal: number,
    otherVal: number,
    advVal?: number
  ) => {
    const deductions = apmcVal + safalVal + transVal + insVal + otherVal;
    const netPay = Math.max(0, saleVal - deductions);
    const settledAdv = (order as any).settlementDetails?.advanceAlreadyPaid;
    const defaultAdv =
      settledAdv !== undefined
        ? Number(settledAdv)
        : (adv > 0 ? adv : (isVendorPO ? Math.round(grandTotal * 0.70) : 0));
    const paidAdv =
      advVal !== undefined
        ? Math.max(0, advVal)
        : (showSafalSettleModal ? Math.max(0, Number(safalAdvancePaid) || 0) : defaultAdv);
    const bal = Math.max(0, netPay - paidAdv);
    return { deductions, netPay, paidAdv, bal };
  };

  const handleOpenSafalSettleModal = () => {
    const existingSettle = (order as any).settlementDetails || {};
    const itemBoxes = (order.items || []).reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0);
    const initSale = Number(existingSettle.totalSaleValue ?? grandTotal);
    const initBoxes = Number(existingSettle.totalBoxes ?? itemBoxes);
    const initSafal = existingSettle.adminShareAmount !== undefined
      ? Number(existingSettle.adminShareAmount)
      : (isVendorPO ? Math.round(initSale * 0.05) : 0);
    const initApmc = existingSettle.apmcShareAmount !== undefined
      ? Number(existingSettle.apmcShareAmount)
      : (isVendorPO ? Math.round(initSale * 0.01) : 0);
    const initTransRate = Number(existingSettle.transportRatePerBox || 0);
    const initTransCost = Number(existingSettle.transportationCost || 0);
    const initIns = Number(existingSettle.insuranceCost || 0);
    const initOther = Number(existingSettle.otherDeductions || 0);
    const initAdv = existingSettle.advanceAlreadyPaid !== undefined
      ? Number(existingSettle.advanceAlreadyPaid)
      : (adv > 0 ? adv : (isVendorPO ? Math.round(grandTotal * 0.70) : 0));

    const { bal } = computeSafalNetPayable(initSale, initApmc, initSafal, initTransCost, initIns, initOther, initAdv);

    setSafalSaleValue(String(initSale));
    setSafalTotalBoxes(String(initBoxes));
    setSafalApmcComm(String(initApmc));
    setSafalPlatformComm(String(initSafal));
    setSafalTransportRate(initTransRate ? String(initTransRate) : '');
    setSafalTransportCost(String(initTransCost));
    setSafalInsuranceCost(String(initIns));
    setSafalOtherCost(String(initOther));
    setSafalAdvancePaid(String(initAdv));
    setSafalLotwiseRows(
      Array.isArray(existingSettle.lotwiseSalesItems) && existingSettle.lotwiseSalesItems.length > 0
        ? existingSettle.lotwiseSalesItems.map((r: any) => ({
            itemGrade: String(r.itemGrade || ''),
            boxes: String(r.boxes || 0),
            ratePerBox: String(r.ratePerBox || 0),
          }))
        : []
    );
    setShowLotwiseEditor(false);
    setSafalSettlePaid(String(bal));
    setSafalSettleMode('Bank Transfer (RTGS / NEFT)');
    setSafalSettleUtr('');
    setSafalSettleHub(order.orderPersonPlace || 'Warangal Hub');
    setSafalSettleDate(new Date().toISOString().split('T')[0]);
    setSafalSettleNotes(
      isVendorPO
        ? 'Lotwise Sales Statement & Manual Safal Settlement'
        : 'Manual Safal Settlement & PO Closure'
    );
    setSafalSettleClosePO(true);
    setSafalSettleSlipFiles([]);
    setShowSafalSettleModal(true);
  };

  const applySafalSaleOrDeductionChange = (overrides: {
    sale?: number;
    boxes?: number;
    apmc?: number;
    safal?: number;
    tRate?: number | null;
    tCost?: number;
    ins?: number;
    other?: number;
    adv?: number;
    autoRecomputeComm?: boolean;
  }) => {
    const nextSale = overrides.sale ?? (Number(safalSaleValue) || 0);
    const nextBoxes = overrides.boxes ?? (Number(safalTotalBoxes) || 0);
    const nextApmc = overrides.autoRecomputeComm
      ? (isVendorPO ? Math.round(nextSale * 0.01) : 0)
      : (overrides.apmc ?? (Number(safalApmcComm) || 0));
    const nextSafal = overrides.autoRecomputeComm
      ? (isVendorPO ? Math.round(nextSale * 0.05) : 0)
      : (overrides.safal ?? (Number(safalPlatformComm) || 0));
    const nextTrans = overrides.tCost !== undefined
      ? overrides.tCost
      : (overrides.tRate !== undefined && overrides.tRate !== null
          ? Math.round(nextBoxes * overrides.tRate)
          : (Number(safalTransportCost) || 0));
    const nextIns = overrides.ins ?? (Number(safalInsuranceCost) || 0);
    const nextOther = overrides.other ?? (Number(safalOtherCost) || 0);
    const nextAdv = overrides.adv ?? Math.max(0, Number(safalAdvancePaid) || 0);

    if (overrides.autoRecomputeComm) {
      setSafalApmcComm(String(nextApmc));
      setSafalPlatformComm(String(nextSafal));
    }
    if (overrides.tCost !== undefined || (overrides.tRate !== undefined && overrides.tRate !== null)) {
      setSafalTransportCost(String(nextTrans));
    }
    const { bal } = computeSafalNetPayable(nextSale, nextApmc, nextSafal, nextTrans, nextIns, nextOther, nextAdv);
    setSafalSettlePaid(String(bal));
  };

  const handleSubmitSafalSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    const saleNum = Number(safalSaleValue);
    const boxesNum = Number(safalTotalBoxes) || 0;
    const advNum = safalAdvancePaid.trim() === '' ? 0 : Number(safalAdvancePaid);
    const paidNum = Number(safalSettlePaid);
    if (isNaN(saleNum) || saleNum < 0 || isNaN(advNum) || advNum < 0 || isNaN(paidNum) || paidNum < 0) {
      onNotify('Please enter valid non-negative sale, advance, and settlement amounts.');
      return;
    }
    try {
      setIsSubmittingSafalSettle(true);
      const fd = new FormData();
      fd.append('totalSaleValue', String(saleNum));
      fd.append('totalBoxes', String(boxesNum));
      fd.append('apmcShareAmount', String(Number(safalApmcComm) || 0));
      fd.append('adminShareAmount', String(Number(safalPlatformComm) || 0));
      if (safalTransportRate.trim() !== '') {
        fd.append('transportRatePerBox', String(Number(safalTransportRate) || 0));
      }
      fd.append('transportationCost', String(Number(safalTransportCost) || 0));
      fd.append('insuranceCost', String(Number(safalInsuranceCost) || 0));
      fd.append('otherDeductions', String(Number(safalOtherCost) || 0));
      fd.append('advanceAmount', String(advNum));
      fd.append('finalBalancePaid', String(paidNum));
      fd.append('paymentMode', safalSettleMode);
      fd.append('utrNumber', safalSettleUtr.trim() || `MANUAL-SETTLE-${Date.now()}`);
      fd.append('settlingHub', safalSettleHub.trim() || order.orderPersonPlace || 'Warangal Hub');
      fd.append('paymentDate', safalSettleDate);
      fd.append('notes', safalSettleNotes.trim() || 'Manual Safal Settlement');
      fd.append('closePO', String(safalSettleClosePO));

      const validLots = safalLotwiseRows
        .filter((r) => r.itemGrade.trim() || Number(r.boxes) > 0)
        .map((r) => ({
          itemGrade: r.itemGrade.trim() || 'Produce Lot',
          boxes: Number(r.boxes) || 0,
          ratePerBox: Number(r.ratePerBox) || 0,
          amount: Math.round((Number(r.boxes) || 0) * (Number(r.ratePerBox) || 0)),
        }));
      if (validLots.length > 0) {
        fd.append('lotwiseSalesItems', JSON.stringify(validLots));
      }

      for (const file of safalSettleSlipFiles) {
        fd.append('settlementProof', file);
      }

      await api.settleVendorBalance(order.id, fd);
      const uploadedSlipsCount = safalSettleSlipFiles.length + (hasSafalSettlementImages ? 1 : 0);
      onNotify(
        safalSettleClosePO && uploadedSlipsCount > 0
          ? `Lotwise Statement & Safal Settlement saved for ${order.poNumber} (CLOSED ✓)!`
          : `Settlement saved for ${order.poNumber} (Settled - Open). Upload Safal Settlement images to close PO!`
      );
      setShowSafalSettleModal(false);
      onRefresh();
      onClose();
    } catch (err: any) {
      onNotify(err.message || 'Failed to save Safal settlement');
    } finally {
      setIsSubmittingSafalSettle(false);
    }
  };

  const handleConfirmClose = async () => {
    if (closureAction === 'CLOSE_FULLY_SETTLED' && pendingDue > 0) {
      onNotify(`Cannot close as Fully Settled: Due of ₹${pendingDue.toLocaleString('en-IN')} is still pending.`);
      return;
    }
    if (closureAction === 'CLOSE_WRITE_OFF' && !closureConfirmChecked) {
      onNotify('Please check the confirmation box to authorize write-off of the balance.');
      return;
    }

    try {
      setIsProcessing(true);
      await api.closePurchaseOrder(order.id, {
        closureAction,
        adjustmentCategory: closureAdjustmentCategory,
        remarks: closureRemarks,
        reason: closureRemarks,
        confirmWriteOff: true,
      });
      onNotify(
        closureAction === 'CLOSE_WRITE_OFF'
          ? `PO ${order.poNumber} closed. Remaining balance ₹${pendingDue.toLocaleString('en-IN')} transferred to Realized Loss category.`
          : `PO ${order.poNumber} marked as Closed and Fully Settled!`
      );
      setShowClosureModal(false);
      onRefresh();
      onClose();
    } catch (err: any) {
      onNotify(err.message || 'Failed to close PO');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveClosedPOEdit = async () => {
    if (!editClosedCorrectionReason.trim() || editClosedCorrectionReason.trim().length < 3) {
      setEditClosedError('A mandatory correction reason (minimum 3 characters) is required to modify a closed PO.');
      return;
    }
    const lossNum = parseFloat(editClosedLossAmount);
    if (isNaN(lossNum) || lossNum < 0) {
      setEditClosedError('Please enter a valid non-negative adjustment amount.');
      return;
    }

    try {
      setIsProcessing(true);
      setEditClosedError('');
      await api.editClosedPurchaseOrder(order.id, {
        closureLossAmount: lossNum,
        closureAdjustmentCategory: editClosedCategory,
        remarks: editClosedRemarks,
        correctionReason: editClosedCorrectionReason.trim(),
      });
      onNotify(`Closed PO ${order.poNumber} correction successfully recorded in audit log.`);
      setShowEditClosedModal(false);
      onRefresh();
      onClose();
    } catch (err: any) {
      setEditClosedError(err.message || 'Failed to update closed PO');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeletePO = async () => {
    const confirmed = window.confirm(
      `Are you sure you want to permanently delete Purchase Order "${order.poNumber}"? This action cannot be undone.`
    );
    if (!confirmed) return;

    try {
      setIsProcessing(true);
      await api.deletePurchaseOrder(order.id);
      onNotify(`Purchase Order ${order.poNumber} deleted successfully`);
      onRefresh();
      onClose();
    } catch (err: any) {
      onNotify(err.message || 'Failed to delete Purchase Order');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadPDF = async () => {
    try {
      setIsDownloading(true);
      onNotify(`Preparing PDF for ${order.poNumber}...`);
      await api.downloadPurchaseOrderPDF(order.id, order.poNumber);
      onNotify(`Purchase Order ${order.poNumber} PDF downloaded successfully!`);
    } catch (err: any) {
      console.error('PDF download error:', err);
      try {
        window.open(api.downloadPOPDFUrl(order.id), '_blank');
      } catch {
        onNotify(err.message || 'Failed to download PO PDF');
      }
    } finally {
      setIsDownloading(false);
    }
  };

  const [liveProofData, setLiveProofData] = useState<{
    paymentProofUrl: string | null;
    paymentProofNotes: string | null;
    paymentProofs: PaymentProofItem[];
  } | null>(null);

  useEffect(() => {
    setLiveProofData(null);
  }, [order.id, order.paymentProofUrl, order.paymentProofNotes]);

  const effectiveProofUrl = liveProofData ? liveProofData.paymentProofUrl : order.paymentProofUrl;
  const effectiveProofNotes = liveProofData ? (liveProofData.paymentProofNotes || '') : (order.paymentProofNotes || '');

  // Collect all available payment proofs from order, paymentProofNotes JSON, and settlementDetails
  const orderProofs: PaymentProofItem[] = useMemo(() => {
    return liveProofData ? liveProofData.paymentProofs : extractAllProofItems(order);
  }, [order, liveProofData]);

  return (
    <div className="modal-backdrop">
      <div className="modal !w-[940px] max-w-[96vw] max-h-[92vh] flex flex-col p-3.5 sm:p-5 md:p-6 overflow-hidden">
        {/* Header */}
        <div className="modal-header pb-3 border-b border-gray-100 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-[#087A3E] grid place-items-center">
              <ShoppingCart size={22} />
            </div>
            <div>
              <span className="eyebrow text-emerald-800 font-bold">
                {isEmployee ? 'CUSTOMER DUE (CD) DETAILS' : 'PURCHASE ORDER DETAILS'}
              </span>
              <div className="flex items-center gap-3">
                <h2 className="text-xl font-bold text-gray-900">{order.poNumber}</h2>
                <StatusBadge status={effectiveStatus} />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {order.status !== 'CLOSED' && !isRejected && user?.role !== 'VENDOR' && (
              <button
                type="button"
                onClick={() => setIsEditing(!isEditing)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                  isEditing
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-white hover:bg-gray-50 text-gray-700 border-gray-200 shadow-2xs'
                }`}
              >
                <Edit3 size={13} /> {isEditing ? 'Cancel Edit' : 'Edit Details'}
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700">
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto flex-1 py-4 pr-1 space-y-4 text-xs">
          {/* Payment Proof Review Banner */}
          {(effectiveProofUrl || orderProofs.length > 0) && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
              <div
                onClick={() => setShowProofViewer(true)}
                className="flex items-center gap-3 cursor-pointer group flex-1"
                title="Tap to Inspect Proof Images"
              >
                <div className="w-12 h-12 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center flex-shrink-0 border border-emerald-200 group-hover:bg-emerald-200 transition">
                  <ImageIcon size={22} />
                </div>
                <div>
                  <span className="font-extrabold text-emerald-950 text-xs block group-hover:text-emerald-700 transition">
                    {orderProofs.length > 1
                      ? `${orderProofs.length} Payment Proofs / Slips Attached`
                      : 'Verified Payment Proof / Receipt Attached'}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap mt-1">
                    {orderProofs.length > 1 ? (
                      orderProofs.map((prf, pidx) => (
                        <button
                          key={prf.id || pidx}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowProofViewer(true);
                          }}
                          className="px-2 py-0.5 rounded-md bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-extrabold text-[10px] border border-emerald-300 transition cursor-pointer"
                        >
                          Slip #{pidx + 1}{prf.amount ? `: ₹${Number(prf.amount).toLocaleString('en-IN')}` : ''}
                        </button>
                      ))
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowProofViewer(true);
                        }}
                        className="text-emerald-700 hover:text-emerald-900 underline text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye size={12} /> Tap to Open &amp; Inspect Proof Image
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowProofViewer(true)}
                  className="px-3 py-1.5 bg-[#087A3E] hover:bg-[#064D2B] text-white rounded-xl font-bold text-xs inline-flex items-center gap-1.5 transition cursor-pointer shadow-xs active:scale-95"
                >
                  <Eye size={13} /> {orderProofs.length > 1 ? `View All ${orderProofs.length} Slips` : 'View Proof'}
                </button>
                {(isAdmin || isAccountant) && order.status !== 'CLOSED' && !isRejected && isCD && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        setIsProcessing(true);
                        if (pendingDue > 0) {
                          await api.verifyDuePaymentProof(order.id);
                          onNotify(`Payment proof on ${order.poNumber} verified & approved! Remaining Due: ₹${pendingDue.toLocaleString('en-IN')}`);
                        } else {
                          await api.closePurchaseOrder(order.id);
                          onNotify(`${isCD ? 'Customer Due' : 'Order'} ${order.poNumber} verified and CLOSED!`);
                        }
                        onRefresh();
                        onClose();
                      } catch (err: any) {
                        onNotify(err.message || 'Failed to approve proof');
                      } finally {
                        setIsProcessing(false);
                      }
                    }}
                    disabled={isProcessing}
                    className="px-4 py-2 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl font-bold text-xs inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  >
                    <CheckCircle size={15} /> {pendingDue > 0 ? 'Approve Payment Proof (Keep Open)' : 'Approve Proof & Close CD'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Allot / Restore Vehicle Banner (Same as Vendor Workflow — available for Admin-created & Vendor POs awaiting a vehicle) */}
          {!isCD && isAdmin && !isRejected && order.status !== 'CLOSED' && (!order.dispatchVehicleNumber || order.dispatchVehicleNumber === '-') && (
            <div className="p-4 bg-amber-50/80 border-2 border-amber-300 rounded-2xl space-y-3 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Truck className="text-amber-800 shrink-0" size={18} />
                  <div>
                    <strong className="text-xs font-black text-amber-950 uppercase tracking-wide block">
                      Vehicle Allotment Pending (Same as Vendor Flow)
                    </strong>
                    <span className="text-[11px] text-amber-900/90">
                      Allot a refrigerated vehicle directly or restore/pull an existing removed vehicle (e.g. PO 24) onto {order.poNumber}.
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAllotForm((p) => !p);
                      setShowRestorePanel(false);
                    }}
                    className="px-3 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Truck size={13} /> {showAllotForm ? 'Hide Allot Form' : 'Allot Vehicle'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAllotForm(false);
                      openRestorePanel();
                    }}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <ArrowRightLeft size={13} /> {showRestorePanel ? 'Hide Recovery' : 'Assign Removed / Existing Vehicle'}
                  </button>
                </div>
              </div>

              {removedVehiclesList.length > 0 && !showRestorePanel && (
                <div className="p-3 bg-indigo-50 border border-indigo-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <strong className="text-indigo-950 block">
                      Removed Vehicle Ready to Resume Live: <span className="font-mono">{removedVehiclesList[0].vehicleNumber}</span>
                      {removedVehiclesList[0].sourcePoNumber ? ` (Previously on ${removedVehiclesList[0].sourcePoNumber})` : ''}
                    </strong>
                    <span className="text-[11px] text-indigo-800">
                      Restores truck, driver phone ({removedVehiclesList[0].driverPhone || 'Saved'}), tracking link &amp; live GPS straight onto <strong>{order.poNumber}</strong>.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={async () => {
                      const rv = removedVehiclesList[0];
                      try {
                        setIsProcessing(true);
                        const res = await api.restoreRemovedVehicleToPO(order.id, {
                          tripId: rv.tripId,
                          sourcePoId: rv.sourcePoId || undefined,
                        });
                        onNotify(res?.message || `Restored ${rv.vehicleNumber} & resumed live tracking on ${order.poNumber}!`);
                        onRefresh();
                      } catch (err: any) {
                        onNotify(err.message || 'Failed to restore removed vehicle');
                      } finally {
                        setIsProcessing(false);
                      }
                    }}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black cursor-pointer shadow-xs shrink-0 inline-flex items-center gap-1.5"
                  >
                    <ArrowRightLeft size={13} /> Restore &amp; Run on {order.poNumber} Now
                  </button>
                </div>
              )}

              {showAllotForm && (
                <form onSubmit={handleSubmitAdminAllotVehicle} className="p-3.5 bg-white border border-amber-200 rounded-xl space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div>
                      <label className="font-bold text-gray-700 block mb-1">Vehicle Registration No. *</label>
                      <input
                        type="text"
                        required
                        value={allotPlate}
                        onChange={(e) => setAllotPlate(e.target.value.toUpperCase())}
                        placeholder="e.g. RJ09 GE 3831"
                        className="w-full h-9 px-2.5 border border-gray-300 rounded-lg font-mono font-bold text-gray-900"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-gray-700 block mb-1">Transporter / Fleet</label>
                      <input
                        type="text"
                        value={allotTransporter}
                        onChange={(e) => setAllotTransporter(e.target.value)}
                        placeholder="SAFAL Cold-Chain Express"
                        className="w-full h-9 px-2.5 border border-gray-300 rounded-lg font-medium text-gray-900"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-gray-700 block mb-1">Driver Mobile No.</label>
                      <input
                        type="tel"
                        value={allotDriverPhone}
                        onChange={(e) => setAllotDriverPhone(e.target.value)}
                        placeholder="+91 98..."
                        className="w-full h-9 px-2.5 border border-gray-300 rounded-lg font-medium text-gray-900"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="font-bold text-gray-700 block mb-1">Transporter Bilty / LR (Optional)</label>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        onChange={(e) => setAllotBiltyFile(e.target.files?.[0] || null)}
                        className="w-full text-[11px] text-gray-700"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-gray-700 block mb-1">Allotment Remarks</label>
                      <input
                        type="text"
                        value={allotNotes}
                        onChange={(e) => setAllotNotes(e.target.value)}
                        placeholder="Optional instructions"
                        className="w-full h-9 px-2.5 border border-gray-300 rounded-lg text-gray-900"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAllotForm(false)}
                      className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submittingAllot}
                      className="px-4 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check size={13} /> {submittingAllot ? 'Allotting...' : 'Allot Vehicle & Start Tracking'}
                    </button>
                  </div>
                </form>
              )}

              {showRestorePanel && (
                <div className="p-3.5 bg-white border border-indigo-200 rounded-xl space-y-3 text-xs">
                  {loadingRestoreList ? (
                    <div className="text-indigo-700 font-semibold py-1">Loading recently removed &amp; active vehicles...</div>
                  ) : (
                    <>
                      {removedVehiclesList.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-indigo-900 block">
                            Recently Removed Vehicles (Click to Restore Live GPS onto {order.poNumber})
                          </span>
                          {removedVehiclesList.map((rv) => (
                            <div key={rv.tripId} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-indigo-50/70 border border-indigo-200">
                              <div>
                                <strong className="font-mono text-indigo-950">{rv.vehicleNumber}</strong>
                                {rv.sourcePoNumber && (
                                  <span className="ml-2 px-1.5 py-0.5 bg-white rounded border border-indigo-200 text-[10px] font-bold text-indigo-800">
                                    Previously on {rv.sourcePoNumber}
                                  </span>
                                )}
                                <div className="text-[10px] text-gray-600">
                                  Driver: {rv.driverName || 'SAFAL'} ({rv.driverPhone || 'Pending'}) · {rv.hasLiveGps ? 'Live GPS Coordinates Preserved ✓' : 'Trip Ready'}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={async () => {
                                  try {
                                    setIsProcessing(true);
                                    const res = await api.restoreRemovedVehicleToPO(order.id, {
                                      tripId: rv.tripId,
                                      sourcePoId: rv.sourcePoId || undefined,
                                    });
                                    onNotify(res?.message || `Restored ${rv.vehicleNumber} onto ${order.poNumber}!`);
                                    setShowRestorePanel(false);
                                    onRefresh();
                                  } catch (err: any) {
                                    onNotify(err.message || 'Failed to restore vehicle');
                                  } finally {
                                    setIsProcessing(false);
                                  }
                                }}
                                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold cursor-pointer shrink-0"
                              >
                                Assign to {order.poNumber}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {activeVehiclePOList.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-gray-700 block">
                            Shift Active Vehicle From Another PO
                          </span>
                          {activeVehiclePOList.slice(0, 5).map((src) => (
                            <div key={src.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-gray-50 border border-gray-200">
                              <div>
                                <strong className="font-mono text-gray-900">{src.dispatchVehicleNumber}</strong>
                                <span className="ml-2 text-[10px] font-bold text-emerald-800">
                                  Currently on {src.poNumber}
                                </span>
                              </div>
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={async () => {
                                  try {
                                    setIsProcessing(true);
                                    const res = await api.shiftVendorPOVehicle(src.id, order.id);
                                    onNotify(res?.message || `Shifted ${src.dispatchVehicleNumber} to ${order.poNumber}!`);
                                    setShowRestorePanel(false);
                                    onRefresh();
                                  } catch (err: any) {
                                    onNotify(err.message || 'Failed to pull vehicle');
                                  } finally {
                                    setIsProcessing(false);
                                  }
                                }}
                                className="px-3 py-1 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg text-[11px] font-bold cursor-pointer shrink-0"
                              >
                                Pull to {order.poNumber}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {removedVehiclesList.length === 0 && activeVehiclePOList.length === 0 && (
                        <div className="text-gray-500 text-xs py-1">
                          No removed or active PO vehicles available to transfer — use <strong>Allot Vehicle</strong> to assign a truck directly.
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Logistics & Dispatch Verification Banner */}
          {(order.dispatchVehicleNumber || order.vehiclePhotoUrl || order.transportBillUrl) && (
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-blue-200/60 pb-2">
                <div className="flex items-center gap-2">
                  <Truck className="text-blue-800" size={18} />
                  <strong className="text-xs font-black text-blue-950 uppercase tracking-wide">
                    Logistics &amp; Dispatch Verification
                  </strong>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {order.dispatchStatus === 'DELIVERED_AT_HUB' ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-950 border border-emerald-300 uppercase inline-flex items-center gap-1 shadow-2xs">
                      <MapPin size={11} className="text-emerald-700" /> Vehicle Reached Location · Ready for Sell
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-200 text-blue-900 uppercase">
                      {order.dispatchStatus || 'IN TRANSIT'}
                    </span>
                  )}
                  {isAdmin && (order.dispatchStatus === 'LOADED_AND_DISPATCHED' || order.dispatchStatus === 'IN_TRANSIT' || Boolean(order.dispatchVehicleNumber && order.dispatchVehicleNumber !== '-' && order.vehiclePhotoUrl && order.dispatchStatus !== 'DELIVERED_AT_HUB')) && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          setIsProcessing(true);
                          await api.markVendorPOReachedHub(order.id);
                          onNotify(`Consignment ${order.poNumber} verified! Marked as Vehicle Reached Hub · Ready for Safal Settlement.`);
                          onRefresh();
                        } catch (err: any) {
                          onNotify(err.message || 'Failed to update hub arrival');
                        } finally {
                          setIsProcessing(false);
                        }
                      }}
                      disabled={isProcessing}
                      className="px-2 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                    >
                      <MapPin size={10} className="text-emerald-200" /> Confirm Reached Hub (Ready for Sell)
                    </button>
                  )}
                  {isAdmin && order.dispatchVehicleNumber && order.dispatchVehicleNumber !== '-' && (
                    <>
                      <button
                        type="button"
                        onClick={openShiftModal}
                        disabled={isProcessing}
                        className="px-2 py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                        title="Shift this vehicle & live GPS trip to another PO (e.g. PO 25) without losing tracking"
                      >
                        <ArrowRightLeft size={10} /> Shift Vehicle to PO
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const confirmed = window.confirm(
                            `Remove allotted vehicle "${order.dispatchVehicleNumber}" from PO "${order.poNumber}"?\n\nOnly the allotted vehicle & live map trip will be removed. The PO will remain intact.`
                          );
                          if (!confirmed) return;
                          try {
                            setIsProcessing(true);
                            const res = await api.removeVendorPOVehicle(order.id);
                            onNotify(res?.message || `Allotted vehicle removed from ${order.poNumber}.`);
                            onRefresh();
                            onClose();
                          } catch (err: any) {
                            onNotify(err.message || 'Failed to remove vehicle');
                          } finally {
                            setIsProcessing(false);
                          }
                        }}
                        disabled={isProcessing}
                        className="px-2 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                        title="Delete ONLY allotted vehicle (keeps Purchase Order intact)"
                      >
                        <Trash2 size={10} /> Remove Vehicle
                      </button>
                    </>
                  )}
                </div>
              </div>

              {showShiftModal && (
                <div className="mt-2 p-3.5 bg-white border-2 border-indigo-300 rounded-xl space-y-2.5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                      <ArrowRightLeft size={14} className="text-indigo-700" />
                      Shift {order.dispatchVehicleNumber} &amp; Live GPS Tracking to Target PO
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowShiftModal(false)}
                      className="text-gray-400 hover:text-gray-700 p-1 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <p className="text-[11px] text-gray-600">
                    The active truck, GPS route history, and driver tracking link will transfer smoothly from <strong>{order.poNumber}</strong> to the selected Target PO without deleting <strong>{order.poNumber}</strong>.
                  </p>
                  {loadingShiftCandidates ? (
                    <div className="text-xs text-indigo-700 font-semibold py-2">Loading available POs...</div>
                  ) : shiftCandidates.length === 0 ? (
                    <div className="text-xs text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200">
                      No other open PO found yet. Create the new Supply PO first (e.g. PO 25), then shift here!
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={shiftTargetPoId}
                        onChange={(e) => setShiftTargetPoId(e.target.value)}
                        className="flex-1 h-9 px-2.5 border border-indigo-300 rounded-lg text-xs font-bold text-gray-900 bg-indigo-50/30"
                      >
                        {shiftCandidates.map((cand: any) => (
                          <option key={cand.id} value={cand.id}>
                            {cand.poNumber} • {cand.vendorProfile?.businessName || cand.supplierName || 'SAFAL Direct PO'} ({getDestinationHub(cand, 'Hub')}) {cand.dispatchVehicleNumber ? `[Has: ${cand.dispatchVehicleNumber}]` : '[Awaiting Vehicle]'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!shiftTargetPoId || isProcessing}
                        onClick={async () => {
                          try {
                            setIsProcessing(true);
                            const res = await api.shiftVendorPOVehicle(order.id, shiftTargetPoId);
                            onNotify(res?.message || `Shifted vehicle ${order.dispatchVehicleNumber} to selected PO.`);
                            setShowShiftModal(false);
                            onRefresh();
                            onClose();
                          } catch (err: any) {
                            onNotify(err.message || 'Failed to shift vehicle');
                          } finally {
                            setIsProcessing(false);
                          }
                        }}
                        className="px-4 h-9 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <ArrowRightLeft size={13} /> Confirm Shift
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-white p-2.5 rounded-xl border border-blue-200">
                  <span className="text-[10px] text-gray-500 block">Vehicle Registration No.</span>
                  <strong className="text-xs font-black text-blue-900 font-mono block mt-0.5">
                    {order.dispatchVehicleNumber || '-'}
                  </strong>
                </div>

                <div className="bg-white p-2.5 rounded-xl border border-blue-200">
                  <span className="text-[10px] text-gray-500 block">Transporter / Agency</span>
                  <strong className="text-xs font-bold text-gray-900 block mt-0.5 truncate">
                    {order.transporterName || 'Direct Vendor Transit'}
                  </strong>
                </div>

                <div className="bg-white p-2.5 rounded-xl border border-blue-200">
                  <span className="text-[10px] text-gray-500 block">Driver Phone</span>
                  <strong className="text-xs font-bold text-gray-900 block mt-0.5">
                    {order.driverPhone || 'Not Provided'}
                  </strong>
                </div>
              </div>

              {/* Photos & Proofs (In-Place Lightbox Preview) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {order.vehiclePhotoUrl && (
                  <div className="p-2.5 bg-white rounded-xl border border-blue-200 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold text-gray-500 block">Truck &amp; Number Plate Photo</span>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveDocPreview({
                            url: resolvePhotoUrl(order.vehiclePhotoUrl),
                            title: `Truck & Number Plate Photo - ${order.poNumber}`,
                          })
                        }
                        className="text-[11px] font-extrabold text-blue-700 hover:underline flex items-center gap-1 mt-0.5 truncate cursor-pointer"
                      >
                        <Eye size={12} /> View Number Plate Photo
                      </button>
                    </div>
                    <img
                      src={resolvePhotoUrl(order.vehiclePhotoUrl)}
                      alt="Vehicle"
                      onClick={() =>
                        setActiveDocPreview({
                          url: resolvePhotoUrl(order.vehiclePhotoUrl),
                          title: `Truck & Number Plate Photo - ${order.poNumber}`,
                        })
                      }
                      className="w-12 h-12 rounded-lg object-cover border border-gray-200 flex-shrink-0 cursor-pointer hover:opacity-80 transition"
                      title="Click to view full photo"
                    />
                  </div>
                )}

                {order.transportBillUrl && (
                  <div className="p-2.5 bg-white rounded-xl border border-blue-200 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold text-gray-500 block">Transport Bill / Bilty (LR)</span>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveDocPreview({
                            url: resolvePhotoUrl(order.transportBillUrl),
                            title: `Transport Bill / Bilty (LR) - ${order.poNumber}`,
                          })
                        }
                        className="text-[11px] font-extrabold text-blue-700 hover:underline flex items-center gap-1 mt-0.5 truncate cursor-pointer"
                      >
                        <FileText size={12} /> View Transport Bill
                      </button>
                    </div>
                    {order.transportBillUrl.endsWith('.pdf') ? (
                      <button
                        type="button"
                        onClick={() =>
                          setActiveDocPreview({
                            url: resolvePhotoUrl(order.transportBillUrl),
                            title: `Transport Bill / Bilty (LR) - ${order.poNumber}`,
                          })
                        }
                        className="w-12 h-12 rounded-lg bg-blue-100 text-blue-800 grid place-items-center font-bold text-[10px] flex-shrink-0 cursor-pointer hover:bg-blue-200 transition"
                      >
                        PDF
                      </button>
                    ) : (
                      <img
                        src={resolvePhotoUrl(order.transportBillUrl)}
                        alt="Bilty"
                        onClick={() =>
                          setActiveDocPreview({
                            url: resolvePhotoUrl(order.transportBillUrl),
                            title: `Transport Bill / Bilty (LR) - ${order.poNumber}`,
                          })
                        }
                        className="w-12 h-12 rounded-lg object-cover border border-gray-200 flex-shrink-0 cursor-pointer hover:opacity-80 transition"
                        title="Click to view full transport bill"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Hub Weighbridge & Quality Control (QC) Inspection Banner */}
          {(order.weighbridgeNetKg || isAdmin || isAccountant) && (
            <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-200/60 pb-2">
                <div className="flex items-center gap-2">
                  <Scale className="text-emerald-800" size={18} />
                  <strong className="text-xs font-black text-emerald-950 uppercase tracking-wide">
                    Hub Weighbridge &amp; Quality Control (QC)
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  {order.qcInspectionStatus && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-200 text-emerald-900 uppercase">
                      QC: {order.qcInspectionStatus}
                    </span>
                  )}
                  {(isAdmin || isAccountant) && !isRejected && (
                    <button
                      type="button"
                      onClick={() => setShowQCModal(true)}
                      className="px-2.5 py-1 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition shadow-2xs"
                    >
                      <Scale size={11} /> {order.weighbridgeNetKg ? 'Update QC Inspection' : '+ Record Weighbridge & QC'}
                    </button>
                  )}
                </div>
              </div>

              {order.weighbridgeNetKg ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-white p-2 rounded-xl border border-emerald-200">
                      <span className="text-[9px] text-gray-500 uppercase font-bold block">Gross Truck Wt</span>
                      <strong className="text-xs font-black text-gray-800 block mt-0.5">
                        {Number(order.weighbridgeGrossKg || 0).toLocaleString('en-IN')} KG
                      </strong>
                    </div>

                    <div className="bg-white p-2 rounded-xl border border-emerald-200">
                      <span className="text-[9px] text-gray-500 uppercase font-bold block">Empty Tare Wt</span>
                      <strong className="text-xs font-black text-gray-800 block mt-0.5">
                        {Number(order.weighbridgeTareKg || 0).toLocaleString('en-IN')} KG
                      </strong>
                    </div>

                    <div className="bg-white p-2 rounded-xl border-2 border-emerald-500 shadow-2xs">
                      <span className="text-[9px] text-emerald-800 uppercase font-black block">Net Fruit Wt</span>
                      <strong className="text-sm font-black text-emerald-700 block mt-0.5">
                        {Number(order.weighbridgeNetKg || 0).toLocaleString('en-IN')} KG
                      </strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                      <span className="text-[10px] font-bold text-gray-500 block">Grading Breakdown</span>
                      <p className="text-[11px] font-semibold text-gray-800 mt-0.5">
                        Grade A: <strong>{Number(order.qcGradeARatio || 95)}%</strong> · Grade B: <strong>{Number(order.qcGradeBRatio || 5)}%</strong>
                      </p>
                      {Number(order.qcWastageKg || 0) > 0 && (
                        <span className="text-[10px] text-rose-600 font-bold block mt-0.5">
                          Spoilage Deduction: {Number(order.qcWastageKg)} KG
                        </span>
                      )}
                    </div>

                    {order.weighbridgeSlipUrl && (
                      <div className="bg-white p-2 rounded-xl border border-emerald-200 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] font-bold text-gray-500 block">Digital Weighbridge Slip</span>
                          <button
                            type="button"
                            onClick={() =>
                              setActiveDocPreview({
                                url: resolvePhotoUrl(order.weighbridgeSlipUrl),
                                title: `Digital Weighbridge Slip - ${order.poNumber}`,
                              })
                            }
                            className="text-[11px] font-extrabold text-emerald-700 hover:underline flex items-center gap-1 mt-0.5 truncate cursor-pointer"
                          >
                            <Eye size={12} /> View Scale Receipt
                          </button>
                        </div>
                        <img
                          src={resolvePhotoUrl(order.weighbridgeSlipUrl)}
                          alt="Slip"
                          onClick={() =>
                            setActiveDocPreview({
                              url: resolvePhotoUrl(order.weighbridgeSlipUrl),
                              title: `Digital Weighbridge Slip - ${order.poNumber}`,
                            })
                          }
                          className="w-10 h-10 rounded-lg object-cover border border-gray-200 flex-shrink-0 cursor-pointer hover:opacity-80 transition"
                          title="Click to view full slip"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-emerald-800 italic">
                  Weighbridge scale data and QC grading will be recorded once the truck arrives at the mandi receiving desk.
                </p>
              )}
            </div>
          )}

          {/* Edit Form */}
          {isEditing && (
            <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Edit3 size={16} className="text-amber-800" />
                  <span className="font-extrabold text-amber-950 text-xs uppercase tracking-wide">
                    Edit {isCD ? 'Customer Due (CD)' : 'Purchase Order'}
                  </span>
                </div>
                {isEmployee && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-full border border-amber-300">
                    <Lock size={11} /> Amount fields locked (Admin/Accountant authorized)
                  </span>
                )}
              </div>

              {editError && (
                <div className="p-2 bg-red-100 border border-red-300 text-red-800 rounded-lg text-xs font-semibold">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-gray-700 font-bold mb-1">
                    {isCD ? 'Buyer / Customer Name *' : 'Supplier Name *'}
                  </label>
                  <input
                    type="text"
                    value={editSupplierName}
                    onChange={(e) => setEditSupplierName(e.target.value)}
                    className="w-full h-9 px-3 border border-amber-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1">
                    {isCD ? 'Buyer Area / Place' : 'Area / Place'}
                  </label>
                  <input
                    type="text"
                    value={editOrderPlace}
                    onChange={(e) => setEditOrderPlace(e.target.value)}
                    className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs font-medium text-gray-900 bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1">Order Date</label>
                  <input
                    type="date"
                    value={editPoDate}
                    onChange={(e) => setEditPoDate(e.target.value)}
                    className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-700 font-bold mb-1 flex items-center justify-between">
                    <span>Total Amount (₹)</span>
                    {isEmployee && <span className="text-[10px] text-gray-400 font-normal">Read-only for staff</span>}
                  </label>
                  <input
                    type="number"
                    value={editGrandTotal}
                    onChange={(e) => setEditGrandTotal(e.target.value)}
                    disabled={isEmployee}
                    className={`w-full h-9 px-3 border rounded-xl text-xs font-bold ${
                      isEmployee
                        ? 'bg-gray-100 text-gray-500 border-gray-300 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-amber-300'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1 flex items-center justify-between">
                    <span>{isCD ? 'Initial Paid Amount (₹)' : 'Advance Paid (₹)'}</span>
                    {isEmployee && <span className="text-[10px] text-gray-400 font-normal">Read-only for staff</span>}
                  </label>
                  <input
                    type="number"
                    value={editAdvanceAmount}
                    onChange={(e) => setEditAdvanceAmount(e.target.value)}
                    disabled={isEmployee}
                    className={`w-full h-9 px-3 border rounded-xl text-xs font-bold ${
                      isEmployee
                        ? 'bg-gray-100 text-gray-500 border-gray-300 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-amber-300'
                    }`}
                  />
                </div>
              </div>

              {isAdmin && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-blue-950 uppercase tracking-wide flex items-center gap-1.5">
                      <Truck size={14} className="text-blue-700" />
                      Vehicle &amp; Logistics Details (Admin Permission)
                    </span>
                    <span className="text-[10px] font-bold text-blue-700">
                      Syncs across PO, Vendor Portal &amp; Live Tracking
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-gray-700 font-bold mb-1">Vehicle Registration No.</label>
                      <input
                        type="text"
                        value={editVehicleNumber}
                        onChange={(e) => setEditVehicleNumber(e.target.value.toUpperCase())}
                        placeholder="e.g. RJ09GR3831"
                        className="w-full h-9 px-3 border border-blue-300 rounded-xl text-xs font-mono font-bold text-gray-900 bg-white focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-gray-700 font-bold mb-1">Transporter / Agency</label>
                      <input
                        type="text"
                        value={editTransporterName}
                        onChange={(e) => setEditTransporterName(e.target.value)}
                        placeholder="e.g. SAFAL Cold-Chain Express"
                        className="w-full h-9 px-3 border border-blue-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-gray-700 font-bold mb-1">Driver Phone</label>
                      <input
                        type="text"
                        value={editDriverPhone}
                        onChange={(e) => setEditDriverPhone(e.target.value)}
                        placeholder="e.g. 9399765337"
                        className="w-full h-9 px-3 border border-blue-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-gray-700 font-bold mb-1">Notes / Remarks</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Additional order or delivery remarks..."
                  className="w-full p-2 border border-gray-300 rounded-xl text-xs bg-white focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="px-3 py-1.5 bg-white border border-gray-300 text-gray-700 rounded-xl text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  disabled={isProcessing}
                  className="px-4 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <Check size={14} /> Save Changes
                </button>
              </div>
            </div>
          )}
          {/* Metadata Cards */}
          {(() => {
            const settle = (order as any).settlementDetails;
            const hasSettlement = isVendor
              ? Boolean(settle?.hasSettlementEntry || settle?.settlementCompleted)
              : Boolean(
                  settle?.hasSettlementEntry ||
                  settle?.settlementCompleted ||
                  (order.status === 'CLOSED' && Number(order.pendingAmount || 0) === 0)
                );
            return (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 lg:grid-cols-7 gap-2.5 bg-gray-50 p-3 rounded-xl border border-gray-100">
                <div>
                  <span className="text-gray-400 font-medium block">{isCD ? 'Buyer / Customer' : isVendorPO ? 'Vendor Name' : 'Supplier'}</span>
                  <strong className="text-gray-800 text-xs block mt-0.5 truncate">{supplierDisplayName}</strong>
                  {!isCD && isVendorPO && (
                    <span className="text-[10px] text-emerald-700 font-mono font-bold block">{vendorIdDisplay}</span>
                  )}
                </div>
                <div>
                  <span className="text-gray-400 font-medium block">Order Date</span>
                  <strong className="text-gray-800 text-xs block mt-0.5">
                    {order.poDate ? new Date(order.poDate).toLocaleDateString('en-GB') : (order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-GB') : '-')}
                  </strong>
                </div>
                <div>
                  <span className="text-gray-400 font-medium block">Created By</span>
                  <strong className="text-gray-800 text-xs block mt-0.5 truncate">
                    {isVendorPO ? 'Vendor' : createdByDisplayName}
                  </strong>
                  {!isCD && (
                    <span className="text-[10px] text-gray-500 font-medium block">
                      {isVendorPO ? 'Vendor Portal' : 'Admin / Staff'}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-emerald-700 font-semibold block">Origin Farm/Area</span>
                  <strong className="text-emerald-800 text-xs block mt-0.5 font-bold truncate">
                    {order.orderPersonPlace || 'Warangal'}
                  </strong>
                </div>
                <div>
                  <span className="text-blue-700 font-semibold block">Destination Hub</span>
                  <strong className="text-blue-900 text-xs block mt-0.5 font-black truncate">
                    {getDestinationHub(order, 'Warangal Regional Hub')}
                  </strong>
                </div>
                <div>
                  <span className="text-gray-400 font-medium block">PO Base Amount</span>
                  <strong className="text-[#087A3E] text-xs block mt-0.5 font-bold">
                    ₹{order.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </strong>
                </div>
                {(!isVendor || hasSettlement) && (
                  <div>
                    <span className="text-teal-700 font-medium block">Net Settlement</span>
                    <strong className="text-teal-900 text-xs block mt-0.5 font-bold">
                      {isVendorPO
                        ? `₹${(order.netPayableAmount !== undefined && order.netPayableAmount !== null ? Number(order.netPayableAmount) : Math.round(Number(order.grandTotal || 0) * 0.94)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                        : `₹${Number(order.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                    </strong>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Manual Advance Entry Bar inside PO Details (Admin / Accountant) */}
          {!isCD && !isVendor && (isAdmin || isAccountant) && !isEditing && (
            <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-black text-[#064D2B] uppercase tracking-wider block">
                  Manual Advance Entry (PO)
                </span>
                <span className="text-[11px] text-gray-600">
                  Recorded Advance: <strong>₹{adv.toLocaleString('en-IN')}</strong> · Balance Due: <strong>₹{pendingDue.toLocaleString('en-IN')}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={manualAdvInput}
                  onChange={(e) => setManualAdvInput(e.target.value)}
                  placeholder="Enter advance ₹"
                  className="w-40 h-9 px-3 border border-emerald-400 rounded-xl text-xs font-bold text-gray-900 bg-white focus:border-emerald-700 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isSavingManualAdv}
                  onClick={async () => {
                    const advNum = Math.max(0, Number(manualAdvInput) || 0);
                    try {
                      setIsSavingManualAdv(true);
                      await api.updatePurchaseOrder(order.id, {
                        advanceAmount: advNum,
                        pendingAmount: Math.max(0, grandTotal - advNum),
                      });
                      window.dispatchEvent(
                        new CustomEvent('safal_live_sync', { detail: { type: 'PO_UPDATED', entityId: order.id } })
                      );
                      onNotify(`Manual advance ₹${advNum.toLocaleString('en-IN')} saved for ${order.poNumber}!`);
                      onRefresh();
                    } catch (err: any) {
                      onNotify(err.message || 'Failed to save manual advance');
                    } finally {
                      setIsSavingManualAdv(false);
                    }
                  }}
                  className="h-9 px-3.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Check size={13} /> {isSavingManualAdv ? 'Saving...' : 'Save Advance'}
                </button>
              </div>
            </div>
          )}

          {/* Rejection alert if applicable */}
          {(order.rejectionReason || order.status === 'REJECTED') && (
            <div className="p-3.5 bg-red-50 border-2 border-red-300 rounded-xl text-red-900 flex items-start gap-2.5 shadow-xs">
              <XCircle size={18} className="mt-0.5 text-red-600 flex-shrink-0" />
              <div>
                <strong className="text-xs font-black uppercase tracking-wider block text-red-900">
                  Safal Rejected Your Order
                </strong>
                <p className="mt-0.5 text-xs text-red-800 font-semibold">
                  {order.rejectionReason ? `Rejection Reason: ${order.rejectionReason}` : 'This purchase order consignment was rejected by Safal administration.'}
                </p>
              </div>
            </div>
          )}

          {/* Line Items Table with Horizontal Scroll Support */}
          <div className="border border-emerald-700/20 rounded-xl overflow-hidden shadow-sm bg-white">
            <div className="bg-[#064D2B] text-white px-3.5 py-2.5 font-bold flex justify-between items-center text-xs flex-wrap gap-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span>
                  Procured Fruit Items ({isEditing ? editItems.length : ((order.items?.filter((i) => Number(i.quantity) > 0).length) || order.items?.length || order.itemsCount)})
                </span>
                {!isCD && !isVendor && isAdmin && order.status !== 'CLOSED' && !isEditing && (
                  <button
                    type="button"
                    onClick={openBoxCountEditor}
                    className="px-2.5 py-1 bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
                  >
                    <Plus size={12} /> Enter / Edit Box Counts (4L / 5L / Roll)
                  </button>
                )}
                {!isCD &&
                  isVendor &&
                  order.status !== 'CLOSED' &&
                  order.status !== 'CANCELLED' &&
                  Boolean(order.dispatchVehicleNumber && order.dispatchVehicleNumber !== '-') &&
                  order.dispatchStatus !== 'DELIVERED_AT_HUB' && (
                    <button
                      type="button"
                      onClick={triggerVendorDispatch}
                      className="px-2.5 py-1 bg-amber-400 hover:bg-amber-300 text-gray-950 rounded-lg text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shadow-xs transition active:scale-95"
                    >
                      <Truck size={12} /> Load &amp; Sign Dispatch
                    </button>
                  )}
              </div>
              <span>
                Total: ₹{(isEditing ? Number(editGrandTotal || 0) : order.grandTotal).toLocaleString('en-IN')}
                {isEditing && (
                  <span className="ml-2 text-emerald-200 text-[11px] font-normal">
                    (Advance: ₹{Number(editAdvanceAmount || 0).toLocaleString('en-IN')})
                  </span>
                )}
              </span>
            </div>

            {showBoxCountEditor && (
              <div className="p-3.5 bg-emerald-50/70 border-b border-emerald-200 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <strong className="text-xs font-black text-[#064D2B] uppercase tracking-wider">
                    Enter Apple / Fruit Box Counts &amp; Grade Rates (Same as Vendor Grading)
                  </strong>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setBoxCountRows((prev) => [
                          ...prev,
                          {
                            fruitName: prev[0]?.fruitName || 'Kashmir Apples',
                            varietyGrade: 'Grade A',
                            quantity: '',
                            unit: 'BOX',
                            ratePerUnit: '',
                          },
                        ])
                      }
                      className="px-2.5 py-1 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} /> Add Grade Row
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBoxCountEditor(false)}
                      className="text-gray-500 hover:text-gray-800 p-1 cursor-pointer"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {boxCountRows.map((row, idx) => {
                    const lineTot = (Number(row.quantity) || 0) * (Number(row.ratePerUnit) || 0);
                    return (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-xl border border-emerald-200">
                        <div className="col-span-12 sm:col-span-3">
                          <label className="text-[10px] font-bold text-gray-500 block">Fruit Name</label>
                          <input
                            type="text"
                            value={row.fruitName}
                            onChange={(e) =>
                              setBoxCountRows((prev) => prev.map((r, i) => (i === idx ? { ...r, fruitName: e.target.value } : r)))
                            }
                            className="w-full h-8 px-2 border border-gray-300 rounded-lg text-xs font-bold text-gray-900"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-3">
                          <label className="text-[10px] font-bold text-gray-500 block">Grade / Layer</label>
                          <input
                            type="text"
                            value={row.varietyGrade}
                            onChange={(e) =>
                              setBoxCountRows((prev) => prev.map((r, i) => (i === idx ? { ...r, varietyGrade: e.target.value } : r)))
                            }
                            placeholder="4L / 5L / Roll"
                            className="w-full h-8 px-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-800"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-2">
                          <label className="text-[10px] font-bold text-gray-500 block">Boxes (Qty)</label>
                          <input
                            type="number"
                            min="0"
                            value={row.quantity}
                            onChange={(e) =>
                              setBoxCountRows((prev) => prev.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))
                            }
                            placeholder="0"
                            className="w-full h-8 px-2 border-2 border-emerald-400 rounded-lg text-xs font-black text-emerald-950 text-right"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-2">
                          <label className="text-[10px] font-bold text-gray-500 block">Rate (₹/Box)</label>
                          <input
                            type="number"
                            min="0"
                            value={row.ratePerUnit}
                            onChange={(e) =>
                              setBoxCountRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ratePerUnit: e.target.value } : r)))
                            }
                            placeholder="0"
                            className="w-full h-8 px-2 border border-gray-300 rounded-lg text-xs font-bold text-gray-900 text-right"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-2 flex items-end justify-between gap-1">
                          <div className="text-right flex-1">
                            <span className="text-[10px] font-bold text-gray-400 block">Total</span>
                            <strong className="text-xs font-mono font-black text-emerald-900">
                              ₹{lineTot.toLocaleString('en-IN')}
                            </strong>
                          </div>
                          {boxCountRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setBoxCountRows((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                  <div className="text-xs font-bold text-emerald-950">
                    Total Boxes:{' '}
                    <span className="font-mono font-black">
                      {boxCountRows.reduce((s, r) => s + (Number(r.quantity) || 0), 0).toLocaleString('en-IN')} BOX
                    </span>{' '}
                    · Gross Value:{' '}
                    <span className="font-mono font-black text-[#087A3E]">
                      ₹{boxCountRows.reduce((s, r) => s + ((Number(r.quantity) || 0) * (Number(r.ratePerUnit) || 0)), 0).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowBoxCountEditor(false)}
                      className="px-3 py-1.5 bg-white border border-gray-300 text-gray-700 rounded-lg text-xs font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveBoxCounts}
                      disabled={savingBoxCounts}
                      className="px-4 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Check size={13} /> {savingBoxCounts ? 'Saving...' : 'Save Box Counts & Update PO'}
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="table-scroll-wrap overflow-x-auto w-full">
              <table className="w-full text-left text-xs border-collapse min-w-[720px]">
                <thead className="bg-[#E7F5E9] text-[#064D2B] font-semibold">
                  <tr>
                    <th className="p-2.5 whitespace-nowrap">Fruit / Item</th>
                    <th className="p-2.5 whitespace-nowrap">Category &amp; Grade</th>
                    <th className="p-2.5 text-right whitespace-nowrap">Quantity</th>
                    {!isVendor && <th className="p-2.5 text-right whitespace-nowrap">Rate</th>}
                    {!isVendor && <th className="p-2.5 text-right whitespace-nowrap">Disc / Tax</th>}
                    <th className="p-2.5 text-right whitespace-nowrap pr-4 min-w-[130px]">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {isEditing ? (
                    editItems.map((item, idx) => (
                      <tr key={idx} className="hover:bg-emerald-50/40 transition">
                        <td className="p-2.5 font-semibold text-gray-800 whitespace-nowrap">{item.fruitName}</td>
                        <td className="p-2.5 text-gray-600 whitespace-nowrap">
                          {item.varietyGrade} ({item.category})
                        </td>
                        <td className="p-2.5 text-right whitespace-nowrap font-medium text-gray-700">
                          <div className="flex items-center justify-end gap-1">
                            <input
                              type="number"
                              min="0"
                              value={item.quantity === 0 ? '' : item.quantity}
                              onChange={(e) => handleItemQtyChange(idx, e.target.value)}
                              placeholder="0"
                              className="w-24 h-7 px-2 border-2 border-emerald-500 rounded-lg text-xs font-bold text-gray-900 bg-white text-right focus:outline-none focus:ring-2 focus:ring-emerald-400"
                            />
                            <span className="text-[11px] font-bold text-gray-600">{item.unit || 'BOX'}</span>
                          </div>
                        </td>
                        {!isVendor && (
                          <td className="p-2.5 text-right whitespace-nowrap text-gray-700 font-mono font-bold">
                            ₹{Number(item.ratePerUnit || 0).toLocaleString('en-IN')}
                          </td>
                        )}
                        {!isVendor && (
                          <td className="p-2.5 text-right text-gray-500 whitespace-nowrap">
                            -{item.discountPercent || 0}% / +{item.taxPercent || 0}%
                          </td>
                        )}
                        <td className="p-2.5 text-right font-bold text-emerald-900 whitespace-nowrap pr-4 font-mono">
                          ₹{(Number(item.lineTotal) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))
                  ) : order.items && order.items.length > 0 ? (
                    (order.items.some((i) => Number(i.quantity) > 0)
                      ? order.items.filter((i) => Number(i.quantity) > 0)
                      : order.items
                    ).map((item, idx) => {
                      const hasAllottedTruck = Boolean(order.dispatchVehicleNumber && order.dispatchVehicleNumber !== '-');
                      const isPlaceholder =
                        Number(item.quantity) === 0 &&
                        /awaiting vehicle|route allotment requested/i.test(String(item.varietyGrade || ''));
                      const displayVariety =
                        hasAllottedTruck && isPlaceholder
                          ? `Vehicle Allotted (${order.dispatchVehicleNumber}) · Pending Loading`
                          : item.varietyGrade;
                      return (
                        <tr key={idx} className="hover:bg-emerald-50/40 transition">
                          <td className="p-2.5 font-semibold text-gray-800 whitespace-nowrap">{item.fruitName}</td>
                          <td className="p-2.5 text-gray-600 whitespace-nowrap">
                            {displayVariety} ({item.category})
                          </td>
                          <td className="p-2.5 text-right whitespace-nowrap font-medium text-gray-700">
                            {Number(item.quantity) === 0 && hasAllottedTruck ? (
                              <div className="inline-flex flex-col sm:flex-row sm:items-center gap-1.5 justify-end">
                                <span className="text-amber-700 font-bold">Pending Loading</span>
                                {isVendor &&
                                  order.status !== 'CLOSED' &&
                                  order.status !== 'CANCELLED' &&
                                  order.dispatchStatus !== 'DELIVERED_AT_HUB' && (
                                    <button
                                      type="button"
                                      onClick={triggerVendorDispatch}
                                      className="px-2.5 py-1 rounded-lg bg-[#064D2B] hover:bg-[#087A3E] text-white text-[10.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-2xs active:scale-95 transition"
                                    >
                                      <Truck size={11} /> Enter Load &amp; Boxes
                                    </button>
                                  )}
                              </div>
                            ) : (
                              `${item.quantity.toLocaleString('en-IN')} ${item.unit}`
                            )}
                          </td>
                          {!isVendor && (
                            <td className="p-2.5 text-right whitespace-nowrap text-gray-700">₹{item.ratePerUnit.toLocaleString('en-IN')}</td>
                          )}
                          {!isVendor && (
                            <td className="p-2.5 text-right text-gray-500 whitespace-nowrap">
                              -{item.discountPercent}% / +{item.taxPercent}%
                            </td>
                          )}
                          <td className="p-2.5 text-right font-bold text-gray-900 whitespace-nowrap pr-4">
                            ₹{item.lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={isVendor ? 4 : 6} className="p-4 text-center text-gray-400">
                        Product details available in official record
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Financial Tracking Banner (Only for Procurement POs, strictly for Admin & Accountant, hidden from Vendors) */}
          {!isCD && financial && user?.role !== 'VENDOR' && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT') && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex flex-col md:flex-row items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-gray-800">Financial Profit / Loss Analysis:</span>
                  <StatusBadge status={financial.financialStatus || 'PENDING'} />
                </div>
                <p className="text-[11px] text-gray-600 mt-1">
                  {financial.realizedProfitLoss !== null && financial.realizedProfitLoss !== undefined ? (
                    <span>
                      Verified Result:{' '}
                      <strong
                        className={
                          financial.realizedProfitLoss >= 0 ? 'text-green-700' : 'text-red-700'
                        }
                      >
                        ₹
                        {Math.abs(financial.realizedProfitLoss).toLocaleString('en-IN', {
                          minimumFractionDigits: 2,
                        })}{' '}
                        ({financial.realizedProfitLoss >= 0 ? 'Net Profit' : 'Net Loss'})
                      </strong>
                    </span>
                  ) : (
                    <span>Awaiting verified associated costs &amp; linked recognized sales revenue.</span>
                  )}
                </p>
              </div>
              <button
                onClick={() => setShowFinancials(true)}
                className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 rounded-lg font-semibold inline-flex items-center gap-1.5 transition flex-shrink-0"
              >
                <TrendingUp size={14} /> Update P&amp;L Records
              </button>
            </div>
          )}

          {/* Vendor vs Admin Purchase Order Commission & Settlement Statement */}
          {!isCD && (() => {
            const isVendorPO =
              order.creatorRole === 'VENDOR' ||
              Boolean(order.vendorProfileId) ||
              Boolean((order as any).isVendor) ||
              Boolean(order.supplierName?.toLowerCase().includes('vendor')) ||
              (order.notes && order.notes.includes('Vendor Consignment'));

            const settle = (order as any).settlementDetails;
            const hasSettlement = isVendor
              ? Boolean(settle?.hasSettlementEntry || settle?.settlementCompleted)
              : Boolean(
                  settle?.hasSettlementEntry ||
                  settle?.settlementCompleted ||
                  (order.status === 'CLOSED' && Number(order.pendingAmount || 0) === 0)
                );

            // Do not show commission & settlement statement to vendors before Safal performs the settlement
            if (isVendor && !hasSettlement) {
              return null;
            }

            if (isVendor && !isVendorPO) {
              return null;
            }

            if (isVendorPO) {
              const realizedSaleTotal = Number(settle?.totalSaleValue ?? grandTotal);
              const safalComm = settle?.adminShareAmount !== undefined
                ? Number(settle.adminShareAmount)
                : (order.safalCommissionAmount !== undefined && order.safalCommissionAmount !== null
                    ? Number(order.safalCommissionAmount)
                    : Math.round(realizedSaleTotal * 0.05));
              const apmcComm = settle?.apmcShareAmount !== undefined
                ? Number(settle.apmcShareAmount)
                : (order.apmcCommissionAmount !== undefined && order.apmcCommissionAmount !== null
                    ? Number(order.apmcCommissionAmount)
                    : Math.round(realizedSaleTotal * 0.01));
              const transCost = Number(settle?.transportationCost || 0);
              const transRate = Number(settle?.transportRatePerBox || 0);
              const insCost = Number(settle?.insuranceCost || 0);
              const otherCost = Number(settle?.otherDeductions || 0);
              const totalComm = settle?.totalMandiDeductions !== undefined
                ? Number(settle.totalMandiDeductions)
                : (safalComm + apmcComm + transCost + insCost + otherCost);
              const netPayable = settle?.netVendorPayable !== undefined
                ? Number(settle.netVendorPayable)
                : Math.max(0, realizedSaleTotal - totalComm);
              const realizedBoxes = Number(settle?.totalBoxes || 0);
              const lotRows: any[] = Array.isArray(settle?.lotwiseSalesItems) ? settle.lotwiseSalesItems : [];

              return (
                <div className="rounded-2xl border-2 border-emerald-300 bg-gradient-to-b from-emerald-50/50 to-white overflow-hidden shadow-xs space-y-3 p-4">
                  <div className="flex items-center justify-between pb-2 border-b border-emerald-200 flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <Calculator size={16} className="text-[#087A3E]" />
                      <strong className="text-xs font-black uppercase tracking-wider text-emerald-950 font-['Manrope']">
                        Commercial Mandi Commission &amp; Settlement Statement (Vendor PO)
                      </strong>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                        Created By: Vendor ({order.vendorProfile?.vendorId || 'Registered Vendor'})
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        isSafalSettled && hasSafalSettlementImages
                          ? 'text-emerald-800 bg-emerald-100 border-emerald-300'
                          : isSafalSettled || isVendorSettledAwaitingSlips
                          ? 'text-teal-900 bg-teal-50 border-teal-300'
                          : (order as any).settlementDetails?.hasSettlementEntry
                          ? 'text-amber-800 bg-amber-100 border-amber-300'
                          : 'text-gray-700 bg-gray-100 border-gray-300'
                      }`}>
                        {isSafalSettled && hasSafalSettlementImages
                          ? 'Closed & Cleared ✓'
                          : isSafalSettled || isVendorSettledAwaitingSlips
                          ? 'Settled · Upload Safal Slips to Close'
                          : (order as any).settlementDetails?.hasSettlementEntry
                          ? 'OPEN - Due Pending'
                          : 'Awaiting Safal Settlement'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    {/* 1. Realized Total Sale Value / PO Base */}
                    <div className="flex items-center justify-between py-1 border-b border-gray-100">
                      <div>
                        <span className="text-gray-700 font-bold block">
                          {settle?.totalSaleValue && Number(settle.totalSaleValue) !== grandTotal
                            ? `1. Lotwise Total Sale Value (${realizedBoxes.toLocaleString('en-IN')} Boxes)`
                            : '1. PO Base Amount (Gross Consignment Value)'}
                        </span>
                        <span className="text-[10px] text-gray-500">
                          {settle?.totalSaleValue && Number(settle.totalSaleValue) !== grandTotal
                            ? `Original Estimated PO Value: ₹${grandTotal.toLocaleString('en-IN')}`
                            : 'Eligible procurement base value before deductions'}
                        </span>
                      </div>
                      <strong className="font-mono text-gray-900 text-sm font-black">
                        ₹{realizedSaleTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>

                    {/* 2. Less 5% SAFAL Platform Commission */}
                    <div className="flex items-center justify-between py-1 text-amber-900">
                      <div className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                        <span>Less SAFAL Commission (5%)</span>
                      </div>
                      <strong className="font-mono font-bold text-amber-800">
                        -₹{safalComm.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>

                    {/* 3. Less 1% APMC Mandi Market Cess */}
                    <div className="flex items-center justify-between py-1 text-blue-900 border-b border-gray-100">
                      <div className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                        <span>Less APMC Market Cess Fee (1%)</span>
                      </div>
                      <strong className="font-mono font-bold text-blue-800">
                        -₹{apmcComm.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>

                    {transCost > 0 && (
                      <div className="flex items-center justify-between py-1 text-gray-800">
                        <div className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-gray-600" />
                          <span>
                            Less Transportation
                            {realizedBoxes > 0 && transRate > 0 ? ` (${realizedBoxes.toLocaleString('en-IN')} Boxes × ₹${transRate})` : ''}
                          </span>
                        </div>
                        <strong className="font-mono font-bold text-gray-900">
                          -₹{transCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </strong>
                      </div>
                    )}

                    {insCost > 0 && (
                      <div className="flex items-center justify-between py-1 text-gray-800">
                        <div className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-purple-600" />
                          <span>Less Transit Insurance</span>
                        </div>
                        <strong className="font-mono font-bold text-gray-900">
                          -₹{insCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </strong>
                      </div>
                    )}

                    {otherCost > 0 && (
                      <div className="flex items-center justify-between py-1 text-gray-800">
                        <div className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-600" />
                          <span>Less Other Mandi Charges</span>
                        </div>
                        <strong className="font-mono font-bold text-gray-900">
                          -₹{otherCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </strong>
                      </div>
                    )}

                    {/* Total Deductions */}
                    <div className="flex items-center justify-between py-1.5 bg-rose-50/70 px-2.5 rounded-lg text-rose-950 font-bold border border-rose-200">
                      <span>Total Deductions &amp; Charges</span>
                      <span className="font-mono font-black text-rose-800">
                        -₹{totalComm.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>

                    {/* Net Vendor Payable */}
                    <div className="flex items-center justify-between py-1.5 bg-emerald-50 px-2.5 rounded-lg text-emerald-950 font-black border border-emerald-300">
                      <div>
                        <span className="block">Net Payable to Vendor</span>
                        <span className="text-[10px] text-emerald-700 font-medium">
                          Total Sale Value minus Total Deductions
                        </span>
                      </div>
                      <span className="font-mono text-base font-black text-[#064D2B]">
                        ₹{netPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>

                    {lotRows.length > 0 && (
                      <div className="mt-2 rounded-xl border border-emerald-200 bg-white overflow-hidden">
                        <div className="bg-emerald-900 text-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider flex items-center justify-between">
                          <span>Lotwise Sales Breakdown ({lotRows.length} Lots)</span>
                          <span>{realizedBoxes.toLocaleString('en-IN')} Boxes • ₹{realizedSaleTotal.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="max-h-40 overflow-y-auto">
                          <table className="w-full text-[11px]">
                            <thead className="bg-emerald-50 text-emerald-900 font-bold">
                              <tr>
                                <th className="py-1 px-2 text-left">Item / Grade</th>
                                <th className="py-1 px-2 text-right">Boxes</th>
                                <th className="py-1 px-2 text-right">Rate</th>
                                <th className="py-1 px-2 text-right">Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {lotRows.map((lot: any, lidx: number) => (
                                <tr key={lidx}>
                                  <td className="py-1 px-2 font-semibold text-gray-800">{lot.itemGrade}</td>
                                  <td className="py-1 px-2 text-right font-mono">{Number(lot.boxes || 0).toLocaleString('en-IN')}</td>
                                  <td className="py-1 px-2 text-right font-mono">₹{Number(lot.ratePerBox || 0).toLocaleString('en-IN')}</td>
                                  <td className="py-1 px-2 text-right font-mono font-bold">₹{Number(lot.amount || 0).toLocaleString('en-IN')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Advance Disbursed */}
                    <div className="flex items-center justify-between py-1 text-gray-700">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>Advance Disbursed ({order.orderPersonPlace || 'Warangal Hub'})</span>
                        {(effectiveProofUrl || orderProofs.length > 0) && (
                          <button
                            type="button"
                            onClick={() => setShowProofViewer(true)}
                            className="px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye size={10} /> View Advance Slip{orderProofs.length > 1 ? `s (${orderProofs.length})` : ''} ↗
                          </button>
                        )}
                      </div>
                      <strong className="font-mono text-emerald-800 font-bold">
                        ₹{Number(
                          settle?.advanceAlreadyPaid ??
                            settle?.advanceAmount ??
                            order.advanceAmount ??
                            0
                        ).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>

                    {/* Final Balance Status */}
                    {(() => {
                      const remainingDue = isSafalSettled ? 0 : Number(settle?.finalBalanceDue ?? pendingDue);
                      const isSettled = remainingDue === 0 && (isSafalSettled || isVendorSettledAwaitingSlips);
                      const isFullyCleared = isSettled && hasSafalSettlementImages;

                      return (
                        <div className={`flex items-center justify-between py-2 px-3 rounded-xl border flex-wrap gap-2 ${
                          isFullyCleared ? 'bg-emerald-50 border-emerald-300' : isSettled ? 'bg-teal-50 border-teal-300' : hasSettlement ? 'bg-amber-50 border-amber-300' : 'bg-gray-50 border-gray-200'
                        }`}>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <strong className={isFullyCleared ? 'text-emerald-950 font-black' : isSettled ? 'text-teal-950 font-black' : hasSettlement ? 'text-amber-950 font-black' : 'text-gray-800 font-bold'}>
                              {isFullyCleared
                                ? 'Final Balance Settled & Closed'
                                : isSettled
                                ? 'Settled (Open — Upload Safal Settlement Images to Close)'
                                : hasSettlement
                                ? 'Final Balance Due Pending'
                                : 'Pending Safal Settlement & PO Closure'}
                            </strong>
                            {(settle?.finalSettlementProofUrl || (isFullyCleared && (effectiveProofUrl || orderProofs.length > 0))) && (
                              <button
                                type="button"
                                onClick={() => setShowProofViewer(true)}
                                className="px-2 py-0.5 bg-blue-100 hover:bg-blue-200 text-blue-900 rounded font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye size={10} /> View Lotwise Statement / Slip ↗
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <strong className={`font-mono font-black text-sm ${isFullyCleared ? 'text-emerald-800' : hasSettlement ? 'text-[#C2410C]' : 'text-amber-900'}`}>
                              {isFullyCleared
                                ? `${Number(settle?.finalBalancePaid || 0) > 0 ? `₹${Number(settle.finalBalancePaid).toLocaleString('en-IN', { minimumFractionDigits: 2 })} Settled • ` : '₹0.00 ('}CLEARED ✓${Number(settle?.finalBalancePaid || 0) > 0 ? '' : ')'}`
                                : hasSettlement
                                ? `₹${remainingDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })} (OPEN - Due Pending)`
                                : `Pending Safal Entry`}
                            </strong>
                            {(isAdmin || isAccountant) && !isRejected && (
                              <button
                                type="button"
                                onClick={handleOpenSafalSettleModal}
                                className={`px-3 py-1.5 rounded-lg font-black text-[11px] inline-flex items-center gap-1 shadow-xs cursor-pointer ${
                                  isFullyCleared
                                    ? 'bg-white hover:bg-emerald-100 text-[#064D2B] border border-emerald-300'
                                    : 'bg-[#064D2B] hover:bg-[#087A3E] text-white'
                                }`}
                              >
                                <ShieldCheck size={12} className={isFullyCleared ? 'text-[#064D2B]' : 'text-emerald-300'} />
                                {isFullyCleared ? 'Edit Safal Statement' : 'Safal Settlement & Close PO'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            }

            // ADMIN-CREATED PO BREAKDOWN (SAFAL Commission: ₹0, APMC Commission: ₹0)
            return (
              <div className="rounded-2xl border-2 border-gray-300 bg-gradient-to-b from-gray-50/70 to-white overflow-hidden shadow-xs space-y-3 p-4">
                <div className="flex items-center justify-between pb-2 border-b border-gray-200 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-[#064D2B]" />
                    <strong className="text-xs font-black uppercase tracking-wider text-gray-900 font-['Manrope']">
                      Direct Procurement Statement (Admin-Created PO)
                    </strong>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                      Created By: Full Administrator / Accounts ({order.createdByName || 'Admin'})
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-800 border border-gray-300">
                      0% Commission Applied
                    </span>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  {/* 1. PO Base Amount */}
                  <div className="flex items-center justify-between py-1 border-b border-gray-100">
                    <div>
                      <span className="text-gray-700 font-bold block">1. PO Base Amount</span>
                      <span className="text-[10px] text-gray-500">Gross direct company procurement order commitment</span>
                    </div>
                    <strong className="font-mono text-gray-900 text-sm font-black">
                      ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </strong>
                  </div>

                  {/* 2. SAFAL Commission (0%) */}
                  <div className="flex items-center justify-between py-1 text-gray-700">
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                      <span>SAFAL Commission (0% Exempt)</span>
                    </div>
                    <strong className="font-mono text-emerald-800 font-bold">
                      ₹0.00
                    </strong>
                  </div>

                  {/* 3. APMC Commission (0%) */}
                  <div className="flex items-center justify-between py-1 text-gray-700 border-b border-gray-100">
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                      <span>APMC Commission (0% Exempt)</span>
                    </div>
                    <strong className="font-mono text-emerald-800 font-bold">
                      ₹0.00
                    </strong>
                  </div>

                  {/* Net Amount */}
                  <div className="flex items-center justify-between py-1.5 bg-emerald-50 px-2.5 rounded-lg text-emerald-950 font-black border border-emerald-300">
                    <div>
                      <span className="block">Net Payable Amount (Full Base Amount)</span>
                      <span className="text-[10px] text-emerald-700 font-medium">No mandi commission deductions applied</span>
                    </div>
                    <span className="font-mono text-base font-black text-[#064D2B]">
                      ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                  </div>

                  {/* Advance Disbursed / Paid */}
                  <div className="flex items-center justify-between py-1 text-gray-700">
                    <span className="font-medium">Advance Amount Paid Upfront</span>
                    <strong className="font-mono text-emerald-800 font-bold">
                      ₹{Number(order.advanceAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </strong>
                  </div>

                  {/* Remaining Due Balance */}
                  <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-gray-50 border border-gray-200">
                    <span className="font-bold text-gray-800">Remaining Balance Due</span>
                    <strong className="font-mono text-gray-900 font-bold">
                      ₹{Math.max(0, grandTotal - Number(order.advanceAmount || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </strong>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Closed PO Financial Breakdown & Audit Record (Admin/Accountant only, NEVER visible to Vendors, and NEVER shown for vendor POs awaiting settlement) */}
          {order.status === 'CLOSED' && !isVendor && !isVendorWriteOffOnly && (
            <div className="rounded-2xl border-2 border-slate-300 bg-gradient-to-br from-slate-50 to-white p-4 space-y-3 shadow-xs">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 bg-slate-800 text-white rounded-lg">
                    <Lock size={15} />
                  </span>
                  <div>
                    <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      Closed PO Settlement &amp; Loss Adjustment Record
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Order finalized · Closed on {order.closedAt ? new Date(order.closedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Settlement Completion'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wide ${
                    order.closureType === 'WRITE_OFF_BALANCE' || Number(order.closureLossAmount || 0) > 0
                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  }`}>
                    {order.closureType === 'WRITE_OFF_BALANCE' || Number(order.closureLossAmount || 0) > 0
                      ? 'Closed with Write-Off'
                      : 'Closed Fully Settled'}
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditClosedLossAmount(String(order.closureLossAmount != null ? order.closureLossAmount : (order.dueBeforeClosure || 0)));
                        setEditClosedCategory(order.closureAdjustmentCategory || 'PO_CLOSURE_WRITE_OFF');
                        setEditClosedRemarks(order.closureRemarks || '');
                        setEditClosedCorrectionReason('');
                        setEditClosedError('');
                        setShowEditClosedModal(true);
                      }}
                      className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-xs font-bold inline-flex items-center gap-1 shadow-2xs transition cursor-pointer"
                      title="Admin-only: Edit financial adjustments on closed PO"
                    >
                      <Edit3 size={12} /> Edit Closed PO
                    </button>
                  )}
                </div>
              </div>

              {/* Grid of Key Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 font-semibold block uppercase">Original PO Amount</span>
                  <span className="font-mono text-xs font-black text-slate-900 mt-0.5 block">
                    ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 font-semibold block uppercase">Total Cleared</span>
                  <span className="font-mono text-xs font-black text-emerald-700 mt-0.5 block">
                    ₹{Number(order.advanceAmount || (grandTotal - (Number(order.dueBeforeClosure || order.closureLossAmount || 0)))).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 font-semibold block uppercase">Due Before Closure</span>
                  <span className="font-mono text-xs font-black text-slate-700 mt-0.5 block">
                    ₹{Number(order.dueBeforeClosure != null ? order.dueBeforeClosure : (order.closureLossAmount || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200">
                  <span className="text-[10px] text-amber-700 font-semibold block uppercase">Closure Loss Adjustment</span>
                  <span className="font-mono text-xs font-black text-amber-900 mt-0.5 block">
                    ₹{Number(order.closureLossAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="p-2.5 bg-emerald-50 rounded-xl border border-emerald-300 col-span-2 sm:col-span-1">
                  <span className="text-[10px] text-emerald-800 font-semibold block uppercase">Final Outstanding Due</span>
                  <span className="font-mono text-xs font-black text-emerald-900 mt-0.5 block">
                    ₹0.00
                  </span>
                </div>
              </div>

              {/* Settlement and Closure Audit Details */}
              <div className="bg-white p-3 rounded-xl border border-slate-200 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600">
                  <span><strong>Closed By:</strong> {order.closedByName || 'Authorized Admin'}</span>
                  <span><strong>Adjustment Category:</strong> {order.closureAdjustmentCategory || 'PO_CLOSURE_WRITE_OFF'}</span>
                </div>
                {order.closureRemarks && (
                  <div className="text-[11px] text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-100">
                    <span className="font-bold text-slate-800">Closure Remarks:</span> {order.closureRemarks}
                  </div>
                )}
                <div className="text-[10px] text-slate-500 italic">
                  ✓ Transferred to Realized Loss category. Removed from outstanding vendor payables. Historical records preserved.
                </div>

                {/* Audit Trail of Corrections */}
                {order.closureAdjustment?.correctionHistory && Array.isArray(order.closureAdjustment.correctionHistory) && order.closureAdjustment.correctionHistory.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-slate-100">
                    <span className="text-[10px] font-bold text-slate-800 uppercase tracking-wide block mb-1">
                      Audit Trail / Correction History ({order.closureAdjustment.correctionHistory.length})
                    </span>
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {order.closureAdjustment.correctionHistory.map((item: any, idx: number) => (
                        <div key={idx} className="p-1.5 bg-slate-50 rounded border border-slate-100 text-[10px] text-slate-700">
                          <div className="flex justify-between font-semibold">
                            <span>Edited by: {item.editedByName || 'Admin'}</span>
                            <span className="text-slate-400">{new Date(item.timestamp).toLocaleString('en-IN')}</span>
                          </div>
                          <div>
                            Adjustment: ₹{item.before?.adjustmentAmount} → ₹{item.after?.adjustmentAmount}
                          </div>
                          <div className="text-slate-600 italic">
                            Reason: "{item.correctionReason}"
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Reject Reason input box */}
          {showRejectInput && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl space-y-2">
              <label className="block text-red-900 font-bold">Specify Reason for Rejection *</label>
              <textarea
                rows={2}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Rate exceeds seasonal procurement ceiling; fruit variety grade not specified."
                className="w-full p-2 border border-red-300 rounded text-xs focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowRejectInput(false)}
                  className="px-2 py-1 bg-white border border-gray-300 text-gray-700 rounded text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleReject}
                  className="px-3 py-1 bg-red-600 text-white rounded font-bold text-xs hover:bg-red-700"
                >
                  Confirm Rejection
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions - Responsive Wrap for Mobile & Desktop */}
        <div className="pt-3 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 flex-shrink-0">
          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={isDownloading}
            className="secondary-button !border-emerald-700 !text-emerald-800 hover:!bg-emerald-50 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50 w-full sm:w-auto"
          >
            <Download size={14} className={isDownloading ? 'animate-bounce' : ''} />
            {isDownloading ? 'Downloading...' : 'Download PDF'}
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto">
            {isAdmin && order.status === 'PENDING_APPROVAL' && !isRejected && (
              <>
                <button
                  type="button"
                  onClick={() => setShowRejectInput(true)}
                  disabled={isProcessing}
                  className="px-3 py-2 bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 rounded-xl font-bold text-xs transition flex-1 sm:flex-none text-center cursor-pointer"
                >
                  Reject {isCD ? 'CD' : 'PO'}
                </button>
                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={isProcessing}
                  className="primary-button inline-flex items-center justify-center gap-1.5 flex-1 sm:flex-none cursor-pointer"
                >
                  <Check size={15} /> Approve {isCD ? 'CD' : 'PO'}
                </button>
              </>
            )}

            {onOpenDuePayment &&
              !isVendor &&
              !isRejected &&
              order.status !== 'CANCELLED' &&
              order.status !== 'CLOSED' &&
              Math.max(0, order.grandTotal - (order.advanceAmount || 0)) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDuePayment(order);
                  }}
                  className="secondary-button !border-rose-400 !text-rose-800 hover:!bg-rose-50 inline-flex items-center justify-center gap-1.5 transition flex-1 sm:flex-none cursor-pointer"
                >
                  <CreditCard size={14} /> Submit Due Payment
                </button>
              )}

            {!isCD && !isRejected && (isAdmin || isAccountant) && (isVendorPO ? (!isSafalSettled || !hasSafalSettlementImages) : order.status !== 'CLOSED') && (
              <button
                type="button"
                onClick={handleOpenSafalSettleModal}
                disabled={isProcessing}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl font-black text-xs bg-[#064D2B] hover:bg-[#087A3E] text-white cursor-pointer transition flex-1 sm:flex-none shadow-sm"
                title="Enter manual Safal Settlement details and close this Purchase Order"
              >
                <ShieldCheck size={14} className="text-emerald-300" /> Safal Settlement &amp; Close PO
              </button>
            )}

            {order.status === 'OPEN' && isAdmin && (
              <button
                type="button"
                onClick={handleOpenClosureModal}
                disabled={isProcessing}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-bold text-xs primary-button !bg-gray-800 hover:!bg-black cursor-pointer transition flex-1 sm:flex-none shadow-sm"
                title="Settle and close this Purchase Order"
              >
                <CheckCircle size={14} /> Close PO / Settle
              </button>
            )}

            {order.status === 'CLOSED' && isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setEditClosedLossAmount(String(order.closureLossAmount != null ? order.closureLossAmount : (order.dueBeforeClosure || 0)));
                  setEditClosedCategory(order.closureAdjustmentCategory || 'PO_CLOSURE_WRITE_OFF');
                  setEditClosedRemarks(order.closureRemarks || '');
                  setEditClosedCorrectionReason('');
                  setEditClosedError('');
                  setShowEditClosedModal(true);
                }}
                disabled={isProcessing}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-bold text-xs bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition flex-1 sm:flex-none cursor-pointer"
                title="Admin-only: Edit financial adjustments on closed PO"
              >
                <Edit3 size={14} /> Edit Closed PO
              </button>
            )}

            {order.status === 'OPEN' && !isAdmin && (
              <span className="text-[11px] text-gray-600 font-medium px-2.5 py-1.5 bg-gray-50 rounded-lg border border-gray-200 inline-flex items-center gap-1">
                🔒 Safal approval required to close
              </span>
            )}

            {canDelete && (
              <button
                type="button"
                onClick={handleDeletePO}
                disabled={isProcessing}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 rounded-xl font-bold text-xs transition disabled:opacity-50 cursor-pointer flex-1 sm:flex-none"
                title="Permanently delete this record"
              >
                <Trash2 size={14} /> Delete
              </button>
            )}

            <button type="button" className="secondary-button flex-1 sm:flex-none" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>

      {showFinancials && (
        <POFinancialsModal
          order={order}
          onClose={() => setShowFinancials(false)}
          onSuccess={(msg) => {
            onNotify(msg);
            onRefresh();
          }}
        />
      )}

      {/* PO Settlement & Closure Modal */}
      {showClosureModal && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-200 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-slate-900 text-white rounded-xl">
                  <CheckCircle size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-sm">Purchase Order Settlement &amp; Closure</h3>
                  <p className="text-xs text-gray-500">{order.poNumber} · {supplierDisplayName}</p>
                </div>
              </div>
              <button
                onClick={() => setShowClosureModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Financial Status Summary */}
            <div className="grid grid-cols-3 gap-2 p-3 bg-gray-50 rounded-xl border border-gray-200 text-center text-xs">
              <div>
                <span className="text-[10px] text-gray-500 font-medium block">Total PO Value</span>
                <span className="font-mono font-bold text-gray-900">₹{grandTotal.toLocaleString('en-IN')}</span>
              </div>
              <div>
                <span className="text-[10px] text-gray-500 font-medium block">Total Cleared</span>
                <span className="font-mono font-bold text-emerald-700">₹{Number(order.advanceAmount || 0).toLocaleString('en-IN')}</span>
              </div>
              <div>
                <span className="text-[10px] text-gray-500 font-medium block">Remaining Due</span>
                <span className={`font-mono font-bold ${pendingDue > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  ₹{pendingDue.toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            {/* Closure Action Selection */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-gray-800 block">Select Closure Method *</label>
              
              {/* Option 1: Write-Off Balance */}
              <label className={`block p-3 rounded-xl border-2 cursor-pointer transition ${
                closureAction === 'CLOSE_WRITE_OFF'
                  ? 'border-amber-500 bg-amber-50/50'
                  : 'border-gray-200 hover:border-gray-300'
              }`}>
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="closureAction"
                    value="CLOSE_WRITE_OFF"
                    checked={closureAction === 'CLOSE_WRITE_OFF'}
                    onChange={() => setClosureAction('CLOSE_WRITE_OFF')}
                    className="mt-1 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <span className="text-xs font-bold text-gray-900 block">
                      Close &amp; Write Off Balance (Company Loss)
                    </span>
                    <span className="text-[11px] text-gray-600 leading-tight block mt-0.5">
                      Transfers the remaining unpaid balance of <strong className="text-amber-900">₹{pendingDue.toLocaleString('en-IN')}</strong> to Company Realized Loss. Sets final payable to ₹0.
                    </span>
                  </div>
                </div>
              </label>

              {/* Option 2: Fully Settled */}
              <label className={`block p-3 rounded-xl border-2 transition ${
                pendingDue > 0
                  ? 'opacity-50 cursor-not-allowed border-gray-200 bg-gray-50'
                  : closureAction === 'CLOSE_FULLY_SETTLED'
                  ? 'border-emerald-500 bg-emerald-50/50 cursor-pointer'
                  : 'border-gray-200 hover:border-gray-300 cursor-pointer'
              }`}>
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="closureAction"
                    value="CLOSE_FULLY_SETTLED"
                    disabled={pendingDue > 0}
                    checked={closureAction === 'CLOSE_FULLY_SETTLED'}
                    onChange={() => setClosureAction('CLOSE_FULLY_SETTLED')}
                    className="mt-1 text-emerald-600 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="text-xs font-bold text-gray-900 block">
                      Close as Fully Settled (Zero Due)
                    </span>
                    <span className="text-[11px] text-gray-600 leading-tight block mt-0.5">
                      {pendingDue > 0
                        ? `Disabled: ₹${pendingDue.toLocaleString('en-IN')} unpaid balance remaining. Settle full due or select Write-Off.`
                        : 'PO is fully paid with ₹0 remaining due. Mark as officially completed.'}
                    </span>
                  </div>
                </div>
              </label>
            </div>

            {/* Additional Fields for Write-Off */}
            {closureAction === 'CLOSE_WRITE_OFF' && (
              <div className="space-y-3 p-3 bg-amber-50/70 rounded-xl border border-amber-200">
                <div>
                  <label className="text-[11px] font-bold text-amber-900 block mb-1">
                    Loss / Adjustment Accounting Category *
                  </label>
                  <select
                    value={closureAdjustmentCategory}
                    onChange={(e) => setClosureAdjustmentCategory(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs bg-white border border-amber-300 rounded-lg text-gray-900 focus:ring-1 focus:ring-amber-500 focus:outline-none"
                  >
                    <option value="PO_CLOSURE_WRITE_OFF">PO Closure Balance Write-Off</option>
                    <option value="SETTLEMENT_DISCOUNT">Settlement Discount / Deduction</option>
                    <option value="UNCOLLECTIBLE_BALANCE">Uncollectible Balance</option>
                    <option value="QUALITY_DEDUCTION">Quality Rejection / Deduction</option>
                    <option value="SUPPLIER_DISPUTE">Supplier Dispute Settlement</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-amber-900 block mb-1">
                    Closure Remarks / Justification
                  </label>
                  <input
                    type="text"
                    value={closureRemarks}
                    onChange={(e) => setClosureRemarks(e.target.value)}
                    placeholder="e.g. Final settlement agreed; remaining due written off as agreed."
                    className="w-full h-8 px-2.5 text-xs bg-white border border-amber-300 rounded-lg text-gray-900 focus:ring-1 focus:ring-amber-500 focus:outline-none"
                  />
                </div>

                <label className="flex items-start gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={closureConfirmChecked}
                    onChange={(e) => setClosureConfirmChecked(e.target.checked)}
                    className="mt-0.5 text-amber-600 focus:ring-amber-500 rounded"
                  />
                  <span className="text-[11px] text-amber-950 font-medium">
                    I confirm write-off of remaining unpaid balance ₹{pendingDue.toLocaleString('en-IN')} to company realized loss. PO outstanding payable will become ₹0.
                  </span>
                </label>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowClosureModal(false)}
                className="px-3 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClose}
                disabled={isProcessing || (closureAction === 'CLOSE_WRITE_OFF' && !closureConfirmChecked) || (closureAction === 'CLOSE_FULLY_SETTLED' && pendingDue > 0)}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-black rounded-xl disabled:opacity-50 transition shadow-sm cursor-pointer"
              >
                {isProcessing ? 'Processing...' : 'Confirm Closure'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Edit Closed PO Modal */}
      {showEditClosedModal && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-200 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-amber-600 text-white rounded-xl">
                  <Edit3 size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-sm">Edit Closed PO &amp; Adjustment (Admin Only)</h3>
                  <p className="text-xs text-gray-500">{order.poNumber} · Audit Controlled</p>
                </div>
              </div>
              <button
                onClick={() => setShowEditClosedModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {editClosedError && (
              <div className="p-2.5 bg-red-50 text-red-700 text-xs rounded-xl border border-red-200 font-medium">
                {editClosedError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-gray-800 block mb-1">Closure Loss Adjustment (₹) *</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editClosedLossAmount}
                  onChange={(e) => setEditClosedLossAmount(e.target.value)}
                  className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs font-mono font-bold focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
                <span className="text-[10px] text-gray-500 mt-0.5 block">
                  Original PO: ₹{grandTotal.toLocaleString('en-IN')} | Total Cleared: ₹{Number(order.advanceAmount || 0).toLocaleString('en-IN')}
                </span>
              </div>

              <div>
                <label className="font-bold text-gray-800 block mb-1">Adjustment Category *</label>
                <select
                  value={editClosedCategory}
                  onChange={(e) => setEditClosedCategory(e.target.value)}
                  className="w-full h-9 px-2.5 bg-white border border-gray-300 rounded-xl text-xs font-semibold focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                >
                  <option value="PO_CLOSURE_WRITE_OFF">PO Closure Balance Write-Off</option>
                  <option value="SETTLEMENT_DISCOUNT">Settlement Discount / Deduction</option>
                  <option value="UNCOLLECTIBLE_BALANCE">Uncollectible Balance</option>
                  <option value="QUALITY_DEDUCTION">Quality Rejection / Deduction</option>
                  <option value="SUPPLIER_DISPUTE">Supplier Dispute Settlement</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-gray-800 block mb-1">Closure Remarks</label>
                <input
                  type="text"
                  value={editClosedRemarks}
                  onChange={(e) => setEditClosedRemarks(e.target.value)}
                  className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-rose-800 block mb-1">
                  Mandatory Correction Reason (Audit Trail) *
                </label>
                <textarea
                  rows={2}
                  value={editClosedCorrectionReason}
                  onChange={(e) => setEditClosedCorrectionReason(e.target.value)}
                  placeholder="Explain why this closed PO adjustment is being modified (minimum 3 characters)..."
                  className="w-full p-2.5 border-2 border-rose-300 bg-rose-50/30 rounded-xl text-xs text-gray-900 focus:ring-1 focus:ring-rose-500 focus:outline-none"
                />
                <span className="text-[10px] text-rose-600 block mt-0.5">
                  Every change is permanently logged with timestamp and Admin user ID.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowEditClosedModal(false)}
                className="px-3 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveClosedPOEdit}
                disabled={isProcessing}
                className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl disabled:opacity-50 transition shadow-sm cursor-pointer"
              >
                {isProcessing ? 'Saving...' : 'Save Audit Correction'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Document Preview Modal */}
      {activeDocPreview && (
        <div
          className="modal-backdrop fixed inset-0 flex items-center justify-center p-3 sm:p-4 !z-[9999]"
          style={{ zIndex: 9999 }}
          onClick={() => setActiveDocPreview(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-3xl w-full border border-gray-200 shadow-2xl p-4 sm:p-6 my-auto max-h-[92vh] flex flex-col relative"
            style={{ zIndex: 10000 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 flex-shrink-0">
              <h3 className="text-base font-black font-['Manrope'] text-gray-900 flex items-center gap-2">
                <Eye size={18} className="text-[#087A3E]" />
                {activeDocPreview.title}
              </h3>
              <button
                type="button"
                onClick={() => setActiveDocPreview(null)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-red-50 hover:text-red-600 text-gray-600 flex items-center justify-center transition cursor-pointer"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="py-4 flex-1 flex items-center justify-center overflow-auto bg-gray-50 rounded-2xl my-3">
              {activeDocPreview.url.toLowerCase().includes('.pdf') ? (
                <iframe
                  src={resolvePhotoUrl(activeDocPreview.url)}
                  title={activeDocPreview.title}
                  className="w-full h-96 rounded-xl border-0"
                />
              ) : (
                <img
                  src={resolvePhotoUrl(activeDocPreview.url)}
                  alt={activeDocPreview.title}
                  className="max-h-[65vh] object-contain rounded-xl shadow-xs"
                />
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs">
              <span className="text-gray-500 font-medium">Verified Mandi Commercial Payment Documentation</span>
              <div className="flex items-center gap-2">
                <a
                  href={resolvePhotoUrl(activeDocPreview.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold inline-flex items-center gap-1"
                >
                  <Eye size={13} /> Open Original ↗
                </a>
                <button
                  type="button"
                  onClick={() => setActiveDocPreview(null)}
                  className="px-4 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl font-bold cursor-pointer"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Hub Weighbridge & QC Modal */}
      {showQCModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-70 animate-fade-in overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-gray-200 shadow-2xl p-5 my-auto max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 flex-shrink-0">
              <div>
                <span className="text-[10px] uppercase font-bold text-emerald-700 tracking-wider block">
                  Safal Regional Hub Inspection Desk
                </span>
                <h3 className="text-base font-black text-gray-900 mt-0.5 font-['Manrope']">
                  Record Weighbridge &amp; QC Acceptance
                </h3>
                <p className="text-[11px] text-gray-500">
                  Consignment: <strong>{order.poNumber}</strong> ({order.supplierName})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQCModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitQC} className="overflow-y-auto flex-1 pr-1 py-3 space-y-3.5 text-xs">
              {/* Weighbridge Gross & Tare */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-700 font-bold mb-1">Gross Truck Weight (KG) *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={qcGrossKg}
                    onChange={(e) => setQcGrossKg(e.target.value)}
                    placeholder="e.g. 18500"
                    className="w-full h-10 px-3 border border-gray-300 rounded-xl text-xs font-mono font-bold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1">Tare (Empty Truck) (KG) *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={qcTareKg}
                    onChange={(e) => setQcTareKg(e.target.value)}
                    placeholder="e.g. 6200"
                    className="w-full h-10 px-3 border border-gray-300 rounded-xl text-xs font-mono font-bold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Computed Net Weight */}
              {Number(qcGrossKg) > Number(qcTareKg) && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center justify-between text-xs">
                  <span className="font-bold text-emerald-900">Computed Net Fruit Weight:</span>
                  <strong className="text-sm font-black text-emerald-800">
                    {(Number(qcGrossKg) - Number(qcTareKg)).toLocaleString('en-IN')} KG
                  </strong>
                </div>
              )}

              {/* QC Status & Grading */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-gray-700 font-bold mb-1">QC Status *</label>
                  <select
                    value={qcStatus}
                    onChange={(e) => setQcStatus(e.target.value)}
                    className="w-full h-9 px-2 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 bg-white"
                  >
                    <option value="PASSED">PASSED ✓</option>
                    <option value="GRADE_DOWNGRADED">DOWNGRADED</option>
                    <option value="REJECTED_TRANSIT">REJECTED ✕</option>
                  </select>
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1">Grade A (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={qcGradeA}
                    onChange={(e) => setQcGradeA(e.target.value)}
                    className="w-full h-9 px-2 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 bg-white text-right"
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1">Grade B (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={qcGradeB}
                    onChange={(e) => setQcGradeB(e.target.value)}
                    className="w-full h-9 px-2 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 bg-white text-right"
                  />
                </div>
              </div>

              {/* Spoilage / Wastage Deduction */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-700 font-bold mb-1">Spoilage / Wastage (KG)</label>
                  <input
                    type="number"
                    min="0"
                    value={qcWastage}
                    onChange={(e) => setQcWastage(e.target.value)}
                    placeholder="0"
                    className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs font-medium text-gray-900 bg-white text-right"
                  />
                </div>
                <div>
                  <label className="block text-gray-700 font-bold mb-1">QC Inspector Name</label>
                  <input
                    type="text"
                    value={qcInspector}
                    onChange={(e) => setQcInspector(e.target.value)}
                    className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs font-medium text-gray-900 bg-white"
                  />
                </div>
              </div>

              {/* Weighbridge Slip Upload */}
              <div>
                <label className="block text-gray-700 font-bold mb-1">
                  Upload Weighbridge Digital Slip (Scale Photo)
                </label>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={async (e) => {
                    const raw = e.target.files?.[0] || null;
                    const compressed = raw ? await compressImageFile(raw) : null;
                    setQcSlipFile(compressed);
                  }}
                  className="w-full text-xs text-gray-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#064D2B] file:text-white hover:file:bg-[#087A3E] file:cursor-pointer"
                />
              </div>

              {/* Remarks */}
              <div>
                <label className="block text-gray-700 font-bold mb-1">QC Remarks / Inspection Notes</label>
                <input
                  type="text"
                  value={qcRemarks}
                  onChange={(e) => setQcRemarks(e.target.value)}
                  placeholder="e.g. Apples inspected, optimal firmness, zero transit bruising."
                  className="w-full h-9 px-3 border border-gray-300 rounded-xl text-xs font-medium text-gray-900 bg-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setShowQCModal(false)}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-gray-700 font-bold hover:bg-gray-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingQC}
                  className="px-5 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-black shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Scale size={14} />
                  {isSubmittingQC ? 'Recording QC Slip...' : 'Save Weighbridge & QC'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Safal Settlement & Close PO Modal (Lotwise Sales Statement Entry) */}
      {showSafalSettleModal && (() => {
        const sSale = Number(safalSaleValue) || 0;
        const sBoxes = Number(safalTotalBoxes) || 0;
        const sApmc = Number(safalApmcComm) || 0;
        const sSafal = Number(safalPlatformComm) || 0;
        const sTrans = Number(safalTransportCost) || 0;
        const sIns = Number(safalInsuranceCost) || 0;
        const sOther = Number(safalOtherCost) || 0;
        const sAdv = Math.max(0, Number(safalAdvancePaid) || 0);
        const { deductions, netPay, bal } = computeSafalNetPayable(sSale, sApmc, sSafal, sTrans, sIns, sOther, sAdv);

        return (
          <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-2xl w-full p-5 shadow-2xl border border-emerald-200 space-y-3.5 my-auto max-h-[94vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-2.5 border-b border-gray-100">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-[#064D2B] text-white rounded-xl">
                    <ShieldCheck size={18} />
                  </div>
                  <div>
                    <h3 className="font-black text-gray-900 text-sm">Manual Safal Settlement &amp; Lotwise Statement</h3>
                    <p className="text-xs text-gray-500">
                      {order.poNumber} · {supplierDisplayName} · {order.dispatchVehicleNumber || 'Hub Settlement'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSafalSettleModal(false)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitSafalSettlement} className="space-y-3 text-xs">
                {/* 1. Sales Realization */}
                <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <strong className="text-[11px] font-black uppercase text-emerald-950">
                      1. Sales Summary (From Lotwise Statement)
                    </strong>
                    <button
                      type="button"
                      onClick={() => setShowLotwiseEditor(!showLotwiseEditor)}
                      className="text-[11px] font-bold text-[#064D2B] underline cursor-pointer"
                    >
                      {showLotwiseEditor ? 'Hide Lotwise Rows' : `+ Enter Lotwise Items (${safalLotwiseRows.length})`}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">Total Sale Value (₹) *</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={safalSaleValue}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSafalSaleValue(val);
                          applySafalSaleOrDeductionChange({ sale: Number(val) || 0, autoRecomputeComm: true });
                        }}
                        className="w-full h-9 px-3 border border-emerald-300 rounded-xl font-mono font-black text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                        required
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">Total Boxes</label>
                      <input
                        type="number"
                        min="0"
                        value={safalTotalBoxes}
                        onChange={(e) => {
                          const bVal = e.target.value;
                          setSafalTotalBoxes(bVal);
                          const rateNum = safalTransportRate.trim() !== '' ? (Number(safalTransportRate) || 0) : null;
                          applySafalSaleOrDeductionChange({ boxes: Number(bVal) || 0, tRate: rateNum });
                        }}
                        className="w-full h-9 px-3 border border-gray-300 rounded-xl font-mono font-bold text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                      />
                    </div>
                  </div>

                  {showLotwiseEditor && (
                    <div className="space-y-2 pt-2 border-t border-emerald-200/80">
                      <div className="max-h-40 overflow-y-auto space-y-1.5">
                        {safalLotwiseRows.map((row, idx) => (
                          <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                            <input
                              type="text"
                              placeholder="Item / Grade"
                              value={row.itemGrade}
                              onChange={(e) => {
                                const next = [...safalLotwiseRows];
                                next[idx] = { ...next[idx], itemGrade: e.target.value };
                                setSafalLotwiseRows(next);
                              }}
                              className="col-span-5 h-8 px-2 border border-gray-300 rounded-lg bg-white text-[11px]"
                            />
                            <input
                              type="number"
                              placeholder="Boxes"
                              value={row.boxes}
                              onChange={(e) => {
                                const next = [...safalLotwiseRows];
                                next[idx] = { ...next[idx], boxes: e.target.value };
                                setSafalLotwiseRows(next);
                                const bSum = next.reduce((s, r) => s + (Number(r.boxes) || 0), 0);
                                const aSum = next.reduce((s, r) => s + Math.round((Number(r.boxes) || 0) * (Number(r.ratePerBox) || 0)), 0);
                                setSafalTotalBoxes(String(bSum));
                                setSafalSaleValue(String(aSum));
                                applySafalSaleOrDeductionChange({ sale: aSum, boxes: bSum, autoRecomputeComm: true });
                              }}
                              className="col-span-3 h-8 px-2 border border-gray-300 rounded-lg bg-white text-[11px] font-mono"
                            />
                            <input
                              type="number"
                              placeholder="Rate/Box"
                              value={row.ratePerBox}
                              onChange={(e) => {
                                const next = [...safalLotwiseRows];
                                next[idx] = { ...next[idx], ratePerBox: e.target.value };
                                setSafalLotwiseRows(next);
                                const bSum = next.reduce((s, r) => s + (Number(r.boxes) || 0), 0);
                                const aSum = next.reduce((s, r) => s + Math.round((Number(r.boxes) || 0) * (Number(r.ratePerBox) || 0)), 0);
                                setSafalTotalBoxes(String(bSum));
                                setSafalSaleValue(String(aSum));
                                applySafalSaleOrDeductionChange({ sale: aSum, boxes: bSum, autoRecomputeComm: true });
                              }}
                              className="col-span-3 h-8 px-2 border border-gray-300 rounded-lg bg-white text-[11px] font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = safalLotwiseRows.filter((_, i) => i !== idx);
                                setSafalLotwiseRows(next);
                              }}
                              className="col-span-1 text-rose-600 font-bold text-xs cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSafalLotwiseRows([...safalLotwiseRows, { itemGrade: '', boxes: '', ratePerBox: '' }])}
                        className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-bold text-[11px] cursor-pointer"
                      >
                        + Add Lot Row
                      </button>
                    </div>
                  )}
                </div>

                {/* 2. Deductions & Charges */}
                <div className="p-3 rounded-xl bg-rose-50/50 border border-rose-200 space-y-2.5">
                  <strong className="text-[11px] font-black uppercase text-rose-950 block">
                    2. Deductions / Charges
                  </strong>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">APMC Commission (1%)</label>
                      <input
                        type="number"
                        min="0"
                        value={safalApmcComm}
                        onChange={(e) => {
                          setSafalApmcComm(e.target.value);
                          applySafalSaleOrDeductionChange({ apmc: Number(e.target.value) || 0 });
                        }}
                        className="w-full h-8 px-2.5 border border-gray-300 rounded-lg font-mono font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">SAFAL Commission (5%)</label>
                      <input
                        type="number"
                        min="0"
                        value={safalPlatformComm}
                        onChange={(e) => {
                          setSafalPlatformComm(e.target.value);
                          applySafalSaleOrDeductionChange({ safal: Number(e.target.value) || 0 });
                        }}
                        className="w-full h-8 px-2.5 border border-gray-300 rounded-lg font-mono font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">Insurance (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={safalInsuranceCost}
                        onChange={(e) => {
                          setSafalInsuranceCost(e.target.value);
                          applySafalSaleOrDeductionChange({ ins: Number(e.target.value) || 0 });
                        }}
                        className="w-full h-8 px-2.5 border border-gray-300 rounded-lg font-mono font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">Transport Rate (₹/Box)</label>
                      <input
                        type="number"
                        min="0"
                        placeholder="e.g. 145"
                        value={safalTransportRate}
                        onChange={(e) => {
                          setSafalTransportRate(e.target.value);
                          const rate = e.target.value.trim() !== '' ? (Number(e.target.value) || 0) : null;
                          if (rate !== null) {
                            applySafalSaleOrDeductionChange({ tRate: rate });
                          }
                        }}
                        className="w-full h-8 px-2.5 border border-gray-300 rounded-lg font-mono font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">Transportation Total (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={safalTransportCost}
                        onChange={(e) => {
                          setSafalTransportCost(e.target.value);
                          applySafalSaleOrDeductionChange({ tCost: Number(e.target.value) || 0 });
                        }}
                        className="w-full h-8 px-2.5 border border-gray-300 rounded-lg font-mono font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-800 mb-1">Other Charges (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={safalOtherCost}
                        onChange={(e) => {
                          setSafalOtherCost(e.target.value);
                          applySafalSaleOrDeductionChange({ other: Number(e.target.value) || 0 });
                        }}
                        className="w-full h-8 px-2.5 border border-gray-300 rounded-lg font-mono font-bold bg-white"
                      />
                    </div>
                  </div>

                  {/* Live Calculated Matrix */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-rose-200 text-center">
                    <div className="p-2 rounded-lg bg-white border border-rose-200">
                      <span className="text-[10px] text-gray-500 block">Total Deductions</span>
                      <strong className="font-mono text-rose-800 font-black">₹{deductions.toLocaleString('en-IN')}</strong>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-emerald-300">
                      <span className="text-[10px] text-gray-500 block">Net Payable</span>
                      <strong className="font-mono text-[#064D2B] font-black">₹{netPay.toLocaleString('en-IN')}</strong>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-emerald-200">
                      <label className="text-[10px] text-gray-500 block font-bold mb-0.5">Advance Paid (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={safalAdvancePaid}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSafalAdvancePaid(val);
                          applySafalSaleOrDeductionChange({ adv: Math.max(0, Number(val) || 0) });
                        }}
                        placeholder="0"
                        className="w-full h-7 px-2 text-center border border-emerald-200 rounded-md font-mono text-emerald-700 font-bold text-xs bg-emerald-50/40 outline-none focus:ring-1 focus:ring-[#064D2B]"
                      />
                    </div>
                    <div className="p-2 rounded-lg bg-amber-50 border border-amber-300">
                      <span className="text-[10px] text-amber-900 block font-bold">Balance Payable</span>
                      <strong className="font-mono text-amber-900 font-black">₹{bal.toLocaleString('en-IN')}</strong>
                    </div>
                  </div>
                </div>

                {/* 3. Payment & Statement Pic Upload for Vendor */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold text-gray-800 mb-1">Final Settlement Amount (₹) *</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={safalSettlePaid}
                      onChange={(e) => setSafalSettlePaid(e.target.value)}
                      className="w-full h-9 px-3 border border-emerald-300 rounded-xl font-mono font-black text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-800 mb-1">Settling Hub</label>
                    <input
                      type="text"
                      value={safalSettleHub}
                      onChange={(e) => setSafalSettleHub(e.target.value)}
                      placeholder="e.g. Warangal Hub"
                      className="w-full h-9 px-3 border border-gray-300 rounded-xl font-semibold text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-bold text-gray-800 mb-1">Payment Mode</label>
                    <select
                      value={safalSettleMode}
                      onChange={(e) => setSafalSettleMode(e.target.value)}
                      className="w-full h-9 px-2.5 border border-gray-300 rounded-xl font-medium text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                    >
                      <option value="Bank Transfer (RTGS / NEFT)">Bank (RTGS/NEFT)</option>
                      <option value="UPI Direct Transfer">UPI Transfer</option>
                      <option value="Cash / Mandi Counter Settlement">Cash / Counter</option>
                      <option value="Manual Ledger Adjustment">Manual Adjustment</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-gray-800 mb-1">UTR / Ref (Optional)</label>
                    <input
                      type="text"
                      value={safalSettleUtr}
                      onChange={(e) => setSafalSettleUtr(e.target.value)}
                      placeholder="Auto if manual"
                      className="w-full h-9 px-2.5 border border-gray-300 rounded-xl font-mono text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-800 mb-1">Settlement Date</label>
                    <input
                      type="date"
                      value={safalSettleDate}
                      onChange={(e) => setSafalSettleDate(e.target.value)}
                      className="w-full h-9 px-2.5 border border-gray-300 rounded-xl text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-gray-800 mb-1">
                    Upload Lotwise Sales Statement Pic &amp; Settlement Slips (Sent to Vendor ✓)
                  </label>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    multiple
                    onChange={(e) => {
                      if (e.target.files) setSafalSettleSlipFiles(Array.from(e.target.files));
                    }}
                    className="w-full text-xs text-gray-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-emerald-50 file:text-[#064D2B] cursor-pointer"
                  />
                  {safalSettleSlipFiles.length > 0 && (
                    <span className="text-[11px] font-bold text-emerald-700 mt-1 block">
                      {safalSettleSlipFiles.length} statement/receipt file(s) attached (will be visible to Vendor)
                    </span>
                  )}
                </div>

                <div>
                  <label className="block font-bold text-gray-800 mb-1">Notes / Remarks</label>
                  <input
                    type="text"
                    value={safalSettleNotes}
                    onChange={(e) => setSafalSettleNotes(e.target.value)}
                    placeholder="Lotwise sales realization notes..."
                    className="w-full h-9 px-3 border border-gray-300 rounded-xl text-gray-900 bg-white outline-none focus:ring-1 focus:ring-[#064D2B]"
                  />
                </div>

                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={safalSettleClosePO}
                    onChange={(e) => setSafalSettleClosePO(e.target.checked)}
                    className="rounded text-[#064D2B]"
                  />
                  <span className="font-bold text-emerald-950">
                    Close this PO immediately &amp; mark status as CLEARED ✓ ({sBoxes.toLocaleString('en-IN')} Boxes)
                  </span>
                </label>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={() => setShowSafalSettleModal(false)}
                    className="px-4 py-2 rounded-xl border border-gray-300 text-gray-700 font-bold hover:bg-gray-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingSafalSettle}
                    className="px-5 py-2.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-black shadow-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <ShieldCheck size={15} className="text-emerald-300" />
                    {isSubmittingSafalSettle ? 'Saving & Closing PO...' : 'Save Statement, Send to Vendor & Close PO'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Payment Proof Viewer Modal */}
      {showProofViewer && (effectiveProofUrl || orderProofs.length > 0) && (
        <ProofViewerModal
          proofUrl={effectiveProofUrl || orderProofs[0]?.url || null}
          proofs={orderProofs}
          orderNumber={order.poNumber}
          supplierName={order.supplierName || order.supplier?.name}
          amount={order.grandTotal}
          pendingAmount={order.pendingAmount}
          notes={effectiveProofNotes}
          canApprove={(isAdmin || isAccountant) && order.status !== 'CLOSED'}
          canDelete={Boolean(isAdmin && !isRejected)}
          onClose={() => setShowProofViewer(false)}
          onDeleteProof={async (prf) => {
            try {
              const res = await api.deletePurchaseOrderProof(order.id, { proofId: prf.id, proofUrl: prf.url });
              const remaining: PaymentProofItem[] = res.paymentProofs || res.purchaseOrder?.paymentProofs || [];
              setLiveProofData({
                paymentProofUrl: res.purchaseOrder?.paymentProofUrl ?? null,
                paymentProofNotes: res.purchaseOrder?.paymentProofNotes ?? null,
                paymentProofs: remaining,
              });
              if (remaining.length === 0) {
                setShowProofViewer(false);
              }
              onNotify(res.message || 'Payment proof removed successfully.');
              onRefresh();
            } catch (err: any) {
              onNotify(err.message || 'Failed to delete payment proof');
            }
          }}
          onApprove={async () => {
            try {
              setIsProcessing(true);
              if (pendingDue > 0) {
                await api.verifyDuePaymentProof(order.id);
                onNotify(`Payment proof on ${order.poNumber} verified & approved! Remaining Due: ₹${pendingDue.toLocaleString('en-IN')}`);
              } else {
                await api.closePurchaseOrder(order.id, { closureAction: 'CLOSE_FULLY_SETTLED', confirmWriteOff: true });
                onNotify(`${isCD ? 'Customer Due' : 'Order'} ${order.poNumber} verified and CLOSED!`);
              }
              setShowProofViewer(false);
              onRefresh();
              onClose();
            } catch (err: any) {
              onNotify(err.message || 'Failed to approve proof');
            } finally {
              setIsProcessing(false);
            }
          }}
          onCloseOrder={isAdmin && order.status !== 'CLOSED' ? () => {
            setShowProofViewer(false);
            handleOpenClosureModal();
          } : undefined}
        />
      )}
    </div>
  );
};

