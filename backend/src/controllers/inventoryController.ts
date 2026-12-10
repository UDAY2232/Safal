import { Response } from 'express';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import {
  applyTransactionToLedgerTx,
  computeInwardLoadTracker,
  ensureDefaultWarehouses,
  findStockBalanceInsensitiveTx,
  generateNextInventoryTxnNumber,
  normText,
  recordInventoryAudit,
} from '../services/inventoryService.js';

const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

function extractEvidenceUrls(req: AuthRequest): string[] {
  const urls: string[] = [];
  if (Array.isArray(req.files)) {
    for (const f of req.files) {
      if (f?.filename) urls.push(`/api/uploads/${f.filename}`);
    }
  } else if (req.files && typeof req.files === 'object') {
    for (const group of Object.values(req.files as Record<string, Express.Multer.File[]>)) {
      for (const f of group || []) {
        if (f?.filename) urls.push(`/api/uploads/${f.filename}`);
      }
    }
  } else if ((req as any).file?.filename) {
    urls.push(`/api/uploads/${(req as any).file.filename}`);
  }
  return urls;
}

async function resolveActor(req: AuthRequest) {
  const userId = req.user?.id;
  if (!userId) return null;
  let emp = req.user?.employee || null;
  if (!emp) {
    emp = await prisma.employee.findFirst({
      where: { userId },
      select: { id: true, employeeId: true, fullName: true, department: true, designation: true, status: true },
    }) as any;
  }
  return {
    userId,
    role: req.user!.role,
    name: emp?.fullName || req.user!.name || 'User',
    employeeId: emp?.id || null,
    employeeCode: emp?.employeeId || null,
  };
}

function formatTxn(t: any) {
  let evidenceList: string[] = [];
  if (t.evidenceUrls) {
    try {
      evidenceList = JSON.parse(t.evidenceUrls);
    } catch {
      evidenceList = [];
    }
  }
  return {
    id: t.id,
    transactionNumber: t.transactionNumber,
    transactionType: t.transactionType,
    status: t.status,
    warehouseId: t.warehouseId,
    warehouseName: t.warehouse?.name || '—',
    warehouseCode: t.warehouse?.code || '',
    destinationWarehouseId: t.destinationWarehouseId || null,
    destinationWarehouseName: t.destinationWarehouse?.name || null,
    fruitName: t.fruitName,
    variety: t.variety,
    boxes: Number(t.boxes || 0),
    grossWeightKg: t.grossWeightKg !== null ? Number(t.grossWeightKg) : null,
    netWeightKg: t.netWeightKg !== null ? Number(t.netWeightKg) : null,
    acceptedBoxes: t.acceptedBoxes !== null ? Number(t.acceptedBoxes) : null,
    damagedBoxes: t.damagedBoxes !== null ? Number(t.damagedBoxes) : null,
    rejectedBoxes: t.rejectedBoxes !== null ? Number(t.rejectedBoxes) : null,
    rottenBoxes: t.rottenBoxes !== null ? Number(t.rottenBoxes) : null,
    systemBoxes: t.systemBoxes !== null ? Number(t.systemBoxes) : null,
    physicalBoxes: t.physicalBoxes !== null ? Number(t.physicalBoxes) : null,
    discrepancyBoxes: t.discrepancyBoxes !== null ? Number(t.discrepancyBoxes) : null,
    purchaseOrderId: t.purchaseOrderId || null,
    purchaseOrderNumber: t.purchaseOrderNumber || t.purchaseOrder?.poNumber || null,
    vendorName: t.vendorName || null,
    buyerId: t.buyerId || null,
    customerName: t.customerName || t.buyer?.businessName || null,
    buyerPhone: t.buyerPhone || null,
    ratePerBox: t.ratePerBox !== null && t.ratePerBox !== undefined ? Number(t.ratePerBox) : null,
    saleAmount: t.saleAmount !== null && t.saleAmount !== undefined ? Number(t.saleAmount) : null,
    paymentMode: t.paymentMode || null,
    salesOrderRef: t.salesOrderRef || null,
    linkedInwardId: t.linkedInwardId || null,
    receiptRef: t.receiptRef || null,
    vehicleNumber: t.vehicleNumber || null,
    consignmentRef: t.consignmentRef || null,
    qcStatus: t.qcStatus || null,
    damageCategory: t.damageCategory || null,
    reason: t.reason || null,
    notes: t.notes || null,
    evidenceUrls: evidenceList,
    transactionDate: t.transactionDate,
    createdByUserId: t.createdByUserId,
    createdByEmployeeId: t.createdByEmployeeId,
    createdByName: t.createdByName,
    createdByEmpCode: t.createdByEmpCode || null,
    approvedByUserId: t.approvedByUserId || null,
    approvedByName: t.approvedByName || null,
    approvedAt: t.approvedAt || null,
    rejectionReason: t.rejectionReason || null,
    transferDispatchedAt: t.transferDispatchedAt || null,
    transferDispatchedByName: t.transferDispatchedByName || null,
    transferReceivedAt: t.transferReceivedAt || null,
    transferReceivedByName: t.transferReceivedByName || null,
    ledgerApplied: Boolean(t.ledgerApplied),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

// ======================================================
// 1. OVERVIEW, WAREHOUSES, AVAILABILITY & REFERENCES
// ======================================================

export async function getInventoryOverview(req: AuthRequest, res: Response) {
  try {
    await ensureDefaultWarehouses();
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const todayStart = new Date(`${todayStr}T00:00:00.000Z`);

    const isAdminOrAcc = actor.role === 'ADMIN' || actor.role === 'ACCOUNTANT';

    const [balances, txns, warehouses, inwardLoads] = await Promise.all([
      prisma.inventoryStockBalance.findMany({
        include: { warehouse: { select: { id: true, code: true, name: true } } },
      }),
      prisma.inventoryTransaction.findMany({
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          destinationWarehouse: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      prisma.inventoryWarehouse.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
      computeInwardLoadTracker(prisma),
    ]);

    const currentAvailableBoxes = round2(balances.reduce((s, b) => s + Number(b.availableBoxes || 0), 0));
    const totalReservedBoxes = round2(balances.reduce((s, b) => s + Number(b.reservedBoxes || 0), 0));
    const totalDispatchedBoxes = round2(balances.reduce((s, b) => s + Number(b.dispatchedBoxes || 0), 0));
    const totalDamagedBoxes = round2(balances.reduce((s, b) => s + Number(b.damagedBoxes || 0), 0));
    const totalWeightKg = round2(balances.reduce((s, b) => s + Number(b.totalWeightKg || 0), 0));

    const todayInwardEntries = txns.filter(
      (t) => t.transactionType === 'INWARD' && new Date(t.transactionDate || t.createdAt) >= todayStart
    );
    const todayOutwardEntries = txns.filter(
      (t) => t.transactionType === 'OUTWARD' && new Date(t.transactionDate || t.createdAt) >= todayStart
    );
    const pendingApprovals = txns.filter((t) => t.status === 'PENDING_APPROVAL');
    const myPendingSubmissions = txns.filter(
      (t) => t.createdByUserId === actor.userId && (t.status === 'PENDING_APPROVAL' || t.status === 'APPROVED' || t.status === 'DISPATCHED')
    );
    const discrepancies = txns.filter(
      (t) => t.transactionType === 'VERIFICATION' && Math.abs(Number(t.discrepancyBoxes || 0)) > 0
    );

    const visibleRecent = isAdminOrAcc
      ? txns.slice(0, 15)
      : txns.filter((t) => t.createdByUserId === actor.userId).slice(0, 15);

    return res.json({
      kpis: {
        currentAvailableBoxes,
        totalReservedBoxes,
        totalDispatchedBoxes,
        totalDamagedBoxes,
        totalWeightKg,
        warehousesCount: warehouses.length,
        todayInwardCount: todayInwardEntries.length,
        todayInwardBoxes: round2(todayInwardEntries.reduce((s, t) => s + Number(t.acceptedBoxes ?? t.boxes ?? 0), 0)),
        todayOutwardCount: todayOutwardEntries.length,
        todayOutwardBoxes: round2(todayOutwardEntries.reduce((s, t) => s + Number(t.boxes || 0), 0)),
        pendingSubmissionsCount: myPendingSubmissions.length,
        pendingApprovalsCount: pendingApprovals.length,
        discrepanciesCount: discrepancies.length,
      },
      recentActivities: visibleRecent.map(formatTxn),
      warehouses,
      inwardLoads,
    });
  } catch (err: any) {
    console.error('getInventoryOverview error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load inventory overview' });
  }
}

export async function getWarehouses(req: AuthRequest, res: Response) {
  try {
    await ensureDefaultWarehouses();
    const warehouses = await prisma.inventoryWarehouse.findMany({
      where: { isActive: true },
      include: {
        stockBalances: true,
      },
      orderBy: { code: 'asc' },
    });

    return res.json({
      warehouses: warehouses.map((w) => ({
        id: w.id,
        code: w.code,
        name: w.name,
        location: w.location,
        district: w.district,
        state: w.state,
        isActive: w.isActive,
        totalAvailableBoxes: round2(w.stockBalances.reduce((s, b) => s + Number(b.availableBoxes || 0), 0)),
        totalReservedBoxes: round2(w.stockBalances.reduce((s, b) => s + Number(b.reservedBoxes || 0), 0)),
        totalDamagedBoxes: round2(w.stockBalances.reduce((s, b) => s + Number(b.damagedBoxes || 0), 0)),
        totalWeightKg: round2(w.stockBalances.reduce((s, b) => s + Number(b.totalWeightKg || 0), 0)),
      })),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch warehouses' });
  }
}

export async function createWarehouseAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can create warehouse locations' });
    }
    const { name, location, district, state = 'Telangana' } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Warehouse name is required' });

    const existing = await prisma.inventoryWarehouse.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
    if (existing) {
      return res.status(409).json({ error: `Warehouse '${name.trim()}' already exists` });
    }

    const count = await prisma.inventoryWarehouse.count();
    const code = `WH-${String(count + 1).padStart(3, '0')}`;
    const created = await prisma.inventoryWarehouse.create({
      data: {
        code,
        name: name.trim(),
        location: location?.trim() || null,
        district: district?.trim() || null,
        state: String(state || 'Telangana').trim(),
        isActive: true,
      },
    });

    await recordInventoryAudit({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'INVENTORY_WAREHOUSE_CREATED',
      entityId: created.id,
      details: `Created warehouse ${created.code} (${created.name})`,
      ipAddress: req.ip,
    });

    return res.status(201).json({ warehouse: created });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to create warehouse' });
  }
}

export async function getInventoryReferences(req: AuthRequest, res: Response) {
  try {
    await ensureDefaultWarehouses();
    const [purchaseOrders, buyers, invoices, warehouses, inwardHistory, inwardLoads] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where: { status: { notIn: ['REJECTED', 'CANCELLED'] } },
        include: {
          supplier: { select: { id: true, name: true } },
          items: { select: { fruitName: true, varietyGrade: true, quantity: true, unit: true } },
          inventoryTransactions: {
            where: { transactionType: 'INWARD', status: { not: 'REJECTED' } },
            select: { boxes: true, acceptedBoxes: true, fruitName: true },
          },
        },
        orderBy: { poDate: 'desc' },
        take: 100,
      }),
      prisma.buyerProfile.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, buyerCode: true, businessName: true, area: true, city: true, mobile: true },
        orderBy: { businessName: 'asc' },
      }),
      prisma.invoice.findMany({
        where: { status: { not: 'CANCELLED' } },
        select: { id: true, invoiceNumber: true, buyerId: true, partyName: true, invoiceDate: true, grandTotal: true },
        orderBy: { invoiceDate: 'desc' },
        take: 80,
      }),
      prisma.inventoryWarehouse.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
      prisma.inventoryTransaction.findMany({
        where: { transactionType: 'INWARD', status: { not: 'REJECTED' } },
        select: {
          id: true,
          transactionNumber: true,
          purchaseOrderNumber: true,
          vendorName: true,
          fruitName: true,
          variety: true,
          boxes: true,
          acceptedBoxes: true,
          warehouseId: true,
          status: true,
          qcStatus: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 80,
      }),
      computeInwardLoadTracker(prisma),
    ]);

    return res.json({
      purchaseOrders: purchaseOrders.map((po) => ({
        id: po.id,
        poNumber: po.poNumber,
        poDate: po.poDate,
        vendorName: po.supplier?.name || 'Supplier',
        vehicleNumber: po.dispatchVehicleNumber || null,
        deliveryAddress: po.deliveryAddress || null,
        items: po.items.map((it) => ({
          fruitName: it.fruitName,
          variety: it.varietyGrade || 'Standard',
          quantity: Number(it.quantity),
          unit: it.unit,
        })),
        alreadySubmittedInwardBoxes: round2(
          po.inventoryTransactions.reduce((s, t) => s + Number(t.acceptedBoxes ?? t.boxes ?? 0), 0)
        ),
      })),
      buyers,
      invoices,
      warehouses,
      inwardEntries: inwardHistory,
      inwardLoads,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load inventory references' });
  }
}

