import { Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import {
  BUYER_SAFAL_CHARGE_PERCENT,
  buildBuyerLedger,
  computeBuyerItemsWithSafalCharge,
  extractFruitAndVariety,
  generateNextInvoiceNumber,
  generateNextPaymentRef,
} from './buyerController.js';
import { generateNextEmployeeId } from './employeeController.js';
import {
  confirmBulkCustomerMapping,
  previewExistingCustomerMappings,
} from '../services/areaAssignmentService.js';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function normalizePhone10(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function getMonthKey(date = new Date()): string {
  const ist = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
  return ist.slice(0, 7); // YYYY-MM
}

function resolveDateFilterWindow(dateRange?: string, fromDate?: string, toDate?: string): { start: Date | null; end: Date | null } {
  const nowIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const [y, m, d] = nowIst.split('-').map(Number);

  if (dateRange === 'custom' && (fromDate || toDate)) {
    return {
      start: fromDate ? new Date(`${fromDate}T00:00:00.000Z`) : null,
      end: toDate ? new Date(`${toDate}T23:59:59.999Z`) : null,
    };
  }
  if (dateRange === 'today') {
    return {
      start: new Date(`${nowIst}T00:00:00.000Z`),
      end: new Date(`${nowIst}T23:59:59.999Z`),
    };
  }
  if (dateRange === 'week') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const day = dt.getUTCDay();
    const diffToMon = day === 0 ? 6 : day - 1;
    const monday = new Date(dt);
    monday.setUTCDate(dt.getUTCDate() - diffToMon);
    return {
      start: monday,
      end: new Date(`${nowIst}T23:59:59.999Z`),
    };
  }
  if (dateRange === 'month') {
    return {
      start: new Date(Date.UTC(y, m - 1, 1)),
      end: new Date(Date.UTC(y, m, 0, 23, 59, 59, 999)),
    };
  }
  if (dateRange === 'fy') {
    const fyStartYear = m >= 4 ? y : y - 1;
    return {
      start: new Date(Date.UTC(fyStartYear, 3, 1)), // Apr 1
      end: new Date(Date.UTC(fyStartYear + 1, 2, 31, 23, 59, 59, 999)), // Mar 31
    };
  }
  return { start: null, end: null };
}

function inWindow(dateValue: Date | string, start: Date | null, end: Date | null): boolean {
  const t = new Date(dateValue).getTime();
  if (start && t < start.getTime()) return false;
  if (end && t > end.getTime()) return false;
  return true;
}

async function resolveCurrentSalesEmployee(req: AuthRequest) {
  const user = req.user;
  if (!user) return { errorStatus: 401, errorMessage: 'Authentication required', employee: null as any };

  if (user.role === 'VENDOR' || user.role === 'BUYER') {
    return { errorStatus: 403, errorMessage: 'Access denied for this portal role', employee: null as any };
  }

  // Admin / Accountant can inspect a specific employee via ?employeeId=...
  if ((user.role === 'ADMIN' || user.role === 'ACCOUNTANT') && typeof req.query.employeeId === 'string' && req.query.employeeId) {
    const emp = await prisma.employee.findUnique({
      where: { id: req.query.employeeId },
      include: { user: { select: { id: true, email: true, role: true, isActive: true, name: true } } },
    });
    if (!emp) return { errorStatus: 404, errorMessage: 'Sales employee not found', employee: null as any };
    return { errorStatus: 0, errorMessage: '', employee: emp };
  }

  const emp = await prisma.employee.findFirst({
    where: { OR: [{ userId: user.id }, { email: { equals: user.email, mode: 'insensitive' } }] },
    include: { user: { select: { id: true, email: true, role: true, isActive: true, name: true } } },
  });

  if (!emp) {
    return { errorStatus: 403, errorMessage: 'Sales Employee profile is not linked to your account', employee: null as any };
  }
  if (emp.status !== 'ACTIVE') {
    return { errorStatus: 403, errorMessage: 'Employee account is inactive', employee: null as any };
  }
  return { errorStatus: 0, errorMessage: '', employee: emp };
}

async function getScoringConfigOrInit() {
  let cfg = await prisma.salesScoringConfig.findFirst();
  if (!cfg) {
    cfg = await prisma.salesScoringConfig.create({ data: {} });
  }
  return cfg;
}

async function createSalesAndBellNotification(params: {
  userId?: string | null;
  recipientRole?: string | null;
  employeeId?: string | null;
  buyerId?: string | null;
  leadId?: string | null;
  orderRequestId?: string | null;
  category: string;
  title: string;
  message: string;
  linkUrl?: string;
}) {
  await prisma.salesNotification.create({
    data: {
      userId: params.userId || null,
      recipientRole: params.recipientRole || null,
      employeeId: params.employeeId || null,
      buyerId: params.buyerId || null,
      leadId: params.leadId || null,
      orderRequestId: params.orderRequestId || null,
      category: params.category,
      title: params.title,
      message: params.message,
      linkUrl: params.linkUrl || null,
    },
  });

  await prisma.notification.create({
    data: {
      userId: params.userId || null,
      recipientRole: params.userId ? null : params.recipientRole || 'ADMIN',
      title: params.title,
      message: params.message,
      type: params.category.includes('OVERDUE') ? 'WARNING' : 'INFO',
      linkUrl: params.linkUrl || null,
    },
  });
}

async function generateNextLeadCode(): Promise<string> {
  const existing = await prisma.salesLead.findMany({ select: { leadCode: true } });
  let maxNum = 0;
  for (const row of existing) {
    const m = row.leadCode.match(/(\d+)/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `LEAD-${String(maxNum + 1).padStart(3, '0')}`;
}

async function generateNextOrderRequestNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const count = await prisma.salesOrderRequest.count();
  return `REQ/SF/${year}/${String(count + 1).padStart(3, '0')}`;
}

async function generateNextBuyerCodeReverse(tx: any = prisma): Promise<string> {
  const all = await tx.buyerProfile.findMany({ select: { buyerCode: true } });
  let minNum = 451;
  const used = new Set<string>();
  for (const row of all) {
    used.add(row.buyerCode.toUpperCase());
    const m = row.buyerCode.match(/BUYER-(\d+)/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n <= 450 && n >= 1 && n < minNum) minNum = n;
    }
  }
  let candidate = Math.min(450, minNum - 1);
  if (candidate < 1) candidate = 450;
  while (used.has(`BUYER-${String(candidate).padStart(3, '0')}`) && candidate > 0) {
    candidate--;
  }
  if (candidate <= 0) {
    candidate = 451;
    while (used.has(`BUYER-${String(candidate).padStart(3, '0')}`)) candidate++;
  }
  return `BUYER-${String(candidate).padStart(3, '0')}`;
}

async function awardSalesPointsIdempotent(params: {
  employeeId: string;
  monthYear?: string;
  activityType: string;
  points: number;
  sourceType: string;
  sourceId: string;
  referenceKey: string;
  reason: string;
  createdById?: string | null;
}) {
  if (!params.points || params.points === 0) return null;
  const existing = await prisma.salesPerformanceRecord.findUnique({
    where: { referenceKey: params.referenceKey },
  });
  if (existing) return existing;

  return prisma.salesPerformanceRecord.create({
    data: {
      employeeId: params.employeeId,
      monthYear: params.monthYear || getMonthKey(),
      activityType: params.activityType,
      points: params.points,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      referenceKey: params.referenceKey,
      reason: params.reason,
      status: 'VERIFIED',
      createdById: params.createdById || null,
    },
  });
}

/**
 * Shared hook called whenever a verified Buyer invoice or payment happens across ERP workflows:
 * - Converts matching SalesLead to CONVERTED (or ACTIVE_BUYER on repeat purchases)
 * - Awards idempotent first/repeat purchase points to assigned Sales Employee
 * - Notifies Sales Employee & Admin about verified transaction / payment updates
 */
export async function syncSalesAttributionOnVerifiedTransaction(params: {
  buyerId: string;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  amount?: number;
  isPaymentOnly?: boolean;
  actorName?: string;
}) {
  try {
    const buyer = await prisma.buyerProfile.findUnique({
      where: { id: params.buyerId },
      include: {
        assignedEmployee: {
          include: { user: { select: { id: true } } },
        },
        invoices: {
          where: { status: { not: 'CANCELLED' } },
          select: { id: true, invoiceDate: true, grandTotal: true },
        },
        orders: {
          where: { orderStatus: { not: 'CANCELLED' } },
          select: { id: true, linkedInvoiceId: true },
        },
      },
    });
    if (!buyer) return;

    const standaloneOrders = (buyer.orders || []).filter((o) => !o.linkedInvoiceId).length;
    const verifiedTxnCount = (buyer.invoices || []).length + standaloneOrders;

    // 1. Auto-convert any matching SalesLead once a verified transaction exists
    if (verifiedTxnCount > 0) {
      const mobileTail = normalizePhone10(buyer.mobile);
      const matchingLeads = await prisma.salesLead.findMany({
        where: {
          OR: [
            { convertedBuyerId: buyer.id },
            ...(mobileTail ? [{ mobile: { endsWith: mobileTail } }] : []),
          ],
          status: { notIn: ['LOST_LEAD'] },
        },
      });

      const targetStatus = verifiedTxnCount >= 2 ? 'ACTIVE_BUYER' : 'CONVERTED';
      for (const lead of matchingLeads) {
        if (lead.status !== targetStatus || lead.convertedBuyerId !== buyer.id) {
          await prisma.salesLead.update({
            where: { id: lead.id },
            data: {
              convertedBuyerId: buyer.id,
              convertedAt: lead.convertedAt || new Date(),
              status: targetStatus,
            },
          });
        }
      }
    }

    // 2. Award verified performance points to assigned Sales Employee
    const emp = buyer.assignedEmployee;
    if (!emp) return;

    const cfg = await getScoringConfigOrInit();

    if (!params.isPaymentOnly && params.invoiceId && verifiedTxnCount > 0) {
      await awardSalesPointsIdempotent({
        employeeId: emp.id,
        activityType: 'UNIQUE_BUYER_REG',
        points: cfg.uniqueBuyerPoints,
        sourceType: 'BUYER',
        sourceId: buyer.id,
        referenceKey: `UNIQUE_BUYER_REG:${buyer.id}`,
        reason: `Verified unique buyer acquisition: ${buyer.buyerCode} (${buyer.businessName})`,
      });

      if (verifiedTxnCount === 1) {
        await awardSalesPointsIdempotent({
          employeeId: emp.id,
          activityType: 'FIRST_PURCHASE',
          points: cfg.firstPurchasePoints,
          sourceType: 'INVOICE',
          sourceId: params.invoiceId,
          referenceKey: `FIRST_PURCHASE:${buyer.id}`,
          reason: `First verified purchase by ${buyer.businessName} (${params.invoiceNumber || params.invoiceId})`,
        });
      } else {
        await awardSalesPointsIdempotent({
          employeeId: emp.id,
          activityType: 'REPEAT_PURCHASE',
          points: cfg.repeatPurchasePoints,
          sourceType: 'INVOICE',
          sourceId: params.invoiceId,
          referenceKey: `REPEAT_PURCHASE:${params.invoiceId}`,
          reason: `Repeat verified purchase by ${buyer.businessName} (${params.invoiceNumber || params.invoiceId})`,
        });
      }

      if (emp.user?.id) {
        await createSalesAndBellNotification({
          userId: emp.user.id,
          recipientRole: 'SALES_EMPLOYEE',
          employeeId: emp.id,
          buyerId: buyer.id,
          category: 'PAYMENT_UPDATE',
          title: `Verified Sale Recorded: ${buyer.businessName}`,
          message: `Bill ${params.invoiceNumber || ''} for ${buyer.buyerCode} (${buyer.businessName}) of ₹${Number(params.amount || 0).toLocaleString('en-IN')} has been verified.`,
          linkUrl: '/sales-buyers',
        });
      }
    } else if (params.isPaymentOnly && emp.user?.id) {
      await createSalesAndBellNotification({
        userId: emp.user.id,
        recipientRole: 'SALES_EMPLOYEE',
        employeeId: emp.id,
        buyerId: buyer.id,
        category: 'PAYMENT_UPDATE',
        title: `Buyer Payment Received: ${buyer.businessName}`,
        message: `Payment of ₹${Number(params.amount || 0).toLocaleString('en-IN')} received for ${buyer.buyerCode} (${buyer.businessName}).`,
        linkUrl: '/sales-buyers',
      });
    }
  } catch (err) {
    console.warn('syncSalesAttributionOnVerifiedTransaction warning:', err);
  }
}

/**
 * Compute real buyer financial portfolio & verified metrics for an employee
 */
async function buildEmployeePortfolioMetrics(employeeId: string, start: Date | null, end: Date | null, inactivityDays = 30) {
  const [assignedBuyers, leads, followUps, orderRequests] = await Promise.all([
    prisma.buyerProfile.findMany({
      where: { assignedEmployeeId: employeeId },
      include: {
        invoices: {
          where: { status: { not: 'CANCELLED' } },
          include: { items: true },
          orderBy: { invoiceDate: 'desc' },
        },
        orders: {
          where: { orderStatus: { not: 'CANCELLED' } },
          include: { items: true },
          orderBy: { orderDate: 'desc' },
        },
        payments: { orderBy: { paymentDate: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.salesLead.findMany({
      where: {
        OR: [{ assignedEmployeeId: employeeId }, { registeredByEmployeeId: employeeId }],
      },
      include: {
        convertedBuyer: { select: { id: true, buyerCode: true, businessName: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.buyerFollowUp.findMany({
      where: { employeeId },
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true, mobile: true } },
        lead: { select: { id: true, leadCode: true, businessName: true, mobile: true } },
      },
      orderBy: { scheduledAt: 'asc' },
    }),
    prisma.salesOrderRequest.findMany({
      where: { employeeId },
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true, city: true, area: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const now = new Date();
  const monthPrefix = getMonthKey(now);

  // Sync overdue follow-ups dynamically
  for (const fu of followUps) {
    if ((fu.status === 'PENDING' || fu.status === 'RESCHEDULED') && new Date(fu.scheduledAt).getTime() < now.getTime()) {
      fu.status = 'OVERDUE';
      await prisma.buyerFollowUp.update({ where: { id: fu.id }, data: { status: 'OVERDUE' } }).catch(() => {});
    }
  }

  let totalVerifiedSales = 0;
  let monthlySales = 0;
  let totalCollectedPayments = 0;
  let totalBoxesSold = 0;
  let outstandingBuyerDues = 0;
  let activeBuyersCount = 0;
  let convertedBuyersCount = 0;
  let repeatBuyersCount = 0;

  const fruitSalesMap = new Map<string, { fruit: string; revenue: number; boxes: number; weightKg: number }>();
  const areaSalesMap = new Map<string, { area: string; buyers: number; revenue: number; due: number }>();

  const buyerSummaries = assignedBuyers.map((buyer) => {
    const standaloneOrders = (buyer.orders || []).filter((o) => !o.linkedInvoiceId);
    const allTxns = [
      ...(buyer.invoices || []).map((inv) => ({
        date: inv.invoiceDate,
        total: Number(inv.grandTotal || 0),
        paid: Number(inv.amountPaid || 0),
        due: Number(inv.balanceDue || 0),
        items: (inv.items || []).map((it) => {
          const parsed = extractFruitAndVariety(it.description, it.fruitName, it.variety);
          return {
            fruit: parsed.fruitName,
            qty: Number(it.quantity || 0),
            unit: it.unit || 'BOX',
            weightKg: Number(it.weightKg || 0),
            amount: Number(it.amount || 0),
          };
        }),
      })),
      ...standaloneOrders.map((ord) => ({
        date: ord.orderDate,
        total: Number(ord.orderValue || 0),
        paid: Number(ord.paidAmount || 0),
        due: Number(ord.dueAmount || 0),
        items: (ord.items || []).map((it) => ({
          fruit: it.fruitName,
          qty: Number(it.quantity || 0),
          unit: it.unit || 'BOX',
          weightKg: Number(it.weightKg || 0),
          amount: Number(it.amount || 0),
        })),
      })),
    ];

    const filteredTxns = allTxns.filter((t) => inWindow(t.date, start, end));
    const verifiedSalesRange = round2(filteredTxns.reduce((s, t) => s + t.total, 0));
    const lifetimeSales = round2(allTxns.reduce((s, t) => s + t.total, 0));
    const buyerDue = round2(allTxns.reduce((s, t) => s + t.due, 0));
    const buyerMonthSales = round2(
      allTxns.filter((t) => getMonthKey(new Date(t.date)) === monthPrefix).reduce((s, t) => s + t.total, 0)
    );
    const buyerPaymentsRange = round2(
      (buyer.payments || [])
        .filter((p) => inWindow(p.paymentDate, start, end))
        .reduce((s, p) => s + Number(p.amountPaid || 0), 0)
    );

    let boxesRange = 0;
    for (const t of filteredTxns) {
      for (const it of t.items) {
        const isBox = ['BOX', 'CRATE'].includes(String(it.unit).toUpperCase());
        const bQty = isBox ? it.qty : 0;
        boxesRange += bQty;
        const curFruit = fruitSalesMap.get(it.fruit) || { fruit: it.fruit, revenue: 0, boxes: 0, weightKg: 0 };
        curFruit.revenue = round2(curFruit.revenue + it.amount);
        curFruit.boxes = round2(curFruit.boxes + bQty);
        curFruit.weightKg = round2(curFruit.weightKg + it.weightKg);
        fruitSalesMap.set(it.fruit, curFruit);
      }
    }

    const totalTxnsLifetime = allTxns.length;
    const sortedDates = allTxns.map((t) => new Date(t.date).getTime()).sort((a, b) => b - a);
    const lastPurchaseDate = sortedDates.length > 0 ? new Date(sortedDates[0]) : null;
    const daysSinceLast = lastPurchaseDate
      ? Math.floor((now.getTime() - lastPurchaseDate.getTime()) / (1000 * 60 * 60 * 24))
      : null;

    if (totalTxnsLifetime >= 1) convertedBuyersCount++;
    if (totalTxnsLifetime >= 2) repeatBuyersCount++;
    if (buyer.status === 'ACTIVE' && (daysSinceLast === null || daysSinceLast <= inactivityDays)) {
      activeBuyersCount++;
    }

    totalVerifiedSales = round2(totalVerifiedSales + verifiedSalesRange);
    monthlySales = round2(monthlySales + buyerMonthSales);
    totalCollectedPayments = round2(totalCollectedPayments + buyerPaymentsRange);
    totalBoxesSold = round2(totalBoxesSold + boxesRange);
    outstandingBuyerDues = round2(outstandingBuyerDues + buyerDue);

    const areaKey = buyer.area || buyer.city || 'Unassigned Area';
    const curArea = areaSalesMap.get(areaKey) || { area: areaKey, buyers: 0, revenue: 0, due: 0 };
    curArea.buyers++;
    curArea.revenue = round2(curArea.revenue + verifiedSalesRange);
    curArea.due = round2(curArea.due + buyerDue);
    areaSalesMap.set(areaKey, curArea);

    return {
      id: buyer.id,
      buyerCode: buyer.buyerCode,
      businessName: buyer.businessName,
      contactPerson: buyer.contactPerson,
      mobile: buyer.mobile,
      email: buyer.email,
      area: buyer.area,
      villageTown: buyer.villageTown,
      city: buyer.city,
      category: buyer.category,
      status: buyer.status,
      registrationDate: buyer.registrationDate,
      totalTransactions: totalTxnsLifetime,
      totalPurchaseOrders: totalTxnsLifetime,
      repeatPurchaseStatus: totalTxnsLifetime >= 2 ? 'Repeat Buyer' : totalTxnsLifetime === 1 ? 'First-Time Buyer' : 'No Purchase Yet',
      isRepeatCustomer: totalTxnsLifetime >= 2,
      isInactiveByPeriod: daysSinceLast !== null && daysSinceLast > inactivityDays,
      daysSinceLastPurchase: daysSinceLast,
      lastPurchaseDate,
      verifiedSales: verifiedSalesRange,
      lifetimeSales,
      boxesPurchased: boxesRange,
      outstandingBalance: buyerDue,
    };
  });

  const activeLeads = leads.filter((l) => !['CONVERTED', 'ACTIVE_BUYER', 'LOST_LEAD'].includes(l.status));
  const pendingFollowUps = followUps.filter((f) => f.status === 'PENDING' || f.status === 'RESCHEDULED');
  const overdueFollowUps = followUps.filter((f) => f.status === 'OVERDUE');
  const completedFollowUps = followUps.filter((f) => f.status === 'COMPLETED');

  const leadPipelineValue = round2(activeLeads.reduce((s, l) => s + Number(l.estMonthlyValue || 0), 0));
  const expectedPendingOrdersValue = round2(
    orderRequests
      .filter((o) => o.status === 'PENDING_APPROVAL' || o.status === 'CHANGES_REQUESTED')
      .reduce((s, o) => s + Number(o.estimatedTotal || 0), 0)
  );
  const approvedOrdersValue = round2(
    orderRequests
      .filter((o) => o.status === 'APPROVED')
      .reduce((s, o) => s + Number(o.estimatedTotal || 0), 0)
  );

  return {
    assignedBuyers: buyerSummaries,
    leads,
    followUps,
    orderRequests,
    kpis: {
      myTotalBuyers: assignedBuyers.length,
      newLeads: leads.filter((l) => !l.convertedBuyerId && l.status !== 'LOST_LEAD').length,
      activeBuyers: activeBuyersCount,
      convertedBuyers: convertedBuyersCount,
      totalVerifiedSales,
      monthlySales,
      totalBoxesSold,
      repeatBuyers: repeatBuyersCount,
      pendingFollowUps: pendingFollowUps.length,
      overdueFollowUps: overdueFollowUps.length,
      completedFollowUps: completedFollowUps.length,
      followUpCompletionRate:
        followUps.length > 0 ? Math.round((completedFollowUps.length / followUps.length) * 100) : 100,
      outstandingBuyerDues,
      totalCollectedPayments,
      buyerRetentionRate:
        convertedBuyersCount > 0 ? Math.round((repeatBuyersCount / convertedBuyersCount) * 100) : 0,
      leadPipelineValue,
      expectedPendingOrdersValue,
      approvedOrdersValue,
    },
    fruitWiseSales: Array.from(fruitSalesMap.values()).sort((a, b) => b.revenue - a.revenue),
    areaWiseSales: Array.from(areaSalesMap.values()).sort((a, b) => b.revenue - a.revenue),
  };
}

// ======================================================
// 1. SALES EMPLOYEE DASHBOARD, BUYERS, LEADS, CRM, ORDERS
// ======================================================

export async function getSalesEmployeeDashboard(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const { dateRange = 'all', fromDate, toDate } = req.query as Record<string, string>;
    const { start, end } = resolveDateFilterWindow(dateRange, fromDate, toDate);
    const cfg = await getScoringConfigOrInit();

    const [portfolio, perfRecords, notifications] = await Promise.all([
      buildEmployeePortfolioMetrics(emp.id, start, end, cfg.inactivityDaysThreshold),
      prisma.salesPerformanceRecord.findMany({
        where: { employeeId: emp.id },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.salesNotification.findMany({
        where: { OR: [{ employeeId: emp.id }, ...(emp.userId ? [{ userId: emp.userId }] : [])] },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    const monthKey = getMonthKey();
    const monthlyPoints = perfRecords
      .filter((r) => r.monthYear === monthKey)
      .reduce((s, r) => s + r.points, 0);
    const totalPoints = perfRecords.reduce((s, r) => s + r.points, 0);

    return res.json({
      employee: {
        id: emp.id,
        employeeId: emp.employeeId,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
        canViewBuyerFinancials: emp.canViewBuyerFinancials,
        canCreateOrderRequests: emp.canCreateOrderRequests,
      },
      summary: portfolio.kpis,
      recentBuyers: portfolio.assignedBuyers.slice(0, 8),
      upcomingFollowUps: portfolio.followUps
        .filter((f) => ['PENDING', 'OVERDUE', 'RESCHEDULED'].includes(f.status))
        .slice(0, 10),
      pendingOrderRequests: portfolio.orderRequests.filter((o) =>
        ['PENDING_APPROVAL', 'CHANGES_REQUESTED', 'APPROVED'].includes(o.status)
      ),
      points: {
        monthlyPoints,
        totalPoints,
        monthlyTargetSales: Number(cfg.defaultMonthlySalesTarget),
        monthlyTargetBoxes: cfg.defaultMonthlyBoxesTarget,
      },
      notifications,
      inactivityDaysThreshold: cfg.inactivityDaysThreshold,
    });
  } catch (err: any) {
    console.error('getSalesEmployeeDashboard error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load sales employee dashboard' });
  }
}

export async function getMySalesBuyersAndLeads(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const cfg = await getScoringConfigOrInit();
    const portfolio = await buildEmployeePortfolioMetrics(emp.id, null, null, cfg.inactivityDaysThreshold);

    return res.json({
      buyers: portfolio.assignedBuyers,
      leads: portfolio.leads,
      summary: portfolio.kpis,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load assigned buyers and leads' });
  }
}

export async function registerSalesLead(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const {
      businessName,
      ownerName,
      mobile,
      email,
      address,
      city,
      area,
      gstNumber,
      interestedFruits,
      interestedVarieties,
      estPurchaseVolume,
      estMonthlyValue,
      leadSource = 'DIRECT_VISIT',
      initialContactDate,
      nextFollowUpDate,
      notes,
    } = req.body;

    if (!businessName?.trim() || !ownerName?.trim() || !mobile?.trim()) {
      return res.status(400).json({ error: 'Business name, owner name, and mobile number are required' });
    }

    const cleanMobile = String(mobile).trim();
    const tail10 = normalizePhone10(cleanMobile);
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    const cleanGst = gstNumber ? String(gstNumber).trim().toUpperCase() : null;
    const cleanBiz = String(businessName).trim();

    // Duplicate protection against BuyerProfile & SalesLead
    const existingBuyer = await prisma.buyerProfile.findFirst({
      where: {
        OR: [
          { mobile: cleanMobile },
          ...(tail10 ? [{ mobile: { endsWith: tail10 } }] : []),
          ...(cleanEmail ? [{ email: { equals: cleanEmail, mode: 'insensitive' as const } }] : []),
          ...(cleanGst ? [{ gstNumber: cleanGst }] : []),
          {
            AND: [
              { businessName: { equals: cleanBiz, mode: 'insensitive' as const } },
              ...(city?.trim() ? [{ city: { equals: city.trim(), mode: 'insensitive' as const } }] : []),
            ],
          },
        ],
      },
      include: { assignedEmployee: { select: { fullName: true, employeeId: true } } },
    });

    if (existingBuyer) {
      return res.status(409).json({
        duplicate: true,
        existingType: 'BUYER',
        error: `Duplicate detected: Already registered as SAFAL Buyer ${existingBuyer.buyerCode} (${existingBuyer.businessName})${existingBuyer.assignedEmployee ? `, assigned to ${existingBuyer.assignedEmployee.fullName}` : ''}. Contact Admin for assignment.`,
        existingRecord: {
          code: existingBuyer.buyerCode,
          businessName: existingBuyer.businessName,
          ownerName: existingBuyer.contactPerson,
          assignedEmployeeName: existingBuyer.assignedEmployee?.fullName || null,
        },
      });
    }

    const existingLead = await prisma.salesLead.findFirst({
      where: {
        OR: [
          { mobile: cleanMobile },
          ...(tail10 ? [{ mobile: { endsWith: tail10 } }] : []),
          ...(cleanEmail ? [{ email: { equals: cleanEmail, mode: 'insensitive' as const } }] : []),
          ...(cleanGst ? [{ gstNumber: cleanGst }] : []),
          {
            AND: [
              { businessName: { equals: cleanBiz, mode: 'insensitive' as const } },
              { ownerName: { equals: String(ownerName).trim(), mode: 'insensitive' as const } },
            ],
          },
        ],
      },
      include: { assignedEmployee: { select: { fullName: true, employeeId: true } } },
    });

    if (existingLead) {
      return res.status(409).json({
        duplicate: true,
        existingType: 'LEAD',
        error: `Duplicate detected: Lead ${existingLead.leadCode} (${existingLead.businessName}) already exists under ${existingLead.assignedEmployee.fullName}.`,
        existingRecord: {
          code: existingLead.leadCode,
          businessName: existingLead.businessName,
          ownerName: existingLead.ownerName,
          assignedEmployeeName: existingLead.assignedEmployee.fullName,
        },
      });
    }

    const leadCode = await generateNextLeadCode();
    const fruitsJson = Array.isArray(interestedFruits)
      ? JSON.stringify(interestedFruits)
      : typeof interestedFruits === 'string' && interestedFruits.trim()
      ? JSON.stringify(interestedFruits.split(',').map((s) => s.trim()).filter(Boolean))
      : '[]';
    const varietiesJson = Array.isArray(interestedVarieties)
      ? JSON.stringify(interestedVarieties)
      : typeof interestedVarieties === 'string' && interestedVarieties.trim()
      ? JSON.stringify(interestedVarieties.split(',').map((s) => s.trim()).filter(Boolean))
      : '[]';

    const created = await prisma.$transaction(async (tx) => {
      const lead = await tx.salesLead.create({
        data: {
          leadCode,
          businessName: cleanBiz,
          ownerName: String(ownerName).trim(),
          mobile: cleanMobile,
          email: cleanEmail,
          address: address?.trim() || null,
          city: city?.trim() || null,
          area: area?.trim() || null,
          gstNumber: cleanGst,
          interestedFruits: fruitsJson,
          interestedVarieties: varietiesJson,
          estPurchaseVolume: estPurchaseVolume?.trim() || null,
          estMonthlyValue: estMonthlyValue ? Number(estMonthlyValue) : null,
          leadSource: String(leadSource || 'DIRECT_VISIT').toUpperCase(),
          initialContactDate: initialContactDate ? new Date(initialContactDate) : new Date(),
          nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
          status: 'NEW_LEAD', // Never auto-becomes a verified buyer
          notes: notes?.trim() || null,
          registeredByEmployeeId: emp.id,
          assignedEmployeeId: emp.id,
        },
      });

      if (nextFollowUpDate) {
        await tx.buyerFollowUp.create({
          data: {
            leadId: lead.id,
            employeeId: emp.id,
            activityType: 'CALL',
            subject: `Initial follow-up for ${cleanBiz}`,
            scheduledAt: new Date(nextFollowUpDate),
            nextFollowUpDate: new Date(nextFollowUpDate),
            status: 'PENDING',
            discussionNotes: notes?.trim() || 'Initial lead follow-up scheduled upon registration',
            interestedVarieties: Array.isArray(interestedVarieties)
              ? interestedVarieties.join(', ')
              : interestedVarieties || null,
          },
        });
      }

      return lead;
    });

    await createSalesAndBellNotification({
      recipientRole: 'ADMIN',
      leadId: created.id,
      employeeId: emp.id,
      category: 'BUYER_REG',
      title: `New Sales Lead Registered: ${created.leadCode}`,
      message: `${emp.fullName} (${emp.employeeId}) registered lead ${created.businessName} (${created.ownerName}).`,
      linkUrl: '/sales-team/acquisition',
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || emp.fullName,
      userRole: req.user?.role || 'SALES_EMPLOYEE',
      action: 'SALES_LEAD_REGISTERED',
      entityType: 'SALES_LEAD',
      entityId: created.id,
      details: `Registered lead ${created.leadCode} (${created.businessName}) by ${emp.employeeId}`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Lead ${created.leadCode} (${created.businessName}) registered cleanly.`,
      lead: created,
    });
  } catch (err: any) {
    console.error('registerSalesLead error:', err);
    return res.status(500).json({ error: err.message || 'Failed to register sales lead' });
  }
}

export async function updateMySalesLeadStatus(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const lead = await prisma.salesLead.findUnique({ where: { id: req.params.id } });
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const isAdmin = req.user?.role === 'ADMIN' || req.user?.role === 'ACCOUNTANT';
    if (!isAdmin && lead.assignedEmployeeId !== emp.id && lead.registeredByEmployeeId !== emp.id) {
      return res.status(403).json({ error: 'Access denied: Lead belongs to another sales employee' });
    }

    const { status, lostReason, nextFollowUpDate, notes } = req.body;
    const allowedNonConverted = ['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'NEGOTIATION', 'INACTIVE_BUYER', 'LOST_LEAD'];
    if (status && !isAdmin && !allowedNonConverted.includes(status)) {
      return res.status(400).json({
        error: 'A lead becomes CONVERTED / ACTIVE_BUYER automatically after a verified first transaction in SAFAL billing.',
      });
    }

    const updated = await prisma.salesLead.update({
      where: { id: lead.id },
      data: {
        ...(status ? { status } : {}),
        ...(lostReason !== undefined ? { lostReason: lostReason?.trim() || null } : {}),
        ...(nextFollowUpDate ? { nextFollowUpDate: new Date(nextFollowUpDate) } : {}),
        ...(notes !== undefined ? { notes: notes?.trim() || null } : {}),
      },
    });

    return res.json({ message: 'Lead updated', lead: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to update lead' });
  }
}

export async function getAssignedBuyerDetailForEmployee(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const buyerId = req.params.id;
    const isAdmin = req.user?.role === 'ADMIN' || req.user?.role === 'ACCOUNTANT';

    const buyer = await prisma.buyerProfile.findUnique({
      where: { id: buyerId },
      include: {
        assignedEmployee: { select: { id: true, employeeId: true, fullName: true, email: true, phone: true } },
        assignmentHistory: {
          include: { employee: { select: { id: true, employeeId: true, fullName: true } } },
          orderBy: { assignedAt: 'desc' },
        },
        followUps: {
          include: { employee: { select: { id: true, employeeId: true, fullName: true } } },
          orderBy: { scheduledAt: 'desc' },
        },
        salesOrderRequests: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!buyer) return res.status(404).json({ error: 'Buyer not found' });
    if (!isAdmin && buyer.assignedEmployeeId !== emp.id) {
      return res.status(403).json({
        error: 'Access denied: You can only view detailed business dossiers for buyers assigned to your portfolio.',
      });
    }

    // Reuse existing Buyer Portal ledger builder without duplicating financial records
    const ledger = await buildBuyerLedger(buyer.id, { includeInternal: false });
    if (!ledger) return res.status(404).json({ error: 'Buyer ledger not found' });

    const canViewFinancials = isAdmin || Boolean(emp.canViewBuyerFinancials);

    const timeline = [
      ...ledger.transactions.map((t) => ({
        id: `txn:${t.id}`,
        date: t.date,
        type: 'PURCHASE',
        title: `${t.billNumber} (${t.fruitsSummary})`,
        amount: t.totalAmount,
        status: t.paymentStatus,
      })),
      ...ledger.payments.map((p) => ({
        id: `pay:${p.id}`,
        date: p.paymentDate,
        type: 'PAYMENT',
        title: `${p.paymentRef} (${p.paymentMode})`,
        amount: p.amountPaid,
        status: 'CREDITED',
      })),
      ...buyer.followUps.map((f) => ({
        id: `fu:${f.id}`,
        date: f.scheduledAt,
        type: 'FOLLOW_UP',
        title: `${f.activityType}: ${f.discussionNotes}`,
        amount: 0,
        status: f.status,
      })),
      ...buyer.salesOrderRequests.map((o) => ({
        id: `req:${o.id}`,
        date: o.createdAt,
        type: 'ORDER_REQUEST',
        title: `${o.requestNumber}: ${o.fruitName} (${o.quantity} ${o.unit})`,
        amount: Number(o.estimatedTotal || 0),
        status: o.status,
      })),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return res.json({
      buyer: {
        ...ledger.buyer,
        assignmentHistory: buyer.assignmentHistory,
      },
      summary: {
        ...ledger.summary,
        repeatPurchaseStatus:
          ledger.summary.totalTransactions >= 2
            ? 'Repeat Buyer'
            : ledger.summary.totalTransactions === 1
            ? 'First-Time Buyer'
            : 'Prospect / No Orders Yet',
      },
      canViewFinancials,
      fruitBreakdown: ledger.fruitBreakdown,
      transactions: ledger.transactions,
      bills: canViewFinancials ? ledger.bills : [],
      payments: canViewFinancials ? ledger.payments : [],
      dues: canViewFinancials ? ledger.outstandingBills : [],
      followUps: buyer.followUps,
      orderRequests: buyer.salesOrderRequests,
      timeline,
    });
  } catch (err: any) {
    console.error('getAssignedBuyerDetailForEmployee error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load buyer business dossier' });
  }
}

export async function getMySalesFollowUps(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const { status, buyerId, leadId } = req.query as Record<string, string>;
    const where: any = { employeeId: emp.id };
    if (status && status !== 'ALL') where.status = status;
    if (buyerId) where.buyerId = buyerId;
    if (leadId) where.leadId = leadId;

    const list = await prisma.buyerFollowUp.findMany({
      where,
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true, contactPerson: true, mobile: true, status: true } },
        lead: { select: { id: true, leadCode: true, businessName: true, ownerName: true, mobile: true, status: true } },
      },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
    });

    const nowMs = Date.now();
    for (const f of list) {
      if ((f.status === 'PENDING' || f.status === 'RESCHEDULED') && new Date(f.scheduledAt).getTime() < nowMs) {
        f.status = 'OVERDUE';
        await prisma.buyerFollowUp.update({ where: { id: f.id }, data: { status: 'OVERDUE' } }).catch(() => {});
      }
    }

    return res.json({ followUps: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load follow-ups' });
  }
}

export async function createMySalesFollowUp(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const {
      buyerId,
      leadId,
      activityType = 'CALL',
      subject,
      scheduledAt,
      nextFollowUpDate,
      expectedOrderDate,
      status = 'PENDING',
      discussionNotes,
      buyerRequirements,
      interestedVarieties,
      priceDiscussion,
      outcome,
      lostReason,
    } = req.body;

    if (!discussionNotes?.trim()) {
      return res.status(400).json({ error: 'Discussion notes are required' });
    }
    if (!buyerId && !leadId) {
      return res.status(400).json({ error: 'Please select an assigned Buyer or Lead' });
    }

    const isAdmin = req.user?.role === 'ADMIN' || req.user?.role === 'ACCOUNTANT';
    if (buyerId) {
      const b = await prisma.buyerProfile.findUnique({ where: { id: buyerId } });
      if (!b) return res.status(404).json({ error: 'Buyer not found' });
      if (!isAdmin && b.assignedEmployeeId !== emp.id) {
        return res.status(403).json({ error: 'Access denied: Buyer is not assigned to you' });
      }
    }
    if (leadId) {
      const l = await prisma.salesLead.findUnique({ where: { id: leadId } });
      if (!l) return res.status(404).json({ error: 'Lead not found' });
      if (!isAdmin && l.assignedEmployeeId !== emp.id && l.registeredByEmployeeId !== emp.id) {
        return res.status(403).json({ error: 'Access denied: Lead belongs to another employee' });
      }
    }

    const created = await prisma.buyerFollowUp.create({
      data: {
        buyerId: buyerId || null,
        leadId: leadId || null,
        employeeId: emp.id,
        activityType: String(activityType).toUpperCase(),
        subject: subject?.trim() || null,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : new Date(),
        nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
        expectedOrderDate: expectedOrderDate ? new Date(expectedOrderDate) : null,
        completedAt: status === 'COMPLETED' ? new Date() : null,
        status,
        discussionNotes: discussionNotes.trim(),
        buyerRequirements: buyerRequirements?.trim() || null,
        interestedVarieties: interestedVarieties?.trim() || null,
        priceDiscussion: priceDiscussion?.trim() || null,
        outcome: outcome?.trim() || null,
        lostReason: lostReason?.trim() || null,
      },
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true } },
        lead: { select: { id: true, leadCode: true, businessName: true } },
      },
    });

    if (leadId && nextFollowUpDate) {
      await prisma.salesLead.update({
        where: { id: leadId },
        data: { nextFollowUpDate: new Date(nextFollowUpDate) },
      });
    }

    if (status === 'COMPLETED') {
      const cfg = await getScoringConfigOrInit();
      await awardSalesPointsIdempotent({
        employeeId: emp.id,
        activityType: 'FOLLOWUP_COMPLETED',
        points: cfg.followUpCompletedPoints,
        sourceType: 'FOLLOWUP',
        sourceId: created.id,
        referenceKey: `FOLLOWUP_COMPLETED:${created.id}`,
        reason: `Completed follow-up (${created.activityType}) for ${created.buyer?.businessName || created.lead?.businessName}`,
        createdById: req.user?.id,
      });
    }

    return res.status(201).json({ message: 'Follow-up saved cleanly', followUp: created });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to save follow-up' });
  }
}

export async function updateMySalesFollowUp(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const existing = await prisma.buyerFollowUp.findUnique({
      where: { id: req.params.id },
      include: {
        buyer: { select: { businessName: true } },
        lead: { select: { businessName: true } },
      },
    });
    if (!existing) return res.status(404).json({ error: 'Follow-up not found' });

    const isAdmin = req.user?.role === 'ADMIN' || req.user?.role === 'ACCOUNTANT';
    if (!isAdmin && existing.employeeId !== emp.id) {
      return res.status(403).json({ error: 'Access denied: Follow-up belongs to another employee' });
    }

    const { status, scheduledAt, nextFollowUpDate, expectedOrderDate, outcome, discussionNotes, priceDiscussion, lostReason } = req.body;
    const updated = await prisma.buyerFollowUp.update({
      where: { id: existing.id },
      data: {
        ...(status ? { status } : {}),
        ...(status === 'COMPLETED' ? { completedAt: new Date() } : {}),
        ...(scheduledAt ? { scheduledAt: new Date(scheduledAt) } : {}),
        ...(nextFollowUpDate ? { nextFollowUpDate: new Date(nextFollowUpDate) } : {}),
        ...(expectedOrderDate ? { expectedOrderDate: new Date(expectedOrderDate) } : {}),
        ...(outcome !== undefined ? { outcome: outcome?.trim() || null } : {}),
        ...(discussionNotes !== undefined ? { discussionNotes: discussionNotes.trim() } : {}),
        ...(priceDiscussion !== undefined ? { priceDiscussion: priceDiscussion?.trim() || null } : {}),
        ...(lostReason !== undefined ? { lostReason: lostReason?.trim() || null } : {}),
      },
    });

    if (status === 'COMPLETED') {
      const cfg = await getScoringConfigOrInit();
      await awardSalesPointsIdempotent({
        employeeId: existing.employeeId,
        activityType: 'FOLLOWUP_COMPLETED',
        points: cfg.followUpCompletedPoints,
        sourceType: 'FOLLOWUP',
        sourceId: existing.id,
        referenceKey: `FOLLOWUP_COMPLETED:${existing.id}`,
        reason: `Completed follow-up (${existing.activityType}) for ${existing.buyer?.businessName || existing.lead?.businessName || 'Buyer'}`,
        createdById: req.user?.id,
      });
    }

    return res.json({ message: 'Follow-up updated', followUp: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to update follow-up' });
  }
}

export async function getMyOrderRequests(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const requests = await prisma.salesOrderRequest.findMany({
      where: { employeeId: emp.id },
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true, city: true, area: true, mobile: true } },
        linkedInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true, status: true } },
        linkedPo: { select: { id: true, poNumber: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.json({ orderRequests: requests });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load order requests' });
  }
}

export async function createMyOrderRequest(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    if (!emp.canCreateOrderRequests && req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Order request permission is disabled for your account. Contact Admin.' });
    }

    const {
      buyerId,
      fruitName,
      variety,
      quantity,
      boxes,
      unit = 'BOX',
      expectedRate,
      deliveryLocation,
      expectedDeliveryDate,
      notes,
    } = req.body;

    if (!buyerId || !fruitName?.trim() || !quantity || Number(quantity) <= 0 || !expectedRate || Number(expectedRate) <= 0) {
      return res.status(400).json({ error: 'Buyer, fruit name, positive quantity, and expected rate are required' });
    }

    const buyer = await prisma.buyerProfile.findUnique({ where: { id: buyerId } });
    if (!buyer) return res.status(404).json({ error: 'Selected buyer not found' });

    if (req.user?.role !== 'ADMIN' && buyer.assignedEmployeeId !== emp.id) {
      return res.status(403).json({ error: 'Access denied: You can only create order requests for buyers assigned to you.' });
    }

    const qtyNum = Number(quantity);
    const rateNum = Number(expectedRate);
    const estimatedTotal = round2(qtyNum * rateNum);
    const requestNumber = await generateNextOrderRequestNumber();

    const created = await prisma.salesOrderRequest.create({
      data: {
        requestNumber,
        buyerId: buyer.id,
        employeeId: emp.id,
        fruitName: fruitName.trim(),
        variety: variety?.trim() || null,
        quantity: qtyNum,
        boxes: boxes ? parseInt(String(boxes), 10) : unit.toUpperCase() === 'BOX' ? Math.round(qtyNum) : 0,
        unit: String(unit).toUpperCase(),
        expectedRate: rateNum,
        estimatedTotal,
        deliveryLocation: deliveryLocation?.trim() || buyer.city || buyer.area || null,
        expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : null,
        notes: notes?.trim() || null,
        status: 'PENDING_APPROVAL',
      },
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true } },
      },
    });

    await createSalesAndBellNotification({
      recipientRole: 'ADMIN',
      employeeId: emp.id,
      buyerId: buyer.id,
      orderRequestId: created.id,
      category: 'ORDER_REQUEST',
      title: `New Sales Order Request ${created.requestNumber}`,
      message: `${emp.fullName} submitted order request ${created.requestNumber} for ${buyer.businessName} (${created.fruitName}, Est. ₹${estimatedTotal.toLocaleString('en-IN')}). Pending Admin approval.`,
      linkUrl: '/sales-team/orders',
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || emp.fullName,
      userRole: req.user?.role || 'SALES_EMPLOYEE',
      action: 'SALES_ORDER_REQUEST_CREATED',
      entityType: 'SALES_ORDER_REQUEST',
      entityId: created.id,
      details: `Created order request ${created.requestNumber} for ${buyer.buyerCode} (${buyer.businessName}) Est. ₹${estimatedTotal} — Pending Approval (not counted in revenue)`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Order request ${created.requestNumber} submitted for Admin approval.`,
      orderRequest: created,
    });
  } catch (err: any) {
    console.error('createMyOrderRequest error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit order request' });
  }
}

export async function getMySalesPerformance(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const { dateRange = 'all', fromDate, toDate } = req.query as Record<string, string>;
    const { start, end } = resolveDateFilterWindow(dateRange, fromDate, toDate);
    const cfg = await getScoringConfigOrInit();

    const [portfolio, pointsRecords] = await Promise.all([
      buildEmployeePortfolioMetrics(emp.id, start, end, cfg.inactivityDaysThreshold),
      prisma.salesPerformanceRecord.findMany({
        where: { employeeId: emp.id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return res.json({
      employee: {
        id: emp.id,
        employeeId: emp.employeeId,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
      },
      metrics: {
        totalLeadsRegistered: portfolio.leads.length,
        uniqueBuyersAcquired: portfolio.assignedBuyers.length,
        verifiedFirstTimeBuyers: portfolio.assignedBuyers.filter((b) => b.totalTransactions === 1).length,
        repeatBuyers: portfolio.kpis.repeatBuyers,
        totalVerifiedSalesValue: portfolio.kpis.totalVerifiedSales,
        monthlySalesValue: portfolio.kpis.monthlySales,
        totalBoxesSold: portfolio.kpis.totalBoxesSold,
        buyerRetentionRate: portfolio.kpis.buyerRetentionRate,
        followUpCompletionRate: portfolio.kpis.followUpCompletionRate,
        outstandingBuyerDues: portfolio.kpis.outstandingBuyerDues,
      },
      financialSeparation: {
        leadPipelineValue: portfolio.kpis.leadPipelineValue,
        expectedPendingOrdersValue: portfolio.kpis.expectedPendingOrdersValue,
        approvedOrdersValue: portfolio.kpis.approvedOrdersValue,
        completedSalesValue: portfolio.kpis.totalVerifiedSales,
        collectedPaymentsValue: portfolio.kpis.totalCollectedPayments,
        outstandingAmountsValue: portfolio.kpis.outstandingBuyerDues,
      },
      fruitWiseSales: portfolio.fruitWiseSales,
      areaWiseSales: portfolio.areaWiseSales,
      pointsHistory: pointsRecords,
      totalPoints: pointsRecords.reduce((s, r) => s + r.points, 0),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load sales performance' });
  }
}

export async function getMySalesNotifications(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    const notifications = await prisma.salesNotification.findMany({
      where: { OR: [{ employeeId: emp.id }, ...(emp.userId ? [{ userId: emp.userId }] : [])] },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    return res.json({ notifications, unreadCount: notifications.filter((n) => !n.isRead).length });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load notifications' });
  }
}

export async function markMySalesNotificationsRead(req: AuthRequest, res: Response) {
  try {
    const resolved = await resolveCurrentSalesEmployee(req);
    if (resolved.errorStatus) return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    const emp = resolved.employee;

    await prisma.salesNotification.updateMany({
      where: {
        OR: [{ employeeId: emp.id }, ...(emp.userId ? [{ userId: emp.userId }] : [])],
        isRead: false,
      },
      data: { isRead: true },
    });
    return res.json({ message: 'Sales notifications marked as read' });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to update notifications' });
  }
}

// ======================================================
// 2. ADMIN - SALES TEAM MANAGEMENT & COMPANY ANALYTICS
// ======================================================

export async function getAdminSalesOverviewAndAnalytics(req: AuthRequest, res: Response) {
  try {
    const { employeeId, dateRange = 'all', fromDate, toDate } = req.query as Record<string, string>;
    const { start, end } = resolveDateFilterWindow(dateRange, fromDate, toDate);
    const cfg = await getScoringConfigOrInit();

    const [employees, buyers, invoices, orders, payments, leads, followUps, orderRequests, pointRecords] =
      await Promise.all([
        prisma.employee.findMany({
          include: { user: { select: { id: true, email: true, role: true, isActive: true } } },
          orderBy: { employeeId: 'asc' },
        }),
        prisma.buyerProfile.findMany({
          include: {
            assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.invoice.findMany({
          where: { status: { not: 'CANCELLED' }, buyerId: { not: null } },
          include: {
            items: true,
            buyer: { select: { id: true, buyerCode: true, businessName: true, area: true, city: true, assignedEmployeeId: true } },
          },
          orderBy: { invoiceDate: 'desc' },
        }),
        prisma.fieldSellerOrder.findMany({
          where: { orderStatus: { not: 'CANCELLED' }, buyerId: { not: null } },
          include: {
            items: true,
            buyer: { select: { id: true, buyerCode: true, businessName: true, area: true, city: true, assignedEmployeeId: true } },
          },
          orderBy: { orderDate: 'desc' },
        }),
        prisma.buyerPayment.findMany({
          include: { buyer: { select: { id: true, assignedEmployeeId: true } } },
          orderBy: { paymentDate: 'desc' },
        }),
        prisma.salesLead.findMany({
          include: {
            registeredByEmployee: { select: { id: true, employeeId: true, fullName: true } },
            assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
            convertedBuyer: { select: { id: true, buyerCode: true, businessName: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.buyerFollowUp.findMany({
          include: {
            employee: { select: { id: true, employeeId: true, fullName: true } },
            buyer: { select: { id: true, buyerCode: true, businessName: true } },
            lead: { select: { id: true, leadCode: true, businessName: true } },
          },
          orderBy: { scheduledAt: 'desc' },
        }),
        prisma.salesOrderRequest.findMany({
          include: {
            employee: { select: { id: true, employeeId: true, fullName: true } },
            buyer: { select: { id: true, buyerCode: true, businessName: true, city: true, area: true } },
            linkedInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true, status: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.salesPerformanceRecord.findMany({
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    const salesEmployees = employees.filter(
      (e) =>
        e.isSalesEmployee ||
        e.user?.role === 'SALES_EMPLOYEE' ||
        /sales/i.test(e.department) ||
        /sales/i.test(e.designation)
    );

    const standaloneOrders = orders.filter((o) => !o.linkedInvoiceId);
    const filteredBuyers = employeeId ? buyers.filter((b) => b.assignedEmployeeId === employeeId) : buyers;
    const filteredInvoices = invoices.filter(
      (inv) => (!employeeId || inv.buyer?.assignedEmployeeId === employeeId) && inWindow(inv.invoiceDate, start, end)
    );
    const filteredStandalone = standaloneOrders.filter(
      (ord) => (!employeeId || ord.buyer?.assignedEmployeeId === employeeId) && inWindow(ord.orderDate, start, end)
    );
    const filteredPayments = payments.filter(
      (p) => (!employeeId || p.buyer?.assignedEmployeeId === employeeId) && inWindow(p.paymentDate, start, end)
    );

    const totalCompanySales = round2(
      filteredInvoices.reduce((s, inv) => s + Number(inv.grandTotal || 0), 0) +
        filteredStandalone.reduce((s, o) => s + Number(o.orderValue || 0), 0)
    );
    const totalCollected = round2(filteredPayments.reduce((s, p) => s + Number(p.amountPaid || 0), 0));

    // Lifetime per-buyer purchase count & outstanding balance reconciled directly from real ERP tables
    const buyerTxnMap = new Map<string, { count: number; total: number; due: number; lastDate: Date | null }>();
    for (const inv of invoices) {
      if (!inv.buyerId) continue;
      const cur = buyerTxnMap.get(inv.buyerId) || { count: 0, total: 0, due: 0, lastDate: null };
      cur.count++;
      cur.total = round2(cur.total + Number(inv.grandTotal || 0));
      cur.due = round2(cur.due + Number(inv.balanceDue || 0));
      if (!cur.lastDate || new Date(inv.invoiceDate) > cur.lastDate) cur.lastDate = new Date(inv.invoiceDate);
      buyerTxnMap.set(inv.buyerId, cur);
    }
    for (const ord of standaloneOrders) {
      if (!ord.buyerId) continue;
      const cur = buyerTxnMap.get(ord.buyerId) || { count: 0, total: 0, due: 0, lastDate: null };
      cur.count++;
      cur.total = round2(cur.total + Number(ord.orderValue || 0));
      cur.due = round2(cur.due + Number(ord.dueAmount || 0));
      if (!cur.lastDate || new Date(ord.orderDate) > cur.lastDate) cur.lastDate = new Date(ord.orderDate);
      buyerTxnMap.set(ord.buyerId, cur);
    }

    const totalOutstandingBalances = round2(
      filteredBuyers.reduce((s, b) => s + (buyerTxnMap.get(b.id)?.due || 0), 0)
    );
    const verifiedNewBuyers = filteredBuyers.filter((b) => (buyerTxnMap.get(b.id)?.count || 0) === 1).length;
    const totalRepeatBuyers = filteredBuyers.filter((b) => (buyerTxnMap.get(b.id)?.count || 0) >= 2).length;
    const activeBuyers = filteredBuyers.filter((b) => b.status === 'ACTIVE').length;

    const fruitMap = new Map<string, { fruit: string; revenue: number; boxes: number }>();
    const areaMap = new Map<string, { area: string; buyers: number; revenue: number; due: number }>();
    const monthlyTrendMap = new Map<string, { month: string; revenue: number; transactions: number }>();

    for (const inv of filteredInvoices) {
      const mKey = getMonthKey(new Date(inv.invoiceDate));
      const mCur = monthlyTrendMap.get(mKey) || { month: mKey, revenue: 0, transactions: 0 };
      mCur.revenue = round2(mCur.revenue + Number(inv.grandTotal || 0));
      mCur.transactions++;
      monthlyTrendMap.set(mKey, mCur);

      const aKey = inv.buyer?.area || inv.buyer?.city || 'Unspecified';
      const aCur = areaMap.get(aKey) || { area: aKey, buyers: 0, revenue: 0, due: 0 };
      aCur.revenue = round2(aCur.revenue + Number(inv.grandTotal || 0));
      areaMap.set(aKey, aCur);

      for (const it of inv.items || []) {
        const parsed = extractFruitAndVariety(it.description, it.fruitName, it.variety);
        const fCur = fruitMap.get(parsed.fruitName) || { fruit: parsed.fruitName, revenue: 0, boxes: 0 };
        fCur.revenue = round2(fCur.revenue + Number(it.amount || 0));
        if (['BOX', 'CRATE'].includes(String(it.unit).toUpperCase())) {
          fCur.boxes = round2(fCur.boxes + Number(it.quantity || 0));
        }
        fruitMap.set(parsed.fruitName, fCur);
      }
    }
    for (const ord of filteredStandalone) {
      const mKey = getMonthKey(new Date(ord.orderDate));
      const mCur = monthlyTrendMap.get(mKey) || { month: mKey, revenue: 0, transactions: 0 };
      mCur.revenue = round2(mCur.revenue + Number(ord.orderValue || 0));
      mCur.transactions++;
      monthlyTrendMap.set(mKey, mCur);

      const aKey = ord.buyer?.area || ord.buyer?.city || 'Unspecified';
      const aCur = areaMap.get(aKey) || { area: aKey, buyers: 0, revenue: 0, due: 0 };
      aCur.revenue = round2(aCur.revenue + Number(ord.orderValue || 0));
      areaMap.set(aKey, aCur);

      for (const it of ord.items || []) {
        const fCur = fruitMap.get(it.fruitName) || { fruit: it.fruitName, revenue: 0, boxes: 0 };
        fCur.revenue = round2(fCur.revenue + Number(it.amount || 0));
        if (['BOX', 'CRATE'].includes(String(it.unit).toUpperCase())) {
          fCur.boxes = round2(fCur.boxes + Number(it.quantity || 0));
        }
        fruitMap.set(it.fruitName, fCur);
      }
    }
    for (const b of filteredBuyers) {
      const aKey = b.area || b.city || 'Unspecified';
      const aCur = areaMap.get(aKey) || { area: aKey, buyers: 0, revenue: 0, due: 0 };
      aCur.buyers++;
      aCur.due = round2(aCur.due + (buyerTxnMap.get(b.id)?.due || 0));
      areaMap.set(aKey, aCur);
    }

    const monthNow = getMonthKey();
    const employeeMetrics = salesEmployees.map((emp) => {
      const empBuyers = buyers.filter((b) => b.assignedEmployeeId === emp.id);
      const empInvoices = filteredInvoices.filter((i) => i.buyer?.assignedEmployeeId === emp.id);
      const empOrders = filteredStandalone.filter((o) => o.buyer?.assignedEmployeeId === emp.id);
      const empSales = round2(
        empInvoices.reduce((s, i) => s + Number(i.grandTotal || 0), 0) +
          empOrders.reduce((s, o) => s + Number(o.orderValue || 0), 0)
      );
      const empMonthlySales = round2(
        invoices
          .filter((i) => i.buyer?.assignedEmployeeId === emp.id && getMonthKey(new Date(i.invoiceDate)) === monthNow)
          .reduce((s, i) => s + Number(i.grandTotal || 0), 0) +
          standaloneOrders
            .filter((o) => o.buyer?.assignedEmployeeId === emp.id && getMonthKey(new Date(o.orderDate)) === monthNow)
            .reduce((s, o) => s + Number(o.orderValue || 0), 0)
      );
      const empBoxes = round2(
        empInvoices.reduce(
          (s, i) =>
            s +
            (i.items || []).reduce(
              (is, it) => is + (['BOX', 'CRATE'].includes(String(it.unit).toUpperCase()) ? Number(it.quantity || 0) : 0),
              0
            ),
          0
        ) +
          empOrders.reduce(
            (s, o) =>
              s +
              (o.items || []).reduce(
                (os, it) => os + (['BOX', 'CRATE'].includes(String(it.unit).toUpperCase()) ? Number(it.quantity || 0) : 0),
                0
              ),
            0
          )
      );
      const empLeads = leads.filter((l) => l.assignedEmployeeId === emp.id || l.registeredByEmployeeId === emp.id);
      const empConverted = empBuyers.filter((b) => (buyerTxnMap.get(b.id)?.count || 0) >= 1).length;
      const empRepeat = empBuyers.filter((b) => (buyerTxnMap.get(b.id)?.count || 0) >= 2).length;
      const empFollowUps = followUps.filter((f) => f.employeeId === emp.id);
      const empOverdue = empFollowUps.filter((f) => f.status === 'OVERDUE' || ((f.status === 'PENDING' || f.status === 'RESCHEDULED') && new Date(f.scheduledAt).getTime() < Date.now())).length;
      const empPoints = pointRecords.filter((p) => p.employeeId === emp.id).reduce((s, p) => s + p.points, 0);
      const empMonthlyPoints = pointRecords
        .filter((p) => p.employeeId === emp.id && p.monthYear === monthNow)
        .reduce((s, p) => s + p.points, 0);

      return {
        id: emp.id,
        employeeId: emp.employeeId,
        fullName: emp.fullName,
        email: emp.email,
        phone: emp.phone,
        department: emp.department,
        designation: emp.designation,
        role: emp.user?.role || 'EMPLOYEE',
        status: emp.status,
        isSalesEmployee: emp.isSalesEmployee,
        canViewBuyerFinancials: emp.canViewBuyerFinancials,
        canCreateOrderRequests: emp.canCreateOrderRequests,
        assignedBuyersCount: empBuyers.length,
        leadsCount: empLeads.length,
        convertedBuyersCount: empConverted,
        repeatBuyersCount: empRepeat,
        verifiedSales: empSales,
        monthlySales: empMonthlySales,
        boxesSold: empBoxes,
        outstandingDue: round2(empBuyers.reduce((s, b) => s + (buyerTxnMap.get(b.id)?.due || 0), 0)),
        followUpsCount: empFollowUps.length,
        overdueFollowUps: empOverdue,
        completedFollowUps: empFollowUps.filter((f) => f.status === 'COMPLETED').length,
        totalPoints: empPoints,
        monthlyPoints: empMonthlyPoints,
      };
    });

    const leaderboard = [...employeeMetrics].sort((a, b) => b.verifiedSales - a.verifiedSales || b.totalPoints - a.totalPoints);

    const nowMs = Date.now();
    const inactiveBuyerAlerts = filteredBuyers
      .map((b) => {
        const stats = buyerTxnMap.get(b.id);
        if (!stats?.lastDate) return null;
        const days = Math.floor((nowMs - stats.lastDate.getTime()) / (1000 * 60 * 60 * 24));
        if (days <= cfg.inactivityDaysThreshold) return null;
        return {
          buyerId: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          assignedEmployeeName: b.assignedEmployee?.fullName || 'Unassigned',
          lastPurchaseDate: stats.lastDate,
          daysInactive: days,
        };
      })
      .filter(Boolean);

    return res.json({
      kpis: {
        totalSalesEmployees: salesEmployees.length,
        totalRegisteredBuyers: filteredBuyers.length,
        totalActiveBuyers: activeBuyers,
        totalVerifiedNewBuyers: verifiedNewBuyers,
        totalRepeatBuyers,
        totalCompanySales,
        totalCollectedPayments: totalCollected,
        totalOutstandingBalances,
        buyerRetentionRate:
          verifiedNewBuyers + totalRepeatBuyers > 0
            ? Math.round((totalRepeatBuyers / (verifiedNewBuyers + totalRepeatBuyers)) * 100)
            : 0,
        pendingOrderRequests: orderRequests.filter((o) => o.status === 'PENDING_APPROVAL').length,
        totalLeads: leads.length,
        overdueFollowUps: followUps.filter((f) => f.status === 'OVERDUE').length,
      },
      employeeMetrics,
      leaderboard,
      areaWiseSales: Array.from(areaMap.values()).sort((a, b) => b.revenue - a.revenue),
      fruitWiseDemand: Array.from(fruitMap.values()).sort((a, b) => b.revenue - a.revenue),
      monthlyTrend: Array.from(monthlyTrendMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      inactiveBuyerAlerts,
      leads,
      followUps,
      orderRequests,
      scoringConfig: cfg,
      pointRecords: pointRecords.slice(0, 60),
    });
  } catch (err: any) {
    console.error('getAdminSalesOverviewAndAnalytics error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load admin sales analytics' });
  }
}

export async function createSalesEmployeeAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can create Sales Employee accounts' });
    }

    const {
      fullName,
      email,
      phone,
      department = 'Sales',
      designation = 'Sales Executive',
      wageType = 'MONTHLY',
      baseWageRate = 18000,
      password,
      canViewBuyerFinancials = true,
      canCreateOrderRequests = true,
    } = req.body;

    if (!fullName?.trim() || !email?.trim() || !password || String(password).trim().length < 6) {
      return res.status(400).json({ error: 'Full name, email, and password (min 6 chars) are required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const existingUser = await prisma.user.findFirst({
      where: { email: { equals: cleanEmail, mode: 'insensitive' } },
    });
    if (existingUser) {
      return res.status(409).json({ error: `User with email '${cleanEmail}' already exists` });
    }

    const passwordHash = await bcrypt.hash(String(password).trim(), 10);

    const created = await prisma.$transaction(async (tx) => {
      const empCode = await generateNextEmployeeId(tx);
      const user = await tx.user.create({
        data: {
          email: cleanEmail,
          passwordHash,
          name: fullName.trim(),
          role: 'SALES_EMPLOYEE',
          department: department.trim(),
          designation: designation.trim(),
          phone: phone?.trim() || null,
          isActive: true,
        },
      });

      const emp = await tx.employee.create({
        data: {
          employeeId: empCode,
          userId: user.id,
          fullName: fullName.trim(),
          email: cleanEmail,
          phone: phone?.trim() || null,
          department: department.trim(),
          designation: designation.trim(),
          wageType: wageType as any,
          baseWageRate: Number(baseWageRate || 0),
          status: 'ACTIVE',
          isSalesEmployee: true,
          canViewBuyerFinancials: Boolean(canViewBuyerFinancials),
          canCreateOrderRequests: Boolean(canCreateOrderRequests),
        },
      });

      return { user, emp };
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SALES_EMPLOYEE_CREATED',
      entityType: 'EMPLOYEE',
      entityId: created.emp.id,
      details: `Created Sales Employee ${created.emp.employeeId} (${created.emp.fullName} · ${created.emp.email})`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Sales Employee ${created.emp.employeeId} (${created.emp.fullName}) created cleanly.`,
      employee: created.emp,
    });
  } catch (err: any) {
    console.error('createSalesEmployeeAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to create sales employee' });
  }
}

export async function updateSalesEmployeePermissionsAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can modify employee sales permissions' });
    }

    const { isSalesEmployee, canViewBuyerFinancials, canCreateOrderRequests, status } = req.body;
    const emp = await prisma.employee.findUnique({ where: { id: req.params.id } });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const updated = await prisma.employee.update({
      where: { id: emp.id },
      data: {
        ...(isSalesEmployee !== undefined ? { isSalesEmployee: Boolean(isSalesEmployee) } : {}),
        ...(canViewBuyerFinancials !== undefined ? { canViewBuyerFinancials: Boolean(canViewBuyerFinancials) } : {}),
        ...(canCreateOrderRequests !== undefined ? { canCreateOrderRequests: Boolean(canCreateOrderRequests) } : {}),
        ...(status ? { status } : {}),
      },
    });

    if (status && emp.userId) {
      await prisma.user.update({
        where: { id: emp.userId },
        data: { isActive: status === 'ACTIVE' },
      });
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SALES_EMPLOYEE_PERMISSIONS_UPDATED',
      entityType: 'EMPLOYEE',
      entityId: emp.id,
      details: `Updated permissions for ${emp.employeeId} (${emp.fullName}): sales=${updated.isSalesEmployee}, financials=${updated.canViewBuyerFinancials}, orderReq=${updated.canCreateOrderRequests}, status=${updated.status}`,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Sales employee permissions updated', employee: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to update employee permissions' });
  }
}

export async function getBuyerAssignmentsAdmin(req: AuthRequest, res: Response) {
  try {
    const [buyers, history, employees] = await Promise.all([
      prisma.buyerProfile.findMany({
        include: {
          assignedEmployee: { select: { id: true, employeeId: true, fullName: true, department: true, phone: true } },
          assignmentHistory: {
            include: { employee: { select: { id: true, employeeId: true, fullName: true } } },
            orderBy: { assignedAt: 'desc' },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.buyerEmployeeAssignment.findMany({
        include: {
          buyer: { select: { id: true, buyerCode: true, businessName: true, area: true, city: true } },
          employee: { select: { id: true, employeeId: true, fullName: true } },
        },
        orderBy: { assignedAt: 'desc' },
        take: 100,
      }),
      prisma.employee.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, employeeId: true, fullName: true, department: true, designation: true, isSalesEmployee: true },
        orderBy: { employeeId: 'asc' },
      }),
    ]);

    return res.json({ buyers, history, employees });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load buyer assignments' });
  }
}

async function executeCustomerTransfer(params: {
  buyerIds: string[];
  newEmployeeId: string;
  reason?: string;
  transferNotes?: string;
  transferType?: 'INDIVIDUAL' | 'BULK';
  actor: { id: string; name?: string | null; role: string };
  ipAddress?: string;
}) {
  const uniqueIds = Array.from(new Set(params.buyerIds.map((id) => String(id).trim()).filter(Boolean)));
  if (uniqueIds.length === 0 || !params.newEmployeeId?.trim()) {
    const err: any = new Error('At least one customer ID and target Sales Employee are required');
    err.status = 400;
    throw err;
  }

  const [emp, buyers] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: String(params.newEmployeeId).trim() },
      include: { user: { select: { id: true, name: true } } },
    }),
    prisma.buyerProfile.findMany({
      where: { id: { in: uniqueIds } },
      include: {
        assignedEmployee: {
          select: { id: true, employeeId: true, fullName: true, userId: true },
        },
      },
    }),
  ]);

  if (!emp || emp.status !== 'ACTIVE') {
    const err: any = new Error('Selected active Sales Employee not found');
    err.status = 404;
    throw err;
  }

  const foundMap = new Map(buyers.map((b) => [b.id, b]));
  const missingIds = uniqueIds.filter((id) => !foundMap.has(id));
  const failedBuyers: Array<{ buyerId: string; buyerCode?: string; businessName?: string; reason: string }> = missingIds.map((id) => ({
    buyerId: id,
    reason: 'Customer record not found',
  }));

  if (buyers.length === 0) {
    const err: any = new Error(`Customer record(s) not found: ${missingIds.join(', ')}`);
    err.status = 404;
    throw err;
  }

  const cleanReason = params.reason ? String(params.reason).trim() : '';
  const cleanNotes = params.transferNotes ? String(params.transferNotes).trim() : null;
  const resolvedType: 'INDIVIDUAL' | 'BULK' =
    params.transferType || (uniqueIds.length > 1 ? 'BULK' : 'INDIVIDUAL');

  // Prevent duplicate active assignment to the exact same employee
  const activeMatches = await prisma.buyerEmployeeAssignment.findMany({
    where: {
      buyerId: { in: buyers.map((b) => b.id) },
      employeeId: emp.id,
      isActive: true,
    },
    select: { buyerId: true },
  });
  const activeMatchSet = new Set(activeMatches.map((m) => m.buyerId));

  const transferable = buyers.filter(
    (b) => !(b.assignedEmployeeId === emp.id && activeMatchSet.has(b.id))
  );
  const skipped = buyers.filter(
    (b) => b.assignedEmployeeId === emp.id && activeMatchSet.has(b.id)
  );
  for (const sb of skipped) {
    failedBuyers.push({
      buyerId: sb.id,
      buyerCode: sb.buyerCode,
      businessName: sb.businessName,
      reason: `Already assigned to ${emp.fullName} (${emp.employeeId})`,
    });
  }

  if (transferable.length === 0) {
    const label =
      buyers.length === 1
        ? `${buyers[0].buyerCode} (${buyers[0].businessName})`
        : 'All selected customers';
    const err: any = new Error(
      `${label} already assigned to ${emp.fullName} (${emp.employeeId}). Duplicate active assignment prevented.`
    );
    err.status = 409;
    throw err;
  }

  const now = new Date();

  const createdAssignments = await prisma.$transaction(async (tx) => {
    const results: any[] = [];
    const sellerTransfers: Array<{ sellerId: string; prevEmpId: string | null; reasonText: string }> = [];

    for (const b of transferable) {
      const prevEmpId = b.assignedEmployeeId || null;
      const prevEmpName = b.assignedEmployee?.fullName || null;
      const prevEmpCode = b.assignedEmployee?.employeeId || null;
      const effectiveReason =
        cleanReason ||
        (prevEmpName
          ? `Transferred from ${prevEmpName} (${prevEmpCode || ''})`
          : 'Initial customer assignment');

      await tx.buyerEmployeeAssignment.updateMany({
        where: { buyerId: b.id, isActive: true },
        data: { isActive: false, status: 'REASSIGNED', unassignedAt: now },
      });

      const created = await tx.buyerEmployeeAssignment.create({
        data: {
          buyerId: b.id,
          employeeId: emp.id,
          previousEmployeeId: prevEmpId,
          previousEmployeeName: prevEmpName || 'Unassigned',
          previousEmployeeCode: prevEmpCode,
          assignedById: params.actor.id,
          assignedByName: params.actor.name || 'Admin',
          assignedAt: now,
          status: 'ACTIVE',
          isActive: true,
          transferStatus: 'COMPLETED',
          transferType: resolvedType,
          reason: effectiveReason,
          transferNotes: cleanNotes,
        },
        include: {
          buyer: { select: { id: true, buyerCode: true, businessName: true, area: true, city: true } },
          employee: { select: { id: true, employeeId: true, fullName: true } },
        },
      });
      results.push(created);

      // Update permanent customer ownership ONLY — never mutate area, invoices, payments, orders, or dues
      await tx.buyerProfile.update({
        where: { id: b.id },
        data: { assignedEmployeeId: emp.id },
      });

      await tx.salesLead.updateMany({
        where: { convertedBuyerId: b.id },
        data: { assignedEmployeeId: emp.id },
      });

      if (b.fieldSellerId) {
        await tx.fieldSeller.update({
          where: { id: b.fieldSellerId },
          data: { assignedEmployeeId: emp.id },
        });
        sellerTransfers.push({ sellerId: b.fieldSellerId, prevEmpId, reasonText: effectiveReason });
      }
    }

    if (sellerTransfers.length > 0) {
      await tx.fieldSellerAssignmentHistory.createMany({
        data: sellerTransfers.map((st) => ({
          sellerId: st.sellerId,
          fromEmployeeId: st.prevEmpId,
          toEmployeeId: emp.id,
          transferredById: params.actor.id,
          reason: st.reasonText,
        })),
      });
    }

    return results;
  });

  // Notify new employee
  if (emp.user?.id) {
    const namesPreview = transferable
      .slice(0, 3)
      .map((b) => `${b.buyerCode} (${b.businessName})`)
      .join(', ');
    const extraCount = transferable.length > 3 ? ` +${transferable.length - 3} more` : '';
    await createSalesAndBellNotification({
      userId: emp.user.id,
      recipientRole: 'SALES_EMPLOYEE',
      employeeId: emp.id,
      buyerId: transferable.length === 1 ? transferable[0].id : null,
      category: 'ASSIGNMENT',
      title:
        transferable.length === 1
          ? `Customer Transferred: ${transferable[0].buyerCode}`
          : `${transferable.length} Customers Transferred to You`,
      message: `Admin transferred ${namesPreview}${extraCount} to your customer portfolio.`,
      linkUrl: '/sales-buyers',
    });
  }

  // Notify previous employees who lost customer ownership
  const prevByUser = new Map<string, { empId: string; names: string[] }>();
  for (const b of transferable) {
    const prevUserId = b.assignedEmployee?.userId;
    if (prevUserId && prevUserId !== emp.user?.id && b.assignedEmployeeId) {
      const entry = prevByUser.get(prevUserId) || { empId: b.assignedEmployeeId, names: [] };
      entry.names.push(`${b.buyerCode} (${b.businessName})`);
      prevByUser.set(prevUserId, entry);
    }
  }
  for (const [prevUserId, info] of prevByUser.entries()) {
    await createSalesAndBellNotification({
      userId: prevUserId,
      recipientRole: 'SALES_EMPLOYEE',
      employeeId: info.empId,
      category: 'ASSIGNMENT',
      title:
        info.names.length === 1
          ? `Customer Reassigned: ${info.names[0]}`
          : `${info.names.length} Customers Transferred`,
      message: `Admin reassigned ${info.names.slice(0, 3).join(', ')}${info.names.length > 3 ? ` +${info.names.length - 3} more` : ''} to ${emp.fullName} (${emp.employeeId}).`,
      linkUrl: '/sales-buyers',
    });
  }

  await createAuditLog({
    userId: params.actor.id,
    userName: params.actor.name || 'Admin',
    userRole: params.actor.role,
    action: transferable.length > 1 ? 'BULK_BUYER_TRANSFERRED' : 'BUYER_TRANSFERRED',
    entityType: 'BUYER',
    entityId: transferable[0].id,
    details: `Transferred ${transferable.length} customer(s) to ${emp.fullName} (${emp.employeeId}): ${transferable
      .map((b) => `${b.buyerCode} [from ${b.assignedEmployee?.fullName || 'Unassigned'}]`)
      .join(', ')}${cleanReason ? ` · Reason: ${cleanReason}` : ''}`,
    ipAddress: params.ipAddress,
  });

  const previousEmployeeIds = Array.from(
    new Set(transferable.map((b) => b.assignedEmployeeId).filter(Boolean) as string[])
  );

  notifyLiveSync({
    type: 'BUYER_UPDATED',
    entityId: transferable[0].id,
    metadata: {
      transferredBuyerIds: transferable.map((b) => b.id),
      newEmployeeId: emp.id,
      previousEmployeeIds,
    },
  });

  return {
    assignments: createdAssignments,
    transferredCount: transferable.length,
    skippedCount: skipped.length,
    failedCount: failedBuyers.length,
    failedBuyers,
    skippedBuyers: skipped.map((b) => ({ id: b.id, buyerCode: b.buyerCode, businessName: b.businessName })),
    targetEmployee: { id: emp.id, employeeId: emp.employeeId, fullName: emp.fullName },
  };
}

export async function assignBuyerToEmployeeAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can assign or transfer customers to sales employees' });
    }

    const { buyerId, employeeId, reason, transferNotes } = req.body;
    const result = await executeCustomerTransfer({
      buyerIds: buyerId ? [String(buyerId)] : [],
      newEmployeeId: String(employeeId || ''),
      reason,
      transferNotes,
      transferType: 'INDIVIDUAL',
      actor: { id: req.user.id, name: req.user.name, role: req.user.role },
      ipAddress: req.ip,
    });

    return res.json({
      message: `${result.assignments[0]?.buyer?.buyerCode || 'Customer'} transferred to ${result.targetEmployee.fullName} (${result.targetEmployee.employeeId}) cleanly.`,
      assignment: result.assignments[0],
      ...result,
    });
  } catch (err: any) {
    console.error('assignBuyerToEmployeeAdmin error:', err);
    return res.status(err.status || 500).json({ error: err.message || 'Failed to transfer customer' });
  }
}

export async function transferCustomersAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can transfer customers' });
    }

    const { buyerIds, buyerId, employeeId, reason, transferNotes, transferType } = req.body || {};
    const idsList: string[] = Array.isArray(buyerIds) && buyerIds.length > 0
      ? buyerIds.map((id: any) => String(id))
      : buyerId
      ? [String(buyerId)]
      : [];

    const result = await executeCustomerTransfer({
      buyerIds: idsList,
      newEmployeeId: String(employeeId || ''),
      reason,
      transferNotes,
      transferType: transferType || (idsList.length > 1 ? 'BULK' : 'INDIVIDUAL'),
      actor: { id: req.user.id, name: req.user.name, role: req.user.role },
      ipAddress: req.ip,
    });

    const msg =
      result.transferredCount === 1 && result.failedCount === 0
        ? `Customer ${result.assignments[0]?.buyer?.businessName || ''} transferred to ${result.targetEmployee.fullName} cleanly.`
        : `Transferred ${result.transferredCount} customer(s) to ${result.targetEmployee.fullName}.${result.failedCount > 0 ? ` (${result.failedCount} failed/skipped)` : ''}`;

    return res.json({
      message: msg,
      ...result,
    });
  } catch (err: any) {
    console.error('transferCustomersAdmin error:', err);
    return res.status(err.status || 500).json({ error: err.message || 'Failed to transfer selected customers' });
  }
}

export async function getCustomerTransferHistoryAdmin(req: AuthRequest, res: Response) {
  try {
    const {
      search,
      employeeId,
      previousEmployeeId,
      newEmployeeId,
      transferType,
      buyerId,
      fromDate,
      toDate,
      limit = '250',
    } = req.query as Record<string, string>;
    const where: any = {};

    if (buyerId && buyerId !== 'ALL') {
      where.buyerId = buyerId;
    }
    if (previousEmployeeId && previousEmployeeId !== 'ALL') {
      where.previousEmployeeId = previousEmployeeId === 'UNASSIGNED' ? null : previousEmployeeId;
    }
    if (newEmployeeId && newEmployeeId !== 'ALL') {
      where.employeeId = newEmployeeId;
    }
    if (employeeId && employeeId !== 'ALL' && !previousEmployeeId && !newEmployeeId) {
      where.OR = [{ employeeId }, { previousEmployeeId: employeeId }];
    }
    if (transferType && transferType !== 'ALL') {
      where.transferType = transferType;
    }
    if (fromDate || toDate) {
      where.assignedAt = {};
      if (fromDate) {
        const s = new Date(fromDate);
        s.setHours(0, 0, 0, 0);
        where.assignedAt.gte = s;
      }
      if (toDate) {
        const e = new Date(toDate);
        e.setHours(23, 59, 59, 999);
        where.assignedAt.lte = e;
      }
    }

    const rows = await prisma.buyerEmployeeAssignment.findMany({
      where,
      include: {
        buyer: {
          select: { id: true, buyerCode: true, businessName: true, contactPerson: true, mobile: true, area: true, city: true },
        },
        employee: {
          select: { id: true, employeeId: true, fullName: true, phone: true },
        },
      },
      orderBy: { assignedAt: 'desc' },
      take: Math.min(500, Math.max(10, Number(limit) || 250)),
    });

    let records = rows.map((r) => ({
      id: r.id,
      buyerId: r.buyerId,
      customerId: r.buyer?.buyerCode || r.buyerId,
      customerName: r.buyer?.businessName || 'Customer',
      contactPerson: r.buyer?.contactPerson || '',
      mobile: r.buyer?.mobile || '',
      area: r.buyer?.area || r.buyer?.city || '—',
      previousEmployeeId: r.previousEmployeeId || null,
      previousEmployeeName: r.previousEmployeeName || 'Unassigned',
      previousEmployeeCode: r.previousEmployeeCode || null,
      newEmployeeId: r.employeeId,
      newEmployeeName: r.employee?.fullName || 'Unknown',
      newEmployeeCode: r.employee?.employeeId || '',
      transferredById: r.assignedById,
      transferredByAdmin: r.assignedByName || 'Admin',
      transferredAt: r.assignedAt,
      unassignedAt: r.unassignedAt,
      reason: r.reason || '—',
      transferNotes: (r as any).transferNotes || null,
      transferType: (r as any).transferType || 'INDIVIDUAL',
      transferStatus: r.transferStatus || 'COMPLETED',
      assignmentStatus: r.status,
      isActive: r.isActive,
    }));

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      records = records.filter(
        (rec) =>
          rec.customerId.toLowerCase().includes(q) ||
          rec.customerName.toLowerCase().includes(q) ||
          rec.area.toLowerCase().includes(q) ||
          rec.previousEmployeeName.toLowerCase().includes(q) ||
          rec.newEmployeeName.toLowerCase().includes(q) ||
          rec.transferredByAdmin.toLowerCase().includes(q) ||
          rec.reason.toLowerCase().includes(q)
      );
    }

    return res.json({ history: records, total: records.length });
  } catch (err: any) {
    console.error('getCustomerTransferHistoryAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load transfer history' });
  }
}

export async function convertLeadToBuyerAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Only Admin or Accountant can convert a lead to an official Buyer account' });
    }

    const lead = await prisma.salesLead.findUnique({ where: { id: req.params.id } });
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    if (lead.convertedBuyerId) {
      return res.status(409).json({ error: 'This lead is already linked to a registered SAFAL Buyer account.' });
    }

    const { password = 'buyer1234', category = 'WHOLESALER', aadharNumber, panNumber, marketCertNumber } = req.body;
    const cleanEmail = (lead.email || `${lead.mobile}@buyer.safalexports.com`).toLowerCase().trim();
    const passwordHash = await bcrypt.hash(String(password).trim() || 'buyer1234', 10);

    const existingBuyer = await prisma.buyerProfile.findFirst({
      where: { mobile: lead.mobile },
    });
    if (existingBuyer) {
      return res.status(409).json({ error: `Buyer with mobile ${lead.mobile} already exists (${existingBuyer.buyerCode})` });
    }

    const result = await prisma.$transaction(async (tx) => {
      const buyerCode = await generateNextBuyerCodeReverse(tx);
      const user = await tx.user.create({
        data: {
          email: cleanEmail,
          passwordHash,
          name: lead.ownerName,
          role: 'BUYER',
          phone: lead.mobile,
          isActive: true,
        },
      });

      const buyer = await tx.buyerProfile.create({
        data: {
          buyerCode,
          userId: user.id,
          businessName: lead.businessName,
          contactPerson: lead.ownerName,
          mobile: lead.mobile,
          email: cleanEmail,
          address: lead.address,
          area: lead.area,
          city: lead.city,
          gstNumber: lead.gstNumber,
          aadharNumber: aadharNumber?.trim() || null,
          panNumber: panNumber?.trim()?.toUpperCase() || null,
          marketCertNumber: marketCertNumber?.trim() || null,
          category: String(category).toUpperCase(),
          status: 'ACTIVE',
          assignedEmployeeId: lead.assignedEmployeeId,
          notes: lead.notes,
        },
      });

      await tx.buyerEmployeeAssignment.create({
        data: {
          buyerId: buyer.id,
          employeeId: lead.assignedEmployeeId,
          assignedById: req.user?.id || null,
          assignedByName: req.user?.name || 'Admin',
          status: 'ACTIVE',
          isActive: true,
          reason: `Lead ${lead.leadCode} onboarded into SAFAL Buyer Portal`,
        },
      });

      await tx.salesLead.update({
        where: { id: lead.id },
        data: {
          convertedBuyerId: buyer.id,
          status: 'CONVERTED',
          convertedAt: new Date(),
        },
      });

      return buyer;
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'LEAD_CONVERTED_TO_BUYER',
      entityType: 'BUYER',
      entityId: result.id,
      details: `Converted lead ${lead.leadCode} to Buyer ${result.buyerCode} (${result.businessName})`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Lead ${lead.leadCode} onboarded as Buyer ${result.buyerCode}`,
      buyer: result,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to convert lead to buyer' });
  }
}

export async function previewExistingCustomerMappingAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Only Admin can inspect customer area mapping preview' });
    }
    const { areaFilter, employeeFilter, statusFilter, search } = {
      ...req.query,
      ...(req.body || {}),
    } as Record<string, string>;

    const preview = await previewExistingCustomerMappings({
      areaFilter,
      employeeFilter,
      statusFilter,
      search,
    });
    return res.json(preview);
  } catch (err: any) {
    console.error('previewExistingCustomerMappingAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to build area mapping preview' });
  }
}

export async function confirmExistingCustomerMappingAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can confirm bulk customer area mapping' });
    }
    const { decisions, reason } = req.body || {};
    const outcome = await confirmBulkCustomerMapping({
      decisions: Array.isArray(decisions) ? decisions : [],
      reason,
      actor: { id: req.user.id, name: req.user.name, role: req.user.role },
      ipAddress: req.ip,
    });
    return res.json(outcome);
  } catch (err: any) {
    console.error('confirmExistingCustomerMappingAdmin error:', err);
    return res.status(err.status || 500).json({ error: err.message || 'Failed to execute bulk customer mapping' });
  }
}

export async function reviewSalesOrderRequestAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can approve, reject, or invoice sales order requests' });
    }

    const orderReq = await prisma.salesOrderRequest.findUnique({
      where: { id: req.params.id },
      include: {
        buyer: true,
        employee: { include: { user: { select: { id: true } } } },
      },
    });
    if (!orderReq) return res.status(404).json({ error: 'Order request not found' });

    const { decision, reviewComments, taxRate = 5, freightShipping = 0, initialPaidAmount = 0, paymentMode = 'BANK_TRANSFER' } = req.body;
    const upperDecision = String(decision || '').toUpperCase();

    if (!['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'APPROVE_AND_CREATE_INVOICE'].includes(upperDecision)) {
      return res.status(400).json({ error: 'Invalid decision. Use APPROVE, REJECT, REQUEST_CHANGES, or APPROVE_AND_CREATE_INVOICE.' });
    }

    let createdInvoice: any = null;
    let nextStatus =
      upperDecision === 'REJECT'
        ? 'REJECTED'
        : upperDecision === 'REQUEST_CHANGES'
        ? 'CHANGES_REQUESTED'
        : upperDecision === 'APPROVE_AND_CREATE_INVOICE'
        ? 'CONVERTED_TO_INVOICE'
        : 'APPROVED';

    if (upperDecision === 'APPROVE_AND_CREATE_INVOICE') {
      if (orderReq.linkedInvoiceId) {
        return res.status(409).json({ error: 'An invoice is already linked to this order request. Duplicate invoice prevented.' });
      }

      const rawItems = [
        {
          fruitName: orderReq.fruitName,
          variety: orderReq.variety || undefined,
          description: orderReq.variety ? `${orderReq.fruitName} (${orderReq.variety})` : orderReq.fruitName,
          quantity: Number(orderReq.quantity),
          unit: orderReq.unit,
          rate: Number(orderReq.expectedRate),
        },
      ];

      // Automatic 3% SAFAL Buyer Charge baked cleanly into unit pricing (hidden from buyer!)
      const { parsedItems, baseSubtotal, safalMarkupRate, safalMarkupAmount, billedSubtotal } =
        computeBuyerItemsWithSafalCharge(rawItems, BUYER_SAFAL_CHARGE_PERCENT);

      const taxPct = Number(taxRate || 0);
      const freight = round2(Number(freightShipping || 0));
      const taxAmount = round2((billedSubtotal * taxPct) / 100);
      const grandTotal = round2(billedSubtotal + taxAmount + freight);
      const paid = round2(Math.min(grandTotal, Math.max(0, Number(initialPaidAmount || 0))));
      const balanceDue = round2(Math.max(0, grandTotal - paid));
      const invStatus = balanceDue <= 0.01 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'PENDING';
      const dueDate = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

      createdInvoice = await prisma.$transaction(async (tx) => {
        const invoiceNumber = await generateNextInvoiceNumber(tx);
        const invoice = await tx.invoice.create({
          data: {
            invoiceNumber,
            invoiceType: 'SALES',
            buyerId: orderReq.buyerId,
            partyName: orderReq.buyer.businessName,
            partyGst: orderReq.buyer.gstNumber || null,
            partyAddress: orderReq.buyer.address || null,
            partyEmail: orderReq.buyer.email || null,
            partyPhone: orderReq.buyer.mobile,
            invoiceDate: new Date(),
            dueDate,
            linkedPoNumber: orderReq.requestNumber,
            baseSubtotal,
            safalMarkupRate,
            safalMarkupAmount,
            subtotal: billedSubtotal,
            taxRate: taxPct,
            taxAmount,
            freightShipping: freight,
            grandTotal,
            amountPaid: paid,
            balanceDue,
            status: invStatus,
            paymentTerms: 'Net 15 Days',
            paymentMethod: paid > 0 ? String(paymentMode).toUpperCase() : null,
            notes: `Generated from approved Sales Order Request ${orderReq.requestNumber}`,
            createdById: req.user?.id || null,
            createdByName: req.user?.name || 'Admin',
            items: { create: parsedItems },
          },
          include: { items: true },
        });

        if (paid > 0) {
          const paymentRef = await generateNextPaymentRef(tx);
          await tx.buyerPayment.create({
            data: {
              paymentRef,
              buyerId: orderReq.buyerId,
              invoiceId: invoice.id,
              paymentDate: new Date(),
              amountPaid: paid,
              paymentMode: String(paymentMode).toUpperCase(),
              recordedById: req.user?.id || null,
              recordedByName: req.user?.name || 'Admin',
              remarks: `Initial payment on invoice ${invoiceNumber}`,
            },
          });
        }

        // Notify Buyer about new official bill (no 3% mention!)
        await tx.notification.create({
          data: {
            userId: orderReq.buyer.userId,
            title: `New SAFAL Bill ${invoiceNumber}`,
            message: `Purchase bill ${invoiceNumber} for ₹${grandTotal.toLocaleString('en-IN')} has been recorded. Outstanding balance: ₹${balanceDue.toLocaleString('en-IN')}.`,
            type: 'INFO',
            linkUrl: '/buyer/bills',
          },
        });

        return invoice;
      });
    }

    const updated = await prisma.salesOrderRequest.update({
      where: { id: orderReq.id },
      data: {
        status: nextStatus,
        reviewedById: req.user.id,
        reviewedByName: req.user.name,
        reviewedAt: new Date(),
        reviewComments: reviewComments?.trim() || null,
        ...(createdInvoice ? { linkedInvoiceId: createdInvoice.id } : {}),
      },
      include: {
        buyer: { select: { id: true, buyerCode: true, businessName: true } },
        linkedInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true, status: true } },
      },
    });

    if (createdInvoice) {
      await syncSalesAttributionOnVerifiedTransaction({
        buyerId: orderReq.buyerId,
        invoiceId: createdInvoice.id,
        invoiceNumber: createdInvoice.invoiceNumber,
        amount: Number(createdInvoice.grandTotal),
        actorName: req.user.name,
      });
    }

    if (orderReq.employee.user?.id) {
      await createSalesAndBellNotification({
        userId: orderReq.employee.user.id,
        recipientRole: 'SALES_EMPLOYEE',
        employeeId: orderReq.employeeId,
        buyerId: orderReq.buyerId,
        orderRequestId: orderReq.id,
        category: 'ORDER_REQUEST',
        title: `Order Request ${orderReq.requestNumber}: ${nextStatus.replace(/_/g, ' ')}`,
        message: `${req.user.name} marked ${orderReq.requestNumber} (${orderReq.buyer.businessName}) as ${nextStatus}${createdInvoice ? ` and created official bill ${createdInvoice.invoiceNumber}` : ''}.`,
        linkUrl: '/sales-orders',
      });
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: `SALES_ORDER_REQUEST_${upperDecision}`,
      entityType: 'SALES_ORDER_REQUEST',
      entityId: orderReq.id,
      details: `${upperDecision} on ${orderReq.requestNumber} for ${orderReq.buyer.buyerCode}${createdInvoice ? ` -> Invoice ${createdInvoice.invoiceNumber} (₹${createdInvoice.grandTotal})` : ''}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: orderReq.buyerId });

    return res.json({
      message: createdInvoice
        ? `Approved ${orderReq.requestNumber} and issued official bill ${createdInvoice.invoiceNumber}!`
        : `Order request ${orderReq.requestNumber} marked ${nextStatus}.`,
      orderRequest: updated,
      invoice: createdInvoice,
    });
  } catch (err: any) {
    console.error('reviewSalesOrderRequestAdmin error:', err);
    return res.status(500).json({ error: err.message || 'Failed to review order request' });
  }
}

export async function updateSalesScoringConfigAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can update sales scoring & CRM configuration' });
    }

    const cfg = await getScoringConfigOrInit();
    const {
      uniqueBuyerPoints,
      firstPurchasePoints,
      repeatPurchasePoints,
      followUpCompletedPoints,
      targetAchievedPoints,
      buyerRetentionPoints,
      inactivityDaysThreshold,
      followUpReminderHours,
      defaultMonthlySalesTarget,
      defaultMonthlyBoxesTarget,
      incentivePerPoint,
      incentivesEnabled,
    } = req.body;

    const updated = await prisma.salesScoringConfig.update({
      where: { id: cfg.id },
      data: {
        ...(uniqueBuyerPoints !== undefined ? { uniqueBuyerPoints: Number(uniqueBuyerPoints) } : {}),
        ...(firstPurchasePoints !== undefined ? { firstPurchasePoints: Number(firstPurchasePoints) } : {}),
        ...(repeatPurchasePoints !== undefined ? { repeatPurchasePoints: Number(repeatPurchasePoints) } : {}),
        ...(followUpCompletedPoints !== undefined ? { followUpCompletedPoints: Number(followUpCompletedPoints) } : {}),
        ...(targetAchievedPoints !== undefined ? { targetAchievedPoints: Number(targetAchievedPoints) } : {}),
        ...(buyerRetentionPoints !== undefined ? { buyerRetentionPoints: Number(buyerRetentionPoints) } : {}),
        ...(inactivityDaysThreshold !== undefined ? { inactivityDaysThreshold: Number(inactivityDaysThreshold) } : {}),
        ...(followUpReminderHours !== undefined ? { followUpReminderHours: Number(followUpReminderHours) } : {}),
        ...(defaultMonthlySalesTarget !== undefined ? { defaultMonthlySalesTarget: Number(defaultMonthlySalesTarget) } : {}),
        ...(defaultMonthlyBoxesTarget !== undefined ? { defaultMonthlyBoxesTarget: Number(defaultMonthlyBoxesTarget) } : {}),
        ...(incentivePerPoint !== undefined ? { incentivePerPoint: Number(incentivePerPoint) } : {}),
        ...(incentivesEnabled !== undefined ? { incentivesEnabled: Boolean(incentivesEnabled) } : {}),
        updatedById: req.user.id,
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SALES_SCORING_CONFIG_UPDATED',
      entityType: 'SALES_CONFIG',
      entityId: updated.id,
      details: `Updated Sales CRM & Performance Points config (inactivity ${updated.inactivityDaysThreshold}d, firstPurchase=${updated.firstPurchasePoints}pts)`,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Sales scoring & CRM rules updated', config: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to update scoring configuration' });
  }
}

export async function adjustSalesPerformancePointsAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can manually adjust performance points' });
    }

    const { employeeId, points, reason, monthYear, incentiveAmount } = req.body;
    if (!employeeId || points === undefined || !reason?.trim()) {
      return res.status(400).json({ error: 'employeeId, points, and reason are required' });
    }

    const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const created = await prisma.salesPerformanceRecord.create({
      data: {
        employeeId: emp.id,
        monthYear: monthYear || getMonthKey(),
        activityType: 'MANUAL_ADJUSTMENT',
        points: parseInt(String(points), 10),
        sourceType: 'ADMIN',
        reason: reason.trim(),
        incentiveAmount: incentiveAmount ? Number(incentiveAmount) : 0,
        status: incentiveAmount && Number(incentiveAmount) > 0 ? 'PENDING_INCENTIVE_APPROVAL' : 'VERIFIED',
        createdById: req.user.id,
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SALES_POINTS_ADJUSTED',
      entityType: 'SALES_PERFORMANCE',
      entityId: created.id,
      details: `Adjusted ${created.points} points for ${emp.employeeId} (${emp.fullName}): ${created.reason}`,
      ipAddress: req.ip,
    });

    return res.status(201).json({ message: 'Performance points adjustment saved', record: created });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to adjust performance points' });
  }
}

export async function approvePerformanceIncentiveAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can explicitly approve performance incentives' });
    }

    const rec = await prisma.salesPerformanceRecord.findUnique({
      where: { id: req.params.id },
      include: { employee: { select: { employeeId: true, fullName: true } } },
    });
    if (!rec) return res.status(404).json({ error: 'Performance record not found' });

    const { incentiveAmount } = req.body;
    const updated = await prisma.salesPerformanceRecord.update({
      where: { id: rec.id },
      data: {
        status: 'INCENTIVE_APPROVED',
        incentiveAmount: incentiveAmount !== undefined ? Number(incentiveAmount) : rec.incentiveAmount,
        approvedById: req.user.id,
        approvedAt: new Date(),
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SALES_INCENTIVE_APPROVED',
      entityType: 'SALES_PERFORMANCE',
      entityId: rec.id,
      details: `Explicitly approved incentive ₹${updated.incentiveAmount} for ${rec.employee.employeeId} (${rec.employee.fullName})`,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Performance incentive approved', record: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to approve incentive' });
  }
}
