import { prisma } from '../config/db.js';
import { createAuditLog } from './auditService.js';
import { notifyLiveSync } from './liveSyncService.js';

export type MappingRowStatus = 'READY' | 'ALREADY_ASSIGNED' | 'CONFLICT' | 'NEEDS_REVIEW';

export function normalizeGeoText(val?: string | null): string {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getFieldAreaMatchTokens(area: { name: string; district?: string | null; address?: string | null }) {
  const nameNorm = normalizeGeoText(area.name);
  const districtNorm = normalizeGeoText(area.district);
  // Individual meaningful words (>= 3 chars) from area name (e.g. "parkal", "batasingaram")
  const nameWords = nameNorm
    .split(' ')
    .filter((w) => w.length >= 3 && !['market', 'mandi', 'fruit', 'area', 'zone', 'mandal', 'town', 'city', 'hub', 'hubs', 'road', 'center'].includes(w));
  return { nameNorm, districtNorm, nameWords };
}

export interface ResponsibleEmployeeResolution {
  status: 'ASSIGNED' | 'RESOLVED_PRIMARY' | 'UNASSIGNED_AREA' | 'CONFLICT';
  hasConflict: boolean;
  responsibleEmployee: {
    id: string;
    employeeId: string;
    fullName: string;
    userId: string | null;
    isSalesEmployee: boolean;
    designation?: string | null;
    department?: string | null;
  } | null;
  activeEmployees: Array<{
    id: string;
    employeeId: string;
    fullName: string;
    userId: string | null;
    isPrimary: boolean;
    designation?: string | null;
    department?: string | null;
  }>;
}

export function resolveResponsibleEmployeeForArea(areaRecord: any): ResponsibleEmployeeResolution {
  const rawAssignments: any[] = Array.isArray(areaRecord?.assignments) ? areaRecord.assignments : [];
  const activeAssignments = rawAssignments.filter(
    (a) => a.isActive && a.employee && a.employee.status === 'ACTIVE'
  );

  const activeEmployees = activeAssignments.map((a) => ({
    id: a.employee.id,
    employeeId: a.employee.employeeId,
    fullName: a.employee.fullName,
    userId: a.employee.userId || null,
    isPrimary: Boolean(a.isPrimary),
    designation: a.employee.designation || null,
    department: a.employee.department || null,
  }));

  if (activeAssignments.length === 0) {
    return {
      status: 'UNASSIGNED_AREA',
      hasConflict: false,
      responsibleEmployee: null,
      activeEmployees,
    };
  }

  if (activeAssignments.length === 1) {
    return {
      status: 'ASSIGNED',
      hasConflict: false,
      responsibleEmployee: activeAssignments[0].employee,
      activeEmployees,
    };
  }

  const primaries = activeAssignments.filter((a) => Boolean(a.isPrimary));
  if (primaries.length === 1) {
    return {
      status: 'RESOLVED_PRIMARY',
      hasConflict: false,
      responsibleEmployee: primaries[0].employee,
      activeEmployees,
    };
  }

  // Multiple active employees without a unique resolved primary -> Conflict (do NOT guess randomly)
  return {
    status: 'CONFLICT',
    hasConflict: true,
    responsibleEmployee: null,
    activeEmployees,
  };
}

export interface BuyerAreaMatchResult {
  matchedArea: any | null;
  matchConfidence: 'EXACT_ID' | 'EXACT_NAME' | 'TOKEN_MATCH' | 'AMBIGUOUS' | 'UNKNOWN';
  ambiguousCandidates: Array<{ id: string; name: string; district?: string | null }>;
  resolution: ResponsibleEmployeeResolution | null;
  matchedFieldLabel: string | null;
}

export function matchBuyerToFieldArea(
  buyer: {
    fieldAreaId?: string | null;
    area?: string | null;
    villageTown?: string | null;
    city?: string | null;
    mandal?: string | null;
    district?: string | null;
    address?: string | null;
  },
  fieldAreas: any[]
): BuyerAreaMatchResult {
  const activeAreas = fieldAreas.filter((a) => a.isActive !== false);

  // 1. Explicit FieldArea FK takes precedence
  if (buyer.fieldAreaId) {
    const byId = activeAreas.find((a) => a.id === buyer.fieldAreaId);
    if (byId) {
      return {
        matchedArea: byId,
        matchConfidence: 'EXACT_ID',
        ambiguousCandidates: [],
        resolution: resolveResponsibleEmployeeForArea(byId),
        matchedFieldLabel: byId.name,
      };
    }
  }

  // Ordered geographic fields to evaluate
  const geoFields: Array<{ key: string; raw: string | null | undefined; weight: number }> = [
    { key: 'area', raw: buyer.area, weight: 5 },
    { key: 'villageTown', raw: buyer.villageTown, weight: 4 },
    { key: 'mandal', raw: buyer.mandal, weight: 3 },
    { key: 'city', raw: buyer.city, weight: 2 },
    { key: 'district', raw: buyer.district, weight: 1 },
    { key: 'address', raw: buyer.address, weight: 1 },
  ];

  // Pass A: Exact normalized area name match across explicit geo fields (excluding long free-form address)
  for (const gf of geoFields.slice(0, 5)) {
    const norm = normalizeGeoText(gf.raw);
    if (!norm || norm.length < 2) continue;
    const exactMatches = activeAreas.filter((a) => normalizeGeoText(a.name) === norm);
    if (exactMatches.length === 1) {
      return {
        matchedArea: exactMatches[0],
        matchConfidence: 'EXACT_NAME',
        ambiguousCandidates: [],
        resolution: resolveResponsibleEmployeeForArea(exactMatches[0]),
        matchedFieldLabel: `${gf.key}: ${gf.raw}`,
      };
    }
    if (exactMatches.length > 1) {
      return {
        matchedArea: null,
        matchConfidence: 'AMBIGUOUS',
        ambiguousCandidates: exactMatches.map((a) => ({ id: a.id, name: a.name, district: a.district })),
        resolution: null,
        matchedFieldLabel: `${gf.key}: ${gf.raw}`,
      };
    }
  }

  // Pass B: Token / substring matching across buyer geography
  const combinedNorm = normalizeGeoText(
    [buyer.area, buyer.villageTown, buyer.mandal, buyer.city, buyer.district, buyer.address]
      .filter(Boolean)
      .join(' ')
  );

  if (!combinedNorm || combinedNorm.length < 3) {
    return {
      matchedArea: null,
      matchConfidence: 'UNKNOWN',
      ambiguousCandidates: [],
      resolution: null,
      matchedFieldLabel: null,
    };
  }

  const scored: Array<{ area: any; score: number; via: string }> = [];

  for (const a of activeAreas) {
    const { nameNorm, districtNorm, nameWords } = getFieldAreaMatchTokens(a);
    let bestScore = 0;
    let via = '';

    for (const gf of geoFields) {
      const fNorm = normalizeGeoText(gf.raw);
      if (!fNorm || fNorm.length < 3) continue;

      if (nameNorm && (fNorm.includes(nameNorm) || (gf.key !== 'address' && nameNorm.includes(fNorm) && fNorm.length >= 4))) {
        const sc = 80 + gf.weight * 3;
        if (sc > bestScore) {
          bestScore = sc;
          via = gf.key;
        }
      } else if (nameWords.length > 0) {
        const fWords = new Set(fNorm.split(' '));
        const hits = nameWords.filter((w) => fWords.has(w));
        if (hits.length > 0 && (hits.length === nameWords.length || (hits.length >= 1 && nameWords.length === 1))) {
          const sc = 55 + hits.length * 8 + gf.weight * 2;
          if (sc > bestScore) {
            bestScore = sc;
            via = gf.key;
          }
        }
      }

      if (districtNorm && districtNorm.length >= 4 && gf.key === 'district' && fNorm === districtNorm && bestScore === 0) {
        bestScore = 30;
        via = 'district';
      }
    }

    if (bestScore > 0) {
      scored.push({ area: a, score: bestScore, via });
    }
  }

  if (scored.length === 0) {
    return {
      matchedArea: null,
      matchConfidence: 'UNKNOWN',
      ambiguousCandidates: [],
      resolution: null,
      matchedFieldLabel: null,
    };
  }

  scored.sort((x, y) => y.score - x.score);
  const top = scored[0];
  const tied = scored.filter((s) => s.score === top.score);

  if (tied.length > 1) {
    return {
      matchedArea: null,
      matchConfidence: 'AMBIGUOUS',
      ambiguousCandidates: tied.map((t) => ({ id: t.area.id, name: t.area.name, district: t.area.district })),
      resolution: null,
      matchedFieldLabel: top.via,
    };
  }

  // Require strong confidence (>= 55) if matching district only unless only one area exists in that district
  if (top.score < 50 && scored.filter((s) => s.via === 'district').length > 1) {
    return {
      matchedArea: null,
      matchConfidence: 'AMBIGUOUS',
      ambiguousCandidates: scored.map((t) => ({ id: t.area.id, name: t.area.name, district: t.area.district })),
      resolution: null,
      matchedFieldLabel: 'district',
    };
  }

  return {
    matchedArea: top.area,
    matchConfidence: 'TOKEN_MATCH',
    ambiguousCandidates: [],
    resolution: resolveResponsibleEmployeeForArea(top.area),
    matchedFieldLabel: top.via,
  };
}

/**
 * Core non-duplicating ownership transfer / assignment writer inside a Prisma transaction.
 * Preserves buyer ID, buyerCode, purchase history, invoices, payments, orders, and dues completely untouched.
 */
export async function applyBuyerOwnershipChangeTx(
  tx: any,
  params: {
    buyer: {
      id: string;
      buyerCode: string;
      businessName: string;
      area?: string | null;
      city?: string | null;
      assignedEmployeeId?: string | null;
      fieldSellerId?: string | null;
      assignedEmployee?: { id: string; employeeId: string; fullName: string } | null;
    };
    newEmployee: { id: string; employeeId: string; fullName: string; userId?: string | null } | null;
    fieldAreaId?: string | null;
    actor: { id?: string | null; name?: string | null };
    transferType: 'INDIVIDUAL' | 'BULK' | 'BULK_MAP' | 'AUTO_AREA' | 'AREA_REASSIGN';
    reason?: string | null;
    transferNotes?: string | null;
    now?: Date;
  }
) {
  const now = params.now || new Date();
  const prevEmpId = params.buyer.assignedEmployeeId || null;
  const prevEmpName = params.buyer.assignedEmployee?.fullName || null;
  const prevEmpCode = params.buyer.assignedEmployee?.employeeId || null;

  // 1. Deactivate prior active assignments on this buyer
  await tx.buyerEmployeeAssignment.updateMany({
    where: { buyerId: params.buyer.id, isActive: true },
    data: {
      isActive: false,
      unassignedAt: now,
      status: 'REASSIGNED',
    },
  });

  // 2. Update BuyerProfile.assignedEmployeeId (and optional fieldAreaId) — NEVER change buyer.id/buyerCode/financials
  const updateData: any = {
    assignedEmployeeId: params.newEmployee ? params.newEmployee.id : null,
  };
  if (params.fieldAreaId !== undefined) {
    updateData.fieldAreaId = params.fieldAreaId;
  }

  await tx.buyerProfile.update({
    where: { id: params.buyer.id },
    data: updateData,
  });

  // 3. Keep linked SalesLead & FieldSeller active owner aligned
  if (params.newEmployee) {
    await tx.salesLead.updateMany({
      where: { convertedBuyerId: params.buyer.id },
      data: { assignedEmployeeId: params.newEmployee.id },
    });

    if (params.buyer.fieldSellerId) {
      await tx.fieldSeller.update({
        where: { id: params.buyer.fieldSellerId },
        data: { assignedEmployeeId: params.newEmployee.id },
      });

      await tx.fieldSellerAssignmentHistory.create({
        data: {
          sellerId: params.buyer.fieldSellerId,
          fromEmployeeId: prevEmpId,
          toEmployeeId: params.newEmployee.id,
          transferredById: params.actor.id || null,
          reason:
            params.reason ||
            `Customer ownership updated to ${params.newEmployee.fullName} (${params.newEmployee.employeeId})`,
        },
      });
    }

    // 4. Create immutable BuyerEmployeeAssignment audit trail row
    const assignmentRecord = await tx.buyerEmployeeAssignment.create({
      data: {
        buyerId: params.buyer.id,
        employeeId: params.newEmployee.id,
        previousEmployeeId: prevEmpId,
        previousEmployeeName: prevEmpName,
        previousEmployeeCode: prevEmpCode,
        assignedById: params.actor.id || null,
        assignedByName: params.actor.name || 'System',
        assignedAt: now,
        isActive: true,
        status: 'ACTIVE',
        transferStatus: 'COMPLETED',
        transferType: params.transferType,
        reason: params.reason || null,
        transferNotes: params.transferNotes || null,
      },
    });

    return assignmentRecord;
  }

  return null;
}

export interface AutoAssignOutcome {
  status: 'AUTO_ASSIGNED' | 'MANUAL_ASSIGNED' | 'UNASSIGNED_AREA' | 'CONFLICT_AREA' | 'NEEDS_REVIEW';
  fieldAreaId: string | null;
  fieldAreaName: string | null;
  assignedEmployee: { id: string; employeeId: string; fullName: string; userId?: string | null } | null;
  conflictingEmployees: Array<{ id: string; employeeId: string; fullName: string }>;
  message: string;
}

/**
 * Evaluates a buyer's geographical area upon creation/update/conversion.
 * - Exactly 1 responsible active employee -> assigns automatically + writes immutable history + notifies employee.
 * - 0 employees -> links fieldAreaId, leaves unassigned, notifies Admin.
 * - >1 conflicting employees without primary -> links fieldAreaId, leaves unassigned (NEVER guesses randomly), notifies Admin.
 * - Unknown / ambiguous geography -> leaves unassigned, notifies Admin.
 */
export async function evaluateAndAutoAssignBuyer(params: {
  buyerId: string;
  actor: { id?: string | null; name?: string | null; role?: string | null };
  respectExistingAssignment?: boolean;
  ipAddress?: string;
}): Promise<AutoAssignOutcome> {
  const buyer = await prisma.buyerProfile.findUnique({
    where: { id: params.buyerId },
    include: {
      assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
    },
  });

  if (!buyer) {
    return {
      status: 'NEEDS_REVIEW',
      fieldAreaId: null,
      fieldAreaName: null,
      assignedEmployee: null,
      conflictingEmployees: [],
      message: 'Buyer record not found',
    };
  }

  const areas = await prisma.fieldArea.findMany({
    where: { isActive: true },
    include: {
      assignments: {
        where: { isActive: true },
        include: {
          employee: {
            select: {
              id: true,
              employeeId: true,
              fullName: true,
              userId: true,
              status: true,
              isSalesEmployee: true,
            },
          },
        },
      },
    },
    orderBy: { name: 'asc' },
  });

  const match = matchBuyerToFieldArea(buyer, areas);

  // Save matched fieldAreaId even if buyer already has an explicit employee
  if (match.matchedArea && buyer.fieldAreaId !== match.matchedArea.id) {
    await prisma.buyerProfile.update({
      where: { id: buyer.id },
      data: {
        fieldAreaId: match.matchedArea.id,
        ...(buyer.area ? {} : { area: match.matchedArea.name }),
      },
    });
  }

  if (params.respectExistingAssignment !== false && buyer.assignedEmployeeId && buyer.assignedEmployee) {
    return {
      status: 'MANUAL_ASSIGNED',
      fieldAreaId: match.matchedArea?.id || buyer.fieldAreaId || null,
      fieldAreaName: match.matchedArea?.name || buyer.area || null,
      assignedEmployee: buyer.assignedEmployee,
      conflictingEmployees: [],
      message: `Assigned to ${buyer.assignedEmployee.fullName} (${buyer.assignedEmployee.employeeId}).`,
    };
  }

  if (!match.matchedArea || !match.resolution) {
    const reasonMsg =
      match.matchConfidence === 'AMBIGUOUS'
        ? `Customer ${buyer.buyerCode} (${buyer.businessName}) has ambiguous area matching (${match.ambiguousCandidates.map((c) => c.name).join(', ')}). Admin review required.`
        : `Customer ${buyer.buyerCode} (${buyer.businessName}) has incomplete/unmatched geographical area (${buyer.area || buyer.villageTown || buyer.city || 'None'}). Kept unassigned for Admin mapping.`;

    await notifyAdminAreaAttention({
      buyerId: buyer.id,
      category: 'AREA_MAPPING_REVIEW',
      title: 'Unmatched Customer Area — Admin Review Needed',
      message: reasonMsg,
    });

    return {
      status: 'NEEDS_REVIEW',
      fieldAreaId: null,
      fieldAreaName: buyer.area || buyer.city || null,
      assignedEmployee: null,
      conflictingEmployees: [],
      message: reasonMsg,
    };
  }

  if (match.resolution.hasConflict) {
    const names = match.resolution.activeEmployees.map((e) => `${e.fullName} (${e.employeeId})`).join(', ');
    const conflictMsg = `Area "${match.matchedArea.name}" has multiple conflicting active employees (${names}). Customer ${buyer.buyerCode} (${buyer.businessName}) was kept unassigned pending Admin conflict resolution.`;

    await notifyAdminAreaAttention({
      buyerId: buyer.id,
      category: 'AREA_CONFLICT_ALERT',
      title: `Area Assignment Conflict: ${match.matchedArea.name}`,
      message: conflictMsg,
    });

    return {
      status: 'CONFLICT_AREA',
      fieldAreaId: match.matchedArea.id,
      fieldAreaName: match.matchedArea.name,
      assignedEmployee: null,
      conflictingEmployees: match.resolution.activeEmployees,
      message: conflictMsg,
    };
  }

  if (!match.resolution.responsibleEmployee) {
    const unassMsg = `Area "${match.matchedArea.name}" currently has no responsible Sales Employee assigned. Customer ${buyer.buyerCode} (${buyer.businessName}) was kept unassigned.`;

    await notifyAdminAreaAttention({
      buyerId: buyer.id,
      category: 'UNASSIGNED_AREA_CUSTOMER',
      title: `Unassigned Area Customer: ${match.matchedArea.name}`,
      message: unassMsg,
    });

    return {
      status: 'UNASSIGNED_AREA',
      fieldAreaId: match.matchedArea.id,
      fieldAreaName: match.matchedArea.name,
      assignedEmployee: null,
      conflictingEmployees: [],
      message: unassMsg,
    };
  }

  // Exactly 1 clear responsible active employee -> Auto-assign inside transaction
  const targetEmp = match.resolution.responsibleEmployee;
  await prisma.$transaction(async (tx) => {
    await applyBuyerOwnershipChangeTx(tx, {
      buyer,
      newEmployee: targetEmp,
      fieldAreaId: match.matchedArea.id,
      actor: params.actor,
      transferType: 'AUTO_AREA',
      reason: `Automatic area assignment for "${match.matchedArea.name}"`,
      transferNotes: `Auto-matched via ${match.matchedFieldLabel || match.matchedArea.name}`,
    });
  });

  await createAuditLog({
    userId: params.actor.id || undefined,
    userName: params.actor.name || 'System',
    userRole: params.actor.role || 'SYSTEM',
    action: 'BUYER_AUTO_ASSIGNED_BY_AREA',
    entityType: 'BUYER_PROFILE',
    entityId: buyer.id,
    details: `Auto-assigned ${buyer.buyerCode} (${buyer.businessName}) to ${targetEmp.fullName} (${targetEmp.employeeId}) via area "${match.matchedArea.name}"`,
    ipAddress: params.ipAddress,
  });

  // Notify assigned Sales Employee
  await prisma.salesNotification.create({
    data: {
      userId: targetEmp.userId || null,
      employeeId: targetEmp.id,
      buyerId: buyer.id,
      category: 'NEW_BUYER_AUTO_ASSIGNED',
      title: 'New Customer Auto-Assigned in Your Area',
      message: `${buyer.businessName} (${buyer.buyerCode}) in ${match.matchedArea.name} has been automatically assigned to your My Customers portfolio.`,
    },
  });

  if (targetEmp.userId) {
    await prisma.notification.create({
      data: {
        userId: targetEmp.userId,
        title: 'New Area Customer Assigned',
        message: `${buyer.businessName} (${buyer.buyerCode}) · Area: ${match.matchedArea.name} is now in your My Customers list.`,
        type: 'INFO',
      },
    });
  }

  notifyLiveSync({
    type: 'BUYER_UPDATED',
    entityId: buyer.id,
    metadata: { action: 'AUTO_ASSIGNED', employeeId: targetEmp.id },
  });

  return {
    status: 'AUTO_ASSIGNED',
    fieldAreaId: match.matchedArea.id,
    fieldAreaName: match.matchedArea.name,
    assignedEmployee: targetEmp,
    conflictingEmployees: [],
    message: `Automatically assigned to ${targetEmp.fullName} (${targetEmp.employeeId}) based on area "${match.matchedArea.name}".`,
  };
}

async function notifyAdminAreaAttention(params: {
  buyerId?: string;
  category: string;
  title: string;
  message: string;
}) {
  await Promise.all([
    prisma.salesNotification.create({
      data: {
        recipientRole: 'ADMIN',
        buyerId: params.buyerId || null,
        category: params.category,
        title: params.title,
        message: params.message,
      },
    }),
    prisma.notification.create({
      data: {
        recipientRole: 'ADMIN',
        title: params.title,
        message: params.message,
        type: 'WARNING',
      },
    }),
  ]);
}

export async function previewExistingCustomerMappings(filters?: {
  areaFilter?: string;
  employeeFilter?: string;
  statusFilter?: string;
  search?: string;
}) {
  const [buyers, areas, employees] = await Promise.all([
    prisma.buyerProfile.findMany({
      include: {
        assignedEmployee: { select: { id: true, employeeId: true, fullName: true, status: true } },
        fieldArea: { select: { id: true, name: true, district: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
    }),
    prisma.fieldArea.findMany({
      where: { isActive: true },
      include: {
        assignments: {
          where: { isActive: true },
          include: {
            employee: {
              select: {
                id: true,
                employeeId: true,
                fullName: true,
                userId: true,
                status: true,
                isSalesEmployee: true,
                designation: true,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.employee.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, employeeId: true, fullName: true, department: true, designation: true, isSalesEmployee: true },
      orderBy: { fullName: 'asc' },
    }),
  ]);

  let rows = buyers.map((b) => {
    const match = matchBuyerToFieldArea(b, areas);
    const currentEmp = b.assignedEmployee || null;
    const resolution = match.resolution;
    const suggestedEmp = resolution?.responsibleEmployee || null;

    let mappingStatus: MappingRowStatus = 'NEEDS_REVIEW';
    let statusReason = 'No geographical area match found';

    if (currentEmp) {
      mappingStatus = 'ALREADY_ASSIGNED';
      if (suggestedEmp && suggestedEmp.id !== currentEmp.id) {
        statusReason = `Currently assigned to ${currentEmp.fullName}; area "${match.matchedArea?.name}" owner is ${suggestedEmp.fullName} (kept intact unless overridden)`;
      } else if (match.matchedArea) {
        statusReason = `Already assigned to ${currentEmp.fullName} (${match.matchedArea.name})`;
      } else {
        statusReason = `Already assigned to ${currentEmp.fullName}`;
      }
    } else if (!match.matchedArea || !resolution) {
      mappingStatus = 'NEEDS_REVIEW';
      statusReason =
        match.matchConfidence === 'AMBIGUOUS'
          ? `Ambiguous area match (${match.ambiguousCandidates.map((c) => c.name).join(' / ')}) — select manually`
          : `Unmatched or incomplete location (${[b.area, b.villageTown, b.city].filter(Boolean).join(', ') || 'None'})`;
    } else if (resolution.hasConflict) {
      mappingStatus = 'CONFLICT';
      statusReason = `Multiple employees assigned to "${match.matchedArea.name}": ${resolution.activeEmployees.map((e) => e.fullName).join(', ')}`;
    } else if (!suggestedEmp) {
      mappingStatus = 'NEEDS_REVIEW';
      statusReason = `Matched area "${match.matchedArea.name}", but no employee is assigned to this area yet`;
    } else {
      mappingStatus = 'READY';
      statusReason = `Matched "${match.matchedArea.name}" -> ${suggestedEmp.fullName} (${suggestedEmp.employeeId})`;
    }

    return {
      buyerId: b.id,
      buyerCode: b.buyerCode,
      businessName: b.businessName,
      contactPerson: b.contactPerson,
      mobile: b.mobile,
      area: b.area || b.fieldArea?.name || null,
      villageTown: b.villageTown || null,
      city: b.city || null,
      mandal: b.mandal || null,
      district: b.district || null,
      address: b.address || null,
      detectedAreaId: match.matchedArea?.id || b.fieldAreaId || null,
      detectedAreaName: match.matchedArea?.name || b.area || b.city || 'Unknown',
      matchConfidence: match.matchConfidence,
      ambiguousCandidates: match.ambiguousCandidates,
      currentEmployeeId: currentEmp?.id || null,
      currentEmployeeName: currentEmp?.fullName || 'Unassigned',
      currentEmployeeCode: currentEmp?.employeeId || null,
      suggestedEmployeeId: suggestedEmp?.id || null,
      suggestedEmployeeName: suggestedEmp?.fullName || 'None',
      suggestedEmployeeCode: suggestedEmp?.employeeId || null,
      conflictingEmployees: resolution?.hasConflict ? resolution.activeEmployees : [],
      mappingStatus,
      statusReason,
    };
  });

  // Compute pre-filter summary across all customers
  const summary = {
    totalCustomers: rows.length,
    readyCount: rows.filter((r) => r.mappingStatus === 'READY').length,
    alreadyAssignedCount: rows.filter((r) => r.mappingStatus === 'ALREADY_ASSIGNED').length,
    conflictCount: rows.filter((r) => r.mappingStatus === 'CONFLICT').length,
    needsReviewCount: rows.filter((r) => r.mappingStatus === 'NEEDS_REVIEW').length,
  };

  if (filters?.areaFilter && filters.areaFilter !== 'ALL') {
    const af = filters.areaFilter;
    rows = rows.filter((r) => r.detectedAreaId === af || normalizeGeoText(r.detectedAreaName) === normalizeGeoText(af));
  }
  if (filters?.employeeFilter && filters.employeeFilter !== 'ALL') {
    const ef = filters.employeeFilter;
    if (ef === 'UNASSIGNED') {
      rows = rows.filter((r) => !r.currentEmployeeId);
    } else {
      rows = rows.filter((r) => r.currentEmployeeId === ef || r.suggestedEmployeeId === ef);
    }
  }
  if (filters?.statusFilter && filters.statusFilter !== 'ALL') {
    rows = rows.filter((r) => r.mappingStatus === filters.statusFilter);
  }
  if (filters?.search?.trim()) {
    const q = filters.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.businessName.toLowerCase().includes(q) ||
        r.buyerCode.toLowerCase().includes(q) ||
        (r.detectedAreaName || '').toLowerCase().includes(q) ||
        (r.suggestedEmployeeName || '').toLowerCase().includes(q) ||
        (r.currentEmployeeName || '').toLowerCase().includes(q)
    );
  }

  return {
    summary,
    rows,
    areas: areas.map((a) => ({
      id: a.id,
      name: a.name,
      district: a.district,
      resolution: resolveResponsibleEmployeeForArea(a),
    })),
    employees,
  };
}

export async function confirmBulkCustomerMapping(params: {
  decisions: Array<{
    buyerId: string;
    targetEmployeeId?: string | null;
    fieldAreaId?: string | null;
    allowOverwrite?: boolean;
  }>;
  reason?: string;
  actor: { id: string; name?: string | null; role: string };
  ipAddress?: string;
}) {
  const cleanDecisions = (params.decisions || []).filter((d) => d && d.buyerId);
  if (cleanDecisions.length === 0) {
    const err: any = new Error('No customers selected to map.');
    err.status = 400;
    throw err;
  }

  const uniqueBuyerIds = Array.from(new Set(cleanDecisions.map((d) => String(d.buyerId).trim())));
  const uniqueEmpIds = Array.from(
    new Set(cleanDecisions.map((d) => d.targetEmployeeId).filter((id): id is string => Boolean(id && String(id).trim())))
  );

  const [buyers, employees, areas] = await Promise.all([
    prisma.buyerProfile.findMany({
      where: { id: { in: uniqueBuyerIds } },
      include: { assignedEmployee: { select: { id: true, employeeId: true, fullName: true } } },
    }),
    uniqueEmpIds.length > 0
      ? prisma.employee.findMany({
          where: { id: { in: uniqueEmpIds } },
          select: { id: true, employeeId: true, fullName: true, userId: true, status: true },
        })
      : Promise.resolve([]),
    prisma.fieldArea.findMany({ select: { id: true, name: true } }),
  ]);

  const buyerMap = new Map(buyers.map((b) => [b.id, b]));
  const empMap = new Map(employees.map((e) => [e.id, e]));
  const areaMap = new Map(areas.map((a) => [a.id, a]));

  const assigned: Array<{ buyerId: string; buyerCode: string; businessName: string; employeeName: string }> = [];
  const skipped: Array<{ buyerId: string; buyerCode?: string; businessName?: string; reason: string }> = [];
  const failed: Array<{ buyerId: string; buyerCode?: string; businessName?: string; reason: string }> = [];

  const now = new Date();
  const cleanReason = params.reason?.trim() || 'Bulk Area-wise Customer Mapping confirmed by Admin';

  await prisma.$transaction(async (tx) => {
    for (const dec of cleanDecisions) {
      const b = buyerMap.get(String(dec.buyerId).trim());
      if (!b) {
        failed.push({ buyerId: dec.buyerId, reason: 'Customer record not found' });
        continue;
      }

      if (!dec.targetEmployeeId) {
        skipped.push({
          buyerId: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          reason: 'No target employee selected',
        });
        continue;
      }

      const emp = empMap.get(dec.targetEmployeeId);
      if (!emp || emp.status !== 'ACTIVE') {
        failed.push({
          buyerId: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          reason: 'Selected employee not found or inactive',
        });
        continue;
      }

      if (b.assignedEmployeeId && b.assignedEmployeeId === emp.id) {
        skipped.push({
          buyerId: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          reason: `Already assigned to ${emp.fullName} (${emp.employeeId})`,
        });
        continue;
      }

      if (b.assignedEmployeeId && !dec.allowOverwrite) {
        skipped.push({
          buyerId: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          reason: `Existing assignment (${b.assignedEmployee?.fullName}) preserved because overwrite was not enabled`,
        });
        continue;
      }

      const areaObj = dec.fieldAreaId ? areaMap.get(dec.fieldAreaId) : null;

      await applyBuyerOwnershipChangeTx(tx, {
        buyer: b,
        newEmployee: emp,
        fieldAreaId: areaObj ? areaObj.id : undefined,
        actor: params.actor,
        transferType: 'BULK_MAP',
        reason: cleanReason,
        transferNotes: areaObj ? `Mapped to area "${areaObj.name}"` : null,
        now,
      });

      if (areaObj && !b.area) {
        await tx.buyerProfile.update({
          where: { id: b.id },
          data: { area: areaObj.name },
        });
      }

      assigned.push({
        buyerId: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        employeeName: `${emp.fullName} (${emp.employeeId})`,
      });
    }
  });

  if (assigned.length > 0) {
    await createAuditLog({
      userId: params.actor.id,
      userName: params.actor.name || 'Admin',
      userRole: params.actor.role,
      action: 'BULK_EXISTING_CUSTOMERS_MAPPED',
      entityType: 'BUYER_PROFILE',
      entityId: assigned.map((a) => a.buyerId).join(','),
      details: `Bulk mapped ${assigned.length} existing customer(s) cleanly (${skipped.length} skipped, ${failed.length} failed).`,
      ipAddress: params.ipAddress,
    });

    notifyLiveSync({
      type: 'BUYER_UPDATED',
      metadata: { action: 'BULK_MAPPED', count: assigned.length },
    });
  }

  return {
    message: `Area mapping completed: ${assigned.length} customer(s) assigned${skipped.length > 0 ? `, ${skipped.length} skipped` : ''}${failed.length > 0 ? `, ${failed.length} failed` : ''}.`,
    assignedCount: assigned.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    assigned,
    skipped,
    failed,
  };
}