export async function getStockAvailability(req: AuthRequest, res: Response) {
  try {
    await ensureDefaultWarehouses();
    const { warehouseId, fruitName, search } = req.query as Record<string, string>;
    const where: any = {};
    if (warehouseId && warehouseId !== 'ALL') where.warehouseId = warehouseId;
    if (fruitName && fruitName !== 'ALL') where.fruitName = { equals: fruitName, mode: 'insensitive' };

    const balances = await prisma.inventoryStockBalance.findMany({
      where,
      include: {
        warehouse: { select: { id: true, code: true, name: true, location: true } },
      },
      orderBy: [{ warehouse: { name: 'asc' } }, { fruitName: 'asc' }],
    });

    let rows = balances.map((b) => ({
      id: b.id,
      warehouseId: b.warehouseId,
      warehouseCode: b.warehouse.code,
      warehouseName: b.warehouse.name,
      fruitName: b.fruitName,
      variety: b.variety,
      availableBoxes: Number(b.availableBoxes || 0),
      reservedBoxes: Number(b.reservedBoxes || 0),
      dispatchedBoxes: Number(b.dispatchedBoxes || 0),
      damagedBoxes: Number(b.damagedBoxes || 0),
      netAvailableBoxes: round2(Math.max(0, Number(b.availableBoxes || 0))),
      totalWeightKg: Number(b.totalWeightKg || 0),
      lastUpdatedAt: b.lastUpdatedAt,
    }));

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.fruitName.toLowerCase().includes(q) ||
          r.variety.toLowerCase().includes(q) ||
          r.warehouseName.toLowerCase().includes(q)
      );
    }

    return res.json({
      availability: rows,
      totals: {
        totalAvailableBoxes: round2(rows.reduce((s, r) => s + r.availableBoxes, 0)),
        totalReservedBoxes: round2(rows.reduce((s, r) => s + r.reservedBoxes, 0)),
        totalDispatchedBoxes: round2(rows.reduce((s, r) => s + r.dispatchedBoxes, 0)),
        totalDamagedBoxes: round2(rows.reduce((s, r) => s + r.damagedBoxes, 0)),
        totalWeightKg: round2(rows.reduce((s, r) => s + r.totalWeightKg, 0)),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load stock availability' });
  }
}

// ======================================================
// 2. EMPLOYEE INVENTORY SUBMISSIONS (ALL ROLES ACCESSIBLE)
// ======================================================

export async function submitStockInward(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });
    if (actor.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can enter Stock Inward / Load details' });
    }

    const {
      purchaseOrderId,
      purchaseOrderNumber,
      vendorName,
      fruitName,
      variety = 'Standard',
      receivedDate,
      boxes,
      grossWeightKg,
      netWeightKg,
      acceptedBoxes,
      damagedBoxes = 0,
      warehouseId,
      vehicleNumber,
      consignmentRef,
      receiptRef,
      notes,
      idempotencyKey,
    } = req.body;

    if (!fruitName?.trim()) {
      return res.status(400).json({ error: 'Fruit name is required' });
    }
    const numBoxes = Number(boxes || 0);
    const numAccepted = acceptedBoxes !== undefined && acceptedBoxes !== '' ? Number(acceptedBoxes) : numBoxes;
    const numDamaged = Number(damagedBoxes || 0);

    if (numBoxes <= 0 || numAccepted < 0 || numDamaged < 0 || numAccepted + numDamaged > numBoxes) {
      return res.status(400).json({
        error: 'Valid quantities required: Accepted + Damaged cannot exceed Total Received Boxes',
      });
    }

    await ensureDefaultWarehouses();
    const wh = warehouseId
      ? await prisma.inventoryWarehouse.findUnique({ where: { id: warehouseId } })
      : await prisma.inventoryWarehouse.findFirst({ where: { isActive: true }, orderBy: { code: 'asc' } });
    if (!wh || !wh.isActive) return res.status(404).json({ error: 'Selected active warehouse not found' });

    // Validate & resolve PO if referenced, plus duplicate receipt prevention
    let resolvedPoNum = purchaseOrderNumber?.trim() || null;
    let resolvedVendor = vendorName?.trim() || null;
    if (purchaseOrderId) {
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: purchaseOrderId },
        include: { supplier: { select: { name: true } } },
      });
      if (!po) return res.status(404).json({ error: 'Referenced Purchase Order not found' });
      resolvedPoNum = po.poNumber;
      if (!resolvedVendor) resolvedVendor = po.supplier?.name || null;

      if (receiptRef?.trim()) {
        const dupReceipt = await prisma.inventoryTransaction.findFirst({
          where: {
            purchaseOrderId: po.id,
            receiptRef: receiptRef.trim(),
            transactionType: 'INWARD',
            status: { not: 'REJECTED' },
          },
        });
        if (dupReceipt) {
          return res.status(409).json({
            error: `Duplicate stock inward entry rejected: Receipt ref '${receiptRef.trim()}' is already recorded for PO ${po.poNumber} (${dupReceipt.transactionNumber}).`,
          });
        }
      }
    }

    const cleanIdemp = idempotencyKey?.trim() || null;
    if (cleanIdemp) {
      const dupKey = await prisma.inventoryTransaction.findUnique({ where: { idempotencyKey: cleanIdemp } });
      if (dupKey) {
        return res.status(409).json({
          error: `Duplicate submission rejected (idempotency key matched ${dupKey.transactionNumber}).`,
        });
      }
    }

    const photos = extractEvidenceUrls(req);
    const now = new Date();
    const created = await prisma.$transaction(async (tx) => {
      const txnNum = await generateNextInventoryTxnNumber(tx);
      const row = await tx.inventoryTransaction.create({
        data: {
          transactionNumber: txnNum,
          idempotencyKey: cleanIdemp,
          transactionType: 'INWARD',
          status: 'APPROVED',
          warehouseId: wh.id,
          fruitName: normText(fruitName),
          variety: normText(variety),
          boxes: round2(numBoxes),
          grossWeightKg: grossWeightKg !== undefined && grossWeightKg !== '' ? round2(Number(grossWeightKg)) : null,
          netWeightKg: netWeightKg !== undefined && netWeightKg !== '' ? round2(Number(netWeightKg)) : null,
          acceptedBoxes: round2(numAccepted),
          damagedBoxes: round2(numDamaged),
          purchaseOrderId: purchaseOrderId || null,
          purchaseOrderNumber: resolvedPoNum,
          vendorName: resolvedVendor,
          vehicleNumber: vehicleNumber?.trim() || null,
          consignmentRef: consignmentRef?.trim() || null,
          receiptRef: receiptRef?.trim() || null,
          qcStatus: numDamaged > 0 ? 'PARTIALLY_ACCEPTED' : 'ACCEPTED',
          notes: notes?.trim() || null,
          evidenceUrls: photos.length > 0 ? JSON.stringify(photos) : null,
          transactionDate: receivedDate ? new Date(receivedDate) : now,
          createdByUserId: actor.userId,
          createdByEmployeeId: actor.employeeId,
          createdByName: actor.name,
          createdByEmpCode: actor.employeeCode,
          approvedByUserId: actor.userId,
          approvedByName: actor.name,
          approvedAt: now,
          ledgerApplied: false,
        },
        include: { warehouse: true },
      });
      await applyTransactionToLedgerTx(tx, row, 'APPROVE');
      return tx.inventoryTransaction.findUniqueOrThrow({
        where: { id: row.id },
        include: { warehouse: true },
      });
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_INWARD_ADDED_LIVE',
      entityId: created.id,
      details: `Admin added Load / INWARD ${created.transactionNumber} (${created.fruitName} · ${numBoxes} boxes, ${numAccepted} accepted) live at ${wh.name}`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Load ${created.transactionNumber} added to ${wh.name} (${numAccepted} boxes now live for Sales / Outward).`,
      transaction: formatTxn(created),
    });
  } catch (err: any) {
    console.error('submitStockInward error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit stock inward' });
  }
}

export async function submitStockOutward(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const rawEntries: any[] =
      Array.isArray(req.body?.entries) && req.body.entries.length > 0
        ? req.body.entries
        : [req.body];

    const normalizedEntries: Array<{
      warehouseId: string;
      cleanFruit: string;
      cleanVariety: string;
      reqBoxes: number;
      actBoxes: number;
      weightKg: number | null;
      buyerId: string | null;
      customerName: string | null;
      buyerPhone: string | null;
      ratePerBox: number | null;
      saleAmount: number | null;
      paymentMode: string | null;
      salesOrderRef: string | null;
      vehicleNumber: string | null;
      consignmentRef: string | null;
      dispatchDate: Date;
      notes: string | null;
    }> = [];

    const seenRefs = new Set<string>();
    const requestedTotalsByKey = new Map<string, { warehouseId: string; fruit: string; variety: string; totalBoxes: number }>();

    for (let idx = 0; idx < rawEntries.length; idx++) {
      const item = rawEntries[idx] || {};
      const warehouseId = String(item.warehouseId || req.body?.warehouseId || '').trim();
      const fruitName = String(item.fruitName || req.body?.fruitName || '').trim();
      const variety = String(item.variety ?? req.body?.variety ?? 'Standard').trim() || 'Standard';

      if (!fruitName) {
        return res.status(400).json({ error: `Entry #${idx + 1}: Fruit name is required` });
      }
      const reqBoxes = Number(item.requestedBoxes ?? item.actualBoxes ?? 0);
      const actBoxes = Number(item.actualBoxes ?? item.requestedBoxes ?? 0);
      if (isNaN(actBoxes) || actBoxes <= 0 || isNaN(reqBoxes) || reqBoxes < 0) {
        return res.status(400).json({ error: `Entry #${idx + 1}: Valid positive dispatch quantity is required` });
      }

      const cleanFruit = normText(fruitName);
      const cleanVariety = normText(variety);
      const refStr = item.salesOrderRef?.trim() || null;

      if (refStr) {
        const dupKey = `${refStr.toLowerCase()}::${cleanFruit.toLowerCase()}::${cleanVariety.toLowerCase()}`;
        if (seenRefs.has(dupKey)) {
          return res.status(409).json({
            error: `Duplicate salesOrderRef '${refStr}' in this batch for ${cleanFruit} (${cleanVariety}).`,
          });
        }
        seenRefs.add(dupKey);
      }

      const balKey = `${warehouseId || 'AUTO'}::${cleanFruit.toLowerCase()}::${cleanVariety.toLowerCase()}`;
      const existingAgg = requestedTotalsByKey.get(balKey) || {
        warehouseId: warehouseId || 'AUTO',
        fruit: cleanFruit,
        variety: cleanVariety,
        totalBoxes: 0,
      };
      existingAgg.totalBoxes = round2(existingAgg.totalBoxes + actBoxes);
      requestedTotalsByKey.set(balKey, existingAgg);

      let resolvedCustomer = item.customerName?.trim() || null;
      if (item.buyerId && !resolvedCustomer) {
        const buyer = await prisma.buyerProfile.findUnique({ where: { id: item.buyerId }, select: { businessName: true } });
        if (buyer) resolvedCustomer = buyer.businessName;
      }

      const rawRate = item.ratePerBox !== undefined && item.ratePerBox !== '' && item.ratePerBox !== null ? Number(item.ratePerBox) : null;
      const rawSale = item.saleAmount !== undefined && item.saleAmount !== '' && item.saleAmount !== null ? Number(item.saleAmount) : null;
      const ratePerBox = rawRate !== null && !isNaN(rawRate) && rawRate >= 0 ? round2(rawRate) : null;
      const saleAmount =
        rawSale !== null && !isNaN(rawSale) && rawSale >= 0
          ? round2(rawSale)
          : ratePerBox !== null
          ? round2(actBoxes * ratePerBox)
          : null;

      normalizedEntries.push({
        warehouseId: warehouseId || 'AUTO',
        cleanFruit,
        cleanVariety,
        reqBoxes: round2(reqBoxes),
        actBoxes: round2(actBoxes),
        weightKg: item.weightKg !== undefined && item.weightKg !== '' && item.weightKg !== null ? round2(Number(item.weightKg)) : null,
        buyerId: item.buyerId || null,
        customerName: resolvedCustomer,
        buyerPhone: item.buyerPhone?.trim() || null,
        ratePerBox,
        saleAmount,
        paymentMode: item.paymentMode?.trim() || null,
        salesOrderRef: refStr,
        vehicleNumber: item.vehicleNumber?.trim() || null,
        consignmentRef: item.consignmentRef?.trim() || null,
        dispatchDate: item.dispatchDate ? new Date(item.dispatchDate) : req.body?.dispatchDate ? new Date(req.body.dispatchDate) : new Date(),
        notes: item.notes?.trim() || null,
      });
    }

    // Validate or auto-resolve active warehouse & stock balance per entry key
    const warehouseNames = new Map<string, string>();
    const canonicalByKey = new Map<string, { warehouseId: string; fruitName: string; variety: string }>();
    for (const [balKey, agg] of requestedTotalsByKey.entries()) {
      let resolvedBal: any = null;
      let resolvedWh: any = null;

      if (agg.warehouseId && agg.warehouseId !== 'AUTO') {
        resolvedWh = await prisma.inventoryWarehouse.findUnique({ where: { id: agg.warehouseId } });
        if (!resolvedWh || !resolvedWh.isActive) return res.status(404).json({ error: 'Selected active warehouse not found' });
        resolvedBal = await findStockBalanceInsensitiveTx(prisma, agg.warehouseId, agg.fruit, agg.variety);
      }

      // Auto-resolve across active hubs when Warehouse is omitted in UI or has insufficient boxes
      if (!resolvedBal || Number(resolvedBal.availableBoxes || 0) < agg.totalBoxes) {
        const candidates = await prisma.inventoryStockBalance.findMany({
          where: {
            fruitName: { equals: agg.fruit, mode: 'insensitive' },
            ...(agg.variety.toLowerCase() !== 'standard' ? { variety: { equals: agg.variety, mode: 'insensitive' } } : {}),
            warehouse: { isActive: true },
          },
          include: { warehouse: true },
          orderBy: { availableBoxes: 'desc' },
        });
        const best = candidates.find((c) => Number(c.availableBoxes || 0) >= agg.totalBoxes) || candidates[0];
        if (best) {
          resolvedBal = best;
          resolvedWh = best.warehouse;
        }
      }

      const avail = Number(resolvedBal?.availableBoxes || 0);
      if (!resolvedBal || !resolvedWh || avail < agg.totalBoxes) {
        return res.status(400).json({
          error: resolvedWh
            ? `Insufficient stock for ${agg.fruit} (${agg.variety}) at ${resolvedWh.name}: Available ${avail} boxes, requested ${agg.totalBoxes} boxes.`
            : `Insufficient live Inward stock for ${agg.fruit}: Available ${avail} boxes, requested ${agg.totalBoxes} boxes.`,
        });
      }
      warehouseNames.set(resolvedWh.id, resolvedWh.name);
      canonicalByKey.set(balKey, {
        warehouseId: resolvedWh.id,
        fruitName: resolvedBal.fruitName,
        variety: resolvedBal.variety,
      });
    }

    for (const ent of normalizedEntries) {
      const balKey = `${ent.warehouseId || 'AUTO'}::${ent.cleanFruit.toLowerCase()}::${ent.cleanVariety.toLowerCase()}`;
      const canon = canonicalByKey.get(balKey);
      if (canon) {
        ent.warehouseId = canon.warehouseId;
        ent.cleanFruit = canon.fruitName;
        ent.cleanVariety = canon.variety;
      }
    }

    // Prevent duplicate outward deduction against DB for existing salesOrderRef
    for (const ent of normalizedEntries) {
      if (ent.salesOrderRef) {
        const dupOutward = await prisma.inventoryTransaction.findFirst({
          where: {
            salesOrderRef: ent.salesOrderRef,
            fruitName: { equals: ent.cleanFruit, mode: 'insensitive' },
            variety: { equals: ent.cleanVariety, mode: 'insensitive' },
            transactionType: 'OUTWARD',
            status: { not: 'REJECTED' },
          },
        });
        if (dupOutward) {
          return res.status(409).json({
            error: `Duplicate dispatch deduction prevented: Reference '${ent.salesOrderRef}' already has an outward entry (${dupOutward.transactionNumber}).`,
          });
        }
      }
    }

    const now = new Date();
    const createdList = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const ent of normalizedEntries) {
        // Match oldest open Inward load for this warehouse+fruit+variety as linkedInwardId
        const matchingInward = await tx.inventoryTransaction.findFirst({
          where: {
            transactionType: 'INWARD',
            status: { in: ['APPROVED', 'COMPLETED'] },
            warehouseId: ent.warehouseId,
            fruitName: { equals: ent.cleanFruit, mode: 'insensitive' },
            variety: { equals: ent.cleanVariety, mode: 'insensitive' },
          },
          orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
          select: { id: true },
        });

        const txnNum = await generateNextInventoryTxnNumber(tx);
        const created = await tx.inventoryTransaction.create({
          data: {
            transactionNumber: txnNum,
            transactionType: 'OUTWARD',
            status: 'APPROVED',
            warehouseId: ent.warehouseId,
            fruitName: ent.cleanFruit,
            variety: ent.cleanVariety,
            boxes: ent.actBoxes,
            acceptedBoxes: ent.reqBoxes,
            netWeightKg: ent.weightKg,
            buyerId: ent.buyerId,
            customerName: ent.customerName,
            buyerPhone: ent.buyerPhone,
            ratePerBox: ent.ratePerBox,
            saleAmount: ent.saleAmount,
            paymentMode: ent.paymentMode,
            salesOrderRef: ent.salesOrderRef,
            linkedInwardId: matchingInward?.id || null,
            vehicleNumber: ent.vehicleNumber,
            consignmentRef: ent.consignmentRef,
            notes: ent.notes,
            transactionDate: ent.dispatchDate,
            createdByUserId: actor.userId,
            createdByEmployeeId: actor.employeeId,
            createdByName: actor.name,
            createdByEmpCode: actor.employeeCode,
            approvedByUserId: actor.userId,
            approvedByName: actor.name,
            approvedAt: now,
            ledgerApplied: false,
          },
          include: { warehouse: true },
        });
        await applyTransactionToLedgerTx(tx, created, 'APPROVE');
        const updated = await tx.inventoryTransaction.findUniqueOrThrow({
          where: { id: created.id },
          include: { warehouse: true },
        });
        rows.push(updated);
      }
      return rows;
    });

    const totalBatchBoxes = round2(normalizedEntries.reduce((s, e) => s + e.actBoxes, 0));
    const firstWhName = warehouseNames.get(normalizedEntries[0].warehouseId) || 'Warehouse';

    await prisma.notification.create({
      data: {
        recipientRole: 'ADMIN',
        title: 'Sale Recorded & Stock Cut Live',
        message:
          createdList.length === 1
            ? `${actor.name} recorded Sale ${createdList[0].transactionNumber} to ${createdList[0].customerName || 'Buyer'} (${createdList[0].fruitName} · ${totalBatchBoxes} boxes cut) at ${firstWhName}.`
            : `${actor.name} recorded ${createdList.length} buyer sales (${totalBatchBoxes} total boxes cut) at ${firstWhName}.`,
        type: 'INFO',
      },
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_OUTWARD_CUT_LIVE',
      entityId: createdList[0].id,
      details: `Cut ${createdList.length} OUTWARD sale(s) from Inward stock [${createdList.map((c) => `${c.transactionNumber}: ${c.customerName || 'Walk-in'} (${c.boxes} ${c.fruitName})`).join(', ')}]`,
      ipAddress: req.ip,
    });

    const inwardLoads = await computeInwardLoadTracker(prisma);

    return res.status(201).json({
      message:
        createdList.length === 1
          ? `Sale ${createdList[0].transactionNumber} recorded — ${totalBatchBoxes} boxes cut from live Inward stock.`
          : `${createdList.length} Buyer Sales recorded (${totalBatchBoxes} total boxes cut from live Inward stock).`,
      transaction: formatTxn(createdList[0]),
      transactions: createdList.map(formatTxn),
      count: createdList.length,
      inwardLoads,
    });
  } catch (err: any) {
    console.error('submitStockOutward error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit stock outward' });
  }
}

