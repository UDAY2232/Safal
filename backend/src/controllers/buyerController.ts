import { Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import { revokeUserSessions } from './authController.js';
import { generateInvoicePDF } from '../services/pdfService.js';
import { syncSalesAttributionOnVerifiedTransaction } from './salesTeamController.js';
import {
  evaluateAndAutoAssignBuyer,
  matchBuyerToFieldArea,
  resolveResponsibleEmployeeForArea,
} from '../services/areaAssignmentService.js';

function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export const BUYER_SAFAL_CHARGE_PERCENT = 0;

/**
 * Computes buyer line item totals using the exact entered rate (0% buyer charge).
 */
export function computeBuyerItemsWithSafalCharge(
  rawItems: any[],
  chargePercent: number = BUYER_SAFAL_CHARGE_PERCENT
) {
  const factor = 1 + Number(chargePercent || 0) / 100;
  let baseSubtotal = 0;
  let billedSubtotal = 0;

  const parsedItems = rawItems.map((it: any) => {
    const quantity = Number(it.quantity || 0);
    const baseRate = Number(it.rate || 0);
    if (quantity <= 0 || baseRate < 0) {
      throw new Error('All items must have positive quantity and valid rate');
    }
    const baseAmount = round2(quantity * baseRate);
    const billedRate = round2(baseRate * factor);
    const billedAmount = round2(quantity * billedRate);

    baseSubtotal = round2(baseSubtotal + baseAmount);
    billedSubtotal = round2(billedSubtotal + billedAmount);

    const { fruitName, variety } = extractFruitAndVariety(
      it.description || it.fruitName || 'Fresh Fruits',
      it.fruitName,
      it.variety
    );
    const description = it.description?.trim() || `${fruitName}${variety ? ` (${variety})` : ''}`;

    return {
      description,
      fruitName,
      variety,
      hsnCode: it.hsnCode || '08081000',
      quantity,
      unit: String(it.unit || 'BOX').toUpperCase(),
      weightKg: it.weightKg ? Number(it.weightKg) : null,
      baseRate,
      baseAmount,
      rate: billedRate,
      amount: billedAmount,
    };
  });

  const safalMarkupAmount = round2(billedSubtotal - baseSubtotal);

  return {
    parsedItems,
    baseSubtotal,
    safalMarkupRate: Number(chargePercent || 0),
    safalMarkupAmount,
    billedSubtotal,
  };
}

export function extractFruitAndVariety(
  description: string,
  explicitFruit?: string | null,
  explicitVariety?: string | null
): { fruitName: string; variety: string } {
  if (explicitFruit && explicitFruit.trim()) {
    return {
      fruitName: explicitFruit.trim(),
      variety: (explicitVariety || 'Standard').trim() || 'Standard',
    };
  }
  const raw = String(description || 'Fresh Fruits').trim();
  const parenMatch = raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (parenMatch) {
    return {
      fruitName: parenMatch[1].trim() || raw,
      variety: parenMatch[2].trim() || 'Standard',
    };
  }
  const dashSplit = raw.split(/\s+-\s+|\s+–\s+/);
  if (dashSplit.length >= 2) {
    return {
      fruitName: dashSplit[0].trim(),
      variety: dashSplit.slice(1).join(' - ').trim() || 'Standard',
    };
  }
  return {
    fruitName: raw,
    variety: (explicitVariety || 'Grade A').trim(),
  };
}

export async function generateNextBuyerCode(tx: any): Promise<string> {
  const existing = await tx.buyerProfile.findMany({
    select: { buyerCode: true },
  });
  const used = new Set(existing.map((b: any) => String(b.buyerCode || '').toUpperCase()));
  let minNum: number | null = null;
  for (const b of existing) {
    const m = String(b.buyerCode || '').match(/^BUYER-(\d+)$/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n <= 450 && (minNum === null || n < minNum)) {
        minNum = n;
      }
    }
  }
  let candidate = minNum === null ? 450 : minNum - 1;
  while (candidate >= 1 && used.has(`BUYER-${String(candidate).padStart(3, '0')}`)) {
    candidate -= 1;
  }
  if (candidate < 1) {
    let fallback = 451;
    while (used.has(`BUYER-${String(fallback).padStart(3, '0')}`)) {
      fallback += 1;
    }
    return `BUYER-${String(fallback).padStart(3, '0')}`;
  }
  return `BUYER-${String(candidate).padStart(3, '0')}`;
}

