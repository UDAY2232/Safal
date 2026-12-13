import { notifyLiveSync } from '../services/liveSyncService.js';
import { Response } from 'express';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { generatePurchaseOrderPDF } from '../services/pdfService.js';
import { clearDashboardCache } from './adminController.js';
import { enrichPOWithSettlementDetails, calculatePOCommission } from '../utils/settlementHelper.js';

/**
 * Generates a clean, monotonically increasing, collision-safe PO Number:
 * Format: PO/SF/YYYY/XXX (e.g. PO/SF/2026/001, PO/SF/2026/002)
 * Queries all existing POs for the current calendar year to find the true numeric maximum,
 * preventing any race conditions, deletions, or multiple-employee conflicts.
 */
export async function generateNextPONumber(tx: any): Promise<string> {
  const currentYear = new Date().getFullYear();
  const prefix = `PO/SF/${currentYear}/`;

  const existingPOs = await tx.purchaseOrder.findMany({
    where: {
      poNumber: {
        startsWith: prefix,
      },
    },
    select: {
      poNumber: true,
    },
  });

  let maxSeq = 0;
  for (const po of existingPOs) {
    const parts = po.poNumber.split('/');
    const seqStr = parts[parts.length - 1];
    const seqNum = parseInt(seqStr, 10);
    if (!isNaN(seqNum) && seqNum > maxSeq) {
      maxSeq = seqNum;
    }
  }

  let nextSeq = maxSeq + 1;

  // Collision guard loop
  while (true) {
    const candidate = `${prefix}${String(nextSeq).padStart(3, '0')}`;
    const exists = await tx.purchaseOrder.findUnique({
      where: { poNumber: candidate },
      select: { id: true },
    });
    if (!exists) {
      return candidate;
    }
    nextSeq++;
  }
}

/**
 * Generates a clean, monotonically increasing, collision-safe CD (Customer Due) Number:
 * Format: CD/SF/YYYY/XXX (e.g. CD/SF/2026/001, CD/SF/2026/002)
 * Used exclusively for employee retail customer due entries.
 */
async function generateNextCDNumber(tx: any): Promise<string> {
  const currentYear = new Date().getFullYear();
  const prefix = `CD/SF/${currentYear}/`;

  const existingCDs = await tx.purchaseOrder.findMany({
    where: {
      poNumber: {
        startsWith: prefix,
      },
    },
    select: {
      poNumber: true,
    },
  });

  let maxSeq = 0;
  for (const cd of existingCDs) {
    const parts = cd.poNumber.split('/');
    const seqStr = parts[parts.length - 1];
    const seqNum = parseInt(seqStr, 10);
    if (!isNaN(seqNum) && seqNum > maxSeq) {
      maxSeq = seqNum;
    }
  }

  let nextSeq = maxSeq + 1;

  while (true) {
    const candidate = `${prefix}${String(nextSeq).padStart(3, '0')}`;
    const exists = await tx.purchaseOrder.findUnique({
      where: { poNumber: candidate },
      select: { id: true },
    });
    if (!exists) {
      return candidate;
    }
    nextSeq++;
  }
}

export interface PaymentProofItem {
  id: string;
  url: string;
  amount: number;
  paymentMode?: string;
  reference?: string;
  notes?: string;
  submittedBy?: string;
  submittedAt?: string;
  verified?: boolean;
  verifiedBy?: string;
  verifiedAt?: string;
  remainingDue?: number;
}

export function extractPaymentProofs(p: any): PaymentProofItem[] {
  if (!p) return [];
  const proofsMap = new Map<string, PaymentProofItem>();

  // 1. First, check if paymentProofNotes contains a JSON with proofs array
  if (p.paymentProofNotes) {
    try {
      const parsed = JSON.parse(p.paymentProofNotes);
      if (parsed && Array.isArray(parsed.proofs)) {
        for (const item of parsed.proofs) {
          if (item && item.url) {
            proofsMap.set(item.url, {
              id: item.id || `prf_${proofsMap.size + 1}`,
              url: item.url,
              amount: Number(item.amount || 0),
              paymentMode: item.paymentMode || 'PHONEPE_UPI',
              reference: item.reference || '',
              notes: item.notes || '',
              submittedBy: item.submittedBy || p.createdByName || p.createdBy?.name || 'Staff',
              submittedAt: item.submittedAt || (p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString()),
              verified: item.verified ?? Boolean(parsed.adminVerified),
              verifiedBy: item.verifiedBy || parsed.verifiedBy,
              verifiedAt: item.verifiedAt || parsed.verifiedAt,
              remainingDue: item.remainingDue !== undefined ? Number(item.remainingDue) : undefined,
            });
          }
        }
      }
    } catch {
      // Not JSON, plain text note - ignore
    }
  }

  // 2. Parse from statusHistory (find all comments with [Proof Attached: ...])
  if (Array.isArray(p.statusHistory)) {
    const sortedHistory = [...p.statusHistory].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    for (const h of sortedHistory) {
      const comment = h.comment || '';
      const proofMatch = comment.match(/\[Proof Attached:\s*([^\]]+)\]/i);
      if (proofMatch && proofMatch[1]) {
        const url = proofMatch[1].trim();
        if (!proofsMap.has(url)) {
          const amtMatch = comment.match(/Due Payment of\s*₹([\d,]+)/i);
          const amt = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0;

          const modeMatch = comment.match(/received via\s*([^.]+)\./i);
          const mode = modeMatch ? modeMatch[1].trim() : 'PHONEPE_UPI';

          const refMatch = comment.match(/Ref:\s*([^.]+)\./i);
          const ref = refMatch ? refMatch[1].trim() : '';

          const remMatch = comment.match(/Remaining Due:\s*₹([\d,]+)/i);
          const rem = remMatch ? Number(remMatch[1].replace(/,/g, '')) : undefined;

          const noteMatch = comment.match(/Note:\s*([^\[]+)/i);
          const notes = noteMatch ? noteMatch[1].trim() : '';

          proofsMap.set(url, {
            id: `prf_hist_${h.id || proofsMap.size + 1}`,
            url,
            amount: amt,
            paymentMode: mode,
            reference: ref,
            notes,
            submittedBy: p.createdByName || p.createdBy?.name || 'Staff',
            submittedAt: new Date(h.createdAt).toISOString(),
            verified: p.paymentProofNotes?.includes('[ADMIN_VERIFIED]') || false,
            remainingDue: rem,
          });
        }
      }
    }
  }

  // 3. Fallback: If p.paymentProofUrl exists and is not yet in map
  if (p.paymentProofUrl && !proofsMap.has(p.paymentProofUrl)) {
    proofsMap.set(p.paymentProofUrl, {
      id: `prf_main_${p.id || 'single'}`,
      url: p.paymentProofUrl,
      amount: Number(p.advanceAmount || p.grandTotal || 0),
      paymentMode: 'PHONEPE_UPI',
      reference: '',
      notes: typeof p.paymentProofNotes === 'string' && !p.paymentProofNotes.startsWith('{') ? p.paymentProofNotes : '',
      submittedBy: p.createdByName || p.createdBy?.name || 'Staff',
      submittedAt: p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString(),
      verified: p.paymentProofNotes?.includes('[ADMIN_VERIFIED]') || false,
      remainingDue: Number(p.pendingAmount || 0),
    });
  }

  // 4. FinancialRecord costNotes (advanceProofUrls) & revenueNotes (finalSettlementProofUrls)
  if (p.financialRecord?.costNotes) {
    try {
      const cn = typeof p.financialRecord.costNotes === 'string' ? JSON.parse(p.financialRecord.costNotes) : p.financialRecord.costNotes;
      const advList: string[] = Array.isArray(cn.advanceProofUrls) ? cn.advanceProofUrls : (cn.advanceProofUrl ? [cn.advanceProofUrl] : []);
      advList.forEach((u, idx) => {
        if (u && !proofsMap.has(u)) {
          proofsMap.set(u, {
            id: `adv_proof_${p.id || 'cost'}_${idx}`,
            url: u,
            amount: idx === 0 ? Number(cn.advanceAmount || p.advanceAmount || 0) : 0,
            paymentMode: cn.advancePaymentMode || 'Bank Transfer (RTGS / NEFT)',
            reference: cn.advancePaymentUtr || '',
            notes: `Advance Payment Slip #${idx + 1}`,
            submittedBy: cn.advanceDisbursedBy || 'Safal Accounts',
            submittedAt: cn.advanceDisbursedAt || (p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString()),
            verified: true,
          });
        }
      });
    } catch {}
  }

  if (p.financialRecord?.revenueNotes) {
    try {
      const rn = typeof p.financialRecord.revenueNotes === 'string' ? JSON.parse(p.financialRecord.revenueNotes) : p.financialRecord.revenueNotes;
      const setList: string[] = Array.isArray(rn.finalSettlementProofUrls) ? rn.finalSettlementProofUrls : (rn.finalSettlementProofUrl ? [rn.finalSettlementProofUrl] : []);
      setList.forEach((u, idx) => {
        if (u && !proofsMap.has(u)) {
          proofsMap.set(u, {
            id: `set_proof_${p.id || 'rev'}_${idx}`,
            url: u,
            amount: idx === 0 ? Number(rn.finalBalancePaid || 0) : 0,
            paymentMode: rn.finalPaymentMode || 'Bank Transfer (RTGS / NEFT)',
            reference: rn.finalPaymentUtr || '',
            notes: `Settlement Slip #${idx + 1}`,
            submittedBy: rn.settledBy || 'Safal Accounts',
            submittedAt: rn.settledAt || (p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString()),
            verified: true,
          });
        }
      });
    } catch {}
  }

  return Array.from(proofsMap.values()).sort(
    (a, b) => new Date(a.submittedAt || 0).getTime() - new Date(b.submittedAt || 0).getTime()
  );
}