export async function submitStockVerification(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const { warehouseId, fruitName, variety = 'Standard', physicalBoxes, reason, notes } = req.body;
    if (!warehouseId || !fruitName?.trim() || physicalBoxes === undefined || physicalBoxes === '') {
      return res.status(400).json({ error: 'Warehouse, fruit name, and physical stock quantity are required' });
    }

    const numPhysical = Number(physicalBoxes);
    if (isNaN(numPhysical) || numPhysical < 0) {
      return res.status(400).json({ error: 'Physical stock count cannot be negative' });
    }

    const wh = await prisma.inventoryWarehouse.findUnique({ where: { id: warehouseId } });
    if (!wh) return res.status(404).json({ error: 'Warehouse not found' });

    const cleanFruit = normText(fruitName);
    const cleanVariety = normText(variety);

    // Authoritative system stock lookup from ledger (employees never directly alter official stock!)
    const bal = await prisma.inventoryStockBalance.findUnique({
      where: {
        warehouseId_fruitName_variety: {
          warehouseId: wh.id,
          fruitName: cleanFruit,
          variety: cleanVariety,
        },
      },
    });
    const systemBoxes = Number(bal?.availableBoxes || 0);
    const discrepancy = round2(numPhysical - systemBoxes);
    const photos = extractEvidenceUrls(req);

    const created = await prisma.$transaction(async (tx) => {
      const txnNum = await generateNextInventoryTxnNumber(tx);
      return tx.inventoryTransaction.create({
        data: {
          transactionNumber: txnNum,
          transactionType: 'VERIFICATION',
          status: 'PENDING_APPROVAL',
          warehouseId: wh.id,
          fruitName: cleanFruit,
          variety: cleanVariety,
          boxes: round2(Math.abs(discrepancy)),
          systemBoxes: round2(systemBoxes),
          physicalBoxes: round2(numPhysical),
          discrepancyBoxes: discrepancy,
          reason: reason?.trim() || null,
          notes: notes?.trim() || null,
          evidenceUrls: photos.length > 0 ? JSON.stringify(photos) : null,
          transactionDate: new Date(),
          createdByUserId: actor.userId,
          createdByEmployeeId: actor.employeeId,
          createdByName: actor.name,
          createdByEmpCode: actor.employeeCode,
          ledgerApplied: false,
        },
        include: { warehouse: true },
      });
    });

    await prisma.notification.create({
      data: {
        recipientRole: 'ADMIN',
        title: 'Physical Stock Verification Submitted',
        message: `${actor.name} verified ${cleanFruit} (${cleanVariety}) at ${wh.name}: System ${systemBoxes}, Physical ${numPhysical} (Diff: ${discrepancy >= 0 ? '+' : ''}${discrepancy}). Approval required before adjustment.`,
        type: discrepancy !== 0 ? 'WARNING' : 'INFO',
      },
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_VERIFICATION_SUBMITTED',
      entityId: created.id,
      details: `Physical verification ${created.transactionNumber} (${cleanFruit}): system=${systemBoxes}, physical=${numPhysical}, diff=${discrepancy}`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Physical verification ${created.transactionNumber} submitted (Discrepancy: ${discrepancy >= 0 ? '+' : ''}${discrepancy} boxes). Admin approval required before stock adjustment.`,
      transaction: formatTxn(created),
    });
  } catch (err: any) {
    console.error('submitStockVerification error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit stock verification' });
  }
}

export async function submitQualityControl(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const {
      warehouseId,
      fruitName,
      variety = 'Standard',
      purchaseOrderId,
      purchaseOrderNumber,
      linkedInwardId,
      qcDate,
      totalInspectedBoxes,
      goodBoxes,
      damagedBoxes = 0,
      rejectedBoxes = 0,
      rottenBoxes = 0,
      weightKg,
      qcStatus = 'ACCEPTED',
      notes,
    } = req.body;

    if (!warehouseId || !fruitName?.trim()) {
      return res.status(400).json({ error: 'Warehouse and fruit name are required' });
    }

    const total = Number(totalInspectedBoxes || 0);
    const good = Number(goodBoxes || 0);
    const dmg = Number(damagedBoxes || 0);
    const rej = Number(rejectedBoxes || 0);
    const rot = Number(rottenBoxes || 0);
    if (total <= 0 || good < 0 || dmg < 0 || rej < 0 || rot < 0 || good + dmg + rej + rot > total) {
      return res.status(400).json({
        error: 'Valid inspection breakdown required: Good + Damaged + Rejected + Rotten cannot exceed Total Inspected Boxes',
      });
    }

    const upperQc = String(qcStatus || 'PENDING').toUpperCase();
    if (!['PENDING', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED'].includes(upperQc)) {
      return res.status(400).json({ error: 'Invalid QC status. Use PENDING, ACCEPTED, PARTIALLY_ACCEPTED, or REJECTED.' });
    }

    const wh = await prisma.inventoryWarehouse.findUnique({ where: { id: warehouseId } });
    if (!wh) return res.status(404).json({ error: 'Warehouse not found' });

    const photos = extractEvidenceUrls(req);
    const created = await prisma.$transaction(async (tx) => {
      const txnNum = await generateNextInventoryTxnNumber(tx);
      return tx.inventoryTransaction.create({
        data: {
          transactionNumber: txnNum,
          transactionType: 'QC',
          status: 'PENDING_APPROVAL',
          warehouseId: wh.id,
          fruitName: normText(fruitName),
          variety: normText(variety),
          boxes: round2(total),
          acceptedBoxes: round2(good),
          damagedBoxes: round2(dmg),
          rejectedBoxes: round2(rej),
          rottenBoxes: round2(rot),
          netWeightKg: weightKg !== undefined && weightKg !== '' ? round2(Number(weightKg)) : null,
          purchaseOrderId: purchaseOrderId || null,
          purchaseOrderNumber: purchaseOrderNumber?.trim() || null,
          linkedInwardId: linkedInwardId || null,
          qcStatus: upperQc,
          notes: notes?.trim() || null,
          evidenceUrls: photos.length > 0 ? JSON.stringify(photos) : null,
          transactionDate: qcDate ? new Date(qcDate) : new Date(),
          createdByUserId: actor.userId,
          createdByEmployeeId: actor.employeeId,
          createdByName: actor.name,
          createdByEmpCode: actor.employeeCode,
          ledgerApplied: false,
        },
        include: { warehouse: true },
      });
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_QC_SUBMITTED',
      entityId: created.id,
      details: `Submitted QC ${created.transactionNumber} (${created.fruitName}): ${good} good, ${dmg} damaged, ${rej} rejected, ${rot} rotten (${upperQc})`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Quality Control report ${created.transactionNumber} (${upperQc}) submitted for Admin review.`,
      transaction: formatTxn(created),
    });
  } catch (err: any) {
    console.error('submitQualityControl error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit quality control report' });
  }
}

