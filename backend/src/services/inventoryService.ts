import { prisma } from '../config/db.js';
import { createAuditLog } from './auditService.js';
import { notifyLiveSync } from './liveSyncService.js';

const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export function normText(v?: string | null, fallback = 'Standard'): string {
  const s = String(v || '').trim();
  return s || fallback;
}

/**
 * Ensures active WorkplaceLocations and standard SAFAL Regional Hubs exist as InventoryWarehouses.
 */
export async function ensureDefaultWarehouses() {
  const workplaces = await prisma.workplaceLocation.findMany({ where: { isActive: true } });
  const defaults = [
    { name: 'SAFAL Central Hub & Cold Storage', location: 'Raipura, Hanamkonda', district: 'Hanamkonda', state: 'Telangana' },
    { name: 'Warangal Regional Hub', location: 'Warangal Wholesale Mandi', district: 'Warangal', state: 'Telangana' },
    { name: 'Hyderabad Cold Storage Hub', location: 'Batasingaram Fruit Market', district: 'Rangareddy', state: 'Telangana' },
  ];

  const existing = await prisma.inventoryWarehouse.findMany({ orderBy: { code: 'asc' } });
  let nextSeq = existing.length + 1;
  const makeCode = () => `WH-${String(nextSeq++).padStart(3, '0')}`;

  for (const wp of workplaces) {
    const found = existing.find((w) => w.workplaceLocationId === wp.id || w.name.toLowerCase() === wp.name.toLowerCase());
    if (!found) {
      await prisma.inventoryWarehouse.create({
        data: {
          code: makeCode(),
          name: wp.name,
          location: wp.address,
          workplaceLocationId: wp.id,
          isActive: true,
        },
      }).catch(() => {});
    }
  }

  for (const d of defaults) {
    const found = await prisma.inventoryWarehouse.findFirst({
      where: { name: { equals: d.name, mode: 'insensitive' } },
    });
    if (!found) {
      await prisma.inventoryWarehouse.create({
        data: {
          code: makeCode(),
          name: d.name,
          location: d.location,
          district: d.district,
          state: d.state,
          isActive: true,
        },
      }).catch(() => {});
    }
  }
}