export async function getPurchaseOrders(req: AuthRequest, res: Response) {
  try {
    const { search, status, financialStatus, supplierId, fromDate, toDate, type, creatorType } = req.query;

    const andConditions: any[] = [];

    // Strict Role-based visibility:
    // Whichever CD an employee created, ONLY that record is visible to that employee.
    // ALL POs and CDs are visible to ADMIN and ACCOUNTANT.
    // Vendors see only their own supply orders (matched via vendorProfileId, supplierCode, or createdById).
    if (req.user?.role === 'EMPLOYEE' || req.user?.role === 'SALES_EMPLOYEE') {
      andConditions.push({ createdById: req.user.id });
      andConditions.push({ poNumber: { startsWith: 'CD/' } });
    } else if (req.user?.role === 'VENDOR') {
      const vProf = await prisma.vendorProfile.findUnique({
        where: { userId: req.user.id },
      });
      if (vProf) {
        andConditions.push({
          OR: [
            { vendorProfileId: vProf.id },
            { supplier: { supplierCode: vProf.vendorId } },
            { supplier: { name: { contains: vProf.businessName, mode: 'insensitive' } } },
            { createdById: req.user.id },
          ],
        });
      } else {
        andConditions.push({ createdById: req.user.id });
      }
    } else if (req.query.myOrders === 'true' && req.user?.id) {
      andConditions.push({ createdById: req.user.id });
    }

    if (type === 'CD') {
      andConditions.push({ poNumber: { startsWith: 'CD/' } });
    } else if (type === 'PO') {
      andConditions.push({ poNumber: { startsWith: 'PO/' } });
    }

    if (creatorType === 'VENDOR') {
      andConditions.push({
        OR: [
          { creatorRole: 'VENDOR' },
          { vendorProfileId: { not: null } },
        ],
      });
    } else if (creatorType === 'ADMIN') {
      andConditions.push({
        creatorRole: { in: ['ADMIN', 'ACCOUNTANT'] },
        vendorProfileId: null,
      });
    }

    if (status && status !== 'All') {
      andConditions.push({ status: status as any });
    }

    if (financialStatus && financialStatus !== 'All') {
      andConditions.push({
        financialRecord: {
          financialStatus: financialStatus as any,
        },
      });
    }

    if (supplierId && supplierId !== 'All') {
      andConditions.push({ supplierId: supplierId as string });
    }

    if (fromDate || toDate) {
      const dateFilter: any = {};
      if (fromDate) dateFilter.gte = new Date(fromDate as string);
      if (toDate) dateFilter.lte = new Date(toDate as string);
      andConditions.push({ poDate: dateFilter });
    }

    if (search) {
      andConditions.push({
        OR: [
          { poNumber: { contains: search as string, mode: 'insensitive' } },
          { supplier: { name: { contains: search as string, mode: 'insensitive' } } },
          { notes: { contains: search as string, mode: 'insensitive' } },
        ],
      });
    }

    const where: any = andConditions.length > 0 ? { AND: andConditions } : {};

    const pos = await prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: true,
        vendorProfile: true,
        createdBy: {
          select: { id: true, name: true, email: true, role: true },
        },
        approvedBy: {
          select: { id: true, name: true, email: true },
        },
        closedBy: {
          select: { id: true, name: true, email: true, role: true },
        },
        closureAdjustment: true,
        items: true,
        financialRecord: true,
        statusHistory: {
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Auto-heal: Ensure any PO with rejectionReason has status REJECTED in the database
    prisma.purchaseOrder
      .updateMany({
        where: {
          rejectionReason: { not: null },
          status: { not: 'REJECTED' },
        },
        data: {
          status: 'REJECTED',
        },
      })
      .catch(() => {});

    // Auto-heal: Ensure unclosed PO with pendingAmount > 0 has status OPEN in the database (never touch closed write-offs)
    prisma.purchaseOrder
      .updateMany({
        where: {
          status: 'CLOSED',
          pendingAmount: { gt: 0 },
          rejectionReason: null,
          closureType: null,
          closureLossAmount: { equals: 0 },
        },
        data: {
          status: 'OPEN',
        },
      })
      .catch(() => {});

    const formatted = pos.map((p) => {
      const fin = p.financialRecord;
      const profitLoss = fin?.realizedProfitLoss ? Number(fin.realizedProfitLoss) : null;
      let finStatus = fin?.financialStatus || 'PENDING_COST_DATA';

      const isRejected = p.status === 'REJECTED' || Boolean(p.rejectionReason && String(p.rejectionReason).trim() !== '');
      const isClosed = p.status === 'CLOSED';
      const advance = Number(p.advanceAmount || 0);
      const total = Number(p.grandTotal || 0);
      // Universal Due Calculation: Balance Due before closure is Total minus Advance
      const rawPending = Math.max(0, total - advance);

      // Once closed, outstanding current due is strictly ₹0
      const currentDue = isRejected ? 0 : (isClosed ? 0 : rawPending);

      // Due before closure preserves historical remaining balance
      const dueBeforeClosure = p.dueBeforeClosure !== null && p.dueBeforeClosure !== undefined
        ? Number(p.dueBeforeClosure)
        : (isClosed ? Number(p.closureLossAmount || rawPending) : rawPending);

      const closureLossAmount = Number(p.closureLossAmount || 0);

      // Auto-heal stale pendingAmount in database if open order grandTotal or advance was changed
      if (!isRejected && !isClosed && Math.abs(Number(p.pendingAmount || 0) - rawPending) > 0.01) {
        prisma.purchaseOrder.update({
          where: { id: p.id },
          data: { pendingAmount: rawPending },
        }).catch(() => {});
      }

      const effectiveStatus = isRejected ? 'REJECTED' : isClosed ? 'CLOSED' : p.status;

      return {
        id: p.id,
        poNumber: p.poNumber,
        supplierId: p.supplierId,
        supplierName: p.supplier.name,
        supplier: p.supplier,
        vendorProfileId: p.vendorProfileId,
        vendorProfile: p.vendorProfile,
        financialRecord: p.financialRecord,
        dispatchVehicleNumber: p.dispatchVehicleNumber,
        dispatchStatus: p.dispatchStatus,
        dispatchDate: p.dispatchDate,
        transporterName: p.transporterName,
        driverPhone: p.driverPhone,
        vehiclePhotoUrl: p.vehiclePhotoUrl,
        transportBillUrl: p.transportBillUrl,
        weighbridgeGrossKg: p.weighbridgeGrossKg,
        weighbridgeTareKg: p.weighbridgeTareKg,
        weighbridgeNetKg: p.weighbridgeNetKg,
        poDate: p.poDate,
        expectedDeliveryDate: p.expectedDeliveryDate,
        deliveryAddress: p.deliveryAddress,
        orderPersonPlace: (p as any).orderPersonPlace || null,
        destinationHub: (p as any).destinationHub || null,
        notes: p.notes,
        paymentProofUrl: (p as any).paymentProofUrl || null,
        paymentProofNotes: (p as any).paymentProofNotes || null,
        paymentProofs: extractPaymentProofs(p),
        createdById: p.createdById,
        createdByName: (() => {
          const match = p.notes?.match(/Order Taken By:\s*([^|\n]+)/);
          return match ? match[1].trim() : p.createdBy.name;
        })(),
        creatorRole: p.creatorRole || (p.vendorProfileId ? 'VENDOR' : p.createdBy?.role || 'ADMIN'),
        approvedById: p.approvedById,
        approvedByName: p.approvedBy?.name || null,
        // PO Closure & Loss Adjustment Fields
        closureType: p.closureType || (isClosed ? (closureLossAmount > 0 ? 'WRITE_OFF_BALANCE' : 'FULLY_SETTLED') : null),
        closedById: p.closedById,
        closedByName: p.closedBy?.name || (isClosed ? (p.approvedBy?.name || 'Admin') : null),
        closedAt: p.closedAt,
        closureRemarks: p.closureRemarks,
        dueBeforeClosure,
        closureLossAmount,
        closureAdjustmentCategory: p.closureAdjustmentCategory || (closureLossAmount > 0 ? 'PO_CLOSURE_WRITE_OFF' : null),
        closureAdjustment: p.closureAdjustment ? {
          id: p.closureAdjustment.id,
          poNumber: p.closureAdjustment.poNumber,
          supplierName: p.closureAdjustment.supplierName,
          originalPOAmount: Number(p.closureAdjustment.originalPOAmount),
          clearedAmount: Number(p.closureAdjustment.clearedAmount),
          dueBeforeClosure: Number(p.closureAdjustment.dueBeforeClosure),
          adjustmentAmount: Number(p.closureAdjustment.adjustmentAmount),
          adjustmentCategory: p.closureAdjustment.adjustmentCategory,
          reason: p.closureAdjustment.reason,
          closureDate: p.closureAdjustment.closureDate,
          closedByName: p.closureAdjustment.closedByName,
          correctionHistory: (p.closureAdjustment as any).correctionHistory || [],
        } : null,
        subtotal: Number(p.subtotal),
        discountTotal: Number(p.discountTotal),
        taxTotal: Number(p.taxTotal),
        grandTotal: total,
        advanceAmount: advance,
        clearedAmount: advance,
        pendingAmount: currentDue,
        currentDue,
        status: effectiveStatus,
        rejectionReason: p.rejectionReason,
        safalCommissionRate: Number(p.safalCommissionRate || 0),
        safalCommissionAmount: Number(p.safalCommissionAmount || 0),
        apmcCommissionRate: Number(p.apmcCommissionRate || 0),
        apmcCommissionAmount: Number(p.apmcCommissionAmount || 0),
        totalCommissionAmount: Number(p.totalCommissionAmount || 0),
        netPayableAmount: Number(p.netPayableAmount || p.grandTotal),
        commissionSettlementRule: p.commissionSettlementRule || 'DEDUCTION_FROM_PAYABLE',
        itemsCount: p.items.length,
        items: p.items.map((i) => ({
          id: i.id,
          fruitName: i.fruitName,
          category: i.category,
          varietyGrade: i.varietyGrade,
          quantity: Number(i.quantity),
          unit: i.unit,
          ratePerUnit: Number(i.ratePerUnit),
          discountPercent: Number(i.discountPercent),
          taxPercent: Number(i.taxPercent),
          lineTotal: Number(i.lineTotal),
        })),
        financial: {
          verifiedCost: fin?.verifiedCost ? Number(fin.verifiedCost) : null,
          allocatedTransportCost: fin?.allocatedTransportCost ? Number(fin.allocatedTransportCost) : 0,
          allocatedLaborCost: fin?.allocatedLaborCost ? Number(fin.allocatedLaborCost) : 0,
          linkedRevenue: fin?.linkedRevenue ? Number(fin.linkedRevenue) : null,
          realizedProfitLoss: profitLoss,
          financialStatus: finStatus,
        },
      };
    });

    return res.json(formatted.map(enrichPOWithSettlementDetails));
  } catch (error) {
    console.error('Error fetching purchase orders:', error);
    return res.status(500).json({ error: 'Failed to fetch purchase orders' });
  }
}

export async function getPurchaseOrderById(req: AuthRequest, res: Response) {
  try {
    const rawId = req.params.id || (req.params as any)[0] || '';
    const id = decodeURIComponent(rawId);

    const po = await prisma.purchaseOrder.findFirst({
      where: {
        OR: [
          { id },
          { poNumber: id },
        ],
      },
      include: {
        supplier: true,
        vendorProfile: true,
        createdBy: {
          select: { id: true, name: true, email: true, role: true },
        },
        approvedBy: {
          select: { id: true, name: true, email: true },
        },
        closedBy: {
          select: { id: true, name: true, email: true, role: true },
        },
        closureAdjustment: {
          include: {
            closedBy: { select: { id: true, name: true, role: true } },
          },
        },
        items: true,
        statusHistory: {
          orderBy: { createdAt: 'desc' },
        },
        financialRecord: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
    }

    const isRejected = po.status === 'REJECTED' || Boolean(po.rejectionReason && String(po.rejectionReason).trim() !== '');
    const isClosed = po.status === 'CLOSED';
    const grand = Number(po.grandTotal);
    const advance = Number(po.advanceAmount || 0);
    // Universal Due Calculation: Balance Due is strictly Total minus Paid (Advance)
    const rawPending = Math.max(0, grand - advance);
    const currentDue = isRejected ? 0 : (isClosed ? 0 : rawPending);

    const dueBeforeClosure = po.dueBeforeClosure !== null && po.dueBeforeClosure !== undefined
      ? Number(po.dueBeforeClosure)
      : (isClosed ? Number(po.closureLossAmount || rawPending) : rawPending);

    const closureLossAmount = Number(po.closureLossAmount || 0);

    if (!isRejected && !isClosed && Math.abs(Number(po.pendingAmount || 0) - rawPending) > 0.01) {
      prisma.purchaseOrder.update({
        where: { id: po.id },
        data: { pendingAmount: rawPending },
      }).catch(() => {});
    }

    const effectiveStatus = isRejected ? 'REJECTED' : isClosed ? 'CLOSED' : po.status;

    const staffMatch = po.notes?.match(/Order Taken By:\s*([^|\n]+)/);
    const formatted = {
      ...po,
      creatorRole: po.creatorRole || (po.vendorProfileId ? 'VENDOR' : po.createdBy?.role || 'ADMIN'),
      safalCommissionRate: Number(po.safalCommissionRate || 0),
      safalCommissionAmount: Number(po.safalCommissionAmount || 0),
      apmcCommissionRate: Number(po.apmcCommissionRate || 0),
      apmcCommissionAmount: Number(po.apmcCommissionAmount || 0),
      totalCommissionAmount: Number(po.totalCommissionAmount || 0),
      netPayableAmount: Number(po.netPayableAmount || po.grandTotal),
      commissionSettlementRule: po.commissionSettlementRule || 'DEDUCTION_FROM_PAYABLE',
      supplierName: po.supplier?.name || 'Party / Supplier',
      supplierCategory: po.supplier?.category || (po.poNumber?.startsWith('CD/') ? 'Customer Due' : 'Wholesale Fruits'),
      createdByName: staffMatch ? staffMatch[1].trim() : (po.createdBy?.name || 'Staff'),
      paymentProofs: extractPaymentProofs(po),
      // PO Closure & Loss Adjustment Fields
      status: effectiveStatus,
      currentDue,
      pendingAmount: currentDue,
      dueBeforeClosure,
      closureLossAmount,
      closureType: po.closureType || (isClosed ? (closureLossAmount > 0 ? 'WRITE_OFF_BALANCE' : 'FULLY_SETTLED') : null),
      closedById: po.closedById,
      closedByName: po.closedBy?.name || (isClosed ? (po.approvedBy?.name || 'Admin') : null),
      closedAt: po.closedAt,
      closureRemarks: po.closureRemarks,
      closureAdjustmentCategory: po.closureAdjustmentCategory || (closureLossAmount > 0 ? 'PO_CLOSURE_WRITE_OFF' : null),
      closureAdjustment: po.closureAdjustment ? {
        id: po.closureAdjustment.id,
        poNumber: po.closureAdjustment.poNumber,
        supplierName: po.closureAdjustment.supplierName,
        originalPOAmount: Number(po.closureAdjustment.originalPOAmount),
        clearedAmount: Number(po.closureAdjustment.clearedAmount),
        dueBeforeClosure: Number(po.closureAdjustment.dueBeforeClosure),
        adjustmentAmount: Number(po.closureAdjustment.adjustmentAmount),
        adjustmentCategory: po.closureAdjustment.adjustmentCategory,
        reason: po.closureAdjustment.reason,
        closureDate: po.closureAdjustment.closureDate,
        closedByName: po.closureAdjustment.closedByName,
        correctionHistory: (po.closureAdjustment as any).correctionHistory || [],
      } : null,
      financial: {
        financialStatus: po.financialRecord?.financialStatus || 'NOT_RECORDED',
        realizedProfitLoss: po.financialRecord?.realizedProfitLoss !== undefined && po.financialRecord?.realizedProfitLoss !== null
          ? Number(po.financialRecord.realizedProfitLoss)
          : null,
        verifiedCost: po.financialRecord?.verifiedCost !== undefined && po.financialRecord?.verifiedCost !== null
          ? Number(po.financialRecord.verifiedCost)
          : null,
        allocatedTransportCost: Number(po.financialRecord?.allocatedTransportCost || 0),
        allocatedLaborCost: Number(po.financialRecord?.allocatedLaborCost || 0),
        linkedRevenue: po.financialRecord?.linkedRevenue !== undefined && po.financialRecord?.linkedRevenue !== null
          ? Number(po.financialRecord.linkedRevenue)
          : null,
      },
    };

    return res.json(enrichPOWithSettlementDetails(formatted));
  } catch (error) {
    return res.status(500).json({ error: 'Failed to fetch purchase order' });
  }
}

export async function createPurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const {
      supplierId,
      poDate,
      expectedDeliveryDate,
      deliveryAddress,
      orderPersonPlace,
      paymentTerms,
      advanceAmount,
      pendingAmount,
      grandTotal: manualGrandTotal,
      totalAmount,
      notes,
      items,
      submitForApproval = false,
    } = req.body;

    const isCDCheck =
      req.user?.role === 'EMPLOYEE' ||
      req.body.isCD === true ||
      req.body.isCD === 'true' ||
      req.body.type === 'CD' ||
      req.query.type === 'CD';
    const isSupplyMode =
      req.body.supplyMode === true ||
      req.body.supplyMode === 'true' ||
      req.body.allowZeroDraft === true ||
      req.body.allowZeroDraft === 'true';

    if ((!supplierId || !String(supplierId).trim()) && (!isSupplyMode || isCDCheck)) {
      return res.status(400).json({ error: 'Supplier is required' });
    }

    const personPlace = (
      orderPersonPlace ||
      req.body.place ||
      req.body.region ||
      req.body.area ||
      ''
    ).trim();

    // Resolve or auto-create supplier from manual input (defaulting cleanly for Admin Self Supply PO)
    let resolvedSupplierId = supplierId && String(supplierId).trim()
      ? String(supplierId).trim()
      : 'SAFAL Direct Procurement';
    const existingSupplier = await prisma.supplier.findFirst({
      where: {
        OR: [
          { id: resolvedSupplierId },
          { name: { equals: resolvedSupplierId, mode: 'insensitive' } },
        ],
      },
    });

    const contactPhone = req.body.customerPhone || req.body.phone || req.body.supplierContact || null;

    if (existingSupplier) {
      resolvedSupplierId = existingSupplier.id;
      if (contactPhone && !existingSupplier.phone) {
        await prisma.supplier.update({
          where: { id: existingSupplier.id },
          data: { phone: contactPhone },
        });
      }
    } else {
      const sCount = await prisma.supplier.count();
      const createdSupplier = await prisma.supplier.create({
        data: {
          supplierCode: `SUP-${String(sCount + 1).padStart(3, '0')}`,
          name: resolvedSupplierId,
          phone: contactPhone,
          category: 'Wholesale Fruits',
          paymentTerms: 'Custom',
          status: 'ACTIVE',
        },
      });
      resolvedSupplierId = createdSupplier.id;
    }

    // Determine target grand total
    const enteredGrandTotal =
      manualGrandTotal !== undefined && manualGrandTotal !== null && manualGrandTotal !== ''
        ? Number(manualGrandTotal)
        : totalAmount !== undefined && totalAmount !== null && totalAmount !== ''
        ? Number(totalAmount)
        : 0;

    // Handle items if provided as JSON string from multipart FormData
    let parsedItems = items;
    if (typeof items === 'string') {
      try {
        parsedItems = JSON.parse(items);
      } catch (err) {
        parsedItems = [];
      }
    }

    // Calculate totals
    let subtotal = 0;
    let discountTotal = 0;
    let taxTotal = 0;
    let processedItems: any[] = [];

    if (parsedItems && Array.isArray(parsedItems) && parsedItems.length > 0) {
      processedItems = parsedItems.map((item: any) => {
        const rawQty = item.quantity;
        const qty =
          rawQty !== undefined && rawQty !== null && rawQty !== ''
            ? Math.max(0, Number(rawQty) || 0)
            : isSupplyMode
            ? 0
            : 1;
        const rate = Number(item.ratePerUnit) || 0;
        const discPercent = Number(item.discountPercent) || 0;
        const taxPercent = Number(item.taxPercent) || 0;

        const rawTotal = qty * rate;
        const discount = rawTotal * (discPercent / 100);
        const afterDiscount = rawTotal - discount;
        const tax = afterDiscount * (taxPercent / 100);
        const lineTotal = afterDiscount + tax;

        subtotal += rawTotal;
        discountTotal += discount;
        taxTotal += tax;

        return {
          fruitName: item.fruitName || req.body.fruitName || 'Assorted Fruits',
          category: item.category || 'Fresh Fruits',
          varietyGrade: item.varietyGrade || 'Grade A',
          quantity: qty,
          unit: item.unit || (isSupplyMode ? 'BOX' : 'KG'),
          ratePerUnit: rate,
          discountPercent: discPercent,
          taxPercent: taxPercent,
          lineTotal: lineTotal > 0 ? lineTotal : (parsedItems.length === 1 && enteredGrandTotal > 0 ? enteredGrandTotal : 0),
        };
      });
    } else {
      const fruitDesc = req.body.fruitName || req.body.itemDescription || 'Wholesale Fruit Procurement';
      processedItems = [
        {
          fruitName: fruitDesc,
          category: 'Fresh Fruits',
          varietyGrade: isSupplyMode ? 'Awaiting Vehicle & Box Grading' : 'Standard Procurement',
          quantity: isSupplyMode ? 0 : 1,
          unit: isSupplyMode ? 'BOX' : 'CONSIGNMENT',
          ratePerUnit: enteredGrandTotal,
          discountPercent: 0,
          taxPercent: 0,
          lineTotal: enteredGrandTotal,
        },
      ];
      subtotal = enteredGrandTotal;
    }

    const calculatedGrandTotal = subtotal - discountTotal + taxTotal;
    const grandTotal =
      manualGrandTotal !== undefined && manualGrandTotal !== null && manualGrandTotal !== ''
        ? Number(manualGrandTotal)
        : totalAmount !== undefined && totalAmount !== null && totalAmount !== ''
        ? Number(totalAmount)
        : calculatedGrandTotal;

    const advance = Number(advanceAmount) || 0;
    const pending = pendingAmount !== undefined && pendingAmount !== null && pendingAmount !== ''
      ? Number(pendingAmount)
      : Math.max(0, grandTotal - advance);
    const isVendorUser = req.user?.role === 'VENDOR';
    const isEmployee = req.user?.role === 'EMPLOYEE';
    const isCD =
      isEmployee ||
      req.body.isCD === true ||
      req.body.isCD === 'true' ||
      req.body.type === 'CD' ||
      req.query.type === 'CD';

    const shouldSubmit =
      submitForApproval === true ||
      submitForApproval === 'true' ||
      String(submitForApproval).toLowerCase() === 'true';
    const approveImmediately =
      !isVendorUser &&
      !isEmployee &&
      ['ADMIN', 'ACCOUNTANT'].includes(req.user?.role || '') &&
      (req.body.approveImmediately === true || (isSupplyMode && !isCD && shouldSubmit));
    const initialStatus = approveImmediately
      ? 'APPROVED'
      : isVendorUser
      ? 'PENDING_APPROVAL'
      : shouldSubmit
      ? 'PENDING_APPROVAL'
      : 'DRAFT';

    // Extract upfront payment proof if provided
    const paymentProofUrl = req.file
      ? `/uploads/${req.file.filename}`
      : req.body.paymentProofUrl
      ? String(req.body.paymentProofUrl).trim()
      : null;

    const baseProofNotes = req.body.paymentProofNotes
      ? String(req.body.paymentProofNotes).trim()
      : paymentProofUrl
      ? `${req.body.paymentMode || 'Payment'} proof attached at CD creation`
      : null;

    const initialProofs = paymentProofUrl ? [{
      id: `prf_init_${Date.now()}`,
      url: paymentProofUrl,
      amount: advance > 0 ? advance : grandTotal,
      paymentMode: req.body.paymentMode || 'PHONEPE_UPI',
      reference: (req.body.reference || req.body.paymentReference || '').trim(),
      notes: baseProofNotes || 'Upfront payment proof attached at CD creation',
      submittedBy: req.user?.name || 'Staff',
      submittedAt: new Date().toISOString(),
      verified: false,
      remainingDue: pending,
    }] : [];

    const paymentProofNotes = initialProofs.length > 0
      ? JSON.stringify({ adminVerified: false, proofs: initialProofs })
      : baseProofNotes || null;

    // Strict Enforcement: Payment proof image is strictly mandatory for Customer Due creation
    if (isCD && !paymentProofUrl && (isEmployee || advance > 0)) {
      return res.status(400).json({
        error: `Payment proof image (PhonePe screenshot, Cash bill receipt, or Bank slip) is mandatory for Customer Due creation.`,
      });
    }

    // Resolve vendorProfileId if supplier is a registered Vendor (supplierCode starts with VND-) or user is VENDOR
    let linkedVendorProfileId: string | null = req.body.vendorProfileId || null;
    if (isVendorUser) {
      const vProf = await prisma.vendorProfile.findUnique({
        where: { userId: req.user!.id },
      });
      if (vProf) {
        linkedVendorProfileId = vProf.id;
        const sup = await prisma.supplier.findFirst({
          where: { supplierCode: vProf.vendorId },
        });
        if (sup) {
          resolvedSupplierId = sup.id;
        }
      }
    } else if (!linkedVendorProfileId && resolvedSupplierId) {
      const sup = await prisma.supplier.findUnique({
        where: { id: resolvedSupplierId },
        select: { supplierCode: true },
      });
      if (sup?.supplierCode && sup.supplierCode.startsWith('VND-')) {
        const vProf = await prisma.vendorProfile.findUnique({
          where: { vendorId: sup.supplierCode },
          select: { id: true },
        });
        if (vProf) {
          linkedVendorProfileId = vProf.id;
        }
      }
    }

    const isVendorProcurement = Boolean(linkedVendorProfileId) || req.body.isVendor === true || isVendorUser;
    const autoAdvanceCalculated: number | null =
      isVendorProcurement && grandTotal > 0 ? Math.round(grandTotal * 0.70) : null;
    const hasExplicitAdvance =
      advanceAmount !== undefined && advanceAmount !== null && String(advanceAmount).trim() !== '';
    const finalAdvance = hasExplicitAdvance ? Math.max(0, Number(advanceAmount) || 0) : 0;
    const finalPending =
      pendingAmount !== undefined && pendingAmount !== null && pendingAmount !== ''
        ? Math.max(0, Number(pendingAmount) || 0)
        : Math.max(0, grandTotal - finalAdvance);

    if (processedItems.length === 1 && processedItems[0].lineTotal === 0 && grandTotal > 0) {
      processedItems[0].lineTotal = grandTotal;
      processedItems[0].ratePerUnit = grandTotal / (processedItems[0].quantity || 1);
    }

    const effectiveSubtotal = subtotal > 0 ? subtotal : grandTotal;

    const isVendorPO = isVendorUser || Boolean(linkedVendorProfileId) || req.body.isVendor === true;
    const poCreatorRole = isVendorPO ? 'VENDOR' : (req.user?.role === 'ADMIN' ? 'ADMIN' : req.user?.role || 'ADMIN');
    const commDetails = calculatePOCommission(grandTotal, poCreatorRole);

    // Concurrency-safe atomic transaction with unique constraint collision retry loop
    let newPO: any = null;
    let attempts = 0;
    const maxAttempts = 5;

    while (!newPO && attempts < maxAttempts) {
      attempts++;
      try {
        newPO = await prisma.$transaction(async (tx) => {
          const isEmployee = req.user?.role === 'EMPLOYEE';
          const isCD = isEmployee || req.body.isCD === true || req.body.type === 'CD' || req.query.type === 'CD';
          const poNumber = isCD ? await generateNextCDNumber(tx) : await generateNextPONumber(tx);

          return await tx.purchaseOrder.create({
            data: {
              poNumber,
              poDate: poDate ? new Date(poDate) : new Date(),
              expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : null,
              supplierId: resolvedSupplierId,
              vendorProfileId: linkedVendorProfileId,
              autoAdvanceCalculated,
              createdById: req.user!.id,
              creatorRole: commDetails.creatorRole,
              safalCommissionRate: commDetails.safalCommissionRate,
              safalCommissionAmount: commDetails.safalCommissionAmount,
              apmcCommissionRate: commDetails.apmcCommissionRate,
              apmcCommissionAmount: commDetails.apmcCommissionAmount,
              totalCommissionAmount: commDetails.totalCommissionAmount,
              netPayableAmount: commDetails.netPayableAmount,
              commissionSettlementRule: commDetails.commissionSettlementRule,
              deliveryAddress,
              orderPersonPlace: personPlace || null,
              paymentTerms,
              notes: [
                req.body.orderPersonName ? `Order Taken By: ${String(req.body.orderPersonName).trim()}` : '',
                personPlace ? `Area: ${personPlace}` : '',
                notes ? String(notes).trim() : '',
              ].filter(Boolean).join(' | ') || null,
              subtotal: effectiveSubtotal,
              discountTotal,
              taxTotal,
              grandTotal,
              advanceAmount: finalAdvance,
              pendingAmount: finalPending,
              paymentProofUrl: paymentProofUrl || null,
              paymentProofNotes: paymentProofNotes || null,
              status: initialStatus,
              dispatchStatus: isSupplyMode && !isCD ? 'PENDING_DISPATCH' : undefined,
              items: {
                create: processedItems,
              },
              statusHistory: {
                create: {
                  status: initialStatus,
                  changedById: req.user!.id,
                  comment: shouldSubmit
                    ? `Created and submitted for approval${paymentProofUrl ? ` [Proof Attached: ${paymentProofUrl}]` : ''}`
                    : 'Saved as draft',
                },
              },
              financialRecord: {
                create: {
                  financialStatus: 'PENDING_COST_DATA',
                },
              },
            },
            include: {
              supplier: true,
              vendorProfile: true,
              items: true,
            },
          });
        });
      } catch (err: any) {
        if (err.code === 'P2002' && attempts < maxAttempts) {
          console.warn(`Concurrent PO numbering collision caught on attempt ${attempts}. Automatically incrementing next PO number...`);
          continue;
        }
        throw err;
      }
    }

    // Create Notification if submitted for approval or created by Vendor
    if (shouldSubmit || isVendorUser) {
      const isCD = newPO.poNumber.startsWith('CD/');
      await prisma.notification.create({
        data: {
          recipientRole: 'ADMIN',
          title: isVendorUser
            ? 'New Vendor Supply PO Created'
            : isCD
            ? `New CD Awaiting Approval: ${newPO.poNumber}`
            : `New PO Awaiting Approval: ${newPO.poNumber}`,
          message: `${newPO.poNumber} from ${newPO.supplier.name} for ₹${grandTotal.toLocaleString('en-IN')} submitted by ${req.user!.name}${newPO.paymentProofUrl ? ' (Payment proof attached for verification)' : ''}`,
          type: 'ACTION_REQUIRED',
          linkUrl: isVendorUser
            ? `/vendors?poId=${newPO.id}`
            : `/purchase-orders/${newPO.id}?type=${isCD ? 'CD' : 'PO'}${newPO.paymentProofUrl ? '&proof=true' : ''}`,
        },
      });
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: submitForApproval ? 'PO_SUBMITTED' : 'PO_DRAFT_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: newPO.id,
      details: `${newPO.poNumber} created (${initialStatus}) for ₹${grandTotal}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PO_CREATED', entityId: newPO.id, metadata: { poNumber: newPO.poNumber } });
    return res.status(201).json(newPO);
  } catch (error) {
    console.error('Error creating purchase order:', error);
    return res.status(500).json({ error: 'Failed to create purchase order' });
  }
}

export async function submitPurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: { supplier: true },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
    }

    if (po.status !== 'DRAFT' && po.status !== 'REJECTED') {
      return res.status(400).json({ error: `Cannot submit PO in '${po.status}' status` });
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'PENDING_APPROVAL',
        rejectionReason: null,
        statusHistory: {
          create: {
            status: 'PENDING_APPROVAL',
            changedById: req.user!.id,
            comment: 'Submitted for Admin approval',
          },
        },
      },
    });

    const isCD = po.poNumber.startsWith('CD/');
    await prisma.notification.create({
      data: {
        recipientRole: 'ADMIN',
        title: isCD ? `CD Submitted for Approval: ${po.poNumber}` : `PO Submitted for Approval: ${po.poNumber}`,
        message: `${po.poNumber} has been submitted by ${req.user!.name}`,
        type: 'ACTION_REQUIRED',
        linkUrl: `/purchase-orders/${po.id}?type=${isCD ? 'CD' : 'PO'}`,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: 'PO_SUBMITTED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `${po.poNumber} submitted for approval`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({ type: 'PO_APPROVED', entityId: updated.id, metadata: { poNumber: updated.poNumber } });
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to submit purchase order' });
  }
}

export async function approvePurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const po = await prisma.purchaseOrder.findUnique({ where: { id } });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
    }

    if (po.status !== 'PENDING_APPROVAL') {
      return res.status(400).json({ error: `Cannot approve PO in '${po.status}' status` });
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'OPEN',
        approvedById: req.user!.id,
        statusHistory: {
          create: {
            status: 'OPEN',
            changedById: req.user!.id,
            comment: 'Approved by Admin - Status changed to Open',
          },
        },
      },
    });

    // Notify creator
    await prisma.notification.create({
      data: {
        userId: po.createdById,
        title: 'Purchase Order Approved',
        message: `Your Purchase Order ${po.poNumber} has been approved by Admin and is now Open.`,
        type: 'SUCCESS',
        linkUrl: `/purchase-orders/${po.id}`,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'PO_APPROVED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `${po.poNumber} approved`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({ type: 'PO_APPROVED', entityId: updated.id, metadata: { poNumber: updated.poNumber } });
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to approve purchase order' });
  }
}

export async function rejectPurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({ error: 'Rejection reason is required' });
    }

    const po = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'REJECTED',
        rejectionReason: reason,
        statusHistory: {
          create: {
            status: 'REJECTED',
            changedById: req.user!.id,
            comment: `Rejected: ${reason}`,
          },
        },
      },
    });

    // Resolve vendor recipient
    let vendorUserId = po.createdById;
    if (po.vendorProfileId) {
      const vProfile = await prisma.vendorProfile.findUnique({
        where: { id: po.vendorProfileId },
        select: { userId: true },
      });
      if (vProfile?.userId) {
        vendorUserId = vProfile.userId;
      }
    }

    const notifyUserIds = Array.from(new Set([po.createdById, vendorUserId].filter(Boolean)));
    for (const targetId of notifyUserIds) {
      await prisma.notification.create({
        data: {
          userId: targetId,
          title: 'Safal Rejected Your Order',
          message: `Safal rejected your order ${po.poNumber}. Reason: ${reason}`,
          type: 'WARNING',
          linkUrl: `/purchase-orders/${po.id}`,
        },
      });
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'PO_REJECTED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `${po.poNumber} rejected: ${reason}`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({ type: 'PO_REJECTED', entityId: updated.id, metadata: { poNumber: updated.poNumber } });
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to reject purchase order' });
  }
}

export async function closePurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        financialRecord: true,
        closureAdjustment: true,
        supplier: true,
        vendorProfile: {
          include: {
            user: true,
          },
        },
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    // Section 1 & 7: Only authorized Admin users can close purchase orders or write off balances
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({
        error: 'Access denied: Only authorized Admin users can close Purchase Orders or approve loss write-offs.',
      });
    }

    // Section 7: Prevent duplicate closure
    if (po.status === 'CLOSED') {
      return res.status(400).json({
        error: `Purchase Order ${po.poNumber} is already closed. Duplicate closure is prohibited. Use "Edit Closed PO" if an authorized correction is required.`,
      });
    }

    const grandTotal = Number(po.grandTotal);
    const clearedAmount = Number(po.advanceAmount || 0);
    const dueBeforeClosure = Math.max(0, grandTotal - clearedAmount);

    const {
      closureAction = dueBeforeClosure === 0 ? 'CLOSE_FULLY_SETTLED' : 'CLOSE_WRITE_OFF',
      adjustmentCategory = 'PO_CLOSURE_WRITE_OFF',
      closureRemarks = '',
      confirmWriteOff = true,
    } = req.body || {};

    // Validate closure action rules
    if (closureAction === 'CLOSE_FULLY_SETTLED') {
      if (dueBeforeClosure > 0) {
        return res.status(400).json({
          error: `Cannot close as Fully Settled: An unpaid balance of ₹${dueBeforeClosure.toLocaleString('en-IN')} remains on ${po.poNumber}. Record full payment first, or select "Close & Write Off Balance" with Admin approval.`,
          dueBeforeClosure,
        });
      }
    } else if (closureAction === 'CLOSE_WRITE_OFF') {
      // Authorized admin closing with write-off
    } else {
      return res.status(400).json({
        error: `Invalid closure action '${closureAction}'. Allowed actions: 'CLOSE_WRITE_OFF' or 'CLOSE_FULLY_SETTLED'.`,
      });
    }

    const isWriteOff = closureAction === 'CLOSE_WRITE_OFF' && dueBeforeClosure > 0;
    const writeOffLossAmount = isWriteOff ? dueBeforeClosure : 0;
    const finalClosureType = isWriteOff ? 'WRITE_OFF_BALANCE' : 'FULLY_SETTLED';
    const finalCategory = isWriteOff ? adjustmentCategory : null;
    const finalRemarks = String(closureRemarks || (isWriteOff ? 'Closed with balance write-off loss adjustment' : 'Closed as fully settled')).trim();

    // Section 4: Create separate closure adjustment record whenever remaining due is written off
    let adjustmentRecord = null;
    if (isWriteOff) {
      adjustmentRecord = await prisma.purchaseOrderClosureAdjustment.create({
        data: {
          purchaseOrderId: po.id,
          poNumber: po.poNumber,
          supplierName: po.supplier?.name || 'Wholesale Supplier',
          originalPOAmount: grandTotal,
          clearedAmount: clearedAmount,
          dueBeforeClosure: dueBeforeClosure,
          adjustmentAmount: writeOffLossAmount,
          adjustmentCategory: finalCategory || 'PO_CLOSURE_WRITE_OFF',
          reason: finalRemarks,
          closureDate: new Date(),
          closedById: req.user!.id,
          closedByName: req.user!.name || 'Admin',
        },
      });
    }

    const auditComment = isWriteOff
      ? `Closed by ${req.user!.name}. Remaining balance of ₹${dueBeforeClosure.toLocaleString('en-IN')} written off as accounting loss (${finalCategory}). Reason: ${finalRemarks}`
      : `Closed by ${req.user!.name} as fully settled (₹0 balance). ${finalRemarks}`;

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'CLOSED',
        pendingAmount: 0, // Outstanding due is strictly ₹0 after closure adjustment
        dueBeforeClosure: dueBeforeClosure,
        closureLossAmount: writeOffLossAmount,
        closureType: finalClosureType,
        closedById: req.user!.id,
        closedAt: new Date(),
        closureRemarks: finalRemarks,
        closureAdjustmentCategory: finalCategory,
        dispatchStatus: 'DELIVERED_AT_HUB',
        paymentProofNotes: po.paymentProofNotes
          ? po.paymentProofNotes.includes('[ADMIN_VERIFIED]')
            ? po.paymentProofNotes
            : `${po.paymentProofNotes} [ADMIN_VERIFIED by ${req.user!.name || 'Admin'} on closure]`
          : `[ADMIN_VERIFIED by ${req.user!.name || 'Admin'} on closure]`,
        statusHistory: {
          create: {
            status: 'CLOSED',
            changedById: req.user!.id,
            comment: auditComment,
          },
        },
      },
      include: {
        closureAdjustment: true,
        closedBy: { select: { id: true, name: true, role: true } },
      },
    });

    // Notify Vendor if this is a vendor consignment PO
    if (po.vendorProfile?.user?.id) {
      await prisma.notification.create({
        data: {
          userId: po.vendorProfile.user.id,
          recipientRole: 'VENDOR',
          title: `Consignment Cleared: ${po.poNumber}`,
          message: isWriteOff
            ? `Consignment PO ${po.poNumber} has been closed by Admin with settlement adjustment. Status in your dashboard is now Cleared ✓.`
            : `Consignment PO ${po.poNumber} has been verified and cleared by Admin as fully settled. Status in your dashboard is now Cleared ✓.`,
          type: 'SUCCESS',
          linkUrl: `/dashboard`,
        },
      });
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: isWriteOff ? 'PO_CLOSED_WITH_WRITE_OFF' : 'PO_CLOSED_FULLY_SETTLED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `${po.poNumber} closed: Action=${finalClosureType}, LossAdjustment=₹${writeOffLossAmount}, Cleared=₹${clearedAmount}, Reason=${finalRemarks}`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({ type: 'PO_CLOSED', entityId: updated.id, metadata: { poNumber: updated.poNumber } });
    return res.json({
      message: isWriteOff
        ? `Purchase Order ${po.poNumber} closed successfully. Outstanding due set to ₹0 and ₹${writeOffLossAmount.toLocaleString('en-IN')} recorded as realized loss adjustment.`
        : `Purchase Order ${po.poNumber} closed successfully as fully settled.`,
      order: updated,
      adjustment: adjustmentRecord,
    });
  } catch (error: any) {
    console.error('Error closing purchase order:', error);
    return res.status(500).json({ error: error?.message || 'Failed to close purchase order' });
  }
}

/**
 * Section 3: Admin-Only Edit Option for Closed POs
 * - Only authorized Admin can edit closed PO records
 * - Any change affecting financial amounts requires a mandatory reason
 * - Maintains before-and-after values in correctionHistory and audit logs
 */
export async function editClosedPurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;

    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({
        error: 'Access denied: Only authorized Admin users can edit closed Purchase Orders.',
      });
    }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        closureAdjustment: true,
        supplier: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (po.status !== 'CLOSED') {
      return res.status(400).json({
        error: 'This purchase order is not closed. Regular edit should be used for open orders.',
      });
    }

    const {
      adjustmentAmount,
      adjustmentCategory,
      closureRemarks,
      correctionReason,
    } = req.body || {};

    const oldLoss = Number(po.closureLossAmount || 0);
    const hasFinancialChange = adjustmentAmount !== undefined && Number(adjustmentAmount) !== oldLoss;

    // Strict Rule: Any change affecting financial amounts must require a reason
    if (hasFinancialChange && (!correctionReason || String(correctionReason).trim().length < 3)) {
      return res.status(400).json({
        error: 'A specific correction reason (at least 3 characters) is strictly required when modifying financial adjustment amounts on a closed PO.',
      });
    }

    const newLoss = adjustmentAmount !== undefined ? Math.max(0, Number(adjustmentAmount)) : oldLoss;
    const newCategory = adjustmentCategory ? String(adjustmentCategory).trim() : (po.closureAdjustmentCategory || 'PO_CLOSURE_WRITE_OFF');
    const newRemarks = closureRemarks !== undefined ? String(closureRemarks).trim() : (po.closureRemarks || '');

    // Maintain before-and-after values in correctionHistory
    const existingAdjustment = po.closureAdjustment;
    let updatedHistory: any[] = [];
    if (existingAdjustment?.correctionHistory && Array.isArray(existingAdjustment.correctionHistory)) {
      updatedHistory = [...existingAdjustment.correctionHistory];
    }

    if (hasFinancialChange || (adjustmentCategory && adjustmentCategory !== po.closureAdjustmentCategory)) {
      updatedHistory.push({
        editedAt: new Date().toISOString(),
        editedById: req.user!.id,
        editedByName: req.user!.name || 'Admin',
        previousAdjustmentAmount: oldLoss,
        newAdjustmentAmount: newLoss,
        previousCategory: po.closureAdjustmentCategory,
        newCategory,
        reason: correctionReason ? String(correctionReason).trim() : 'Administrative correction',
      });
    }

    // Upsert or update closureAdjustment
    if (existingAdjustment) {
      await prisma.purchaseOrderClosureAdjustment.update({
        where: { id: existingAdjustment.id },
        data: {
          adjustmentAmount: newLoss,
          adjustmentCategory: newCategory,
          reason: newRemarks || existingAdjustment.reason,
          correctionHistory: updatedHistory,
        },
      });
    } else if (newLoss > 0) {
      await prisma.purchaseOrderClosureAdjustment.create({
        data: {
          purchaseOrderId: po.id,
          poNumber: po.poNumber,
          supplierName: po.supplier?.name || 'Wholesale Supplier',
          originalPOAmount: po.grandTotal,
          clearedAmount: po.advanceAmount,
          dueBeforeClosure: po.dueBeforeClosure || newLoss,
          adjustmentAmount: newLoss,
          adjustmentCategory: newCategory,
          reason: newRemarks || 'Authorized Admin write-off correction',
          closureDate: po.closedAt || new Date(),
          closedById: req.user!.id,
          closedByName: req.user!.name || 'Admin',
          correctionHistory: updatedHistory,
        },
      });
    }

    const updatedPO = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        closureLossAmount: newLoss,
        closureAdjustmentCategory: newCategory,
        closureRemarks: newRemarks,
        pendingAmount: 0, // Current due remains strictly 0
        closureType: newLoss > 0 ? 'WRITE_OFF_BALANCE' : 'FULLY_SETTLED',
      },
      include: {
        closureAdjustment: true,
        closedBy: { select: { id: true, name: true, role: true } },
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'PO_CLOSED_CORRECTED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Closed PO ${po.poNumber} corrected by Admin. Loss changed from ₹${oldLoss} to ₹${newLoss}. Category: ${newCategory}. Reason: ${correctionReason || 'Admin updated remarks'}`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({ type: 'PO_CLOSED_CORRECTED', entityId: po.id, metadata: { poNumber: po.poNumber } });

    return res.json({
      message: `Closed PO ${po.poNumber} updated successfully.`,
      order: updatedPO,
    });
  } catch (error: any) {
    console.error('editClosedPurchaseOrder error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to edit closed purchase order' });
  }
}

export async function verifyDuePaymentProof(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const { notes } = req.body;

    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Access denied: Admin or Accountant approval is required to verify payment proofs' });
    }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        createdBy: true,
        vendorProfile: {
          include: {
            user: true,
          },
        },
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order / Customer Due not found' });
    }

    const grandTotal = Number(po.grandTotal);
    const advance = Number(po.advanceAmount || 0);
    const pending = Math.max(0, grandTotal - advance);

    const isFullyPaid = pending <= 0;
    const newStatus = isFullyPaid ? 'CLOSED' : 'OPEN';

    const existingProofs = extractPaymentProofs(po);
    const updatedProofs = existingProofs.map((prf) => ({
      ...prf,
      verified: true,
      verifiedBy: req.user?.name || 'Admin',
      verifiedAt: new Date().toISOString(),
    }));

    const adminStamp = `[ADMIN_VERIFIED by ${req.user.name || 'Admin'} on ${new Date().toLocaleDateString('en-GB')}]`;
    const cleanNotes = (po.paymentProofNotes || '').replace(/\[ADMIN_VERIFIED[^\]]*\]/g, '').trim();
    const updatedNotesPayload = {
      adminVerified: true,
      stamp: adminStamp,
      verifiedBy: req.user.name || 'Admin',
      verifiedAt: new Date().toISOString(),
      notes: notes ? String(notes).trim() : cleanNotes,
      proofs: updatedProofs,
    };
    const updatedNotes = JSON.stringify(updatedNotesPayload);

    const auditComment = isFullyPaid
      ? `Payment proof verified by Admin (${req.user.name || 'Admin'}). Remaining Due is ₹0. Order formally marked CLOSED.`
      : `Payment installment verified and approved by Admin (${req.user.name || 'Admin'}). Cleared: ₹${advance.toLocaleString('en-IN')}, Remaining Due: ₹${pending.toLocaleString('en-IN')}. Status remains OPEN.`;

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: newStatus,
        paymentProofNotes: updatedNotes,
        statusHistory: {
          create: {
            status: newStatus,
            changedById: req.user.id,
            comment: auditComment,
          },
        },
      },
      include: {
        supplier: true,
        createdBy: true,
        items: true,
        financialRecord: true,
        statusHistory: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    clearDashboardCache();

    // Notify employee / creator
    if (po.createdById && req.user.id !== po.createdById) {
      try {
        await prisma.notification.create({
          data: {
            userId: po.createdById,
            title: isFullyPaid
              ? `Customer Due Settled & Closed: ${po.poNumber}`
              : `Payment Approved by Admin: ${po.poNumber}`,
            message: isFullyPaid
              ? `Your payment on ${po.poNumber} has been verified and the Customer Due is now formally CLOSED!`
              : `Admin verified your payment on ${po.poNumber}. Cleared: ₹${advance.toLocaleString('en-IN')}, Remaining Due: ₹${pending.toLocaleString('en-IN')}.`,
            linkUrl: `/purchase-orders/${po.id}?type=${po.poNumber.startsWith('CD/') ? 'CD' : 'PO'}`,
          },
        });
      } catch (e) {
        console.warn('Could not dispatch notification:', e);
      }
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name || 'Admin',
      userRole: req.user.role || 'ADMIN',
      action: isFullyPaid ? 'PO_CLOSED' : 'PO_PAYMENT_VERIFIED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: auditComment,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PO_STATUS_CHANGED', entityId: updated.id, metadata: { poNumber: updated.poNumber, status: newStatus } });
    return res.json({ ...updated, paymentProofs: updatedProofs });
  } catch (error) {
    console.error('Error verifying payment proof:', error);
    return res.status(500).json({ error: 'Failed to verify payment proof' });
  }
}

