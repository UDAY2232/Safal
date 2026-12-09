import { prisma } from '../config/db.js';

/**
 * Ensures the Master Admin account has the correct official email:
 * safalexportandimportpvtltd@gmail.com (fixing the 'safelexport' typo from legacy seeds).
 * Never overwrites an existing Admin password hash on startup.
 */
export async function ensureAdminUser(): Promise<void> {
  try {
    const adminUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: 'safelexportandimportpvtltd@gmail.com' },
          { email: 'safalexportandimportpvtltd@gmail.com' },
          { role: 'ADMIN' },
        ],
      },
    });

    if (adminUser && adminUser.email === 'safelexportandimportpvtltd@gmail.com') {
      await prisma.user.update({
        where: { id: adminUser.id },
        data: { email: 'safalexportandimportpvtltd@gmail.com' },
      });
      console.log(`[Admin Seed] Synchronized Master Admin email to safalexportandimportpvtltd@gmail.com`);
    }
  } catch (err) {
    console.error('[Admin Seed] Error synchronizing admin account:', err);
  }
}

/**
 * Auto-heals all pending dues across the entire system.
 * Fixes any corrupted values where 6% mandi deduction was wrongly subtracted from POs or CDs.
 * Rule: Pending Due is ALWAYS strictly Math.max(0, grandTotal - advanceAmount).
 */
export async function healAllPendingDues(): Promise<void> {
  try {
    const orders = await prisma.purchaseOrder.findMany({
      where: {
        rejectionReason: null,
      },
      select: {
        id: true,
        poNumber: true,
        grandTotal: true,
        advanceAmount: true,
        pendingAmount: true,
        status: true,
        closureType: true,
        closureLossAmount: true,
      },
    });

    let healedCount = 0;
    for (const ord of orders) {
      const grand = Number(ord.grandTotal || 0);
      const adv = Number(ord.advanceAmount || 0);
      const correctPending = Math.max(0, grand - adv);

      // If status is CLOSED (either fully paid or closed with write-off loss), pending due is 0
      const isWriteOffClosed = ord.status === 'CLOSED' && (Number((ord as any).closureLossAmount || 0) > 0 || Boolean((ord as any).closureType));
      const targetPending = (ord.status === 'CLOSED' && (correctPending === 0 || isWriteOffClosed)) ? 0 : correctPending;
      const targetStatus = targetPending > 0 && ord.status === 'CLOSED' && !isWriteOffClosed ? 'OPEN' : ord.status;

      if (
        Math.abs(Number(ord.pendingAmount || 0) - targetPending) > 0.01 ||
        ord.status !== targetStatus
      ) {
        await prisma.purchaseOrder.update({
          where: { id: ord.id },
          data: {
            pendingAmount: targetPending,
            status: targetStatus,
          },
        });
        healedCount++;
        console.log(`[Due Heal] Fixed ${ord.poNumber}: Total=₹${grand}, Paid=₹${adv}, OldDue=₹${ord.pendingAmount} -> NewDue=₹${targetPending}`);
      }
    }

    if (healedCount > 0) {
      console.log(`[Due Heal] Successfully healed ${healedCount} purchase order / customer due balances!`);
    }
  } catch (err) {
    console.error('[Due Heal] Error during due balance healing:', err);
  }
}