export async function submitStockTransfer(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const {
      sourceWarehouseId,
      destinationWarehouseId,
      fruitName,
      variety = 'Standard',
      boxes,
      weightKg,
      reason,
      notes,
    } = req.body;

    if (!sourceWarehouseId || !destinationWarehouseId || !fruitName?.trim()) {
      return res.status(400).json({ error: 'Source warehouse, destination warehouse, and fruit are required' });
    }
    if (sourceWarehouseId === destinationWarehouseId) {
      return res.status(400).json({ error: 'Source and destination locations must be different' });
    }
    const numBoxes = Number(boxes || 0);
    if (numBoxes <= 0) return res.status(400).json({ error: 'Transfer quantity must be greater than 0' });

    const [srcWh, destWh] = await Promise.all([
      prisma.inventoryWarehouse.findUnique({ where: { id: sourceWarehouseId } }),
      prisma.inventoryWarehouse.findUnique({ where: { id: destinationWarehouseId } }),
    ]);
    if (!srcWh || !destWh) return res.status(404).json({ error: 'Source or destination warehouse not found' });

    const cleanFruit = normText(fruitName);
    const cleanVariety = normText(variety);
    const bal = await prisma.inventoryStockBalance.findUnique({
      where: {
        warehouseId_fruitName_variety: {
          warehouseId: srcWh.id,
          fruitName: cleanFruit,
          variety: cleanVariety,
        },
      },
    });
    const avail = Number(bal?.availableBoxes || 0);
    if (avail < numBoxes) {
      return res.status(400).json({
        error: `Insufficient available stock at ${srcWh.name}: ${avail} boxes available, ${numBoxes} boxes requested.`,
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      const txnNum = await generateNextInventoryTxnNumber(tx);
      return tx.inventoryTransaction.create({
        data: {
          transactionNumber: txnNum,
          transactionType: 'TRANSFER',
          status: 'PENDING_APPROVAL',
          warehouseId: srcWh.id,
          destinationWarehouseId: destWh.id,
          fruitName: cleanFruit,
          variety: cleanVariety,
          boxes: round2(numBoxes),
          netWeightKg: weightKg !== undefined && weightKg !== '' ? round2(Number(weightKg)) : null,
          reason: reason?.trim() || null,
          notes: notes?.trim() || null,
          transactionDate: new Date(),
          createdByUserId: actor.userId,
          createdByEmployeeId: actor.employeeId,
          createdByName: actor.name,
          createdByEmpCode: actor.employeeCode,
          ledgerApplied: false,
        },
        include: { warehouse: true, destinationWarehouse: true },
      });
    });

    await prisma.notification.create({
      data: {
        recipientRole: 'ADMIN',
        title: 'Stock Transfer Request Pending Approval',
        message: `${actor.name} requested transfer ${created.transactionNumber} (${cleanFruit} · ${numBoxes} boxes) from ${srcWh.name} to ${destWh.name}.`,
        type: 'INFO',
      },
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_TRANSFER_REQUESTED',
      entityId: created.id,
      details: `Transfer ${created.transactionNumber} requested: ${numBoxes} boxes ${cleanFruit} (${srcWh.name} -> ${destWh.name})`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Transfer request ${created.transactionNumber} submitted for Admin authorization.`,
      transaction: formatTxn(created),
    });
  } catch (err: any) {
    console.error('submitStockTransfer error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit stock transfer request' });
  }
}

export async function confirmTransferDispatch(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const txn = await prisma.inventoryTransaction.findUnique({
      where: { id: req.params.id },
      include: { warehouse: true, destinationWarehouse: true },
    });
    if (!txn || txn.transactionType !== 'TRANSFER') {
      return res.status(404).json({ error: 'Stock transfer request not found' });
    }
    if (txn.status !== 'APPROVED') {
      return res.status(400).json({ error: `Cannot confirm dispatch in status '${txn.status}'. Admin approval required first.` });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await applyTransactionToLedgerTx(tx, txn, 'TRANSFER_DISPATCH');
      return tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: {
          status: 'DISPATCHED',
          transferDispatchedAt: new Date(),
          transferDispatchedByName: actor.name,
        },
        include: { warehouse: true, destinationWarehouse: true },
      });
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_TRANSFER_DISPATCHED',
      entityId: updated.id,
      details: `Confirmed dispatch for ${updated.transactionNumber} from ${updated.warehouse.name} -> ${updated.destinationWarehouse?.name}`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `Transfer ${updated.transactionNumber} dispatch confirmed. Awaiting destination receiving confirmation.`,
      transaction: formatTxn(updated),
    });
  } catch (err: any) {
    return res.status(err.status || 500).json({ error: err.message || 'Failed to confirm dispatch' });
  }
}

export async function confirmTransferReceive(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const txn = await prisma.inventoryTransaction.findUnique({
      where: { id: req.params.id },
      include: { warehouse: true, destinationWarehouse: true },
    });
    if (!txn || txn.transactionType !== 'TRANSFER') {
      return res.status(404).json({ error: 'Stock transfer request not found' });
    }
    if (txn.ledgerApplied || txn.status === 'COMPLETED') {
      return res.status(409).json({ error: `Transfer ${txn.transactionNumber} already received & completed.` });
    }
    if (txn.status !== 'DISPATCHED') {
      return res.status(400).json({ error: `Cannot confirm receipt while status is '${txn.status}'. Confirm dispatch first.` });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await applyTransactionToLedgerTx(tx, txn, 'TRANSFER_RECEIVE');
      return tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: {
          status: 'COMPLETED',
          transferReceivedAt: new Date(),
          transferReceivedByName: actor.name,
        },
        include: { warehouse: true, destinationWarehouse: true },
      });
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_TRANSFER_COMPLETED',
      entityId: updated.id,
      details: `Transfer ${updated.transactionNumber} received & credited at ${updated.destinationWarehouse?.name} (+${updated.boxes} boxes ${updated.fruitName})`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `Transfer ${updated.transactionNumber} received and inventory ledger updated cleanly!`,
      transaction: formatTxn(updated),
    });
  } catch (err: any) {
    return res.status(err.status || 500).json({ error: err.message || 'Failed to confirm transfer receipt' });
  }
}

export async function submitDamageReport(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const {
      warehouseId,
      fruitName,
      variety = 'Standard',
      boxes,
      weightKg,
      damageCategory = 'SPOILAGE',
      reason,
      purchaseOrderId,
      purchaseOrderNumber,
      notes,
    } = req.body;

    if (!warehouseId || !fruitName?.trim() || !reason?.trim()) {
      return res.status(400).json({ error: 'Warehouse, fruit name, and damage reason are required' });
    }
    const numBoxes = Number(boxes || 0);
    if (numBoxes <= 0) return res.status(400).json({ error: 'Damaged boxes quantity must be greater than 0' });

    const wh = await prisma.inventoryWarehouse.findUnique({ where: { id: warehouseId } });
    if (!wh) return res.status(404).json({ error: 'Warehouse not found' });

    const cleanFruit = normText(fruitName);
    const cleanVariety = normText(variety);
    const bal = await prisma.inventoryStockBalance.findUnique({
      where: {
        warehouseId_fruitName_variety: {
          warehouseId: wh.id,
          fruitName: cleanFruit,
          variety: cleanVariety,
        },
      },
    });
    if (Number(bal?.availableBoxes || 0) < numBoxes) {
      return res.status(400).json({
        error: `Reported damage (${numBoxes} boxes) exceeds available stock (${Number(bal?.availableBoxes || 0)} boxes) at ${wh.name}.`,
      });
    }

    const photos = extractEvidenceUrls(req);
    const created = await prisma.$transaction(async (tx) => {
      const txnNum = await generateNextInventoryTxnNumber(tx);
      return tx.inventoryTransaction.create({
        data: {
          transactionNumber: txnNum,
          transactionType: 'DAMAGE',
          status: 'PENDING_APPROVAL',
          warehouseId: wh.id,
          fruitName: cleanFruit,
          variety: cleanVariety,
          boxes: round2(numBoxes),
          damagedBoxes: round2(numBoxes),
          netWeightKg: weightKg !== undefined && weightKg !== '' ? round2(Number(weightKg)) : null,
          damageCategory: String(damageCategory || 'SPOILAGE').toUpperCase(),
          reason: reason.trim(),
          purchaseOrderId: purchaseOrderId || null,
          purchaseOrderNumber: purchaseOrderNumber?.trim() || null,
          notes: notes?.trim() || null,
          evidenceUrls: photos.length > 0 ? JSON.stringify(photos) : null,
          transactionDate: new Date(),
          createdByUserId: actor.userId,
          createdByEmployeeId: actor.employeeId,
          createdByName: actor.name,
          createdByEmpCode: actor.employeeCode,
          ledgerApplied: false,
        },
        include: { warehouse: true },
      });
    });

    await prisma.notification.create({
      data: {
        recipientRole: 'ADMIN',
        title: 'Damage & Wastage Report Submitted',
        message: `${actor.name} reported ${numBoxes} damaged boxes of ${cleanFruit} (${cleanVariety}) at ${wh.name} (${damageCategory}). Requires review before adjusting stock.`,
        type: 'WARNING',
      },
    });

    await recordInventoryAudit({
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'INVENTORY_DAMAGE_SUBMITTED',
      entityId: created.id,
      details: `Reported DAMAGE ${created.transactionNumber}: ${numBoxes} boxes ${cleanFruit} (${damageCategory}) at ${wh.name}`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Damage report ${created.transactionNumber} submitted for Admin review. Stock remains tracked until approved.`,
      transaction: formatTxn(created),
    });
  } catch (err: any) {
    console.error('submitDamageReport error:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit damage report' });
  }
}