export async function generateNextInvoiceNumber(tx: any): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `INV/SF/${year}/`;
  const existing = await tx.invoice.findMany({
    where: { invoiceNumber: { startsWith: prefix } },
    select: { invoiceNumber: true },
  });
  let maxSeq = 0;
  for (const inv of existing) {
    const suffix = inv.invoiceNumber.replace(prefix, '');
    const n = parseInt(suffix, 10);
    if (!isNaN(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export async function generateNextPaymentRef(tx: any): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `PAY/SF/${year}/`;
  const existing = await tx.buyerPayment.findMany({
    where: { paymentRef: { startsWith: prefix } },
    select: { paymentRef: true },
  });
  let maxSeq = 0;
  for (const p of existing) {
    const suffix = p.paymentRef.replace(prefix, '');
    const n = parseInt(suffix, 10);
    if (!isNaN(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

export interface NormalizedTransaction {
  id: string;
  sourceType: 'INVOICE' | 'FIELD_ORDER' | 'CUSTOMER_DUE';
  billNumber: string;
  invoiceId: string | null;
  fieldOrderId: string | null;
  purchaseOrderId: string | null;
  date: string;
  dueDate: string | null;
  fruitsSummary: string;
  totalBoxes: number;
  totalWeightKg: number;
  subtotal: number;
  baseSubtotal?: number | null;
  safalMarkupRate?: number;
  safalMarkupAmount?: number;
  taxRate: number;
  taxAmount: number;
  freightShipping: number;
  totalAmount: number;
  amountPaid: number;
  outstandingBalance: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'PENDING' | 'OVERDUE';
  transactionStatus: string;
  paymentTerms: string | null;
  billProofUrl: string | null;
  notes: string | null;
  recordedBy: string | null;
  items: Array<{
    id: string;
    description: string;
    fruitName: string;
    variety: string;
    hsnCode: string | null;
    quantity: number;
    unit: string;
    boxes: number;
    weightKg: number;
    rate: number;
    amount: number;
  }>;
  payments: Array<{
    id: string;
    paymentRef: string;
    paymentDate: string;
    referenceNumber: string | null;
    amountPaid: number;
    paymentMode: string;
    proofUrl: string | null;
    recordedByName: string;
    remarks: string | null;
  }>;
}

export interface LedgerFilter {
  fromDate?: string;
  toDate?: string;
  fruit?: string;
  paymentStatus?: string;
  billNumber?: string;
  includeInternal?: boolean;
}

/**
 * Computes the authoritative, deduplicated financial ledger for a single buyer
 * directly from database Invoice, FieldSellerOrder, PurchaseOrder (CD), and BuyerPayment records.
 */
export async function buildBuyerLedger(buyerId: string, filter?: LedgerFilter) {
  const buyer = await prisma.buyerProfile.findUnique({
    where: { id: buyerId },
    include: {
      user: { select: { id: true, email: true, isActive: true, lastLoginAt: true } },
      assignedEmployee: {
        select: { id: true, employeeId: true, fullName: true, phone: true, email: true, designation: true },
      },
      fieldSeller: {
        select: { id: true, sellerCode: true, shopName: true, area: { select: { id: true, name: true } } },
      },
    },
  });

  if (!buyer) return null;

  const [invoices, fieldOrders, cdOrders, payments] = await Promise.all([
    prisma.invoice.findMany({
      where: { buyerId: buyer.id },
      include: {
        items: true,
        payments: { orderBy: { paymentDate: 'desc' } },
      },
      orderBy: { invoiceDate: 'desc' },
    }),
    prisma.fieldSellerOrder.findMany({
      where: buyer.fieldSellerId
        ? { OR: [{ buyerId: buyer.id }, { sellerId: buyer.fieldSellerId }] }
        : { buyerId: buyer.id },
      include: {
        items: true,
        employee: { select: { fullName: true, employeeId: true } },
        payments: { orderBy: { paymentDate: 'desc' } },
      },
      orderBy: { orderDate: 'desc' },
    }),
    prisma.purchaseOrder.findMany({
      where: { buyerId: buyer.id, poNumber: { startsWith: 'CD/' } },
      include: {
        items: true,
        createdBy: { select: { name: true } },
        buyerPayments: { orderBy: { paymentDate: 'desc' } },
      },
      orderBy: { poDate: 'desc' },
    }),
    prisma.buyerPayment.findMany({
      where: { buyerId: buyer.id },
      include: {
        invoice: { select: { id: true, invoiceNumber: true } },
        fieldSellerOrder: { select: { id: true, orderNumber: true } },
        purchaseOrder: { select: { id: true, poNumber: true } },
      },
      orderBy: { paymentDate: 'desc' },
    }),
  ]);

  const invoiceIdsSet = new Set(invoices.map((i) => i.id));
  const transactions: NormalizedTransaction[] = [];

  for (const inv of invoices) {
    const items = inv.items.map((it) => {
      const { fruitName, variety } = extractFruitAndVariety(it.description, it.fruitName, it.variety);
      const qty = Number(it.quantity || 0);
      const unitUpper = String(it.unit || 'BOX').toUpperCase();
      const boxes = unitUpper === 'BOX' || unitUpper === 'CRATE' ? qty : 0;
      const weightKg = it.weightKg !== null && it.weightKg !== undefined
        ? Number(it.weightKg)
        : unitUpper === 'KG'
        ? qty
        : unitUpper === 'TON'
        ? qty * 1000
        : boxes * 15; // estimated only as fallback weight for KG display when unit is BOX without weightKg
      return {
        id: it.id,
        description: it.description,
        fruitName,
        variety,
        hsnCode: it.hsnCode,
        quantity: qty,
        unit: unitUpper,
        boxes: unitUpper === 'BOX' || unitUpper === 'CRATE' ? qty : 0,
        weightKg: it.weightKg !== null && it.weightKg !== undefined ? Number(it.weightKg) : unitUpper === 'KG' ? qty : 0,
        rate: Number(it.rate || 0),
        amount: round2(Number(it.amount || 0)),
      };
    });

    const grandTotal = round2(Number(inv.grandTotal || 0));
    const paymentSum = inv.payments.reduce((s, p) => s + Number(p.amountPaid || 0), 0);
    const amountPaid = round2(inv.payments.length > 0 ? Math.max(paymentSum, Number(inv.amountPaid || 0)) : Number(inv.amountPaid || 0));
    const outstandingBalance = round2(Math.max(0, grandTotal - amountPaid));
    const isOverdue = outstandingBalance > 0 && inv.dueDate && new Date(inv.dueDate).getTime() < Date.now();
    const paymentStatus: NormalizedTransaction['paymentStatus'] =
      outstandingBalance <= 0.01
        ? 'PAID'
        : isOverdue
        ? 'OVERDUE'
        : amountPaid > 0
        ? 'PARTIAL'
        : 'PENDING';

    transactions.push({
      id: inv.id,
      sourceType: 'INVOICE',
      billNumber: inv.invoiceNumber,
      invoiceId: inv.id,
      fieldOrderId: null,
      purchaseOrderId: null,
      date: inv.invoiceDate.toISOString(),
      dueDate: inv.dueDate ? inv.dueDate.toISOString() : null,
      fruitsSummary: items.map((i) => `${i.fruitName}${i.variety ? ` (${i.variety})` : ''}`).join(', ') || 'Fresh Fruits',
      totalBoxes: items.reduce((s, i) => s + (i.boxes || i.quantity), 0),
      totalWeightKg: items.reduce((s, i) => s + i.weightKg, 0),
      subtotal: round2(Number(inv.subtotal || 0)),
      ...(filter?.includeInternal
        ? {
            baseSubtotal: inv.baseSubtotal !== null && inv.baseSubtotal !== undefined ? round2(Number(inv.baseSubtotal)) : round2(Number(inv.subtotal || 0)),
            safalMarkupRate: Number(inv.safalMarkupRate || 0),
            safalMarkupAmount: round2(Number(inv.safalMarkupAmount || 0)),
          }
        : {}),
      taxRate: Number(inv.taxRate || 0),
      taxAmount: round2(Number(inv.taxAmount || 0)),
      freightShipping: round2(Number(inv.freightShipping || 0)),
      totalAmount: grandTotal,
      amountPaid,
      outstandingBalance,
      paymentStatus,
      transactionStatus: inv.status,
      paymentTerms: inv.paymentTerms,
      billProofUrl: inv.billProofUrl || null,
      notes: inv.notes,
      recordedBy: inv.createdByName || 'SAFAL Billing',
      items,
      payments: inv.payments.map((p) => ({
        id: p.id,
        paymentRef: p.paymentRef,
        paymentDate: p.paymentDate.toISOString(),
        referenceNumber: p.referenceNumber,
        amountPaid: round2(Number(p.amountPaid)),
        paymentMode: p.paymentMode,
        proofUrl: p.proofUrl || null,
        recordedByName: p.recordedByName,
        remarks: p.remarks,
      })),
    });
  }

  // Merge standalone FieldSellerOrders that are not already represented by a Buyer Invoice
  for (const ord of fieldOrders) {
    if (ord.linkedInvoiceId && invoiceIdsSet.has(ord.linkedInvoiceId)) {
      continue;
    }
    const items =
      ord.items && ord.items.length > 0
        ? ord.items.map((it) => {
            const { fruitName, variety } = extractFruitAndVariety(it.fruitName, it.fruitName, it.variety);
            const qty = Number(it.quantity || 0);
            const unitUpper = String(it.unit || 'BOX').toUpperCase();
            return {
              id: it.id,
              description: it.fruitName,
              fruitName,
              variety,
              hsnCode: '08081000',
              quantity: qty,
              unit: unitUpper,
              boxes: unitUpper === 'BOX' || unitUpper === 'CRATE' ? qty : 0,
              weightKg: it.weightKg !== null && it.weightKg !== undefined ? Number(it.weightKg) : unitUpper === 'KG' ? qty : 0,
              rate: Number(it.rate || 0),
              amount: round2(Number(it.amount || 0)),
            };
          })
        : [
            {
              id: ord.id,
              description: ord.fruitNames || 'Assorted Fresh Fruits',
              ...extractFruitAndVariety(ord.fruitNames || 'Assorted Fresh Fruits'),
              hsnCode: '08081000',
              quantity: Number(ord.totalQuantityKg || 1),
              unit: 'KG',
              boxes: 0,
              weightKg: Number(ord.totalQuantityKg || 0),
              rate: round2(Number(ord.orderValue || 0) / Math.max(1, Number(ord.totalQuantityKg || 1))),
              amount: round2(Number(ord.orderValue || 0)),
            },
          ];

    const totalAmount = round2(Number(ord.orderValue || 0));
    const paymentSum = ord.payments.reduce((s, p) => s + Number(p.amountPaid || 0), 0);
    const amountPaid = round2(ord.payments.length > 0 ? Math.max(paymentSum, Number(ord.paidAmount || 0)) : Number(ord.paidAmount || 0));
    const outstandingBalance = round2(Math.max(0, totalAmount - amountPaid));
    const paymentStatus: NormalizedTransaction['paymentStatus'] =
      outstandingBalance <= 0.01 ? 'PAID' : amountPaid > 0 ? 'PARTIAL' : 'PENDING';

    transactions.push({
      id: ord.id,
      sourceType: 'FIELD_ORDER',
      billNumber: ord.orderNumber,
      invoiceId: ord.linkedInvoiceId || null,
      fieldOrderId: ord.id,
      purchaseOrderId: ord.linkedPoId || null,
      date: ord.orderDate.toISOString(),
      dueDate: null,
      fruitsSummary: ord.fruitNames || items.map((i) => i.fruitName).join(', '),
      totalBoxes: items.reduce((s, i) => s + i.boxes, 0),
      totalWeightKg: Math.max(Number(ord.totalQuantityKg || 0), items.reduce((s, i) => s + i.weightKg, 0)),
      subtotal: totalAmount,
      taxRate: 0,
      taxAmount: 0,
      freightShipping: 0,
      totalAmount,
      amountPaid,
      outstandingBalance,
      paymentStatus,
      transactionStatus: ord.orderStatus,
      paymentTerms: null,
      billProofUrl: null,
      notes: ord.notes,
      recordedBy: ord.employee?.fullName || 'Field Staff',
      items,
      payments: ord.payments.map((p) => ({
        id: p.id,
        paymentRef: p.paymentRef,
        paymentDate: p.paymentDate.toISOString(),
        referenceNumber: p.referenceNumber,
        amountPaid: round2(Number(p.amountPaid)),
        paymentMode: p.paymentMode,
        proofUrl: p.proofUrl || null,
        recordedByName: p.recordedByName,
        remarks: p.remarks,
      })),
    });
  }

  // Merge standalone Customer Due (CD/) orders linked explicitly to this Buyer
  for (const po of cdOrders) {
    const items = po.items.map((it) => {
      const { fruitName, variety } = extractFruitAndVariety(it.fruitName, it.fruitName, it.varietyGrade);
      const qty = Number(it.quantity || 0);
      const unitUpper = String(it.unit || 'BOX').toUpperCase();
      return {
        id: it.id,
        description: `${it.fruitName}${it.varietyGrade ? ` (${it.varietyGrade})` : ''}`,
        fruitName,
        variety,
        hsnCode: '08081000',
        quantity: qty,
        unit: unitUpper,
        boxes: unitUpper === 'BOX' || unitUpper === 'CRATE' ? qty : 0,
        weightKg: unitUpper === 'KG' ? qty : 0,
        rate: Number(it.ratePerUnit || 0),
        amount: round2(Number(it.lineTotal || 0)),
      };
    });

    const totalAmount = round2(Number(po.grandTotal || 0));
    const paymentSum = po.buyerPayments.reduce((s, p) => s + Number(p.amountPaid || 0), 0);
    const amountPaid = round2(Math.max(paymentSum, Number(po.advanceAmount || 0)));
    const outstandingBalance = round2(Math.max(0, totalAmount - amountPaid));
    const paymentStatus: NormalizedTransaction['paymentStatus'] =
      outstandingBalance <= 0.01 ? 'PAID' : amountPaid > 0 ? 'PARTIAL' : 'PENDING';

    transactions.push({
      id: po.id,
      sourceType: 'CUSTOMER_DUE',
      billNumber: po.poNumber,
      invoiceId: null,
      fieldOrderId: null,
      purchaseOrderId: po.id,
      date: po.poDate.toISOString(),
      dueDate: po.expectedDeliveryDate ? po.expectedDeliveryDate.toISOString() : null,
      fruitsSummary: items.map((i) => `${i.fruitName} (${i.variety})`).join(', ') || 'Fresh Fruits',
      totalBoxes: items.reduce((s, i) => s + (i.boxes || i.quantity), 0),
      totalWeightKg: items.reduce((s, i) => s + i.weightKg, 0),
      subtotal: round2(Number(po.subtotal || 0)),
      taxRate: 0,
      taxAmount: round2(Number(po.taxTotal || 0)),
      freightShipping: 0,
      totalAmount,
      amountPaid,
      outstandingBalance,
      paymentStatus,
      transactionStatus: po.status,
      paymentTerms: po.paymentTerms,
      billProofUrl: po.paymentProofUrl || null,
      notes: po.notes,
      recordedBy: po.createdBy?.name || 'SAFAL Staff',
      items,
      payments: po.buyerPayments.map((p) => ({
        id: p.id,
        paymentRef: p.paymentRef,
        paymentDate: p.paymentDate.toISOString(),
        referenceNumber: p.referenceNumber,
        amountPaid: round2(Number(p.amountPaid)),
        paymentMode: p.paymentMode,
        proofUrl: p.proofUrl || null,
        recordedByName: p.recordedByName,
        remarks: p.remarks,
      })),
    });
  }

  // Sort chronologically newest first
  transactions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  // Apply optional filters cleanly
  let filteredTx = transactions;
  if (filter?.fromDate) {
    const start = new Date(filter.fromDate);
    start.setHours(0, 0, 0, 0);
    filteredTx = filteredTx.filter((t) => new Date(t.date) >= start);
  }
  if (filter?.toDate) {
    const end = new Date(filter.toDate);
    end.setHours(23, 59, 59, 999);
    filteredTx = filteredTx.filter((t) => new Date(t.date) <= end);
  }
  if (filter?.paymentStatus && filter.paymentStatus !== 'ALL') {
    const ps = filter.paymentStatus.toUpperCase();
    filteredTx = filteredTx.filter((t) => t.paymentStatus === ps);
  }
  if (filter?.billNumber && filter.billNumber.trim()) {
    const q = filter.billNumber.trim().toLowerCase();
    filteredTx = filteredTx.filter((t) => t.billNumber.toLowerCase().includes(q));
  }
  if (filter?.fruit && filter.fruit.trim() && filter.fruit !== 'ALL') {
    const fq = filter.fruit.trim().toLowerCase();
    filteredTx = filteredTx.filter(
      (t) =>
        t.fruitsSummary.toLowerCase().includes(fq) ||
        t.items.some((it) => it.fruitName.toLowerCase().includes(fq) || it.variety.toLowerCase().includes(fq))
    );
  }

  // Compute authoritative summaries over filtered transactions (and global unpaid bills)
  const totalPurchaseValue = round2(filteredTx.reduce((s, t) => s + t.totalAmount, 0));
  const totalAmountPaid = round2(filteredTx.reduce((s, t) => s + t.amountPaid, 0));
  const outstandingBalance = round2(Math.max(0, totalPurchaseValue - totalAmountPaid));
  const totalBoxesPurchased = round2(filteredTx.reduce((s, t) => s + t.totalBoxes, 0));
  const totalWeightKg = round2(filteredTx.reduce((s, t) => s + t.totalWeightKg, 0));
  const totalTransactions = filteredTx.length;
  const lastPurchaseDate = filteredTx.length > 0 ? filteredTx[0].date : null;

  // Monthly summary
  const monthlyMap = new Map<
    string,
    { month: string; label: string; purchases: number; paid: number; outstanding: number; boxes: number; weightKg: number; ordersCount: number }
  >();
  for (const t of filteredTx) {
    const d = new Date(t.date);
    const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    const entry = monthlyMap.get(monthKey) || {
      month: monthKey,
      label,
      purchases: 0,
      paid: 0,
      outstanding: 0,
      boxes: 0,
      weightKg: 0,
      ordersCount: 0,
    };
    entry.purchases = round2(entry.purchases + t.totalAmount);
    entry.paid = round2(entry.paid + t.amountPaid);
    entry.outstanding = round2(entry.outstanding + t.outstandingBalance);
    entry.boxes = round2(entry.boxes + t.totalBoxes);
    entry.weightKg = round2(entry.weightKg + t.totalWeightKg);
    entry.ordersCount += 1;
    monthlyMap.set(monthKey, entry);
  }
  const monthlySummary = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  // Yearly summary
  const yearlyMap = new Map<string, { year: string; purchases: number; paid: number; outstanding: number; boxes: number; ordersCount: number }>();
  for (const t of filteredTx) {
    const y = String(new Date(t.date).getFullYear());
    const entry = yearlyMap.get(y) || { year: y, purchases: 0, paid: 0, outstanding: 0, boxes: 0, ordersCount: 0 };
    entry.purchases = round2(entry.purchases + t.totalAmount);
    entry.paid = round2(entry.paid + t.amountPaid);
    entry.outstanding = round2(entry.outstanding + t.outstandingBalance);
    entry.boxes = round2(entry.boxes + t.totalBoxes);
    entry.ordersCount += 1;
    yearlyMap.set(y, entry);
  }
  const yearlySummary = Array.from(yearlyMap.values()).sort((a, b) => b.year.localeCompare(a.year));

  // Fruit-wise breakdown
  const fruitMap = new Map<
    string,
    {
      fruitName: string;
      variety: string;
      totalBoxes: number;
      totalQuantity: number;
      totalWeightKg: number;
      totalPurchaseValue: number;
      purchaseCount: number;
      lastPurchaseDate: string;
      txIds: Set<string>;
    }
  >();

  for (const t of filteredTx) {
    for (const it of t.items) {
      const key = `${it.fruitName.toLowerCase()}::${it.variety.toLowerCase()}`;
      const existing = fruitMap.get(key) || {
        fruitName: it.fruitName,
        variety: it.variety || 'Standard',
        totalBoxes: 0,
        totalQuantity: 0,
        totalWeightKg: 0,
        totalPurchaseValue: 0,
        purchaseCount: 0,
        lastPurchaseDate: t.date,
        txIds: new Set<string>(),
      };
      existing.totalBoxes = round2(existing.totalBoxes + (it.boxes || 0));
      existing.totalQuantity = round2(existing.totalQuantity + (it.quantity || 0));
      existing.totalWeightKg = round2(existing.totalWeightKg + (it.weightKg || 0));
      existing.totalPurchaseValue = round2(existing.totalPurchaseValue + (it.amount || 0));
      if (!existing.txIds.has(t.id)) {
        existing.txIds.add(t.id);
        existing.purchaseCount += 1;
      }
      if (new Date(t.date) > new Date(existing.lastPurchaseDate)) {
        existing.lastPurchaseDate = t.date;
      }
      fruitMap.set(key, existing);
    }
  }

  const fruitBreakdown = Array.from(fruitMap.values())
    .map(({ txIds, ...rest }) => rest)
    .sort((a, b) => b.totalPurchaseValue - a.totalPurchaseValue);

  // Payment records filtered by date if requested
  let filteredPayments = payments.map((p) => ({
    id: p.id,
    paymentRef: p.paymentRef,
    paymentDate: p.paymentDate.toISOString(),
    referenceNumber: p.referenceNumber,
    relatedBill: p.invoice?.invoiceNumber || p.fieldSellerOrder?.orderNumber || p.purchaseOrder?.poNumber || 'Account Payment',
    invoiceId: p.invoiceId,
    fieldSellerOrderId: p.fieldSellerOrderId,
    purchaseOrderId: p.purchaseOrderId,
    amountPaid: round2(Number(p.amountPaid)),
    paymentMode: p.paymentMode,
    proofUrl: p.proofUrl || null,
    recordedByName: p.recordedByName,
    remarks: p.remarks,
  }));

  if (filter?.fromDate) {
    const start = new Date(filter.fromDate);
    start.setHours(0, 0, 0, 0);
    filteredPayments = filteredPayments.filter((p) => new Date(p.paymentDate) >= start);
  }
  if (filter?.toDate) {
    const end = new Date(filter.toDate);
    end.setHours(23, 59, 59, 999);
    filteredPayments = filteredPayments.filter((p) => new Date(p.paymentDate) <= end);
  }

  const normalizedInvoices = transactions.filter((t) => t.sourceType === 'INVOICE');
  const outstandingBills = transactions.filter((t) => t.outstandingBalance > 0.01);

  return {
    buyer,
    summary: {
      totalPurchaseValue,
      totalAmountPaid,
      outstandingBalance,
      totalBoxesPurchased,
      totalWeightKg,
      totalTransactions,
      lastPurchaseDate,
      outstandingBillsCount: outstandingBills.length,
    },
    monthlySummary,
    yearlySummary,
    fruitBreakdown,
    transactions: filteredTx,
    allTransactionsCount: transactions.length,
    bills: normalizedInvoices,
    outstandingBills,
    payments: filteredPayments,
  };
}

// ==========================================
// 1. BUYER PORTAL ENDPOINTS (STRICT BUYER OWNERSHIP)
// ==========================================

export async function getMyBuyerProfile(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not linked' });

    const buyer = await prisma.buyerProfile.findUnique({
      where: { id: buyerId },
      include: {
        assignedEmployee: {
          select: { employeeId: true, fullName: true, phone: true, email: true, designation: true },
        },
      },
    });
    if (!buyer) return res.status(404).json({ error: 'Buyer profile not found' });

    return res.json({ buyer });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load buyer profile' });
  }
}

export async function getMyBuyerDashboard(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const ledger = await buildBuyerLedger(buyerId);
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    return res.json({
      buyer: ledger.buyer,
      summary: ledger.summary,
      monthlySummary: ledger.monthlySummary.slice(-12),
      recentTransactions: ledger.transactions.slice(0, 8),
      recentPayments: ledger.payments.slice(0, 8),
      topFruits: ledger.fruitBreakdown.slice(0, 6),
    });
  } catch (err: any) {
    console.error('getMyBuyerDashboard error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load buyer dashboard' });
  }
}

export async function getMyBuyerPurchases(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const { fromDate, toDate, fruit, paymentStatus, billNumber } = req.query;
    const ledger = await buildBuyerLedger(buyerId, {
      fromDate: fromDate as string | undefined,
      toDate: toDate as string | undefined,
      fruit: fruit as string | undefined,
      paymentStatus: paymentStatus as string | undefined,
      billNumber: billNumber as string | undefined,
    });
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    return res.json({
      transactions: ledger.transactions,
      summary: ledger.summary,
      availableFruits: Array.from(new Set(ledger.fruitBreakdown.map((f) => f.fruitName))),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load purchase history' });
  }
}

export async function getMyBuyerPurchaseDetail(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const ledger = await buildBuyerLedger(buyerId);
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    const tx = ledger.transactions.find((t) => t.id === req.params.id);
    if (!tx) {
      return res.status(404).json({ error: 'Transaction not found or unauthorized' });
    }

    return res.json({ transaction: tx, buyer: ledger.buyer });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch transaction details' });
  }
}

export async function getMyBuyerFruitBreakdown(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const { fromDate, toDate } = req.query;
    const ledger = await buildBuyerLedger(buyerId, {
      fromDate: fromDate as string | undefined,
      toDate: toDate as string | undefined,
    });
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    return res.json({
      fruitBreakdown: ledger.fruitBreakdown,
      monthlySummary: ledger.monthlySummary,
      summary: ledger.summary,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load fruit-wise breakdown' });
  }
}

export async function getMyBuyerBills(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const ledger = await buildBuyerLedger(buyerId);
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    return res.json({
      bills: ledger.bills,
      summary: ledger.summary,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load bills' });
  }
}

export async function getMyBuyerBillById(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, buyerId },
      include: { items: true, payments: { orderBy: { paymentDate: 'desc' } }, buyer: true },
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Bill / Invoice not found or unauthorized' });
    }

    // Never expose internal SAFAL markup breakdown to Buyer accounts
    const {
      baseSubtotal: _bs,
      safalMarkupRate: _mr,
      safalMarkupAmount: _ma,
      ...buyerSafeInvoice
    } = invoice as any;
    buyerSafeInvoice.items = (invoice.items || []).map(({ baseRate: _br, baseAmount: _ba, ...rest }: any) => rest);

    return res.json({ bill: buyerSafeInvoice });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load invoice details' });
  }
}

export async function downloadMyBuyerBillPDF(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, buyerId },
      include: { items: true, buyer: true },
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found or access denied' });
    }

    generateInvoicePDF(
      {
        invoiceNumber: invoice.invoiceNumber,
        invoiceType: invoice.invoiceType,
        invoiceDate: new Date(invoice.invoiceDate).toLocaleDateString('en-IN'),
        dueDate: new Date(invoice.dueDate).toLocaleDateString('en-IN'),
        partyName: invoice.partyName,
        partyGst: invoice.partyGst || invoice.buyer?.gstNumber,
        partyAddress: invoice.partyAddress || invoice.buyer?.address,
        partyPhone: invoice.partyPhone || invoice.buyer?.mobile,
        partyEmail: invoice.partyEmail || invoice.buyer?.email,
        buyerCode: invoice.buyer?.buyerCode,
        linkedPoNumber: invoice.linkedPoNumber,
        paymentTerms: invoice.paymentTerms,
        paymentMethod: invoice.paymentMethod,
        notes: invoice.notes,
        subtotal: Number(invoice.subtotal),
        taxRate: Number(invoice.taxRate),
        taxAmount: Number(invoice.taxAmount),
        freightShipping: Number(invoice.freightShipping),
        grandTotal: Number(invoice.grandTotal),
        amountPaid: Number(invoice.amountPaid),
        balanceDue: Number(invoice.balanceDue),
        status: invoice.status,
        items: invoice.items.map((it) => ({
          description: it.description,
          fruitName: it.fruitName,
          variety: it.variety,
          hsnCode: it.hsnCode,
          quantity: Number(it.quantity),
          unit: it.unit,
          weightKg: it.weightKg ? Number(it.weightKg) : null,
          rate: Number(it.rate),
          amount: Number(it.amount),
        })),
      },
      res
    );
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to generate PDF' });
  }
}

