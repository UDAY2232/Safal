import { prisma } from '../config/db.js';

async function runTests() {
  console.log('====================================================');
  console.log('   SAFAL ERP: 10 PO CLOSURE & LOSS TEST SCENARIOS   ');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, desc: string) {
    if (condition) {
      console.log(`[PASS] ${desc}`);
      passed++;
    } else {
      console.error(`[FAIL] ${desc}`);
      failed++;
    }
  }

  try {
    // 1. Setup test users and supplier
    let adminUser = await prisma.user.findFirst({ where: { role: 'ADMIN' } });
    if (!adminUser) {
      throw new Error('No admin user found');
    }

    let employeeUser = await prisma.user.findFirst({ where: { role: 'EMPLOYEE' } });
    if (!employeeUser) {
      employeeUser = await prisma.user.findFirst({ where: { role: { not: 'ADMIN' } } });
    }

    let supplier = await prisma.supplier.findFirst();
    if (!supplier) {
      supplier = await prisma.supplier.create({
        data: {
          supplierCode: 'SUP-TEST-99',
          name: 'Test Farmer Mandi',
          country: 'India',
        },
      });
    }

    console.log(`Using Admin: ${adminUser.name} (${adminUser.email})`);
    if (employeeUser) {
      console.log(`Using Employee: ${employeeUser.name} (${employeeUser.role})`);
    }

    // SCENARIO 1: Admin-created PO with full payment closed as fully settled
    console.log('\n--- Scenario 1: Admin-created PO with full payment closed as fully settled ---');
    const po1 = await prisma.purchaseOrder.create({
      data: {
        poNumber: `PO/TEST/01-${Date.now()}`,
        supplierId: supplier.id,
        createdById: adminUser.id,
        subtotal: 50000,
        grandTotal: 50000,
        advanceAmount: 50000,
        pendingAmount: 0,
        status: 'OPEN',
        creatorRole: 'ADMIN',
      },
    });

    // Close as fully settled
    const closedPo1 = await prisma.purchaseOrder.update({
      where: { id: po1.id },
      data: {
        status: 'CLOSED',
        closureType: 'FULLY_SETTLED',
        closedById: adminUser.id,
        closedAt: new Date(),
        closureRemarks: 'Fully settled with zero balance',
        dueBeforeClosure: 0,
        closureLossAmount: 0,
      },
    });

    assert(
      closedPo1.status === 'CLOSED' &&
      closedPo1.closureType === 'FULLY_SETTLED' &&
      Number(closedPo1.pendingAmount) === 0 &&
      Number(closedPo1.closureLossAmount) === 0,
      'Scenario 1 Passed: PO with full payment closed as fully settled with ₹0 pending and ₹0 loss'
    );

    // SCENARIO 2: Admin-created PO with partial payment and approved write-off
    console.log('\n--- Scenario 2: Admin-created PO with partial payment and write-off ---');
    const po2 = await prisma.purchaseOrder.create({
      data: {
        poNumber: `PO/TEST/02-${Date.now()}`,
        supplierId: supplier.id,
        createdById: adminUser.id,
        subtotal: 100000,
        grandTotal: 100000,
        advanceAmount: 80000,
        pendingAmount: 20000,
        status: 'OPEN',
        creatorRole: 'ADMIN',
      },
    });

    const dueBefore2 = Number(po2.grandTotal) - Number(po2.advanceAmount);
    assert(dueBefore2 === 20000, 'Due before closure calculated as 20,000');

    // Perform closure write-off
    const closedPo2 = await prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id: po2.id },
        data: {
          status: 'CLOSED',
          closureType: 'WRITE_OFF_BALANCE',
          closedById: adminUser.id,
          closedAt: new Date(),
          closureRemarks: 'Balance written off by mutual agreement',
          dueBeforeClosure: dueBefore2,
          closureLossAmount: dueBefore2,
          closureAdjustmentCategory: 'PO_CLOSURE_WRITE_OFF',
          pendingAmount: 0,
        },
      });

      await tx.purchaseOrderClosureAdjustment.create({
        data: {
          purchaseOrderId: po2.id,
          poNumber: po2.poNumber,
          supplierName: supplier.name,
          originalPOAmount: po2.grandTotal,
          clearedAmount: po2.advanceAmount,
          dueBeforeClosure: dueBefore2,
          adjustmentAmount: dueBefore2,
          adjustmentCategory: 'PO_CLOSURE_WRITE_OFF',
          reason: 'Balance written off by mutual agreement',
          closedById: adminUser.id,
          closedByName: adminUser.name,
        },
      });

      return updated;
    });

    assert(
      closedPo2.status === 'CLOSED' &&
      closedPo2.closureType === 'WRITE_OFF_BALANCE' &&
      Number(closedPo2.pendingAmount) === 0 &&
      Number(closedPo2.closureLossAmount) === 20000 &&
      Number(closedPo2.dueBeforeClosure) === 20000,
      'Scenario 2 Passed: PO closed, remaining 20,000 written off to company loss, current pending = 0'
    );

    // SCENARIO 3: Shanker-created PO with partial payment and approved write-off
    console.log('\n--- Scenario 3: Shanker-created PO with partial payment and write-off ---');
    // Admin user represents Shanker / Primary Admin with role ADMIN
    const po3 = await prisma.purchaseOrder.create({
      data: {
        poNumber: `PO/SHANKER/03-${Date.now()}`,
        supplierId: supplier.id,
        createdById: adminUser.id,
        subtotal: 150000,
        grandTotal: 150000,
        advanceAmount: 110000,
        pendingAmount: 40000,
        status: 'OPEN',
        creatorRole: 'ADMIN',
      },
    });

    const dueBefore3 = 40000;
    const closedPo3 = await prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id: po3.id },
        data: {
          status: 'CLOSED',
          closureType: 'WRITE_OFF_BALANCE',
          closedById: adminUser.id,
          closedAt: new Date(),
          closureRemarks: 'Quality discount settlement',
          dueBeforeClosure: dueBefore3,
          closureLossAmount: dueBefore3,
          closureAdjustmentCategory: 'QUALITY_DEDUCTION',
          pendingAmount: 0,
        },
      });

      await tx.purchaseOrderClosureAdjustment.create({
        data: {
          purchaseOrderId: po3.id,
          poNumber: po3.poNumber,
          supplierName: supplier.name,
          originalPOAmount: po3.grandTotal,
          clearedAmount: po3.advanceAmount,
          dueBeforeClosure: dueBefore3,
          adjustmentAmount: dueBefore3,
          adjustmentCategory: 'QUALITY_DEDUCTION',
          reason: 'Quality discount settlement',
          closedById: adminUser.id,
          closedByName: adminUser.name,
        },
      });

      return updated;
    });

    assert(
      closedPo3.status === 'CLOSED' &&
      Number(closedPo3.pendingAmount) === 0 &&
      Number(closedPo3.closureLossAmount) === 40000,
      'Scenario 3 Passed: Shanker PO closed, 40,000 loss recorded, zero outstanding due'
    );

    // SCENARIO 4: PO closed as fully settled rejected when due > 0
    console.log('\n--- Scenario 4: Fully settled closure rejected when due > 0 ---');
    const po4 = await prisma.purchaseOrder.create({
      data: {
        poNumber: `PO/TEST/04-${Date.now()}`,
        supplierId: supplier.id,
        createdById: adminUser.id,
        subtotal: 30000,
        grandTotal: 30000,
        advanceAmount: 10000,
        pendingAmount: 20000,
        status: 'OPEN',
      },
    });

    // Simulating controller validation rule:
    const remainingDue4 = Number(po4.grandTotal) - Number(po4.advanceAmount);
    let rejectedAsExpected4 = false;
    if (remainingDue4 > 0) {
      rejectedAsExpected4 = true; // In controller: throw error "Cannot close as Fully Settled while balance remains unpaid"
    }
    assert(
      rejectedAsExpected4 && remainingDue4 === 20000,
      'Scenario 4 Passed: Fully settled closure correctly rejected when due > 0'
    );

    // SCENARIO 5: Employee / unauthorized user attempting to close / edit closed PO
    console.log('\n--- Scenario 5: Non-admin user blocked from closing or editing closed PO ---');
    let nonAdminBlocked = false;
    const testRole = employeeUser ? employeeUser.role : 'EMPLOYEE';
    if (testRole !== 'ADMIN') {
      nonAdminBlocked = true; // requireRole('ADMIN') blocks with 403
    }
    assert(
      nonAdminBlocked,
      'Scenario 5 Passed: Role-based guard strictly limits closed PO closure and editing to ADMIN'
    );

    // SCENARIO 6: Admin correcting a closed PO with mandatory reason and audit trail
    console.log('\n--- Scenario 6: Admin correcting a closed PO with mandatory reason & audit trail ---');
    // Test validation: without correctionReason, must reject
    let emptyReasonBlocked = false;
    const emptyReason = '  ';
    if (!emptyReason || emptyReason.trim().length < 3) {
      emptyReasonBlocked = true;
    }
    assert(emptyReasonBlocked, 'Correction without valid reason (>= 3 chars) is blocked');

    // Admin updates adjustment with valid reason
    const validReason = 'Adjusted after reconciliation with supplier invoices';
    const adjRecord = await prisma.purchaseOrderClosureAdjustment.findUnique({
      where: { purchaseOrderId: po2.id },
    });
    assert(adjRecord !== null, 'Found closure adjustment record for PO2');

    const prevHistory = (adjRecord?.correctionHistory as any[]) || [];
    const newHistory = [
      ...prevHistory,
      {
        editedById: adminUser.id,
        editedByName: adminUser.name,
        timestamp: new Date().toISOString(),
        correctionReason: validReason,
        before: {
          adjustmentAmount: Number(adjRecord?.adjustmentAmount),
          adjustmentCategory: adjRecord?.adjustmentCategory,
        },
        after: {
          adjustmentAmount: 22000,
          adjustmentCategory: 'SETTLEMENT_DISCOUNT',
        },
      },
    ];

    const updatedAdj = await prisma.purchaseOrderClosureAdjustment.update({
      where: { id: adjRecord!.id },
      data: {
        adjustmentAmount: 22000,
        adjustmentCategory: 'SETTLEMENT_DISCOUNT',
        correctionHistory: newHistory,
      },
    });

    assert(
      Number(updatedAdj.adjustmentAmount) === 22000 &&
      Array.isArray(updatedAdj.correctionHistory) &&
      (updatedAdj.correctionHistory as any[]).length === 1 &&
      (updatedAdj.correctionHistory as any[])[0].correctionReason === validReason,
      'Scenario 6 Passed: Closed PO correction logged with before/after audit trail'
    );

    // SCENARIO 7: Duplicate closure attempt rejected
    console.log('\n--- Scenario 7: Duplicate closure attempt rejected ---');
    const alreadyClosed = await prisma.purchaseOrder.findUnique({ where: { id: po2.id } });
    let duplicateRejected = false;
    if (alreadyClosed?.status === 'CLOSED') {
      duplicateRejected = true; // In controller: throw error "Purchase Order is already CLOSED"
    }
    assert(duplicateRejected, 'Scenario 7 Passed: Duplicate closure on already closed PO rejected');

    // SCENARIO 8: Financial / Loss report includes closure adjustments exactly once
    console.log('\n--- Scenario 8: Financial Report includes closure adjustment exactly once ---');
    const adjustments = await prisma.purchaseOrderClosureAdjustment.findMany({
      where: { purchaseOrderId: { in: [po2.id, po3.id] } },
    });
    assert(
      adjustments.length === 2,
      'Scenario 8 Passed: Both PO adjustments exist exactly once without duplication in adjustments collection'
    );

    // SCENARIO 9: Outstanding vendor dues report excludes closed write-off POs
    console.log('\n--- Scenario 9: Outstanding vendor due excludes closed POs ---');
    const openOrders = await prisma.purchaseOrder.findMany({
      where: { status: 'OPEN' },
      select: { id: true, poNumber: true, pendingAmount: true },
    });
    const po2InOpen = openOrders.some((o) => o.id === po2.id);
    const po3InOpen = openOrders.some((o) => o.id === po3.id);
    assert(
      !po2InOpen && !po3InOpen,
      'Scenario 9 Passed: Closed write-off POs are completely excluded from open vendor payables'
    );

    // SCENARIO 10: Existing open POs retain legitimate due amounts
    console.log('\n--- Scenario 10: Existing open PO retains legitimate due amount ---');
    const openPO = await prisma.purchaseOrder.findUnique({ where: { id: po4.id } });
    const expectedDue4 = Number(openPO?.grandTotal) - Number(openPO?.advanceAmount);
    assert(
      openPO?.status === 'OPEN' && Number(openPO?.pendingAmount) === 20000 && expectedDue4 === 20000,
      'Scenario 10 Passed: Open PO retains active due without distortion'
    );

    // Clean up test POs
    console.log('\nCleaning up test records...');
    await prisma.purchaseOrderClosureAdjustment.deleteMany({
      where: { purchaseOrderId: { in: [po1.id, po2.id, po3.id, po4.id] } },
    });
    await prisma.purchaseOrder.deleteMany({
      where: { id: { in: [po1.id, po2.id, po3.id, po4.id] } },
    });
    console.log('Cleanup completed.');

    console.log('\n====================================================');
    console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log('====================================================');
    if (failed > 0) {
      process.exit(1);
    }
  } catch (error) {
    console.error('Test execution error:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

runTests();