export async function updateFinancialRecords(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const {
      verifiedCost,
      costNotes,
      allocatedTransportCost = 0,
      allocatedLaborCost = 0,
      linkedRevenue,
      revenueNotes,
    } = req.body;

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: { financialRecord: true },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
    }

    const cost = verifiedCost !== undefined && verifiedCost !== null ? Number(verifiedCost) : null;
    const transport = Number(allocatedTransportCost) || 0;
    const labor = Number(allocatedLaborCost) || 0;
    const rev = linkedRevenue !== undefined && linkedRevenue !== null ? Number(linkedRevenue) : null;

    let totalAssociatedCost: number | null = null;
    let realizedProfitLoss: number | null = null;
    let financialStatus: any = 'NOT_CALCULATED';

    if (cost !== null && rev !== null) {
      totalAssociatedCost = cost + transport + labor;
      realizedProfitLoss = rev - totalAssociatedCost;
      if (realizedProfitLoss > 0) {
        financialStatus = 'PROFIT';
      } else if (realizedProfitLoss < 0) {
        financialStatus = 'LOSS';
      } else {
        financialStatus = 'BREAK_EVEN';
      }
    } else if (cost !== null && rev === null) {
      financialStatus = 'PENDING_SALES_DATA';
    } else if (cost === null && rev !== null) {
      financialStatus = 'PENDING_COST_DATA';
    } else {
      financialStatus = 'NOT_CALCULATED';
    }

    let finalRevenueNotes = revenueNotes;
    if (po.financialRecord?.revenueNotes && po.financialRecord.revenueNotes.startsWith('{')) {
      try {
        const parsed = JSON.parse(po.financialRecord.revenueNotes);
        parsed.pnlNotes = revenueNotes || parsed.pnlNotes;
        parsed.mandiRealizationRevenue = rev;
        parsed.realizedProfitLoss = realizedProfitLoss;
        parsed.financialStatus = financialStatus;
        finalRevenueNotes = JSON.stringify(parsed);
      } catch {}
    }

    const updatedRecord = await prisma.purchaseOrderFinancialRecord.upsert({
      where: { purchaseOrderId: id },
      create: {
        purchaseOrderId: id,
        verifiedCost: cost,
        costNotes: costNotes || null,
        allocatedTransportCost: transport,
        allocatedLaborCost: labor,
        linkedRevenue: rev,
        revenueNotes: finalRevenueNotes,
        realizedProfitLoss,
        financialStatus,
        updatedById: req.user!.id,
      },
      update: {
        verifiedCost: cost,
        ...(costNotes !== undefined ? { costNotes } : {}),
        allocatedTransportCost: transport,
        allocatedLaborCost: labor,
        linkedRevenue: rev,
        revenueNotes: finalRevenueNotes || po.financialRecord?.revenueNotes,
        realizedProfitLoss,
        financialStatus,
        updatedById: req.user!.id,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: 'PO_FINANCIALS_UPDATED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `${po.poNumber} financial results updated: Result=${realizedProfitLoss ?? 'Pending'}, Status=${financialStatus}`,
      ipAddress: req.ip,
    });

    return res.json(updatedRecord);
  } catch (error) {
    console.error('Error updating PO financials:', error);
    return res.status(500).json({ error: 'Failed to update financial records' });
  }
}