export async function getMyBuyerPayments(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const { fromDate, toDate, paymentMode, search } = req.query;
    const ledger = await buildBuyerLedger(buyerId, {
      fromDate: fromDate as string | undefined,
      toDate: toDate as string | undefined,
    });
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    let payments = ledger.payments;
    if (paymentMode && paymentMode !== 'ALL') {
      payments = payments.filter((p) => p.paymentMode === String(paymentMode).toUpperCase());
    }
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      payments = payments.filter(
        (p) =>
          p.paymentRef.toLowerCase().includes(q) ||
          (p.referenceNumber || '').toLowerCase().includes(q) ||
          p.relatedBill.toLowerCase().includes(q) ||
          p.recordedByName.toLowerCase().includes(q)
      );
    }

    return res.json({
      payments,
      totalPaid: round2(payments.reduce((s, p) => s + p.amountPaid, 0)),
      summary: ledger.summary,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load payment history' });
  }
}

export async function getMyBuyerDues(req: AuthRequest, res: Response) {
  try {
    const buyerId = req.user?.buyerProfile?.id;
    if (!buyerId) return res.status(403).json({ error: 'Buyer profile not found' });

    const ledger = await buildBuyerLedger(buyerId);
    if (!ledger) return res.status(404).json({ error: 'Buyer profile not found' });

    return res.json({
      totalOutstandingBalance: ledger.summary.outstandingBalance,
      totalPurchaseValue: ledger.summary.totalPurchaseValue,
      totalAmountPaid: ledger.summary.totalAmountPaid,
      dues: ledger.outstandingBills,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load outstanding dues' });
  }
}

// ==========================================
// 2. ADMIN & STAFF BUYER MANAGEMENT ENDPOINTS
// ==========================================

export async function getBuyersDirectory(_req: AuthRequest, res: Response) {
  try {
    const buyers = await prisma.buyerProfile.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        buyerCode: true,
        businessName: true,
        contactPerson: true,
        mobile: true,
        email: true,
        address: true,
        area: true,
        city: true,
        gstNumber: true,
        category: true,
      },
      orderBy: { businessName: 'asc' },
    });
    return res.json({ buyers });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch buyer directory' });
  }
}