export async function getMyStockHistory(req: AuthRequest, res: Response) {
  try {
    const actor = await resolveActor(req);
    if (!actor) return res.status(401).json({ error: 'Unauthorized' });

    const { type, status, search, fromDate, toDate, page = '1', limit = '25' } = req.query as Record<string, string>;
    const where: any = { createdByUserId: actor.userId };
    if (type && type !== 'ALL') where.transactionType = type;
    if (status && status !== 'ALL') where.status = status;
    if (fromDate || toDate) {
      where.transactionDate = {};
      if (fromDate) where.transactionDate.gte = new Date(`${fromDate}T00:00:00.000Z`);
      if (toDate) where.transactionDate.lte = new Date(`${toDate}T23:59:59.999Z`);
    }
    if (search?.trim()) {
      const q = search.trim();
      where.OR = [
        { transactionNumber: { contains: q, mode: 'insensitive' } },
        { fruitName: { contains: q, mode: 'insensitive' } },
        { purchaseOrderNumber: { contains: q, mode: 'insensitive' } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { vendorName: { contains: q, mode: 'insensitive' } },
      ];
    }

    const pg = Math.max(1, Number(page) || 1);
    const lim = Math.min(100, Math.max(5, Number(limit) || 25));

    const [total, rows] = await Promise.all([
      prisma.inventoryTransaction.count({ where }),
      prisma.inventoryTransaction.findMany({
        where,
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          destinationWarehouse: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (pg - 1) * lim,
        take: lim,
      }),
    ]);

    return res.json({
      history: rows.map(formatTxn),
      total,
      page: pg,
      limit: lim,
      totalPages: Math.max(1, Math.ceil(total / lim)),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load stock history' });
  }
}

// ======================================================
// 3. ADMIN SUPERVISION & MAKER-CHECKER APPROVALS
// ======================================================

export async function getAdminInventoryTransactions(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Only Admin or Accountant can access centralized inventory supervision' });
    }

    const { employeeId, warehouseId, fruitName, type, status, fromDate, toDate, search } = req.query as Record<string, string>;
    const where: any = {};
    if (employeeId && employeeId !== 'ALL') where.createdByEmployeeId = employeeId;
    if (warehouseId && warehouseId !== 'ALL') {
      where.OR = [{ warehouseId }, { destinationWarehouseId: warehouseId }];
    }
    if (fruitName && fruitName !== 'ALL') where.fruitName = { equals: fruitName, mode: 'insensitive' };
    if (type && type !== 'ALL') where.transactionType = type;
    if (status && status !== 'ALL') where.status = status;
    if (fromDate || toDate) {
      where.transactionDate = {};
      if (fromDate) where.transactionDate.gte = new Date(`${fromDate}T00:00:00.000Z`);
      if (toDate) where.transactionDate.lte = new Date(`${toDate}T23:59:59.999Z`);
    }

    const [rows, employees, warehouses, balances, inwardLoads] = await Promise.all([
      prisma.inventoryTransaction.findMany({
        where,
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          destinationWarehouse: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
      prisma.employee.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, employeeId: true, fullName: true, department: true, designation: true },
        orderBy: { fullName: 'asc' },
      }),
      prisma.inventoryWarehouse.findMany({
        where: { isActive: true },
        include: { stockBalances: true },
        orderBy: { code: 'asc' },
      }),
      prisma.inventoryStockBalance.findMany({
        include: { warehouse: { select: { id: true, code: true, name: true } } },
      }),
      computeInwardLoadTracker(prisma),
    ]);

    let formatted = rows.map(formatTxn);
    if (search?.trim()) {
      const q = search.trim().toLowerCase();
      formatted = formatted.filter(
        (t) =>
          t.transactionNumber.toLowerCase().includes(q) ||
          t.fruitName.toLowerCase().includes(q) ||
          t.createdByName.toLowerCase().includes(q) ||
          (t.createdByEmpCode || '').toLowerCase().includes(q) ||
          (t.purchaseOrderNumber || '').toLowerCase().includes(q) ||
          (t.customerName || '').toLowerCase().includes(q)
      );
    }

    // Employee-wise all operations summary (including sales value & buyers served)
    const empActivityMap = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        fullName: string;
        totalSubmissions: number;
        pendingCount: number;
        approvedCount: number;
        inwardBoxes: number;
        outwardBoxes: number;
        totalSalesAmount: number;
        qcCount: number;
        verificationCount: number;
        transferCount: number;
        damageCount: number;
        buyersList: string[];
      }
    >();

    for (const r of rows) {
      const k = r.createdByEmployeeId || r.createdByUserId;
      const cur = empActivityMap.get(k) || {
        employeeId: r.createdByEmployeeId || r.createdByUserId,
        employeeCode: r.createdByEmpCode || 'STAFF',
        fullName: r.createdByName,
        totalSubmissions: 0,
        pendingCount: 0,
        approvedCount: 0,
        inwardBoxes: 0,
        outwardBoxes: 0,
        totalSalesAmount: 0,
        qcCount: 0,
        verificationCount: 0,
        transferCount: 0,
        damageCount: 0,
        buyersList: [],
      };
      cur.totalSubmissions += 1;
      if (r.status === 'PENDING_APPROVAL') cur.pendingCount += 1;
      if (['APPROVED', 'DISPATCHED', 'COMPLETED'].includes(r.status)) cur.approvedCount += 1;
      if (r.transactionType === 'INWARD') cur.inwardBoxes = round2(cur.inwardBoxes + Number(r.acceptedBoxes ?? r.boxes ?? 0));
      if (r.transactionType === 'OUTWARD') {
        cur.outwardBoxes = round2(cur.outwardBoxes + Number(r.boxes || 0));
        cur.totalSalesAmount = round2(cur.totalSalesAmount + Number(r.saleAmount || 0));
        const buyerLabel = r.customerName?.trim();
        if (buyerLabel && !cur.buyersList.includes(buyerLabel)) {
          cur.buyersList.push(buyerLabel);
        }
      }
      if (r.transactionType === 'QC') cur.qcCount += 1;
      if (r.transactionType === 'VERIFICATION') cur.verificationCount += 1;
      if (r.transactionType === 'TRANSFER') cur.transferCount += 1;
      if (r.transactionType === 'DAMAGE') cur.damageCount += 1;
      empActivityMap.set(k, cur);
    }

    const totalInwardBoxes = round2(
      formatted.filter((t) => t.transactionType === 'INWARD' && t.status !== 'REJECTED').reduce((s, t) => s + Number(t.acceptedBoxes ?? t.boxes ?? 0), 0)
    );
    const totalOutwardBoxes = round2(
      formatted.filter((t) => t.transactionType === 'OUTWARD' && t.status !== 'REJECTED').reduce((s, t) => s + Number(t.boxes || 0), 0)
    );
    const totalSalesAmount = round2(
      formatted.filter((t) => t.transactionType === 'OUTWARD' && t.status !== 'REJECTED').reduce((s, t) => s + Number(t.saleAmount || 0), 0)
    );
    const pendingApprovals = formatted.filter((t) => t.status === 'PENDING_APPROVAL').length;
    const totalAvailableBoxes = round2(balances.reduce((s, b) => s + Number(b.availableBoxes || 0), 0));

    return res.json({
      transactions: formatted,
      employees,
      warehouses: warehouses.map((w) => ({
        id: w.id,
        code: w.code,
        name: w.name,
        totalAvailableBoxes: round2(w.stockBalances.reduce((s, b) => s + Number(b.availableBoxes || 0), 0)),
        totalReservedBoxes: round2(w.stockBalances.reduce((s, b) => s + Number(b.reservedBoxes || 0), 0)),
        totalDamagedBoxes: round2(w.stockBalances.reduce((s, b) => s + Number(b.damagedBoxes || 0), 0)),
      })),
      employeeActivitySummary: Array.from(empActivityMap.values()),
      operationsTotals: {
        totalOps: formatted.length,
        totalInwardBoxes,
        totalOutwardBoxes,
        totalSalesAmount,
        pendingApprovals,
        totalAvailableBoxes,
      },
      inwardLoads,
      fruitsList: Array.from(new Set(balances.map((b) => b.fruitName))).sort(),
    });
  } catch (err: any) {
    console.error('getAdminInventoryTransactions error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load inventory supervision data' });
  }
}