export async function generateNextInventoryTxnNumber(tx: any): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `INV-TXN-${year}-`;
  const rows = await tx.inventoryTransaction.findMany({
    where: { transactionNumber: { startsWith: prefix } },
    select: { transactionNumber: true },
  });
  let maxSeq = 0;
  for (const r of rows) {
    const last = r.transactionNumber.split('-').pop();
    const num = Number(last);
    if (!isNaN(num) && num > maxSeq) maxSeq = num;
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

export async function upsertStockBalanceTx(
  tx: any,
  warehouseId: string,
  fruitName: string,
  variety: string
) {
  const cleanFruit = normText(fruitName);
  const cleanVariety = normText(variety, 'Standard');
  const existing = await tx.inventoryStockBalance.findUnique({
    where: {
      warehouseId_fruitName_variety: {
        warehouseId,
        fruitName: cleanFruit,
        variety: cleanVariety,
      },
    },
  });
  if (existing) return existing;
  return tx.inventoryStockBalance.create({
    data: {
      warehouseId,
      fruitName: cleanFruit,
      variety: cleanVariety,
      availableBoxes: 0,
      reservedBoxes: 0,
      dispatchedBoxes: 0,
      damagedBoxes: 0,
      totalWeightKg: 0,
      lastUpdatedAt: new Date(),
    },
  });
}

/**
 * Atomically applies an approved transaction to the authoritative centralized inventory balance ledger.
 * Strict idempotency guard (`ledgerApplied === true`) guarantees stock cannot be added or deducted twice.
 */
export async function applyTransactionToLedgerTx(
  tx: any,
  txn: any,
  mode: 'APPROVE' | 'TRANSFER_DISPATCH' | 'TRANSFER_RECEIVE'
) {
  const now = new Date();
  const boxes = Number(txn.boxes || 0);
  const netWeight = Number(txn.netWeightKg ?? txn.grossWeightKg ?? 0);

  if (mode === 'APPROVE') {
    if (txn.ledgerApplied && txn.transactionType !== 'TRANSFER') {
      const err: any = new Error(`Transaction ${txn.transactionNumber} already applied to inventory ledger.`);
      err.status = 409;
      throw err;
    }

    if (txn.transactionType === 'INWARD') {
      // Only good/accepted boxes count towards official available stock; damaged go to damagedBoxes; rejected excluded!
      const accepted = Number(txn.acceptedBoxes ?? boxes);
      const damaged = Number(txn.damagedBoxes || 0);
      const bal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
      await tx.inventoryStockBalance.update({
        where: { id: bal.id },
        data: {
          availableBoxes: round2(Number(bal.availableBoxes) + accepted),
          damagedBoxes: round2(Number(bal.damagedBoxes) + damaged),
          totalWeightKg: round2(Number(bal.totalWeightKg) + netWeight),
          lastUpdatedAt: now,
        },
      });
      await tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: { ledgerApplied: true },
      });
      return;
    }

    if (txn.transactionType === 'OUTWARD') {
      const bal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
      const currentAvail = Number(bal.availableBoxes);
      if (currentAvail < boxes) {
        const err: any = new Error(
          `Insufficient available stock for ${txn.fruitName} (${txn.variety}): Available ${currentAvail} boxes, requested ${boxes} boxes.`
        );
        err.status = 400;
        throw err;
      }
      await tx.inventoryStockBalance.update({
        where: { id: bal.id },
        data: {
          availableBoxes: round2(currentAvail - boxes),
          dispatchedBoxes: round2(Number(bal.dispatchedBoxes) + boxes),
          totalWeightKg: round2(Math.max(0, Number(bal.totalWeightKg) - netWeight)),
          lastUpdatedAt: now,
        },
      });
      await tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: { ledgerApplied: true },
      });
      return;
    }

    if (txn.transactionType === 'VERIFICATION') {
      const bal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
      const physical = Number(txn.physicalBoxes ?? 0);
      const nextAvailable = round2(physical);
      if (nextAvailable < 0) {
        const err: any = new Error('Physical stock verification cannot result in negative stock.');
        err.status = 400;
        throw err;
      }
      await tx.inventoryStockBalance.update({
        where: { id: bal.id },
        data: {
          availableBoxes: nextAvailable,
          lastUpdatedAt: now,
        },
      });
      await tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: { ledgerApplied: true },
      });
      return;
    }

    if (txn.transactionType === 'DAMAGE') {
      const dmg = Number(txn.damagedBoxes ?? boxes);
      const bal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
      const currentAvail = Number(bal.availableBoxes);
      if (currentAvail < dmg) {
        const err: any = new Error(
          `Damage quantity (${dmg}) exceeds current available stock (${currentAvail} boxes) at warehouse.`
        );
        err.status = 400;
        throw err;
      }
      await tx.inventoryStockBalance.update({
        where: { id: bal.id },
        data: {
          availableBoxes: round2(currentAvail - dmg),
          damagedBoxes: round2(Number(bal.damagedBoxes) + dmg),
          totalWeightKg: round2(Math.max(0, Number(bal.totalWeightKg) - netWeight)),
          lastUpdatedAt: now,
        },
      });
      await tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: { ledgerApplied: true },
      });
      return;
    }

    if (txn.transactionType === 'QC') {
      // QC classification moves damaged/rejected/rotten quantities out of available stock without ever double-adding good boxes
      const dmgTotal = round2(
        Number(txn.damagedBoxes || 0) + Number(txn.rejectedBoxes || 0) + Number(txn.rottenBoxes || 0)
      );
      if (txn.qcStatus === 'REJECTED' || dmgTotal > 0) {
        const bal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
        const deductFromAvail = Math.min(Number(bal.availableBoxes), dmgTotal);
        if (deductFromAvail > 0 || Number(txn.damagedBoxes || 0) > 0) {
          await tx.inventoryStockBalance.update({
            where: { id: bal.id },
            data: {
              availableBoxes: round2(Math.max(0, Number(bal.availableBoxes) - deductFromAvail)),
              damagedBoxes: round2(Number(bal.damagedBoxes) + Number(txn.damagedBoxes || 0) + Number(txn.rottenBoxes || 0)),
              lastUpdatedAt: now,
            },
          });
        }
      }
      // If linked to an Inward record, sync qcStatus on it
      if (txn.linkedInwardId) {
        await tx.inventoryTransaction.updateMany({
          where: { id: txn.linkedInwardId, transactionType: 'INWARD' },
          data: { qcStatus: txn.qcStatus || 'ACCEPTED' },
        });
      }
      await tx.inventoryTransaction.update({
        where: { id: txn.id },
        data: { ledgerApplied: true },
      });
      return;
    }

    if (txn.transactionType === 'TRANSFER') {
      // Approval stage: reserve boxes at source so they cannot be double-spent before dispatch confirmation
      if (!txn.destinationWarehouseId || txn.destinationWarehouseId === txn.warehouseId) {
        const err: any = new Error('Transfer must specify a valid distinct destination warehouse.');
        err.status = 400;
        throw err;
      }
      const srcBal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
      const currentAvail = Number(srcBal.availableBoxes);
      if (currentAvail < boxes) {
        const err: any = new Error(
          `Insufficient stock at source warehouse (${currentAvail} available, ${boxes} requested for transfer).`
        );
        err.status = 400;
        throw err;
      }
      await tx.inventoryStockBalance.update({
        where: { id: srcBal.id },
        data: {
          availableBoxes: round2(currentAvail - boxes),
          reservedBoxes: round2(Number(srcBal.reservedBoxes) + boxes),
          lastUpdatedAt: now,
        },
      });
      return;
    }
  }

  if (mode === 'TRANSFER_DISPATCH') {
    if (txn.status !== 'APPROVED') {
      const err: any = new Error('Transfer must be approved by Admin before confirming dispatch.');
      err.status = 400;
      throw err;
    }
    const srcBal = await upsertStockBalanceTx(tx, txn.warehouseId, txn.fruitName, txn.variety);
    await tx.inventoryStockBalance.update({
      where: { id: srcBal.id },
      data: {
        reservedBoxes: round2(Math.max(0, Number(srcBal.reservedBoxes) - boxes)),
        totalWeightKg: round2(Math.max(0, Number(srcBal.totalWeightKg) - netWeight)),
        lastUpdatedAt: now,
      },
    });
    return;
  }

  if (mode === 'TRANSFER_RECEIVE') {
    if (txn.ledgerApplied) {
      const err: any = new Error(`Transfer ${txn.transactionNumber} was already received and credited to destination.`);
      err.status = 409;
      throw err;
    }
    if (txn.status !== 'DISPATCHED') {
      const err: any = new Error('Transfer must be dispatched before confirming receipt at destination.');
      err.status = 400;
      throw err;
    }
    const destBal = await upsertStockBalanceTx(tx, txn.destinationWarehouseId, txn.fruitName, txn.variety);
    await tx.inventoryStockBalance.update({
      where: { id: destBal.id },
      data: {
        availableBoxes: round2(Number(destBal.availableBoxes) + boxes),
        totalWeightKg: round2(Number(destBal.totalWeightKg) + netWeight),
        lastUpdatedAt: now,
      },
    });
    await tx.inventoryTransaction.update({
      where: { id: txn.id },
      data: { ledgerApplied: true },
    });
  }
}

export async function recordInventoryAudit(params: {
  userId: string;
  userName: string;
  userRole: string;
  action: string;
  entityId: string;
  details: string;
  ipAddress?: string;
}) {
  await createAuditLog({
    userId: params.userId,
    userName: params.userName,
    userRole: params.userRole,
    action: params.action,
    entityType: 'INVENTORY',
    entityId: params.entityId,
    details: params.details,
    ipAddress: params.ipAddress,
  });
  notifyLiveSync({ type: 'INVENTORY_UPDATED', entityId: params.entityId, metadata: { action: params.action } });
}