export async function getAllBuyersAdmin(req: AuthRequest, res: Response) {
  try {
    const {
      search,
      area,
      status,
      outstandingOnly,
      assignedEmployeeId,
      fromDate,
      toDate,
      sortBy = 'lastPurchaseDate',
      sortOrder = 'desc',
    } = req.query;

    const where: any = {};
    if (area && area !== 'ALL') where.area = String(area);
    if (status && status !== 'ALL') where.status = String(status).toUpperCase();
    if (assignedEmployeeId === 'UNASSIGNED') {
      where.assignedEmployeeId = null;
    } else if (assignedEmployeeId && assignedEmployeeId !== 'ALL') {
      where.assignedEmployeeId = String(assignedEmployeeId);
    }

    const buyers = await prisma.buyerProfile.findMany({
      where,
      include: {
        user: { select: { id: true, email: true, isActive: true, lastLoginAt: true } },
        assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
        fieldArea: { select: { id: true, name: true, district: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const enriched = await Promise.all(
      buyers.map(async (b) => {
        const ledger = await buildBuyerLedger(b.id, {
          fromDate: fromDate as string | undefined,
          toDate: toDate as string | undefined,
        });
        return {
          ...b,
          totalPurchases: ledger?.summary.totalPurchaseValue || 0,
          totalPaid: ledger?.summary.totalAmountPaid || 0,
          totalOutstanding: ledger?.summary.outstandingBalance || 0,
          totalBoxesPurchased: ledger?.summary.totalBoxesPurchased || 0,
          totalTransactions: ledger?.summary.totalTransactions || 0,
          lastPurchaseDate: ledger?.summary.lastPurchaseDate || null,
        };
      })
    );

    let result = enriched;
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      result = result.filter(
        (b) =>
          b.businessName.toLowerCase().includes(q) ||
          b.contactPerson.toLowerCase().includes(q) ||
          b.buyerCode.toLowerCase().includes(q) ||
          b.mobile.toLowerCase().includes(q) ||
          (b.area || '').toLowerCase().includes(q) ||
          (b.villageTown || '').toLowerCase().includes(q) ||
          (b.mandal || '').toLowerCase().includes(q) ||
          (b.city || '').toLowerCase().includes(q) ||
          (b.email || '').toLowerCase().includes(q)
      );
    }

    if (outstandingOnly === 'true') {
      result = result.filter((b) => b.totalOutstanding > 0.01);
    }

    const dir = String(sortOrder).toLowerCase() === 'asc' ? 1 : -1;
    result.sort((a: any, b: any) => {
      if (sortBy === 'businessName') return a.businessName.localeCompare(b.businessName) * dir;
      if (sortBy === 'totalPurchases') return (a.totalPurchases - b.totalPurchases) * dir;
      if (sortBy === 'totalPaid') return (a.totalPaid - b.totalPaid) * dir;
      if (sortBy === 'totalOutstanding') return (a.totalOutstanding - b.totalOutstanding) * dir;
      if (sortBy === 'totalBoxesPurchased') return (a.totalBoxesPurchased - b.totalBoxesPurchased) * dir;
      const da = a.lastPurchaseDate ? new Date(a.lastPurchaseDate).getTime() : 0;
      const db = b.lastPurchaseDate ? new Date(b.lastPurchaseDate).getTime() : 0;
      return (da - db) * dir;
    });

    const areas = Array.from(new Set(buyers.map((b) => b.area).filter(Boolean))) as string[];

    return res.json({
      buyers: result,
      areas,
      totals: {
        totalBuyers: result.length,
        activeBuyers: result.filter((b) => b.status === 'ACTIVE').length,
        totalPurchases: round2(result.reduce((s, b) => s + b.totalPurchases, 0)),
        totalPaid: round2(result.reduce((s, b) => s + b.totalPaid, 0)),
        totalOutstanding: round2(result.reduce((s, b) => s + b.totalOutstanding, 0)),
        totalBoxes: round2(result.reduce((s, b) => s + b.totalBoxesPurchased, 0)),
      },
    });
  } catch (err: any) {
    console.error('getAllBuyersAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to fetch buyers' });
  }
}

export async function getBuyerDetailAdmin(req: AuthRequest, res: Response) {
  try {
    const { fromDate, toDate } = req.query;
    const ledger = await buildBuyerLedger(req.params.id, {
      fromDate: fromDate as string | undefined,
      toDate: toDate as string | undefined,
      includeInternal: true,
    });
    if (!ledger) return res.status(404).json({ error: 'Buyer not found' });

    const activityLogs = await prisma.auditLog.findMany({
      where: {
        OR: [
          { entityId: ledger.buyer.id },
          { entityId: ledger.buyer.userId },
          { entityType: 'BUYER', details: { contains: ledger.buyer.buyerCode } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const timeline = [
      {
        id: `reg-${ledger.buyer.id}`,
        date: ledger.buyer.registrationDate.toISOString(),
        type: 'REGISTRATION',
        title: `Buyer Account Registered (${ledger.buyer.buyerCode})`,
        detail: `${ledger.buyer.businessName} onboarded · Status: ${ledger.buyer.status}`,
      },
      ...ledger.transactions.map((t) => ({
        id: `tx-${t.id}`,
        date: t.date,
        type: 'PURCHASE',
        title: `Purchase Recorded: ${t.billNumber}`,
        detail: `₹${t.totalAmount.toLocaleString('en-IN')} · ${t.fruitsSummary} · Paid: ₹${t.amountPaid.toLocaleString('en-IN')}`,
      })),
      ...ledger.payments.map((p) => ({
        id: `pay-${p.id}`,
        date: p.paymentDate,
        type: 'PAYMENT',
        title: `Payment Received: ${p.paymentRef}`,
        detail: `₹${p.amountPaid.toLocaleString('en-IN')} via ${p.paymentMode} for ${p.relatedBill}`,
      })),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return res.json({
      ...ledger,
      activityLogs,
      timeline,
    });
  } catch (err: any) {
    console.error('getBuyerDetailAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load buyer details' });
  }
}

export async function createBuyerAdmin(req: AuthRequest, res: Response) {
  try {
    const {
      businessName,
      contactPerson,
      mobile,
      email,
      address,
      area,
      city,
      villageTown,
      mandal,
      district,
      fieldAreaId,
      gstNumber,
      aadharNumber,
      panNumber,
      marketCertNumber,
      category = 'WHOLESALER',
      status = 'ACTIVE',
      registrationDate,
      assignedEmployeeId,
      password,
      fieldSellerId,
      notes,
    } = req.body;

    if (!businessName?.trim() || !contactPerson?.trim() || !mobile?.trim()) {
      return res.status(400).json({ error: 'Business name, owner/contact person, and mobile number are required' });
    }

    const cleanAadhar = String(aadharNumber || '').replace(/\D/g, '').trim();
    const cleanPan = String(panNumber || '').trim().toUpperCase();
    if (!/^\d{12}$/.test(cleanAadhar)) {
      return res.status(400).json({ error: 'Valid 12-digit Aadhaar Card number is mandatory for Buyer registration' });
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      return res.status(400).json({ error: 'Valid 10-character PAN Card number is mandatory (e.g. ABCDE1234F)' });
    }

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const aadharDocUrl = filesMap?.aadharDoc?.[0] ? `/api/uploads/${filesMap.aadharDoc[0].filename}` : null;
    const panDocUrl = filesMap?.panDoc?.[0] ? `/api/uploads/${filesMap.panDoc[0].filename}` : null;
    const marketCertUrl = filesMap?.marketCertDoc?.[0] ? `/api/uploads/${filesMap.marketCertDoc[0].filename}` : null;

    const cleanMobile = String(mobile).replace(/\s+/g, '').trim();
    const cleanEmail = email && String(email).trim() ? String(email).trim().toLowerCase() : null;
    const loginPassword = password && String(password).trim().length >= 6 ? String(password).trim() : 'buyer1234';

    // Duplicate checks
    const dupMobile = await prisma.buyerProfile.findFirst({ where: { mobile: cleanMobile } });
    if (dupMobile) {
      return res.status(409).json({
        error: `Duplicate buyer account rejected: Mobile number ${cleanMobile} is already registered under ${dupMobile.businessName} (${dupMobile.buyerCode}).`,
      });
    }

    const resolvedLoginEmail = cleanEmail || `buyer.${cleanMobile}@safalbuyer.local`;
    const dupUserEmail = await prisma.user.findUnique({ where: { email: resolvedLoginEmail } });
    if (dupUserEmail) {
      return res.status(409).json({
        error: `A user account with email ${resolvedLoginEmail} already exists in SAFAL ERP.`,
      });
    }

    const passwordHash = await bcrypt.hash(loginPassword, 10);
    const activeStatus = String(status).toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';

    let validManualEmp: { id: string; employeeId: string; fullName: string; userId: string | null } | null = null;
    if (assignedEmployeeId && String(assignedEmployeeId).trim()) {
      const empCheck = await prisma.employee.findUnique({
        where: { id: String(assignedEmployeeId).trim() },
        select: { id: true, employeeId: true, fullName: true, status: true, userId: true },
      });
      if (!empCheck || empCheck.status !== 'ACTIVE') {
        return res.status(400).json({ error: 'Selected Sales Employee is not found or inactive' });
      }
      validManualEmp = empCheck;
    }

    const created = await prisma.$transaction(async (tx) => {
      const buyerCode = await generateNextBuyerCode(tx);

      const user = await tx.user.create({
        data: {
          email: resolvedLoginEmail,
          passwordHash,
          name: contactPerson.trim(),
          role: 'BUYER',
          phone: cleanMobile,
          department: 'Buyer Accounts',
          designation: businessName.trim(),
          isActive: activeStatus === 'ACTIVE',
        },
      });

      const buyer = await tx.buyerProfile.create({
        data: {
          buyerCode,
          userId: user.id,
          businessName: businessName.trim(),
          contactPerson: contactPerson.trim(),
          mobile: cleanMobile,
          email: cleanEmail,
          address: address?.trim() || null,
          area: area?.trim() || null,
          city: city?.trim() || null,
          villageTown: villageTown?.trim() || null,
          mandal: mandal?.trim() || null,
          district: district?.trim() || null,
          fieldAreaId: fieldAreaId?.trim() || null,
          gstNumber: gstNumber?.trim() ? String(gstNumber).trim().toUpperCase() : null,
          aadharNumber: cleanAadhar,
          aadharDocUrl,
          panNumber: cleanPan,
          panDocUrl,
          marketCertNumber: marketCertNumber?.trim() ? String(marketCertNumber).trim().toUpperCase() : null,
          marketCertUrl,
          category: String(category || 'WHOLESALER').toUpperCase(),
          status: activeStatus,
          registrationDate: registrationDate ? new Date(registrationDate) : new Date(),
          assignedEmployeeId: validManualEmp ? validManualEmp.id : null,
          fieldSellerId: fieldSellerId || null,
          notes: notes?.trim() || null,
        },
        include: {
          assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
        },
      });

      if (validManualEmp) {
        await tx.buyerEmployeeAssignment.create({
          data: {
            buyerId: buyer.id,
            employeeId: validManualEmp.id,
            assignedById: req.user?.id || null,
            assignedByName: req.user?.name || 'Admin',
            status: 'ACTIVE',
            isActive: true,
            transferStatus: 'COMPLETED',
            transferType: 'INDIVIDUAL',
            reason: 'Manually assigned during buyer registration',
          },
        });
      }

      if (fieldSellerId) {
        await tx.fieldSellerOrder.updateMany({
          where: { sellerId: fieldSellerId, buyerId: null },
          data: { buyerId: buyer.id },
        });
      }

      return { buyer, user };
    });

    const autoAssignment = await evaluateAndAutoAssignBuyer({
      buyerId: created.buyer.id,
      actor: { id: req.user?.id, name: req.user?.name, role: req.user?.role },
      respectExistingAssignment: Boolean(validManualEmp),
      ipAddress: req.ip,
    });

    const refreshedBuyer = await prisma.buyerProfile.findUnique({
      where: { id: created.buyer.id },
      include: {
        assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
        fieldArea: { select: { id: true, name: true, district: true } },
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'BUYER_CREATED',
      entityType: 'BUYER',
      entityId: created.buyer.id,
      details: `Registered buyer ${created.buyer.buyerCode} (${created.buyer.businessName}) · Mobile: ${cleanMobile} · Assignment: ${autoAssignment.status}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: created.buyer.id });

    return res.status(201).json({
      message: `Buyer account ${created.buyer.buyerCode} registered successfully! ${autoAssignment.message}`,
      buyer: refreshedBuyer || created.buyer,
      autoAssignment,
      credentials: {
        buyerCode: created.buyer.buyerCode,
        loginEmail: resolvedLoginEmail,
        mobile: cleanMobile,
        temporaryPassword: loginPassword,
      },
    });
  } catch (err: any) {
    console.error('createBuyerAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to create buyer account' });
  }
}

export async function updateBuyerAdmin(req: AuthRequest, res: Response) {
  try {
    const existing = await prisma.buyerProfile.findUnique({
      where: { id: req.params.id },
      include: { user: true },
    });
    if (!existing) return res.status(404).json({ error: 'Buyer not found' });

    const {
      businessName,
      contactPerson,
      mobile,
      email,
      address,
      area,
      city,
      villageTown,
      mandal,
      district,
      fieldAreaId,
      gstNumber,
      aadharNumber,
      panNumber,
      marketCertNumber,
      category,
      status,
      assignedEmployeeId,
      notes,
      newPassword,
    } = req.body;

    const cleanNewPassword = typeof newPassword === 'string' ? newPassword.trim() : '';
    if (cleanNewPassword && cleanNewPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }
    const nextPasswordHash = cleanNewPassword ? await bcrypt.hash(cleanNewPassword, 10) : null;

    const cleanAadhar =
      aadharNumber !== undefined ? String(aadharNumber).replace(/\D/g, '').trim() : existing.aadharNumber || '';
    const cleanPan =
      panNumber !== undefined ? String(panNumber).trim().toUpperCase() : existing.panNumber || '';

    if (cleanAadhar && !/^\d{12}$/.test(cleanAadhar)) {
      return res.status(400).json({ error: 'Aadhaar Card number must be exactly 12 digits' });
    }
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      return res.status(400).json({ error: 'PAN Card number must be valid 10-character format (e.g. ABCDE1234F)' });
    }

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const nextAadharDocUrl = filesMap?.aadharDoc?.[0] ? `/api/uploads/${filesMap.aadharDoc[0].filename}` : existing.aadharDocUrl;
    const nextPanDocUrl = filesMap?.panDoc?.[0] ? `/api/uploads/${filesMap.panDoc[0].filename}` : existing.panDocUrl;
    const nextMarketCertUrl = filesMap?.marketCertDoc?.[0] ? `/api/uploads/${filesMap.marketCertDoc[0].filename}` : existing.marketCertUrl;

    const cleanMobile = mobile ? String(mobile).replace(/\s+/g, '').trim() : existing.mobile;
    if (cleanMobile !== existing.mobile) {
      const dup = await prisma.buyerProfile.findFirst({
        where: { mobile: cleanMobile, id: { not: existing.id } },
      });
      if (dup) {
        return res.status(409).json({ error: `Mobile number ${cleanMobile} is already assigned to ${dup.businessName}` });
      }
    }

    const cleanEmail =
      email !== undefined
        ? email && String(email).trim()
          ? String(email).trim().toLowerCase()
          : null
        : existing.email;

    if (cleanEmail && cleanEmail !== existing.user.email) {
      const dupUser = await prisma.user.findFirst({
        where: { email: cleanEmail, id: { not: existing.userId } },
      });
      if (dupUser) {
        return res.status(409).json({ error: `Email ${cleanEmail} is already used by another account` });
      }
    }

    const nextStatus = status ? (String(status).toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE') : existing.status;

    const updated = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: existing.userId },
        data: {
          name: contactPerson?.trim() || existing.contactPerson,
          phone: cleanMobile,
          ...(cleanEmail ? { email: cleanEmail } : {}),
          designation: businessName?.trim() || existing.businessName,
          isActive: nextStatus === 'ACTIVE',
          ...(nextPasswordHash ? { passwordHash: nextPasswordHash } : {}),
        },
      });

      return tx.buyerProfile.update({
        where: { id: existing.id },
        data: {
          businessName: businessName?.trim() || existing.businessName,
          contactPerson: contactPerson?.trim() || existing.contactPerson,
          mobile: cleanMobile,
          email: cleanEmail,
          address: address !== undefined ? address?.trim() || null : existing.address,
          area: area !== undefined ? area?.trim() || null : existing.area,
          city: city !== undefined ? city?.trim() || null : existing.city,
          villageTown: villageTown !== undefined ? villageTown?.trim() || null : existing.villageTown,
          mandal: mandal !== undefined ? mandal?.trim() || null : existing.mandal,
          district: district !== undefined ? district?.trim() || null : existing.district,
          fieldAreaId: fieldAreaId !== undefined ? fieldAreaId?.trim() || null : existing.fieldAreaId,
          gstNumber: gstNumber !== undefined ? (gstNumber?.trim() ? String(gstNumber).trim().toUpperCase() : null) : existing.gstNumber,
          aadharNumber: cleanAadhar || null,
          aadharDocUrl: nextAadharDocUrl,
          panNumber: cleanPan || null,
          panDocUrl: nextPanDocUrl,
          marketCertNumber:
            marketCertNumber !== undefined
              ? marketCertNumber?.trim()
                ? String(marketCertNumber).trim().toUpperCase()
                : null
              : existing.marketCertNumber,
          marketCertUrl: nextMarketCertUrl,
          category: category ? String(category).toUpperCase() : existing.category,
          status: nextStatus,
          assignedEmployeeId: assignedEmployeeId !== undefined ? assignedEmployeeId || null : existing.assignedEmployeeId,
          notes: notes !== undefined ? notes?.trim() || null : existing.notes,
        },
        include: {
          assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
        },
      });
    });

    const autoAssignment = await evaluateAndAutoAssignBuyer({
      buyerId: updated.id,
      actor: { id: req.user?.id, name: req.user?.name, role: req.user?.role },
      respectExistingAssignment: true,
      ipAddress: req.ip,
    });

    const finalUpdated = await prisma.buyerProfile.findUnique({
      where: { id: updated.id },
      include: {
        assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
        fieldArea: { select: { id: true, name: true, district: true } },
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'BUYER_UPDATED',
      entityType: 'BUYER',
      entityId: updated.id,
      details: `Updated buyer ${updated.buyerCode} (${updated.businessName})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: updated.id });

    if (nextPasswordHash) {
      await revokeUserSessions(existing.userId, 'PASSWORD_RESET');
      notifyLiveSync({
        type: 'AUTH_FORCE_LOGOUT',
        entityId: existing.userId,
        metadata: { targetUserId: existing.userId, newPwdSig: nextPasswordHash.slice(-10) },
      });
    }

    return res.json({
      message: 'Buyer details updated successfully',
      buyer: finalUpdated || updated,
      autoAssignment,
    });
  } catch (err: any) {
    console.error('updateBuyerAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to update buyer' });
  }
}

export async function toggleBuyerStatusAdmin(req: AuthRequest, res: Response) {
  try {
    const existing = await prisma.buyerProfile.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'Buyer not found' });

    const nextStatus = req.body.status
      ? String(req.body.status).toUpperCase() === 'INACTIVE'
        ? 'INACTIVE'
        : 'ACTIVE'
      : existing.status === 'ACTIVE'
      ? 'INACTIVE'
      : 'ACTIVE';

    const updated = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: existing.userId },
        data: { isActive: nextStatus === 'ACTIVE' },
      });
      return tx.buyerProfile.update({
        where: { id: existing.id },
        data: { status: nextStatus },
      });
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: nextStatus === 'ACTIVE' ? 'BUYER_ACTIVATED' : 'BUYER_DEACTIVATED',
      entityType: 'BUYER',
      entityId: existing.id,
      details: `Buyer ${existing.buyerCode} (${existing.businessName}) set to ${nextStatus}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: existing.id });

    return res.json({ message: `Buyer account ${nextStatus === 'ACTIVE' ? 'activated' : 'deactivated'}`, buyer: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to toggle buyer status' });
  }
}

export async function resetBuyerPasswordAdmin(req: AuthRequest, res: Response) {
  try {
    const existing = await prisma.buyerProfile.findUnique({
      where: { id: req.params.id },
      include: { user: true },
    });
    if (!existing) return res.status(404).json({ error: 'Buyer not found' });

    const cleanPassword = String(req.body.newPassword || '').trim();
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }

    const passwordHash = await bcrypt.hash(cleanPassword, 10);
    await prisma.user.update({
      where: { id: existing.userId },
      data: { passwordHash },
    });

    await revokeUserSessions(existing.userId, 'PASSWORD_RESET');
    notifyLiveSync({
      type: 'AUTH_FORCE_LOGOUT',
      entityId: existing.userId,
      metadata: { targetUserId: existing.userId, newPwdSig: passwordHash.slice(-10) },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'BUYER_PASSWORD_RESET',
      entityType: 'BUYER',
      entityId: existing.id,
      details: `Reset login password for buyer ${existing.buyerCode} (${existing.businessName})`,
      ipAddress: req.ip,
    });

    return res.json({ message: `Password reset successfully for ${existing.businessName}` });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to reset buyer password' });
  }
}

export async function recordBuyerSaleAdmin(req: AuthRequest, res: Response) {
  try {
    const {
      buyerId,
      invoiceDate,
      dueDate,
      linkedPoNumber,
      taxRate = 0,
      freightShipping = 0,
      initialPaidAmount = 0,
      paymentMode = 'BANK_TRANSFER',
      paymentReference,
      paymentTerms = 'Net 15 Days',
      notes,
      items: rawItems = [],
    } = req.body;

    let items = rawItems;
    if (typeof rawItems === 'string') {
      try {
        items = JSON.parse(rawItems);
      } catch {
        items = [];
      }
    }

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const billProofFile = filesMap?.billProof?.[0];
    const paymentProofFile = filesMap?.paymentProof?.[0];
    const billProofUrl = billProofFile ? `/api/uploads/${billProofFile.filename}` : null;
    const paymentProofUrl = paymentProofFile ? `/api/uploads/${paymentProofFile.filename}` : null;

    if (!buyerId) return res.status(400).json({ error: 'Buyer selection is required' });
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'At least one fruit line item is required' });
    }

    const buyer = await prisma.buyerProfile.findUnique({ where: { id: buyerId } });
    if (!buyer) return res.status(404).json({ error: 'Selected buyer not found' });

    const {
      parsedItems,
      baseSubtotal,
      safalMarkupRate,
      safalMarkupAmount,
      billedSubtotal: subtotal,
    } = computeBuyerItemsWithSafalCharge(items, BUYER_SAFAL_CHARGE_PERCENT);
    const numTaxRate = Number(taxRate || 0);
    const taxAmount = round2((subtotal * numTaxRate) / 100);
    const freight = round2(Number(freightShipping || 0));
    const grandTotal = round2(subtotal + taxAmount + freight);

    const paid = round2(Math.max(0, Number(initialPaidAmount || 0)));
    if (paid > grandTotal + 0.01) {
      return res.status(400).json({ error: 'Initial paid amount cannot exceed invoice grand total' });
    }
    const balanceDue = round2(Math.max(0, grandTotal - paid));
    const invStatus = balanceDue <= 0.01 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'PENDING';
    const invDateObj = invoiceDate ? new Date(invoiceDate) : new Date();
    const dueDateObj = dueDate ? new Date(dueDate) : new Date(invDateObj.getTime() + 15 * 86400000);

    const created = await prisma.$transaction(async (tx) => {
      const invoiceNumber = await generateNextInvoiceNumber(tx);

      const invoice = await tx.invoice.create({
        data: {
          invoiceNumber,
          invoiceType: 'SALES',
          buyerId: buyer.id,
          partyName: buyer.businessName,
          partyGst: buyer.gstNumber || null,
          partyAddress: [buyer.address, buyer.area, buyer.city].filter(Boolean).join(', ') || null,
          partyEmail: buyer.email || null,
          partyPhone: buyer.mobile,
          invoiceDate: invDateObj,
          dueDate: dueDateObj,
          linkedPoNumber: linkedPoNumber?.trim() || null,
          baseSubtotal,
          safalMarkupRate,
          safalMarkupAmount,
          subtotal,
          taxRate: numTaxRate,
          taxAmount,
          freightShipping: freight,
          grandTotal,
          amountPaid: paid,
          balanceDue,
          status: invStatus,
          paymentTerms,
          paymentMethod: paid > 0 ? paymentMode : null,
          billProofUrl,
          notes: notes?.trim() || null,
          createdById: req.user?.id || null,
          createdByName: req.user?.name || 'Admin',
          items: {
            create: parsedItems,
          },
        },
        include: { items: true },
      });

      let initialPaymentRecord = null;
      if (paid > 0) {
        const paymentRef = await generateNextPaymentRef(tx);
        initialPaymentRecord = await tx.buyerPayment.create({
          data: {
            paymentRef,
            buyerId: buyer.id,
            invoiceId: invoice.id,
            paymentDate: invDateObj,
            referenceNumber: paymentReference?.trim() || null,
            amountPaid: paid,
            paymentMode: String(paymentMode || 'BANK_TRANSFER').toUpperCase(),
            proofUrl: paymentProofUrl,
            recordedById: req.user?.id || null,
            recordedByName: req.user?.name || 'Admin',
            remarks: `Initial payment on bill ${invoiceNumber}`,
          },
        });
      }

      // Notify buyer user account
      await tx.notification.create({
        data: {
          userId: buyer.userId,
          title: `New SAFAL Bill ${invoiceNumber}`,
          message: `Purchase bill ${invoiceNumber} for ₹${grandTotal.toLocaleString('en-IN')} has been recorded. Outstanding balance: ₹${balanceDue.toLocaleString('en-IN')}.`,
          type: 'INFO',
          linkUrl: '/buyer/bills',
        },
      });

      return { invoice, initialPaymentRecord };
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'BUYER_SALE_RECORDED',
      entityType: 'INVOICE',
      entityId: created.invoice.id,
      details: `Recorded sale ${created.invoice.invoiceNumber} for ${buyer.buyerCode} (${buyer.businessName}) · Base: ₹${baseSubtotal} | +${safalMarkupRate}% SAFAL Charge: ₹${safalMarkupAmount} | Buyer Total: ₹${grandTotal} · Paid: ₹${paid}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: buyer.id });

    await syncSalesAttributionOnVerifiedTransaction({
      buyerId: buyer.id,
      invoiceId: created.invoice.id,
      invoiceNumber: created.invoice.invoiceNumber,
      amount: grandTotal,
      actorName: req.user?.name,
    });

    return res.status(201).json({
      message: `Sale bill ${created.invoice.invoiceNumber} created and synced to buyer portal!`,
      invoice: created.invoice,
      payment: created.initialPaymentRecord,
    });
  } catch (err: any) {
    console.error('recordBuyerSaleAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to record buyer sale' });
  }
}