export async function approveInventoryTransactionAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can approve stock movements and adjustments' });
    }

    const txn = await prisma.inventoryTransaction.findUnique({
      where: { id: req.params.id },
      include: { warehouse: true, destinationWarehouse: true },
    });
    if (!txn) return res.status(404).json({ error: 'Inventory transaction not found' });
    if (txn.status !== 'PENDING_APPROVAL') {
      return res.status(400).json({ error: `Transaction ${txn.transactionNumber} is already in status '${txn.status}'` });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await applyTransactionToLedgerTx(tx, txn, 'APPROVE');
      return tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: {
          status: 'APPROVED',
          approvedByUserId: req.user!.id,
          approvedByName: req.user!.name || 'Admin',
          approvedAt: new Date(),
        },
        include: { warehouse: true, destinationWarehouse: true },
      });
    });

    if (txn.createdByUserId !== req.user.id) {
      await prisma.notification.create({
        data: {
          userId: txn.createdByUserId,
          title: `Inventory ${txn.transactionType} Approved`,
          message: `Admin approved ${txn.transactionNumber} (${txn.fruitName} · ${txn.boxes} boxes).`,
          type: 'INFO',
        },
      });
    }

    await recordInventoryAudit({
      userId: req.user.id,
      userName: req.user.name || 'Admin',
      userRole: req.user.role,
      action: `INVENTORY_${txn.transactionType}_APPROVED`,
      entityId: updated.id,
      details: `Approved ${updated.transactionNumber} (${updated.transactionType}: ${updated.fruitName} · ${updated.boxes} boxes, submitted by ${updated.createdByName})`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `${updated.transactionNumber} approved and inventory ledger updated cleanly.`,
      transaction: formatTxn(updated),
    });
  } catch (err: any) {
    console.error('approveInventoryTransactionAdmin error:', err);
    return res.status(err.status || 500).json({ error: err.message || 'Failed to approve transaction' });
  }
}