export async function downloadPurchaseOrderPDF(req: AuthRequest, res: Response) {
  try {
    const rawId = req.params.id || (req.params as any)[0] || '';
    let id = decodeURIComponent(rawId).trim();
    if (id.endsWith('/pdf')) {
      id = id.slice(0, -4).trim();
    }
    const po = await prisma.purchaseOrder.findFirst({
      where: {
        OR: [
          { id },
          { poNumber: id },
          { poNumber: { equals: id, mode: 'insensitive' } },
        ],
      },
      include: {
        supplier: true,
        vendorProfile: true,
        createdBy: true,
        items: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
    }

    if (req.user?.role === 'VENDOR') {
      const isVendorOwner = po.createdById === req.user.id || (po.vendorProfileId && po.vendorProfileId === req.user.vendorProfile?.id);
      if (!isVendorOwner) {
        return res.status(403).json({ error: 'Access denied: You can only view your own purchase orders' });
      }
    }

    const adv = Number(po.advanceAmount || 0);
    const grand = Number(po.grandTotal);
    const pending = po.status === 'CLOSED' ? 0 : Math.max(0, grand - adv);
    const effectiveStatus = (pending > 0 && po.status === 'CLOSED') ? 'OPEN' : po.status;

    generatePurchaseOrderPDF(
      {
        poNumber: po.poNumber,
        poDate: new Date(po.poDate).toLocaleDateString('en-GB'),
        expectedDeliveryDate: po.expectedDeliveryDate
          ? new Date(po.expectedDeliveryDate).toLocaleDateString('en-GB')
          : null,
        supplierName: po.supplier?.name || po.vendorProfile?.businessName || (po.poNumber.startsWith('CD/') ? 'Customer' : 'Supplier Record'),
        supplierAddress: po.supplier?.address || null,
        supplierContact: po.supplier?.phone || po.supplier?.email || null,
        createdByName: po.createdBy?.name || 'Authorized Staff',
        deliveryAddress: po.deliveryAddress,
        paymentTerms: po.paymentTerms,
        advanceAmount: adv,
        pendingAmount: pending,
        notes: po.notes,
        subtotal: Number(po.subtotal),
        discountTotal: Number(po.discountTotal),
        taxTotal: Number(po.taxTotal),
        grandTotal: Number(po.grandTotal),
        status: effectiveStatus,
        items: po.items.map((i) => ({
          fruitName: i.fruitName,
          category: i.category,
          varietyGrade: i.varietyGrade,
          quantity: Number(i.quantity),
          unit: i.unit,
          ratePerUnit: Number(i.ratePerUnit),
          discountPercent: Number(i.discountPercent),
          taxPercent: Number(i.taxPercent),
          lineTotal: Number(i.lineTotal),
        })),
      },
      res
    );
  } catch (error) {
    console.error('Error generating PO PDF:', error);
    return res.status(500).json({ error: 'Failed to generate PDF' });
  }
}

export async function recordDuePayment(req: AuthRequest, res: Response) {
  try {
    const rawId = req.params.id || '';
    const cleanId = decodeURIComponent(rawId).trim();

    const {
      amount,
      paymentMode = 'BANK_TRANSFER',
      reference = '',
      notes = '',
      markClosed = false,
      newAdvanceAmount,
      newPendingAmount,
    } = req.body;

    const po = await prisma.purchaseOrder.findFirst({
      where: {
        OR: [
          { id: cleanId },
          { poNumber: cleanId },
        ],
      },
      include: { supplier: true, createdBy: true },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role === 'EMPLOYEE' && po.createdById !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: You can only record payments for your own orders' });
    }

    const grandTotal = Number(po.grandTotal);
    const currentAdvance = Number(po.advanceAmount || 0);
    const currentPending = Math.max(0, grandTotal - currentAdvance);

    let finalAdvance = currentAdvance;
    let finalPending = currentPending;
    let paymentAmount = 0;

    if (newAdvanceAmount !== undefined && newPendingAmount !== undefined) {
      finalAdvance = Number(newAdvanceAmount);
      finalPending = Math.max(0, Number(newPendingAmount));
      paymentAmount = Math.max(0, finalAdvance - currentAdvance);
    } else {
      paymentAmount = Number(amount);
      if (isNaN(paymentAmount) || paymentAmount <= 0) {
        return res.status(400).json({ error: 'A valid payment amount greater than zero is required' });
      }
      finalAdvance = currentAdvance + paymentAmount;
      finalPending = Math.max(0, grandTotal - finalAdvance);
    }

    // Strict Business Rule: A CD/PO can ONLY be formally CLOSED with ADMIN approval when pending <= 0.
    // If pending > 0 or if not closed by ADMIN, status remains OPEN.
    let newStatus = po.status;
    if (finalPending <= 0 && req.user?.role === 'ADMIN') {
      newStatus = 'CLOSED';
    } else {
      newStatus = 'OPEN';
    }

    const isCDOrder = po.poNumber.startsWith('CD/');
    const paymentProofUrl = req.file ? `/uploads/${req.file.filename}` : undefined;
    const incomingNotes = (req.body.proofNotes || notes || '').trim();

    // 1. Recover / extract existing proofs list
    const existingProofs = extractPaymentProofs(po);

    // 2. If a new proof file was uploaded, append it
    if (paymentProofUrl) {
      existingProofs.push({
        id: `prf_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        url: paymentProofUrl,
        amount: paymentAmount,
        paymentMode: paymentMode || 'PHONEPE_UPI',
        reference: reference ? reference.trim() : undefined,
        notes: incomingNotes || undefined,
        submittedBy: req.user?.name || 'Staff',
        submittedAt: new Date().toISOString(),
        verified: false,
        remainingDue: finalPending,
      });
    }

    // 3. Serialize back into paymentProofNotes as JSON
    const paymentProofNotes = JSON.stringify({
      adminVerified: false,
      notes: incomingNotes || undefined,
      proofs: existingProofs,
    });

    // Strict Mandatory Proof: CD settlements submitted by employee or on any CD record REQUIRE payment proof image
    if ((isCDOrder || req.user?.role === 'EMPLOYEE') && !paymentProofUrl && !po.paymentProofUrl) {
      return res.status(400).json({
        error: 'Buyer payment proof image (UPI screenshot, bank transfer receipt, or signed slip) is strictly mandatory for Customer Due settlements.',
      });
    }

    let comment = `Due Payment of ₹${paymentAmount.toLocaleString('en-IN')} received via ${paymentMode}.${reference ? ` Ref: ${reference}.` : ''} Remaining Due: ₹${finalPending.toLocaleString('en-IN')}.${notes ? ` Note: ${notes}` : ''}`;
    if (paymentProofUrl) {
      comment += ` [Proof Attached: ${paymentProofUrl}]`;
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        advanceAmount: finalAdvance,
        pendingAmount: finalPending,
        status: newStatus,
        ...(paymentProofUrl ? { paymentProofUrl } : {}),
        paymentProofNotes,
        statusHistory: {
          create: {
            status: newStatus,
            changedById: req.user!.id,
            comment,
          },
        },
      },
      include: {
        supplier: true,
        createdBy: true,
        items: true,
        financialRecord: true,
        statusHistory: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    clearDashboardCache();

    try {
      if (req.user?.role === 'EMPLOYEE' || paymentProofUrl) {
        await prisma.notification.create({
          data: {
            recipientRole: 'ADMIN',
            title: paymentProofUrl ? `Payment Proof Uploaded: ${po.poNumber}` : `Due Payment Recorded: ${po.poNumber}`,
            message: `${req.user?.name || 'Staff'} submitted ₹${paymentAmount.toLocaleString('en-IN')} payment for ${po.poNumber}.${paymentProofUrl ? ' Proof attached for verification.' : ''}`,
            linkUrl: `/purchase-orders/${po.id}?type=${isCDOrder ? 'CD' : 'PO'}&proof=true`,
          },
        });
      }
      if (newStatus === 'CLOSED' && po.createdById && req.user?.id !== po.createdById) {
        await prisma.notification.create({
          data: {
            userId: po.createdById,
            title: `Customer Due Settled & Closed: ${po.poNumber}`,
            message: `Your Customer Due ${po.poNumber} has been verified and marked as CLOSED by Admin.`,
            linkUrl: `/purchase-orders/${po.id}?type=${isCDOrder ? 'CD' : 'PO'}`,
          },
        });
      }
    } catch (notifErr) {
      console.warn('Failed to dispatch notification:', notifErr);
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: 'PO_DUE_PAYMENT',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Recorded ₹${paymentAmount.toLocaleString('en-IN')} due payment on ${po.poNumber}. Completed: ₹${finalAdvance.toLocaleString('en-IN')}, Remaining Due: ₹${finalPending.toLocaleString('en-IN')}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PO_DUE_PAID', entityId: updated.id, metadata: { poNumber: updated.poNumber } });
    return res.json({ ...updated, paymentProofs: existingProofs });
  } catch (error) {
    console.error('Error recording due payment:', error);
    return res.status(500).json({ error: 'Failed to record due payment' });
  }
}

export async function createDuePurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const {
      poNumber: customPONumber,
      poDate,
      supplierName,
      supplierId,
      supplierContact,
      orderPersonName,
      orderPersonPlace = '',
      grandTotal,
      advanceAmount = 0,
      pendingAmount,
      fruitName = 'Assorted Fruits Consignment',
      varietyGrade = 'Grade A',
      quantity = 1,
      unit = 'LOT',
      notes = '',
    } = req.body;

    if (!supplierName?.trim() && !supplierId) {
      return res.status(400).json({ error: 'Supplier name or ID is required' });
    }

    const total = Number(grandTotal);
    if (isNaN(total) || total <= 0) {
      return res.status(400).json({ error: 'Valid total PO amount greater than zero is required' });
    }

    const advance = Number(advanceAmount) || 0;
    const pending =
      pendingAmount !== undefined && pendingAmount !== null && pendingAmount !== ''
        ? Number(pendingAmount)
        : Math.max(0, total - advance);

    const result = await prisma.$transaction(async (tx) => {
      // 1. Resolve Supplier
      let resolvedSupplier = null;
      if (supplierId) {
        resolvedSupplier = await tx.supplier.findUnique({ where: { id: supplierId } });
      }
      if (!resolvedSupplier && supplierName?.trim()) {
        resolvedSupplier = await tx.supplier.findFirst({
          where: { name: { equals: supplierName.trim(), mode: 'insensitive' } },
        });
      }
      if (!resolvedSupplier) {
        const count = await tx.supplier.count();
        const code = `SUP-${String(count + 1).padStart(3, '0')}`;
        resolvedSupplier = await tx.supplier.create({
          data: {
            supplierCode: code,
            name: supplierName.trim(),
            phone: supplierContact || null,
            category: 'DOMESTIC',
            paymentTerms: 'NET_30',
          },
        });
      }

      // 2. Resolve PO / CD Number
      const isEmployee = req.user?.role === 'EMPLOYEE';
      const isCD = isEmployee || req.body.isCD === true || req.body.type === 'CD' || req.query.type === 'CD';
      let finalPONumber = customPONumber?.trim();
      if (finalPONumber) {
        const existing = await tx.purchaseOrder.findUnique({ where: { poNumber: finalPONumber } });
        if (existing) {
          throw new Error(
            `Order Number "${finalPONumber}" is already in use. Please enter a different number or leave blank to auto-generate.`
          );
        }
      } else {
        finalPONumber = isCD ? await generateNextCDNumber(tx) : await generateNextPONumber(tx);
      }

      const orderDateObj = poDate ? new Date(poDate) : new Date();
      const status = pending > 0 ? 'OPEN' : 'CLOSED';
      const numQty = Number(quantity) || 1;
      const rate = total / numQty;

      // Extract payment proof if uploaded
      const duePaymentProofUrl = req.file
        ? `/uploads/${req.file.filename}`
        : req.body.paymentProofUrl
        ? String(req.body.paymentProofUrl).trim()
        : null;

      const baseProofNotes = req.body.paymentProofNotes
        ? String(req.body.paymentProofNotes).trim()
        : duePaymentProofUrl
        ? `Upfront payment proof: ${req.body.paymentMode || 'Payment'}`
        : null;

      const initialProofs = duePaymentProofUrl ? [{
        id: `prf_init_${Date.now()}`,
        url: duePaymentProofUrl,
        amount: advance > 0 ? advance : total,
        paymentMode: req.body.paymentMode || 'PHONEPE_UPI',
        reference: (req.body.reference || req.body.paymentReference || '').trim(),
        notes: baseProofNotes || 'Upfront payment proof',
        submittedBy: req.user?.name || 'Staff',
        submittedAt: new Date().toISOString(),
        verified: false,
        remainingDue: pending,
      }] : [];

      const duePaymentProofNotes = initialProofs.length > 0
        ? JSON.stringify({ adminVerified: false, proofs: initialProofs })
        : baseProofNotes || null;

      // 3. Create PO
      const po = await tx.purchaseOrder.create({
        data: {
          poNumber: finalPONumber,
          poDate: orderDateObj,
          supplierId: resolvedSupplier.id,
          createdById: req.user!.id,
          orderPersonPlace: orderPersonPlace ? String(orderPersonPlace).trim() : null,
          grandTotal: total,
          subtotal: total,
          advanceAmount: advance,
          pendingAmount: pending,
          paymentProofUrl: duePaymentProofUrl || null,
          paymentProofNotes: duePaymentProofNotes || null,
          status,
          notes: [
            req.body.orderPersonName ? `Order Taken By: ${String(req.body.orderPersonName).trim()}` : '',
            notes ? String(notes).trim() : '',
            'Customer Due (CD)'
          ].filter(Boolean).join(' | '),
          items: {
            create: [
              {
                fruitName: fruitName || 'Assorted Fruits Consignment',
                category: 'Fresh Fruits',
                varietyGrade: varietyGrade || 'Grade A',
                quantity: numQty,
                unit: unit || 'LOT',
                ratePerUnit: rate,
                discountPercent: 0,
                taxPercent: 0,
                lineTotal: total,
              },
            ],
          },
          statusHistory: {
            create: {
              status,
              changedById: req.user!.id,
              comment: `Legacy Due PO entered into system. Total: ₹${total.toLocaleString('en-IN')}, Cleared: ₹${advance.toLocaleString('en-IN')}, Pending Due: ₹${pending.toLocaleString('en-IN')}.${orderPersonName ? ` Handled by: ${orderPersonName}.` : ''}`,
            },
          },
          financialRecord: {
            create: {
              financialStatus: 'NOT_CALCULATED',
            },
          },
        },
        include: {
          supplier: true,
          createdBy: true,
          items: true,
          financialRecord: true,
        },
      });

      return po;
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: 'LEGACY_DUE_PO_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: result.id,
      details: `Recorded legacy due purchase order ${result.poNumber} for supplier ${result.supplier.name}. Total: ₹${total.toLocaleString('en-IN')}, Due: ₹${pending.toLocaleString('en-IN')}`,
      ipAddress: req.ip,
    });

    return res.status(201).json(result);
  } catch (error: any) {
    console.error('Error creating due purchase order:', error);
    return res.status(500).json({ error: error.message || 'Failed to create due purchase order' });
  }
}

export async function deletePurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: { supplier: true, createdBy: true },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    // Strict Role Check: ONLY ADMIN can delete records. Employees cannot delete.
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Access denied: Only Administrators have permission to delete records' });
    }

    await prisma.purchaseOrder.delete({ where: { id } });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: 'PO_DELETED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `Purchase Order ${po.poNumber} (Supplier: ${po.supplier.name}) was deleted by ${req.user?.name || 'User'}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PO_DELETED', metadata: { poNumber: po.poNumber } });
    return res.json({ message: `Purchase Order ${po.poNumber} deleted successfully` });
  } catch (error: any) {
    console.error('Error deleting purchase order:', error);
    return res.status(500).json({ error: error.message || 'Failed to delete purchase order' });
  }
}

export async function updatePurchaseOrder(req: AuthRequest, res: Response) {
  try {
    const rawId = req.params.id || (req.params as any)[0] || '';
    const id = decodeURIComponent(rawId);
    const {
      buyerName,
      supplierName,
      customerPhone,
      orderPersonPlace,
      notes,
      expectedDeliveryDate,
      poDate,
      grandTotal,
      advanceAmount,
      pendingAmount,
      items,
      dispatchVehicleNumber,
      transporterName,
      driverPhone,
    } = req.body;

    const po = await prisma.purchaseOrder.findFirst({
      where: {
        OR: [
          { id },
          { poNumber: id },
        ],
      },
      include: { supplier: true, items: true, createdBy: true, financialRecord: true },
    });

    if (!po) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const isEmp = req.user?.role === 'EMPLOYEE';
    const isAdmin = req.user?.role === 'ADMIN';
    const isAdminOrAcc = isAdmin || req.user?.role === 'ACCOUNTANT';

    // Employee can only edit their own order
    if (isEmp && po.createdById !== req.user?.id) {
      return res.status(403).json({ error: 'Access denied: You can only edit your own orders' });
    }

    const isVehicleAttempt =
      (dispatchVehicleNumber !== undefined &&
        String(dispatchVehicleNumber || '').trim().toUpperCase() !== String(po.dispatchVehicleNumber || '').trim().toUpperCase()) ||
      (transporterName !== undefined &&
        String(transporterName || '').trim() !== String(po.transporterName || '').trim()) ||
      (driverPhone !== undefined &&
        String(driverPhone || '').trim() !== String(po.driverPhone || '').trim());

    if (!isAdmin && isVehicleAttempt) {
      return res.status(403).json({
        error: 'Access denied: Only Administrators can modify vehicle or logistics details.',
      });
    }

    const effectiveBuyerName = (buyerName || supplierName || '').trim();
    const isAmountAttempt = (
      grandTotal !== undefined && Number(grandTotal) !== Number(po.grandTotal)
    ) || (
      advanceAmount !== undefined && Number(advanceAmount) !== Number(po.advanceAmount || 0)
    ) || (
      pendingAmount !== undefined && Number(pendingAmount) !== Number(po.pendingAmount || 0)
    ) || (
      items !== undefined && Array.isArray(items)
    );

    if (isEmp && isAmountAttempt) {
      return res.status(403).json({
        error: 'Amount modification locked: Order amounts can only be modified with Admin or Accountant approval. Please request your Admin/Accountant to adjust this value.',
      });
    }

    const updateData: any = {};

    // Update buyer / supplier name and contact if provided
    if (effectiveBuyerName && effectiveBuyerName !== po.supplier.name) {
      // Check if any other purchase orders share this supplierId
      const otherOrdersCount = await prisma.purchaseOrder.count({
        where: {
          supplierId: po.supplierId,
          id: { not: po.id },
        },
      });

      if (otherOrdersCount === 0) {
        // Only this order uses this supplier, so safe to update in place
        await prisma.supplier.update({
          where: { id: po.supplierId },
          data: {
            name: effectiveBuyerName,
            phone: customerPhone || po.supplier.phone,
          },
        });
      } else {
        // Other orders share this supplier! Do NOT rename the shared supplier.
        // Look up if a supplier with the new name already exists or create a new one.
        let targetSupplier = await prisma.supplier.findFirst({
          where: { name: { equals: effectiveBuyerName, mode: 'insensitive' } },
        });

        if (!targetSupplier) {
          const supCount = await prisma.supplier.count();
          const supplierCode = `SUP-${String(supCount + 1).padStart(3, '0')}`;
          const isCDOrder = po.poNumber.startsWith('CD/') || po.supplier?.category === 'Customer Due';
          targetSupplier = await prisma.supplier.create({
            data: {
              name: effectiveBuyerName,
              supplierCode,
              phone: customerPhone || po.supplier?.phone,
              category: isCDOrder ? 'Customer Due' : 'Wholesale Fruits',
              paymentTerms: po.supplier?.paymentTerms || 'Custom',
              status: 'ACTIVE',
            },
          });
        }
        updateData.supplierId = targetSupplier.id;
      }
    }
    if (orderPersonPlace !== undefined) updateData.orderPersonPlace = orderPersonPlace ? String(orderPersonPlace).trim() : null;
    if (notes !== undefined) updateData.notes = notes ? String(notes).trim() : null;
    if (expectedDeliveryDate !== undefined) updateData.expectedDeliveryDate = expectedDeliveryDate ? new Date(expectedDeliveryDate) : null;
    if (poDate !== undefined && poDate) updateData.poDate = new Date(poDate);

    // Admin-only vehicle & logistics update + linked TruckTrip & notes synchronization
    let syncedTripsUpdated = false;
    let updatedTripIds: string[] = [];
    if (isAdmin && (dispatchVehicleNumber !== undefined || transporterName !== undefined || driverPhone !== undefined)) {
      const nextPlate =
        dispatchVehicleNumber !== undefined
          ? (String(dispatchVehicleNumber).trim() ? String(dispatchVehicleNumber).trim().toUpperCase() : null)
          : po.dispatchVehicleNumber;
      const nextCarrier =
        transporterName !== undefined
          ? (String(transporterName).trim() ? String(transporterName).trim() : null)
          : po.transporterName;
      const nextDriverPhone =
        driverPhone !== undefined
          ? (String(driverPhone).trim() ? String(driverPhone).trim() : null)
          : po.driverPhone;

      if (dispatchVehicleNumber !== undefined) updateData.dispatchVehicleNumber = nextPlate;
      if (transporterName !== undefined) updateData.transporterName = nextCarrier;
      if (driverPhone !== undefined) updateData.driverPhone = nextDriverPhone;

      if (dispatchVehicleNumber !== undefined) {
        await prisma.purchaseOrderItem.updateMany({
          where: {
            purchaseOrderId: po.id,
            quantity: 0,
            OR: [
              { varietyGrade: { startsWith: 'Awaiting Vehicle' } },
              { varietyGrade: { startsWith: 'Route Allotment Requested' } },
              { varietyGrade: { startsWith: 'Vehicle Allotted' } },
            ],
          },
          data: {
            varietyGrade: nextPlate
              ? `Vehicle Allotted (${nextPlate}) — Ready for Loading`
              : 'Awaiting Vehicle & Box Grading',
          },
        });
      }

      // Sync embedded "Vehicle Allotted: PLATE (CARRIER)" text in PO notes if present
      const baseNotes = updateData.notes !== undefined ? updateData.notes : po.notes;
      if (baseNotes && typeof baseNotes === 'string' && /Vehicle Allotted:\s*[^|.]+/i.test(baseNotes)) {
        const replacementLine = nextPlate
          ? `Vehicle Allotted: ${nextPlate}${nextCarrier ? ` (${nextCarrier})` : ''}`
          : '';
        updateData.notes = baseNotes
          .replace(/Vehicle Allotted:\s*[^|.]+(\([^)]*\))?/i, replacementLine)
          .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
          .trim() || null;
      }

      // Sync linked TruckTrip records so Live Truck Tracking & Driver links reflect immediately
      const linkedTrips = await prisma.truckTrip.findMany({
        where: { purchaseOrderId: po.id },
        select: { id: true, driverName: true },
      });
      if (linkedTrips.length > 0) {
        const tripUpdateData: any = {};
        if (nextPlate) tripUpdateData.vehicleNumber = nextPlate;
        if (driverPhone !== undefined) tripUpdateData.driverPhone = nextDriverPhone || 'Pending';
        if (Object.keys(tripUpdateData).length > 0) {
          for (const tr of linkedTrips) {
            const perTripData: any = { ...tripUpdateData };
            if (
              transporterName !== undefined &&
              nextCarrier &&
              (!tr.driverName || tr.driverName === po.transporterName || tr.driverName === 'SAFAL Cold-Chain Express')
            ) {
              perTripData.driverName = nextCarrier;
            }
            await prisma.truckTrip.update({
              where: { id: tr.id },
              data: perTripData,
            });
            updatedTripIds.push(tr.id);
          }
          syncedTripsUpdated = true;
        }
      }
    }

    if (isAdminOrAcc) {
      if (Array.isArray(items) && items.length > 0) {
        const shouldReplaceItems =
          req.body.replaceItems === true ||
          req.body.replaceItems === 'true' ||
          items.some((it: any) => !it.id);

        let computedGrandTotal = 0;
        let totalItemQty = 0;
        const cargoParts: string[] = [];

        await prisma.$transaction(async (tx) => {
          if (shouldReplaceItems) {
            const keepIds = items
              .map((it: any) => it.id)
              .filter((itemId: any) => typeof itemId === 'string' && po.items.some((e) => e.id === itemId));
            await tx.purchaseOrderItem.deleteMany({
              where: {
                purchaseOrderId: po.id,
                ...(keepIds.length > 0 ? { id: { notIn: keepIds } } : {}),
              },
            });
          }

          for (const it of items) {
            const qty = Math.max(0, Number(it.quantity) || 0);
            const rate = Math.max(0, Number(it.ratePerUnit) || 0);
            const discPercent = Number(it.discountPercent) || 0;
            const taxPercent = Number(it.taxPercent) || 0;
            const rawLine = qty * rate;
            const netLine = rawLine * (1 - discPercent / 100) * (1 + taxPercent / 100);
            const lineTotal =
              it.lineTotal !== undefined && Number(it.lineTotal) > 0 && qty === 0
                ? Number(it.lineTotal)
                : netLine > 0
                ? Math.round(netLine)
                : Number(it.lineTotal) > 0
                ? Number(it.lineTotal)
                : 0;
            computedGrandTotal += lineTotal;
            totalItemQty += qty;

            const fruitNameStr = String(it.fruitName || 'Kashmir Apples').trim();
            const gradeStr = it.varietyGrade ? String(it.varietyGrade).trim() : '';
            if (qty > 0 && cargoParts.length < 3) {
              cargoParts.push(`${fruitNameStr}${gradeStr && gradeStr !== 'Grade A' ? ` (${gradeStr})` : ''}`);
            }

            if (it.id && po.items.some((existing) => existing.id === it.id)) {
              await tx.purchaseOrderItem.update({
                where: { id: it.id },
                data: {
                  fruitName: fruitNameStr,
                  category: it.category || 'Fresh Fruits',
                  varietyGrade: gradeStr || undefined,
                  quantity: qty,
                  unit: it.unit || 'BOX',
                  ratePerUnit: rate,
                  discountPercent: discPercent,
                  taxPercent: taxPercent,
                  lineTotal,
                },
              });
            } else {
              await tx.purchaseOrderItem.create({
                data: {
                  purchaseOrderId: po.id,
                  fruitName: fruitNameStr,
                  category: it.category || 'Fresh Fruits',
                  varietyGrade: gradeStr || 'Grade A',
                  quantity: qty,
                  unit: it.unit || 'BOX',
                  ratePerUnit: rate,
                  discountPercent: discPercent,
                  taxPercent: taxPercent,
                  lineTotal,
                },
              });
            }
          }
        });

        const targetGrand = grandTotal !== undefined ? Number(grandTotal) : computedGrandTotal;
        updateData.grandTotal = targetGrand;
        updateData.subtotal = targetGrand;
        const commDetails = calculatePOCommission(targetGrand, po.creatorRole || 'ADMIN');
        updateData.safalCommissionRate = commDetails.safalCommissionRate;
        updateData.safalCommissionAmount = commDetails.safalCommissionAmount;
        updateData.apmcCommissionRate = commDetails.apmcCommissionRate;
        updateData.apmcCommissionAmount = commDetails.apmcCommissionAmount;
        updateData.totalCommissionAmount = commDetails.totalCommissionAmount;
        updateData.netPayableAmount = commDetails.netPayableAmount;
        updateData.commissionSettlementRule = commDetails.commissionSettlementRule;

        const targetAdv = advanceAmount !== undefined ? Math.max(0, Number(advanceAmount) || 0) : Number(po.advanceAmount || 0);
        updateData.advanceAmount = targetAdv;
        updateData.pendingAmount = pendingAmount !== undefined ? Math.max(0, Number(pendingAmount) || 0) : Math.max(0, targetGrand - targetAdv);

        // Sync linked TruckTrip box totals & cargo summary if a vehicle trip is already attached
        const linkedTripsForItems = await prisma.truckTrip.findMany({
          where: { purchaseOrderId: po.id },
          select: { id: true },
        });
        if (linkedTripsForItems.length > 0 && (totalItemQty > 0 || cargoParts.length > 0)) {
          for (const tr of linkedTripsForItems) {
            await prisma.truckTrip.update({
              where: { id: tr.id },
              data: {
                ...(totalItemQty > 0 ? { totalBoxes: Math.round(totalItemQty) } : {}),
                ...(cargoParts.length > 0 ? { cargoSummary: cargoParts.join(', ') } : {}),
              },
            });
            if (!updatedTripIds.includes(tr.id)) updatedTripIds.push(tr.id);
          }
          syncedTripsUpdated = true;
        }
      } else {
        if (grandTotal !== undefined) {
          const targetGrand = Number(grandTotal);
          updateData.grandTotal = targetGrand;
          updateData.subtotal = targetGrand;
          const targetAdv = advanceAmount !== undefined ? Math.max(0, Number(advanceAmount) || 0) : Number(po.advanceAmount || 0);
          updateData.advanceAmount = targetAdv;
          updateData.pendingAmount = pendingAmount !== undefined ? Math.max(0, Number(pendingAmount) || 0) : Math.max(0, targetGrand - targetAdv);
        } else if (advanceAmount !== undefined) {
          const targetAdv = Math.max(0, Number(advanceAmount) || 0);
          updateData.advanceAmount = targetAdv;
          updateData.pendingAmount = pendingAmount !== undefined ? Math.max(0, Number(pendingAmount) || 0) : Math.max(0, Number(po.grandTotal) - targetAdv);
        } else if (pendingAmount !== undefined) {
          updateData.pendingAmount = Math.max(0, Number(pendingAmount) || 0);
        }
      }

      // Sync financialRecord (costNotes & revenueNotes) so enrichment reflects the manual advance immediately
      if (po.financialRecord) {
        let existingCostNotes: any = {};
        let existingRevNotes: any = {};
        try {
          if (typeof po.financialRecord.costNotes === 'string' && po.financialRecord.costNotes.startsWith('{')) {
            existingCostNotes = JSON.parse(po.financialRecord.costNotes);
          }
        } catch {}
        try {
          if (typeof po.financialRecord.revenueNotes === 'string' && po.financialRecord.revenueNotes.startsWith('{')) {
            existingRevNotes = JSON.parse(po.financialRecord.revenueNotes);
          }
        } catch {}
        if (updateData.advanceAmount !== undefined) {
          existingCostNotes.advanceAmount = updateData.advanceAmount;
          existingCostNotes.advanceDisbursed = updateData.advanceAmount > 0;
          if (existingRevNotes && typeof existingRevNotes === 'object' && Object.keys(existingRevNotes).length > 0) {
            existingRevNotes.advanceAlreadyPaid = updateData.advanceAmount;
            if (existingRevNotes.netVendorPayable !== undefined) {
              existingRevNotes.finalBalanceDue = Math.max(0, Number(existingRevNotes.netVendorPayable) - updateData.advanceAmount);
            }
          }
        }
        await prisma.purchaseOrderFinancialRecord.update({
          where: { id: po.financialRecord.id },
          data: {
            costNotes: JSON.stringify(existingCostNotes),
            ...(Object.keys(existingRevNotes).length > 0 ? { revenueNotes: JSON.stringify(existingRevNotes) } : {}),
            verifiedCost: updateData.grandTotal !== undefined ? updateData.grandTotal : po.financialRecord.verifiedCost,
          },
        });
      }
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: updateData,
      include: { supplier: true, items: true, createdBy: true, financialRecord: true },
    });

    clearDashboardCache();

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'User',
      userRole: req.user?.role || 'UNKNOWN',
      action: 'PO_UPDATED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `Order ${updated.poNumber} updated by ${req.user?.name || 'User'}${isAmountAttempt ? ' (Amounts updated)' : ''}${isVehicleAttempt ? ` (Vehicle updated to ${updated.dispatchVehicleNumber || 'N/A'})` : ''}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({
      type: 'PO_UPDATED',
      entityId: updated.id,
      metadata: { poNumber: updated.poNumber, vehicleUpdated: isVehicleAttempt },
    });
    if (syncedTripsUpdated) {
      for (const tripId of updatedTripIds) {
        notifyLiveSync({
          type: 'TRUCK_STATUS_UPDATE',
          entityId: tripId,
          metadata: { purchaseOrderId: updated.id, vehicleNumber: updated.dispatchVehicleNumber },
        });
      }
    }
    return res.json(enrichPOWithSettlementDetails(updated));
  } catch (error: any) {
    console.error('Error updating purchase order:', error);
    return res.status(500).json({ error: error.message || 'Failed to update order' });
  }
}

/**
 * Transfer responsibility (createdById / owner) of one or multiple Customer Due (CD) entries
 * from their current Employee/Creator to another active Employee.
 * Financial totals, paid amounts, due balances, items, dates, and CD numbers remain completely untouched.
 */
export async function transferCDResponsibility(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can transfer CD responsibility between employees' });
    }

    const { poIds, poId, employeeId, targetUserId, reason } = req.body || {};
    const idsList: string[] = Array.from(
      new Set(
        (Array.isArray(poIds) && poIds.length > 0 ? poIds : poId ? [poId] : [])
          .map((x: any) => String(x || '').trim())
          .filter(Boolean)
      )
    );

    if (idsList.length === 0) {
      return res.status(400).json({ error: 'Select at least one CD entry to transfer' });
    }
    if (!employeeId?.trim() && !targetUserId?.trim()) {
      return res.status(400).json({ error: 'Select a target Sales/Field Employee to assign responsibility' });
    }

    let resolvedUser: { id: string; name: string; role: string; isActive: boolean } | null = null;
    let targetEmpLabel = '';

    if (employeeId?.trim()) {
      const emp = await prisma.employee.findUnique({
        where: { id: String(employeeId).trim() },
        include: { user: { select: { id: true, name: true, role: true, isActive: true } } },
      });
      if (!emp || emp.status !== 'ACTIVE') {
        return res.status(404).json({ error: 'Selected active Employee record not found' });
      }
      if (!emp.user || !emp.user.isActive) {
        return res.status(400).json({ error: `Employee ${emp.fullName} does not have an active user login account` });
      }
      resolvedUser = emp.user;
      targetEmpLabel = `${emp.fullName} (${emp.employeeId})`;
    } else if (targetUserId?.trim()) {
      const u = await prisma.user.findUnique({
        where: { id: String(targetUserId).trim() },
        select: { id: true, name: true, role: true, isActive: true },
      });
      if (!u || !u.isActive) {
        return res.status(404).json({ error: 'Selected active user account not found' });
      }
      resolvedUser = u;
      targetEmpLabel = u.name;
    }

    if (!resolvedUser) {
      return res.status(404).json({ error: 'Target employee account could not be resolved' });
    }

    const orders = await prisma.purchaseOrder.findMany({
      where: { id: { in: idsList } },
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        supplier: { select: { name: true } },
      },
    });

    if (orders.length === 0) {
      return res.status(404).json({ error: 'Selected CD record(s) not found' });
    }

    const foundMap = new Map(orders.map((o) => [o.id, o]));
    const failedOrders: Array<{ poId: string; poNumber?: string; reason: string }> = idsList
      .filter((id) => !foundMap.has(id))
      .map((id) => ({ poId: id, reason: 'CD record not found' }));

    const transferable = orders.filter((o) => o.createdById !== resolvedUser!.id);
    const duplicates = orders.filter((o) => o.createdById === resolvedUser!.id);

    for (const dup of duplicates) {
      failedOrders.push({
        poId: dup.id,
        poNumber: dup.poNumber,
        reason: `Already assigned to ${resolvedUser.name}`,
      });
    }

    if (transferable.length === 0) {
      return res.status(409).json({
        error:
          orders.length === 1
            ? `${orders[0].poNumber} is already under ${resolvedUser.name}'s responsibility.`
            : `All selected CDs are already under ${resolvedUser.name}'s responsibility.`,
      });
    }

    const cleanReason = reason ? String(reason).trim() : '';

    await prisma.$transaction(async (tx) => {
      for (const po of transferable) {
        const prevName = po.createdBy?.name || 'Previous Staff';
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            createdById: resolvedUser!.id,
            creatorRole: resolvedUser!.role,
          },
        });

        await tx.purchaseOrderStatusHistory.create({
          data: {
            purchaseOrderId: po.id,
            status: po.status,
            changedById: req.user!.id,
            comment: `CD Responsibility Transferred from ${prevName} to ${targetEmpLabel}${cleanReason ? ` · Reason: ${cleanReason}` : ''}`,
          },
        });
      }
    });

    // Notifications to previous owner(s) and new owner
    const prevUsersMap = new Map<string, string[]>();
    for (const po of transferable) {
      if (po.createdById && po.createdById !== resolvedUser.id) {
        const list = prevUsersMap.get(po.createdById) || [];
        list.push(po.poNumber);
        prevUsersMap.set(po.createdById, list);
      }
    }

    for (const [prevUid, cdNums] of prevUsersMap.entries()) {
      await prisma.notification.create({
        data: {
          userId: prevUid,
          title: 'CD Responsibility Transferred Out',
          message: `Admin transferred responsibility for ${cdNums.join(', ')} to ${resolvedUser.name}.${cleanReason ? ` Reason: ${cleanReason}` : ''}`,
          type: 'INFO',
        },
      });
    }

    await prisma.notification.create({
      data: {
        userId: resolvedUser.id,
        title: 'New CD Responsibility Assigned',
        message: `Admin transferred ${transferable.length} Customer Due(s) (${transferable.map((o) => o.poNumber).join(', ')}) to your responsibility. Check Customer Due (CD) to manage and collect payments.`,
        type: 'INFO',
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name || 'Admin',
      userRole: req.user.role,
      action: 'CD_RESPONSIBILITY_TRANSFERRED',
      entityType: 'PURCHASE_ORDER',
      entityId: transferable[0].id,
      details: `Transferred ${transferable.length} CD(s) [${transferable.map((o) => `${o.poNumber} (from ${o.createdBy?.name || 'Staff'})`).join(', ')}] to ${targetEmpLabel}${cleanReason ? ` · Reason: ${cleanReason}` : ''}`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({
      type: 'PO_UPDATED',
      entityId: transferable[0].id,
      metadata: {
        action: 'CD_TRANSFERRED',
        poIds: transferable.map((o) => o.id),
        newOwnerUserId: resolvedUser.id,
      },
    });

    return res.json({
      message:
        transferable.length === 1
          ? `${transferable[0].poNumber} transferred from ${transferable[0].createdBy?.name || 'Previous Staff'} to ${resolvedUser.name} cleanly.`
          : `Transferred ${transferable.length} CD(s) to ${resolvedUser.name} cleanly.${failedOrders.length > 0 ? ` (${failedOrders.length} skipped)` : ''}`,
      transferredCount: transferable.length,
      failedCount: failedOrders.length,
      failedOrders,
      targetEmployee: {
        userId: resolvedUser.id,
        name: resolvedUser.name,
        role: resolvedUser.role,
      },
    });
  } catch (error: any) {
    console.error('Error in transferCDResponsibility:', error);
    return res.status(500).json({ error: error.message || 'Failed to transfer CD responsibility' });
  }
}

export async function getCDTransferHistory(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Only Admin or Accountant can view CD transfer audit history' });
    }

    const historyRows = await prisma.purchaseOrderStatusHistory.findMany({
      where: {
        comment: { contains: 'CD Responsibility Transferred', mode: 'insensitive' },
      },
      include: {
        purchaseOrder: {
          select: {
            id: true,
            poNumber: true,
            grandTotal: true,
            pendingAmount: true,
            status: true,
            supplier: { select: { name: true } },
            createdBy: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const userIds = Array.from(new Set(historyRows.map((h) => h.changedById).filter(Boolean)));
    const actors = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const actorMap = new Map(actors.map((a) => [a.id, a.name]));

    return res.json({
      history: historyRows.map((h) => ({
        id: h.id,
        purchaseOrderId: h.purchaseOrderId,
        poNumber: h.purchaseOrder?.poNumber || h.purchaseOrderId,
        customerName: h.purchaseOrder?.supplier?.name || 'Customer',
        currentOwnerName: h.purchaseOrder?.createdBy?.name || 'Staff',
        grandTotal: Number(h.purchaseOrder?.grandTotal || 0),
        pendingAmount: Number(h.purchaseOrder?.pendingAmount || 0),
        transferredBy: actorMap.get(h.changedById) || 'Admin',
        comment: h.comment || '',
        transferredAt: h.createdAt,
      })),
    });
  } catch (error: any) {
    console.error('Error in getCDTransferHistory:', error);
    return res.status(500).json({ error: error.message || 'Failed to load CD transfer history' });
  }
}

function normalizeProofUrlPath(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  let val = String(rawUrl).trim();
  const uploadsIdx = val.indexOf('/uploads/');
  if (uploadsIdx >= 0) {
    val = val.slice(uploadsIdx);
  }
  return val.replace(/^\/api(?=\/uploads\/)/i, '').toLowerCase();
}

export async function deletePurchaseOrderProof(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const rawProofUrl = (req.body?.proofUrl ?? req.query?.proofUrl ?? '') as string;
    const rawProofId = (req.body?.proofId ?? req.query?.proofId ?? '') as string;

    if (!rawProofUrl && !rawProofId) {
      return res.status(400).json({ error: 'proofUrl or proofId is required to delete a payment proof.' });
    }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        createdBy: true,
        items: true,
        financialRecord: true,
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can delete payment proofs.' });
    }

    const extracted = extractPaymentProofs(po);
    const normReqUrl = normalizeProofUrlPath(rawProofUrl);
    const matchedProof = extracted.find(
      (p) =>
        (rawProofId && p.id === rawProofId) ||
        (normReqUrl && normalizeProofUrlPath(p.url) === normReqUrl)
    );
    const targetUrl = matchedProof?.url || rawProofUrl;
    const normTarget = normalizeProofUrlPath(targetUrl);

    const matchesTarget = (candidateUrl?: string | null, candidateId?: string | null) => {
      if (rawProofId && candidateId && candidateId === rawProofId) return true;
      if (normTarget && candidateUrl && normalizeProofUrlPath(candidateUrl) === normTarget) return true;
      return false;
    };

    const updated = await prisma.$transaction(async (tx) => {
      // 1. Update paymentProofNotes JSON proofs array
      let nextPaymentProofNotes: string | null = po.paymentProofNotes || null;
      const remainingUrls: string[] = [];

      if (po.paymentProofNotes) {
        try {
          const parsed = JSON.parse(po.paymentProofNotes);
          if (parsed && Array.isArray(parsed.proofs)) {
            parsed.proofs = parsed.proofs.filter((item: any) => !matchesTarget(item?.url, item?.id));
            for (const item of parsed.proofs) {
              if (item?.url) remainingUrls.push(item.url);
            }
            nextPaymentProofNotes = JSON.stringify(parsed);
          }
        } catch {
          // Plain text note, keep unless literally equal to URL
        }
      }

      // 2. Clean matching [Proof Attached: ...] tags from statusHistory
      for (const h of po.statusHistory || []) {
        const comment = h.comment || '';
        const proofMatch = comment.match(/\[Proof Attached:\s*([^\]]+)\]/i);
        if (proofMatch && proofMatch[1]) {
          const histUrl = proofMatch[1].trim();
          if (matchesTarget(histUrl, `prf_hist_${h.id}`)) {
            const cleanedComment = comment.replace(/\[Proof Attached:\s*[^\]]+\]/gi, '[Proof Removed]').trim();
            await tx.purchaseOrderStatusHistory.update({
              where: { id: h.id },
              data: { comment: cleanedComment },
            });
          } else if (!remainingUrls.some((u) => normalizeProofUrlPath(u) === normalizeProofUrlPath(histUrl))) {
            remainingUrls.push(histUrl);
          }
        }
      }

      // 3. Update financialRecord costNotes & revenueNotes proof arrays
      if (po.financialRecord) {
        let nextCostNotes = po.financialRecord.costNotes;
        let nextRevenueNotes = po.financialRecord.revenueNotes;

        if (nextCostNotes && typeof nextCostNotes === 'string' && nextCostNotes.trim().startsWith('{')) {
          try {
            const cn = JSON.parse(nextCostNotes);
            if (Array.isArray(cn.advanceProofUrls)) {
              cn.advanceProofUrls = cn.advanceProofUrls.filter((u: string) => !matchesTarget(u, null));
            }
            if (matchesTarget(cn.advanceProofUrl, null)) {
              cn.advanceProofUrl = Array.isArray(cn.advanceProofUrls) && cn.advanceProofUrls.length > 0 ? cn.advanceProofUrls[0] : null;
            }
            for (const u of cn.advanceProofUrls || (cn.advanceProofUrl ? [cn.advanceProofUrl] : [])) {
              if (u && !remainingUrls.some((r) => normalizeProofUrlPath(r) === normalizeProofUrlPath(u))) {
                remainingUrls.push(u);
              }
            }
            nextCostNotes = JSON.stringify(cn);
          } catch {}
        }

        if (nextRevenueNotes && typeof nextRevenueNotes === 'string' && nextRevenueNotes.trim().startsWith('{')) {
          try {
            const rn = JSON.parse(nextRevenueNotes);
            if (Array.isArray(rn.finalSettlementProofUrls)) {
              rn.finalSettlementProofUrls = rn.finalSettlementProofUrls.filter((u: string) => !matchesTarget(u, null));
            }
            if (matchesTarget(rn.finalSettlementProofUrl, null)) {
              rn.finalSettlementProofUrl =
                Array.isArray(rn.finalSettlementProofUrls) && rn.finalSettlementProofUrls.length > 0
                  ? rn.finalSettlementProofUrls[0]
                  : null;
            }
            rn.hasSafalSettlementImages = Boolean(
              (Array.isArray(rn.finalSettlementProofUrls) && rn.finalSettlementProofUrls.length > 0) ||
              rn.finalSettlementProofUrl
            );
            for (const u of rn.finalSettlementProofUrls || (rn.finalSettlementProofUrl ? [rn.finalSettlementProofUrl] : [])) {
              if (u && !remainingUrls.some((r) => normalizeProofUrlPath(r) === normalizeProofUrlPath(u))) {
                remainingUrls.push(u);
              }
            }
            nextRevenueNotes = JSON.stringify(rn);
          } catch {}
        }

        await tx.purchaseOrderFinancialRecord.update({
          where: { id: po.financialRecord.id },
          data: {
            costNotes: nextCostNotes,
            revenueNotes: nextRevenueNotes,
          },
        });
      }

      // 4. Recompute primary paymentProofUrl from remaining proofs (null if none left)
      const nextPrimaryUrl =
        po.paymentProofUrl && !matchesTarget(po.paymentProofUrl, 'prf_single') && !matchesTarget(po.paymentProofUrl, `prf_main_${po.id}`)
          ? po.paymentProofUrl
          : (remainingUrls[0] || null);

      return await tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          paymentProofUrl: nextPrimaryUrl,
          paymentProofNotes: nextPaymentProofNotes,
          statusHistory: {
            create: {
              status: po.status,
              changedById: req.user!.id,
              comment: `Payment proof removed by ${req.user?.name || 'Admin'} (${matchedProof?.notes || targetUrl || rawProofId})`,
            },
          },
        },
        include: {
          supplier: true,
          createdBy: true,
          vendorProfile: true,
          items: true,
          financialRecord: true,
          statusHistory: { orderBy: { createdAt: 'desc' } },
        },
      });
    });

    clearDashboardCache();

    await createAuditLog({
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      action: 'DELETE_PAYMENT_PROOF',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Removed payment proof (${targetUrl || rawProofId}) from ${po.poNumber}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PAYMENT_PROOF_DELETED', entityId: po.id, role: 'ADMIN', metadata: { poNumber: po.poNumber } });

    const enriched = enrichPOWithSettlementDetails(updated);
    const paymentProofs = extractPaymentProofs(updated);
    return res.json({
      message: `Payment proof removed from ${po.poNumber}.`,
      purchaseOrder: { ...enriched, paymentProofs },
      paymentProofs,
    });
  } catch (error: any) {
    console.error('Error in deletePurchaseOrderProof:', error);
    return res.status(500).json({ error: error.message || 'Failed to delete payment proof' });
  }
}