export async function recordBuyerPaymentAdmin(req: AuthRequest, res: Response) {
  try {
    const { buyerId, invoiceId, fieldSellerOrderId, amountPaid, paymentDate, paymentMode = 'BANK_TRANSFER', referenceNumber, remarks } = req.body;
    const proofUrl = req.file ? `/api/uploads/${req.file.filename}` : null;

    const amount = round2(Number(amountPaid || 0));
    if (!buyerId || amount <= 0) {
      return res.status(400).json({ error: 'Valid buyerId and positive payment amount are required' });
    }

    const buyer = await prisma.buyerProfile.findUnique({ where: { id: buyerId } });
    if (!buyer) return res.status(404).json({ error: 'Buyer not found' });

    const payDateObj = paymentDate ? new Date(paymentDate) : new Date();

    const payment = await prisma.$transaction(async (tx) => {
      const paymentRef = await generateNextPaymentRef(tx);

      if (invoiceId) {
        const inv = await tx.invoice.findFirst({ where: { id: invoiceId, buyerId: buyer.id } });
        if (!inv) throw new Error('Specified invoice does not belong to this buyer');
        const nextPaid = round2(Number(inv.amountPaid || 0) + amount);
        const total = round2(Number(inv.grandTotal || 0));
        if (nextPaid > total + 0.01) {
          throw new Error(`Payment ₹${amount} exceeds invoice balance due ₹${round2(total - Number(inv.amountPaid || 0))}`);
        }
        const nextDue = round2(Math.max(0, total - nextPaid));
        const nextStatus = nextDue <= 0.01 ? 'PAID' : 'PARTIALLY_PAID';

        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            amountPaid: nextPaid,
            balanceDue: nextDue,
            status: nextStatus,
            paymentMethod: String(paymentMode).toUpperCase(),
          },
        });

        // Also sync linked FieldSellerOrder if one exists
        await tx.fieldSellerOrder.updateMany({
          where: { linkedInvoiceId: inv.id },
          data: {
            paidAmount: nextPaid,
            dueAmount: nextDue,
            paymentStatus: nextStatus === 'PAID' ? 'PAID' : 'PARTIAL',
          },
        });
      } else if (fieldSellerOrderId) {
        const ord = await tx.fieldSellerOrder.findUnique({ where: { id: fieldSellerOrderId } });
        if (!ord) throw new Error('Order not found');
        const nextPaid = round2(Number(ord.paidAmount || 0) + amount);
        const total = round2(Number(ord.orderValue || 0));
        if (nextPaid > total + 0.01) {
          throw new Error('Payment exceeds order balance due');
        }
        const nextDue = round2(Math.max(0, total - nextPaid));
        await tx.fieldSellerOrder.update({
          where: { id: ord.id },
          data: {
            paidAmount: nextPaid,
            dueAmount: nextDue,
            paymentStatus: nextDue <= 0.01 ? 'PAID' : 'PARTIAL',
          },
        });
      }

      const rec = await tx.buyerPayment.create({
        data: {
          paymentRef,
          buyerId: buyer.id,
          invoiceId: invoiceId || null,
          fieldSellerOrderId: fieldSellerOrderId || null,
          paymentDate: payDateObj,
          referenceNumber: referenceNumber?.trim() || null,
          amountPaid: amount,
          paymentMode: String(paymentMode || 'BANK_TRANSFER').toUpperCase(),
          proofUrl,
          recordedById: req.user?.id || null,
          recordedByName: req.user?.name || 'Admin',
          remarks: remarks?.trim() || null,
        },
        include: {
          invoice: { select: { id: true, invoiceNumber: true } },
        },
      });

      await tx.notification.create({
        data: {
          userId: buyer.userId,
          title: `Payment Recorded (${paymentRef})`,
          message: `Your payment of ₹${amount.toLocaleString('en-IN')} via ${paymentMode}${rec.invoice ? ` for ${rec.invoice.invoiceNumber}` : ''} has been credited.`,
          type: 'SUCCESS',
          linkUrl: '/buyer/payments',
        },
      });

      return rec;
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'BUYER_PAYMENT_RECORDED',
      entityType: 'BUYER_PAYMENT',
      entityId: payment.id,
      details: `Recorded payment ${payment.paymentRef} of ₹${amount} for ${buyer.buyerCode} (${buyer.businessName})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: buyer.id });

    await syncSalesAttributionOnVerifiedTransaction({
      buyerId: buyer.id,
      invoiceId: payment.invoiceId,
      invoiceNumber: payment.invoice?.invoiceNumber,
      amount,
      isPaymentOnly: true,
      actorName: req.user?.name,
    });

    return res.status(201).json({
      message: `Payment ${payment.paymentRef} of ₹${amount.toLocaleString('en-IN')} recorded!`,
      payment,
    });
  } catch (err: any) {
    console.error('recordBuyerPaymentAdmin error:', err);
    return res.status(400).json({ error: err.message || 'Failed to record payment' });
  }
}

export async function getAllBuyerTransactionsAdmin(req: AuthRequest, res: Response) {
  try {
    const { buyerId, fromDate, toDate, paymentStatus, search } = req.query;
    const where: any = {};
    if (buyerId && buyerId !== 'ALL') where.id = String(buyerId);

    const buyers = await prisma.buyerProfile.findMany({ where });
    const allTx: Array<NormalizedTransaction & { buyerId: string; buyerCode: string; buyerName: string; area: string | null }> = [];

    for (const b of buyers) {
      const ledger = await buildBuyerLedger(b.id, {
        fromDate: fromDate as string | undefined,
        toDate: toDate as string | undefined,
        paymentStatus: paymentStatus as string | undefined,
        includeInternal: true,
      });
      if (!ledger) continue;
      for (const tx of ledger.transactions) {
        allTx.push({
          ...tx,
          buyerId: b.id,
          buyerCode: b.buyerCode,
          buyerName: b.businessName,
          area: b.area,
        });
      }
    }

    let result = allTx.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      result = result.filter(
        (t) =>
          t.billNumber.toLowerCase().includes(q) ||
          t.buyerName.toLowerCase().includes(q) ||
          t.buyerCode.toLowerCase().includes(q) ||
          t.fruitsSummary.toLowerCase().includes(q)
      );
    }

    return res.json({ transactions: result });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch buyer transactions' });
  }
}

export async function getAllBuyerBillsAdmin(req: AuthRequest, res: Response) {
  try {
    const { buyerId, status, search } = req.query;
    const where: any = { buyerId: { not: null } };
    if (buyerId && buyerId !== 'ALL') where.buyerId = String(buyerId);
    if (status && status !== 'ALL') where.status = String(status).toUpperCase();
    if (search && String(search).trim()) {
      const q = String(search).trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { partyName: { contains: q, mode: 'insensitive' } },
      ];
    }

    const invoices = await prisma.invoice.findMany({
      where,
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true, mobile: true, area: true } },
        items: true,
        payments: { orderBy: { paymentDate: 'desc' } },
      },
      orderBy: { invoiceDate: 'desc' },
    });

    return res.json({ bills: invoices });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch buyer bills' });
  }
}

export async function downloadBuyerBillAdminPDF(req: AuthRequest, res: Response) {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, buyerId: { not: null } },
      include: { items: true, buyer: true },
    });
    if (!invoice) return res.status(404).json({ error: 'Buyer invoice not found' });

    generateInvoicePDF(
      {
        invoiceNumber: invoice.invoiceNumber,
        invoiceType: invoice.invoiceType,
        invoiceDate: new Date(invoice.invoiceDate).toLocaleDateString('en-IN'),
        dueDate: new Date(invoice.dueDate).toLocaleDateString('en-IN'),
        partyName: invoice.partyName,
        partyGst: invoice.partyGst || invoice.buyer?.gstNumber,
        partyAddress: invoice.partyAddress || invoice.buyer?.address,
        partyPhone: invoice.partyPhone || invoice.buyer?.mobile,
        partyEmail: invoice.partyEmail || invoice.buyer?.email,
        buyerCode: invoice.buyer?.buyerCode,
        linkedPoNumber: invoice.linkedPoNumber,
        paymentTerms: invoice.paymentTerms,
        paymentMethod: invoice.paymentMethod,
        notes: invoice.notes,
        subtotal: Number(invoice.subtotal),
        taxRate: Number(invoice.taxRate),
        taxAmount: Number(invoice.taxAmount),
        freightShipping: Number(invoice.freightShipping),
        grandTotal: Number(invoice.grandTotal),
        amountPaid: Number(invoice.amountPaid),
        balanceDue: Number(invoice.balanceDue),
        status: invoice.status,
        items: invoice.items.map((it) => ({
          description: it.description,
          fruitName: it.fruitName,
          variety: it.variety,
          hsnCode: it.hsnCode,
          quantity: Number(it.quantity),
          unit: it.unit,
          weightKg: it.weightKg ? Number(it.weightKg) : null,
          rate: Number(it.rate),
          amount: Number(it.amount),
        })),
      },
      res
    );
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to generate invoice PDF' });
  }
}

export async function getAllBuyerPaymentsAdmin(req: AuthRequest, res: Response) {
  try {
    const { buyerId, paymentMode, search } = req.query;
    const where: any = {};
    if (buyerId && buyerId !== 'ALL') where.buyerId = String(buyerId);
    if (paymentMode && paymentMode !== 'ALL') where.paymentMode = String(paymentMode).toUpperCase();

    const payments = await prisma.buyerPayment.findMany({
      where,
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true, mobile: true, area: true } },
        invoice: { select: { id: true, invoiceNumber: true } },
        fieldSellerOrder: { select: { id: true, orderNumber: true } },
        purchaseOrder: { select: { id: true, poNumber: true } },
      },
      orderBy: { paymentDate: 'desc' },
    });

    let rows = payments.map((p) => ({
      id: p.id,
      paymentRef: p.paymentRef,
      buyerId: p.buyerId,
      buyerCode: p.buyer.buyerCode,
      buyerName: p.buyer.businessName,
      buyerArea: p.buyer.area,
      relatedBill: p.invoice?.invoiceNumber || p.fieldSellerOrder?.orderNumber || p.purchaseOrder?.poNumber || 'Account Credit',
      invoiceId: p.invoiceId,
      paymentDate: p.paymentDate.toISOString(),
      referenceNumber: p.referenceNumber,
      amountPaid: round2(Number(p.amountPaid)),
      paymentMode: p.paymentMode,
      proofUrl: p.proofUrl || null,
      recordedByName: p.recordedByName,
      remarks: p.remarks,
    }));

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.paymentRef.toLowerCase().includes(q) ||
          r.buyerName.toLowerCase().includes(q) ||
          r.buyerCode.toLowerCase().includes(q) ||
          r.relatedBill.toLowerCase().includes(q) ||
          (r.referenceNumber || '').toLowerCase().includes(q)
      );
    }

    return res.json({
      payments: rows,
      totalCollected: round2(rows.reduce((s, r) => s + r.amountPaid, 0)),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch payments' });
  }
}

export async function getAllOutstandingDuesAdmin(_req: AuthRequest, res: Response) {
  try {
    const buyers = await prisma.buyerProfile.findMany({ orderBy: { businessName: 'asc' } });
    const dueBills: Array<any> = [];
    const buyerDueSummary: Array<any> = [];

    for (const b of buyers) {
      const ledger = await buildBuyerLedger(b.id);
      if (!ledger || ledger.summary.outstandingBalance <= 0.01) continue;
      buyerDueSummary.push({
        buyerId: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        mobile: b.mobile,
        area: b.area,
        totalPurchaseValue: ledger.summary.totalPurchaseValue,
        totalAmountPaid: ledger.summary.totalAmountPaid,
        outstandingBalance: ledger.summary.outstandingBalance,
        unpaidBillsCount: ledger.outstandingBills.length,
        lastPurchaseDate: ledger.summary.lastPurchaseDate,
      });
      for (const bill of ledger.outstandingBills) {
        dueBills.push({
          ...bill,
          buyerId: b.id,
          buyerCode: b.buyerCode,
          buyerName: b.businessName,
          area: b.area,
        });
      }
    }

    buyerDueSummary.sort((a, b) => b.outstandingBalance - a.outstandingBalance);
    dueBills.sort((a, b) => b.outstandingBalance - a.outstandingBalance);

    return res.json({
      totalOutstanding: round2(buyerDueSummary.reduce((s, b) => s + b.outstandingBalance, 0)),
      buyersWithDuesCount: buyerDueSummary.length,
      buyerDueSummary,
      dueBills,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to compute outstanding dues' });
  }
}

export async function getBuyerAnalyticsAdmin(req: AuthRequest, res: Response) {
  try {
    const { fromDate, toDate, area } = req.query;
    const where: any = {};
    if (area && area !== 'ALL') where.area = String(area);

    const buyers = await prisma.buyerProfile.findMany({
      where,
      include: { assignedEmployee: { select: { id: true, fullName: true } } },
    });

    const buyerMetrics: Array<any> = [];
    const monthlyAgg = new Map<string, { month: string; label: string; sales: number; collected: number; outstanding: number; boxes: number }>();
    const fruitAgg = new Map<string, { fruitName: string; variety: string; totalBoxes: number; totalWeightKg: number; totalValue: number; buyersCount: number; buyerIds: Set<string> }>();
    const areaAgg = new Map<string, { area: string; buyersCount: number; totalSales: number; totalCollected: number; outstanding: number }>();

    const thirtyDaysAgo = Date.now() - 30 * 86400000;

    for (const b of buyers) {
      const ledger = await buildBuyerLedger(b.id, {
        fromDate: fromDate as string | undefined,
        toDate: toDate as string | undefined,
      });
      if (!ledger) continue;

      const lastMs = ledger.summary.lastPurchaseDate ? new Date(ledger.summary.lastPurchaseDate).getTime() : 0;
      const isInactiveBuyer = b.status !== 'ACTIVE' || !lastMs || lastMs < thirtyDaysAgo;

      buyerMetrics.push({
        id: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        contactPerson: b.contactPerson,
        mobile: b.mobile,
        area: b.area || 'Unassigned',
        city: b.city,
        category: b.category,
        status: b.status,
        totalPurchases: ledger.summary.totalPurchaseValue,
        totalPaid: ledger.summary.totalAmountPaid,
        outstandingBalance: ledger.summary.outstandingBalance,
        totalBoxes: ledger.summary.totalBoxesPurchased,
        transactionsCount: ledger.summary.totalTransactions,
        lastPurchaseDate: ledger.summary.lastPurchaseDate,
        isRepeatBuyer: ledger.summary.totalTransactions >= 2,
        isInactiveOrDormant: isInactiveBuyer,
      });

      const aKey = b.area || b.city || 'Unassigned';
      const aEntry = areaAgg.get(aKey) || { area: aKey, buyersCount: 0, totalSales: 0, totalCollected: 0, outstanding: 0 };
      aEntry.buyersCount += 1;
      aEntry.totalSales = round2(aEntry.totalSales + ledger.summary.totalPurchaseValue);
      aEntry.totalCollected = round2(aEntry.totalCollected + ledger.summary.totalAmountPaid);
      aEntry.outstanding = round2(aEntry.outstanding + ledger.summary.outstandingBalance);
      areaAgg.set(aKey, aEntry);

      for (const m of ledger.monthlySummary) {
        const mEntry = monthlyAgg.get(m.month) || { month: m.month, label: m.label, sales: 0, collected: 0, outstanding: 0, boxes: 0 };
        mEntry.sales = round2(mEntry.sales + m.purchases);
        mEntry.collected = round2(mEntry.collected + m.paid);
        mEntry.outstanding = round2(mEntry.outstanding + m.outstanding);
        mEntry.boxes = round2(mEntry.boxes + m.boxes);
        monthlyAgg.set(m.month, mEntry);
      }

      for (const f of ledger.fruitBreakdown) {
        const fKey = `${f.fruitName.toLowerCase()}::${f.variety.toLowerCase()}`;
        const fEntry = fruitAgg.get(fKey) || {
          fruitName: f.fruitName,
          variety: f.variety,
          totalBoxes: 0,
          totalWeightKg: 0,
          totalValue: 0,
          buyersCount: 0,
          buyerIds: new Set<string>(),
        };
        fEntry.totalBoxes = round2(fEntry.totalBoxes + f.totalBoxes);
        fEntry.totalWeightKg = round2(fEntry.totalWeightKg + f.totalWeightKg);
        fEntry.totalValue = round2(fEntry.totalValue + f.totalPurchaseValue);
        fEntry.buyerIds.add(b.id);
        fEntry.buyersCount = fEntry.buyerIds.size;
        fruitAgg.set(fKey, fEntry);
      }
    }

    const topBuyers = [...buyerMetrics].sort((a, b) => b.totalPurchases - a.totalPurchases).slice(0, 10);
    const repeatBuyers = buyerMetrics.filter((b) => b.isRepeatBuyer).sort((a, b) => b.transactionsCount - a.transactionsCount);
    const inactiveBuyers = buyerMetrics.filter((b) => b.isInactiveOrDormant);

    const totalBuyerSales = round2(buyerMetrics.reduce((s, b) => s + b.totalPurchases, 0));
    const totalCollected = round2(buyerMetrics.reduce((s, b) => s + b.totalPaid, 0));
    const totalOutstanding = round2(buyerMetrics.reduce((s, b) => s + b.outstandingBalance, 0));

    const [allFieldAreas, salesEmployees, transferRows, allBuyersRaw] = await Promise.all([
      prisma.fieldArea.findMany({
        where: { isActive: true },
        include: {
          assignments: {
            where: { isActive: true },
            include: {
              employee: { select: { id: true, employeeId: true, fullName: true, status: true, userId: true, isSalesEmployee: true } },
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.employee.findMany({
        where: { status: 'ACTIVE', OR: [{ isSalesEmployee: true }, { assignedBuyers: { some: {} } }] },
        select: { id: true, employeeId: true, fullName: true, designation: true, department: true },
        orderBy: { fullName: 'asc' },
      }),
      prisma.buyerEmployeeAssignment.findMany({
        include: {
          buyer: { select: { id: true, buyerCode: true, businessName: true, area: true, city: true } },
          employee: { select: { id: true, employeeId: true, fullName: true } },
        },
        orderBy: { assignedAt: 'desc' },
        take: 150,
      }),
      prisma.buyerProfile.findMany({
        where,
        include: {
          assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
          fieldArea: { select: { id: true, name: true, district: true } },
        },
      }),
    ]);

    const buyerByIdMap = new Map(buyerMetrics.map((bm) => [bm.id, bm]));
    const assignedBuyersList = allBuyersRaw.filter((b) => Boolean(b.assignedEmployeeId));
    const unassignedBuyersList = allBuyersRaw.filter((b) => !b.assignedEmployeeId);

    const areaResolutions = allFieldAreas.map((fa) => {
      const resArea = resolveResponsibleEmployeeForArea(fa);
      const areaBuyers = allBuyersRaw.filter((b) => {
        const m = matchBuyerToFieldArea(b, allFieldAreas);
        return b.fieldAreaId === fa.id || m.matchedArea?.id === fa.id;
      });
      const assignedCount = areaBuyers.filter((b) => Boolean(b.assignedEmployeeId)).length;
      const salesSum = round2(areaBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.totalPurchases || 0), 0));
      const collectedSum = round2(areaBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.totalPaid || 0), 0));
      const outSum = round2(areaBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.outstandingBalance || 0), 0));
      return {
        areaId: fa.id,
        area: fa.name,
        district: fa.district || '—',
        assignmentStatus: resArea.status,
        hasConflict: resArea.hasConflict,
        responsibleEmployeeName: resArea.responsibleEmployee?.fullName || (resArea.hasConflict ? 'Conflict (Multiple)' : 'Unassigned'),
        responsibleEmployeeCode: resArea.responsibleEmployee?.employeeId || null,
        buyersCount: areaBuyers.length,
        assignedCount,
        unassignedCount: areaBuyers.length - assignedCount,
        totalSales: salesSum,
        totalCollected: collectedSum,
        outstanding: outSum,
      };
    });

    const employeeWiseDistribution = salesEmployees
      .map((emp) => {
        const empBuyers = allBuyersRaw.filter((b) => b.assignedEmployeeId === emp.id);
        const verifiedPurchaseValue = round2(empBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.totalPurchases || 0), 0));
        const collectedValue = round2(empBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.totalPaid || 0), 0));
        const outstandingBalance = round2(empBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.outstandingBalance || 0), 0));
        const boxesSold = round2(empBuyers.reduce((s, b) => s + (buyerByIdMap.get(b.id)?.totalBoxes || 0), 0));
        return {
          employeeId: emp.id,
          employeeCode: emp.employeeId,
          fullName: emp.fullName,
          designation: emp.designation || emp.department || 'Sales',
          assignedCustomersCount: empBuyers.length,
          verifiedPurchaseValue,
          collectedValue,
          outstandingBalance,
          boxesSold,
        };
      })
      .sort((a, b) => b.verifiedPurchaseValue - a.verifiedPurchaseValue || b.assignedCustomersCount - a.assignedCustomersCount);

    const transferredHistoryRows = transferRows.filter((tr) => Boolean(tr.previousEmployeeId));
    const awaitingMappingCount = unassignedBuyersList.filter((b) => {
      const m = matchBuyerToFieldArea(b, allFieldAreas);
      return Boolean(m.matchedArea && m.resolution?.responsibleEmployee);
    }).length;

    const thirtyDaysAgoMs = Date.now() - 30 * 86400000;
    const newlyAssignedCustomers = allBuyersRaw.filter(
      (b) => b.assignedEmployeeId && new Date(b.registrationDate || b.createdAt).getTime() >= thirtyDaysAgoMs
    );

    const monthlyAcqMap = new Map<string, { month: string; label: string; newCustomers: number; assignedCount: number; unassignedCount: number }>();
    for (const b of allBuyersRaw) {
      const d = new Date(b.registrationDate || b.createdAt);
      const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
      const entry = monthlyAcqMap.get(mKey) || { month: mKey, label, newCustomers: 0, assignedCount: 0, unassignedCount: 0 };
      entry.newCustomers += 1;
      if (b.assignedEmployeeId) entry.assignedCount += 1;
      else entry.unassignedCount += 1;
      monthlyAcqMap.set(mKey, entry);
    }

    return res.json({
      kpis: {
        totalBuyers: buyerMetrics.length,
        activeBuyers: buyerMetrics.filter((b) => b.status === 'ACTIVE').length,
        inactiveBuyersCount: buyerMetrics.filter((b) => b.status !== 'ACTIVE').length,
        repeatBuyersCount: repeatBuyers.length,
        totalBuyerSales,
        totalCollected,
        totalOutstanding,
        totalBoxesSold: round2(buyerMetrics.reduce((s, b) => s + b.totalBoxes, 0)),
        assignedBuyersCount: assignedBuyersList.length,
        unassignedBuyersCount: unassignedBuyersList.length,
        newlyAssignedCount: newlyAssignedCustomers.length,
        transferredBuyersCount: transferredHistoryRows.length,
        awaitingMappingCount,
        totalActiveAreas: allFieldAreas.length,
        areasWithoutEmployeesCount: areaResolutions.filter((a) => a.assignmentStatus === 'UNASSIGNED_AREA').length,
        areasWithConflictsCount: areaResolutions.filter((a) => a.hasConflict).length,
      },
      topBuyers,
      repeatBuyers,
      inactiveBuyers,
      fruitWiseDemand: Array.from(fruitAgg.values())
        .map(({ buyerIds, ...rest }) => rest)
        .sort((a, b) => b.totalValue - a.totalValue),
      monthlySalesTrend: Array.from(monthlyAgg.values()).sort((a, b) => a.month.localeCompare(b.month)),
      areaWiseSales: Array.from(areaAgg.values()).sort((a, b) => b.totalSales - a.totalSales),
      areaWiseDistribution: areaResolutions,
      employeeWiseDistribution,
      unassignedCustomersReport: unassignedBuyersList.map((b) => ({
        id: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        mobile: b.mobile,
        area: b.area || b.villageTown || b.city || 'Unknown',
        registrationDate: b.registrationDate,
        totalPurchases: buyerByIdMap.get(b.id)?.totalPurchases || 0,
      })),
      newCustomerAssignmentsReport: newlyAssignedCustomers.map((b) => ({
        id: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        area: b.area || b.fieldArea?.name || b.city || '—',
        assignedEmployeeName: b.assignedEmployee?.fullName || '—',
        assignedEmployeeCode: b.assignedEmployee?.employeeId || null,
        registrationDate: b.registrationDate,
      })),
      recentTransfersReport: transferredHistoryRows.slice(0, 50).map((r) => ({
        id: r.id,
        buyerId: r.buyerId,
        customerId: r.buyer?.buyerCode || r.buyerId,
        customerName: r.buyer?.businessName || 'Customer',
        area: r.buyer?.area || r.buyer?.city || '—',
        previousEmployeeName: r.previousEmployeeName || 'Unassigned',
        newEmployeeName: r.employee?.fullName || '—',
        transferType: (r as any).transferType || 'INDIVIDUAL',
        transferredAt: r.assignedAt,
        reason: r.reason || '—',
      })),
      monthlyAcquisitionReport: Array.from(monthlyAcqMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      buyerMetrics,
    });
  } catch (err: any) {
    console.error('getBuyerAnalyticsAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to generate buyer analytics' });
  }
}

export async function deleteBuyerOrderAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can delete buyer orders and bills' });
    }

    const rawId = String(req.params.id || '').trim();
    const cleanId = rawId.replace(/^(inv|ord|cd):/i, '');
    const hintSource = String(req.query.sourceType || '').toUpperCase();

    let affectedBuyerId: string | null = null;
    let deletedLabel = '';

    await prisma.$transaction(async (tx) => {
      // 1. Try matching Invoice (either directly or via sourceType=INVOICE)
      const inv =
        hintSource !== 'FIELD_ORDER' && hintSource !== 'CUSTOMER_DUE'
          ? await tx.invoice.findUnique({ where: { id: cleanId } })
          : null;

      if (inv) {
        affectedBuyerId = inv.buyerId;
        deletedLabel = inv.invoiceNumber;

        // Clean linked payments, sales order request references, performance points & field orders
        await tx.buyerPayment.deleteMany({ where: { invoiceId: inv.id } });
        await tx.salesOrderRequest.updateMany({
          where: { linkedInvoiceId: inv.id },
          data: { linkedInvoiceId: null, status: 'CANCELLED' },
        });
        await tx.salesPerformanceRecord.deleteMany({
          where: { sourceId: inv.id },
        });
        await tx.fieldSellerOrder.deleteMany({
          where: { linkedInvoiceId: inv.id },
        });
        await tx.invoice.delete({ where: { id: inv.id } });
        return;
      }

      // 2. Try matching FieldSellerOrder
      const ord =
        hintSource !== 'CUSTOMER_DUE'
          ? await tx.fieldSellerOrder.findUnique({ where: { id: cleanId } })
          : null;

      if (ord) {
        affectedBuyerId = ord.buyerId;
        deletedLabel = ord.orderNumber;

        await tx.buyerPayment.deleteMany({
          where: {
            OR: [
              { fieldSellerOrderId: ord.id },
              ...(ord.linkedInvoiceId ? [{ invoiceId: ord.linkedInvoiceId }] : []),
            ],
          },
        });
        if (ord.linkedInvoiceId) {
          await tx.salesOrderRequest.updateMany({
            where: { linkedInvoiceId: ord.linkedInvoiceId },
            data: { linkedInvoiceId: null, status: 'CANCELLED' },
          });
          await tx.salesPerformanceRecord.deleteMany({
            where: { sourceId: ord.linkedInvoiceId },
          });
        }
        await tx.fieldSellerOrder.delete({ where: { id: ord.id } });
        if (ord.linkedInvoiceId) {
          await tx.invoice.deleteMany({ where: { id: ord.linkedInvoiceId } });
        }
        return;
      }

      // 3. Try matching PurchaseOrder (Customer Due / CD order)
      const po = await tx.purchaseOrder.findUnique({ where: { id: cleanId } });
      if (po) {
        affectedBuyerId = po.buyerId;
        deletedLabel = po.poNumber;

        await tx.buyerPayment.deleteMany({ where: { purchaseOrderId: po.id } });
        await tx.salesOrderRequest.updateMany({
          where: { linkedPoId: po.id },
          data: { linkedPoId: null, status: 'CANCELLED' },
        });
        await tx.purchaseOrder.delete({ where: { id: po.id } });
        return;
      }

      throw new Error('Order / Bill record not found');
    });

    if (affectedBuyerId) {
      // Remove FIRST_PURCHASE points if buyer now has 0 remaining verified transactions
      const [remInv, remOrd] = await Promise.all([
        prisma.invoice.count({ where: { buyerId: affectedBuyerId, status: { not: 'CANCELLED' } } }),
        prisma.fieldSellerOrder.count({ where: { buyerId: affectedBuyerId, orderStatus: { not: 'CANCELLED' } } }),
      ]);
      if (remInv + remOrd === 0) {
        await prisma.salesPerformanceRecord.deleteMany({
          where: { referenceKey: `FIRST_PURCHASE:${affectedBuyerId}` },
        });
      }
      notifyLiveSync({ type: 'BUYER_UPDATED', entityId: affectedBuyerId });
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'BUYER_ORDER_DELETED',
      entityType: 'BUYER_ORDER',
      entityId: cleanId,
      details: `Deleted buyer order/bill ${deletedLabel || cleanId} (removed from Admin & Buyer Portal)`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `Order / Bill ${deletedLabel || ''} deleted permanently from Admin & Buyer Portal.`,
      deletedId: cleanId,
      buyerId: affectedBuyerId,
    });
  } catch (err: any) {
    console.error('deleteBuyerOrderAdmin error:', err);
    return res.status(err.message === 'Order / Bill record not found' ? 404 : 500).json({
      error: err.message || 'Failed to delete buyer order/bill',
    });
  }
}