export async function rejectInventoryTransactionAdmin(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can reject stock submissions' });
    }
    const { reason } = req.body || {};
    if (!reason?.trim()) {
      return res.status(400).json({ error: 'Rejection reason is required' });
    }

    const txn = await prisma.inventoryTransaction.findUnique({ where: { id: req.params.id } });
    if (!txn) return res.status(404).json({ error: 'Inventory transaction not found' });
    if (txn.status !== 'PENDING_APPROVAL') {
      return res.status(400).json({ error: `Cannot reject transaction in status '${txn.status}'` });
    }

    const updated = await prisma.inventoryTransaction.update({
      where: { id: txn.id },
      data: {
        status: 'REJECTED',
        rejectionReason: reason.trim(),
        approvedByUserId: req.user.id,
        approvedByName: req.user.name || 'Admin',
        approvedAt: new Date(),
      },
      include: { warehouse: true, destinationWarehouse: true },
    });

    if (txn.createdByUserId !== req.user.id) {
      await prisma.notification.create({
        data: {
          userId: txn.createdByUserId,
          title: `Inventory ${txn.transactionType} Rejected`,
          message: `${txn.transactionNumber} was rejected by Admin. Reason: ${reason.trim()}`,
          type: 'WARNING',
        },
      });
    }

    await recordInventoryAudit({
      userId: req.user.id,
      userName: req.user.name || 'Admin',
      userRole: req.user.role,
      action: `INVENTORY_${txn.transactionType}_REJECTED`,
      entityId: updated.id,
      details: `Rejected ${updated.transactionNumber}: ${reason.trim()}`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `${updated.transactionNumber} rejected cleanly without modifying official stock.`,
      transaction: formatTxn(updated),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to reject transaction' });
  }
}
