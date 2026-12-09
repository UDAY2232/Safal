import { Response } from 'express';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import {
  geocodeLocation,
  calculateHaversineKm,
  calculateBearing,
  computeLiveSpeedKmH,
} from '../services/mapboxService.js';
import {
  applyBuyerOwnershipChangeTx,
  matchBuyerToFieldArea,
  resolveResponsibleEmployeeForArea,
} from '../services/areaAssignmentService.js';

function cleanFieldBreadcrumbs(
  points: Array<{ lat: number; lng: number; speed?: number | null; bearing?: number | null; accuracy?: number | null; isInsideArea?: boolean; recordedAt?: any }>
) {
  if (!Array.isArray(points) || points.length <= 2) return points || [];
  const highAcc = points.filter((p) => p.accuracy == null || Number(p.accuracy) <= 80);
  let filtered = highAcc.length >= 2 ? [...highAcc] : [...points];
  for (let pass = 0; pass < 3; pass++) {
    if (filtered.length < 3) break;
    const nextList = [filtered[0]];
    let removedAny = false;
    for (let i = 1; i < filtered.length - 1; i++) {
      const a = nextList[nextList.length - 1];
      const b = filtered[i];
      const c = filtered[i + 1];
      const ab = calculateHaversineKm(a.lat, a.lng, b.lat, b.lng);
      const ac = calculateHaversineKm(a.lat, a.lng, c.lat, c.lng);
      const bc = calculateHaversineKm(b.lat, b.lng, c.lat, c.lng);
      if (ab > 0.08 && bc > 0.08 && ac < ab * 0.65) {
        removedAny = true;
        continue;
      }
      nextList.push(b);
    }
    nextList.push(filtered[filtered.length - 1]);
    filtered = nextList;
    if (!removedAny) break;
  }
  return filtered;
}

async function generateNextFieldSessionNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `EMP-TRK-${year}-`;
  const existing = await prisma.employeeFieldSession.findMany({
    where: { sessionNumber: { startsWith: prefix } },
    select: { sessionNumber: true },
  });
  let maxSeq = 0;
  for (const s of existing) {
    const seq = parseInt(s.sessionNumber.split('-').pop() || '0', 10);
    if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

// Helper to resolve current employee for logged-in user
async function getEmployeeForUser(userId: string) {
  return prisma.employee.findFirst({
    where: {
      OR: [
        { userId },
        { user: { id: userId } },
      ],
    },
  });
}

// ==========================================
// 1. AREA ALLOCATION & TERRITORY MANAGEMENT
// ==========================================

export async function getFieldAreas(req: AuthRequest, res: Response) {
  try {
    const userRole = req.user?.role;
    const userId = req.user?.id;

    if ((userRole === 'EMPLOYEE' || userRole === 'SALES_EMPLOYEE') && userId) {
      const emp = await getEmployeeForUser(userId);
      if (!emp) {
        return res.json([]);
      }

      // Return only areas assigned to this employee + matched area customers (read-only view, does NOT change ownership)
      const [assignments, allBuyers] = await Promise.all([
        prisma.fieldAreaAssignment.findMany({
          where: {
            employeeId: emp.id,
            isActive: true,
          },
          include: {
            area: {
              include: {
                sellers: {
                  where: { registeredEmployeeId: emp.id },
                },
                visits: {
                  where: { employeeId: emp.id },
                },
              },
            },
          },
        }),
        prisma.buyerProfile.findMany({
          select: {
            id: true,
            buyerCode: true,
            businessName: true,
            contactPerson: true,
            mobile: true,
            area: true,
            villageTown: true,
            mandal: true,
            city: true,
            district: true,
            address: true,
            fieldAreaId: true,
            status: true,
            assignedEmployeeId: true,
            assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
          },
        }),
      ]);

      const myAreaList = assignments.map((a) => a.area);
      const areaBuyersMap = new Map<string, any[]>();
      for (const b of allBuyers) {
        const m = matchBuyerToFieldArea(b, myAreaList);
        if (m.matchedArea) {
          const list = areaBuyersMap.get(m.matchedArea.id) || [];
          list.push(b);
          areaBuyersMap.set(m.matchedArea.id, list);
        }
      }

      const areas = assignments.map((a) => {
        const area = a.area;
        const sellers = area.sellers || [];
        const visits = area.visits || [];
        const areaBuyers = areaBuyersMap.get(area.id) || [];
        const purchasingSellers = sellers.filter((s) => s.purchaseCount > 0);
        const verifiedSellers = sellers.filter((s) => s.isVerified);
        const totalPurchaseVal = purchasingSellers.reduce(
          (sum, s) => sum + Number(s.totalPurchaseValue || 0),
          0
        );

        return {
          id: area.id,
          name: area.name,
          district: area.district,
          state: area.state,
          address: area.address,
          centerLat: area.centerLat,
          centerLng: area.centerLng,
          radiusMeters: area.radiusMeters,
          isActive: area.isActive,
          isPrimary: a.isPrimary,
          assignedDate: a.assignedAt,
          assignmentId: a.id,
          assignmentNotes: a.notes,
          customersInArea: areaBuyers.map((b) => ({
            id: b.id,
            buyerCode: b.buyerCode,
            businessName: b.businessName,
            contactPerson: b.contactPerson,
            mobile: b.mobile,
            area: b.area || b.villageTown || b.city,
            status: b.status,
            isAssignedToMe: b.assignedEmployeeId === emp.id,
            assignedEmployeeName: b.assignedEmployee?.fullName || 'Unassigned',
          })),
          metrics: {
            visitsCount: visits.length,
            sellersContacted: sellers.length,
            sellersRegistered: sellers.length,
            verifiedSellers: verifiedSellers.length,
            purchasingSellers: purchasingSellers.length,
            totalPurchaseValue: totalPurchaseVal,
            totalCustomersInArea: areaBuyers.length,
            myAssignedCustomersInArea: areaBuyers.filter((b) => b.assignedEmployeeId === emp.id).length,
          },
        };
      });

      return res.json(areas);
    }

    // Admin / Accountant: return all areas with employee assignments, conflicts & customer metrics
    const [areas, allBuyers] = await Promise.all([
      prisma.fieldArea.findMany({
        orderBy: { name: 'asc' },
        include: {
          assignments: {
            where: { isActive: true },
            include: {
              employee: true,
            },
          },
          sellers: true,
          visits: true,
        },
      }),
      prisma.buyerProfile.findMany({
        select: {
          id: true,
          buyerCode: true,
          businessName: true,
          contactPerson: true,
          mobile: true,
          area: true,
          villageTown: true,
          mandal: true,
          city: true,
          district: true,
          address: true,
          fieldAreaId: true,
          status: true,
          assignedEmployeeId: true,
          assignedEmployee: { select: { id: true, employeeId: true, fullName: true } },
        },
      }),
    ]);

    const areaBuyersMap = new Map<string, any[]>();
    for (const b of allBuyers) {
      const match = matchBuyerToFieldArea(b, areas);
      if (match.matchedArea) {
        const list = areaBuyersMap.get(match.matchedArea.id) || [];
        list.push(b);
        areaBuyersMap.set(match.matchedArea.id, list);
      }
    }

    const enriched = areas.map((area) => {
      const sellers = area.sellers || [];
      const visits = area.visits || [];
      const areaBuyers = areaBuyersMap.get(area.id) || [];
      const resolution = resolveResponsibleEmployeeForArea(area);
      const purchasingSellers = sellers.filter((s) => s.purchaseCount > 0);
      const verifiedSellers = sellers.filter((s) => s.isVerified);
      const totalPurchaseVal = purchasingSellers.reduce(
        (sum, s) => sum + Number(s.totalPurchaseValue || 0),
        0
      );

      const assignedBuyersCount = areaBuyers.filter((b) => Boolean(b.assignedEmployeeId)).length;
      const unassignedBuyersCount = areaBuyers.length - assignedBuyersCount;

      return {
        id: area.id,
        name: area.name,
        district: area.district,
        state: area.state,
        address: area.address,
        centerLat: area.centerLat,
        centerLng: area.centerLng,
        radiusMeters: area.radiusMeters,
        isActive: area.isActive,
        assignmentStatus: resolution.status,
        hasConflict: resolution.hasConflict,
        responsibleEmployee: resolution.responsibleEmployee
          ? {
              id: resolution.responsibleEmployee.id,
              employeeId: resolution.responsibleEmployee.employeeId,
              fullName: resolution.responsibleEmployee.fullName,
            }
          : null,
        assignedEmployees: area.assignments.map((a) => ({
          assignmentId: a.id,
          employeeId: a.employee.id,
          employeeName: a.employee.fullName,
          employeeCode: a.employee.employeeId,
          email: a.employee.email,
          status: a.employee.status,
          isPrimary: a.isPrimary,
          assignedAt: a.assignedAt,
          notes: a.notes,
        })),
        customerMetrics: {
          totalCustomers: areaBuyers.length,
          assignedCustomers: assignedBuyersCount,
          unassignedCustomers: unassignedBuyersCount,
        },
        customersPreview: areaBuyers.map((b) => ({
          id: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          mobile: b.mobile,
          area: b.area || b.villageTown || b.city,
          assignedEmployeeId: b.assignedEmployeeId,
          assignedEmployeeName: b.assignedEmployee?.fullName || 'Unassigned',
        })),
        metrics: {
          visitsCount: visits.length,
          sellersContacted: sellers.length,
          sellersRegistered: sellers.length,
          verifiedSellers: verifiedSellers.length,
          purchasingSellers: purchasingSellers.length,
          totalPurchaseValue: totalPurchaseVal,
        },
      };
    });

    return res.json(enriched);
  } catch (err: any) {
    console.error('Error in getFieldAreas:', err);
    return res.status(500).json({ error: 'Failed to fetch field areas' });
  }
}

export async function createFieldArea(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin authorization required' });
    }

    const { name, district, state = 'Telangana', address, centerLat, centerLng, radiusMeters } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Area name is required' });
    }

    const cleanName = name.trim();
    const existing = await prisma.fieldArea.findUnique({ where: { name: cleanName } });
    if (existing) {
      return res.status(400).json({ error: `Area '${cleanName}' already exists` });
    }

    let resolvedLat = centerLat !== undefined && centerLat !== null && centerLat !== '' ? Number(centerLat) : null;
    let resolvedLng = centerLng !== undefined && centerLng !== null && centerLng !== '' ? Number(centerLng) : null;
    let resolvedAddress = address ? String(address).trim() : null;
    const cleanRadius = Math.min(25000, Math.max(250, Number(radiusMeters) || 3000));

    if ((resolvedLat === null || resolvedLng === null || isNaN(resolvedLat) || isNaN(resolvedLng))) {
      try {
        const geoQuery = [cleanName, district, state].filter(Boolean).join(', ');
        const matches = await geocodeLocation(geoQuery);
        if (matches.length > 0) {
          resolvedLat = matches[0].lat;
          resolvedLng = matches[0].lng;
          if (!resolvedAddress) resolvedAddress = matches[0].placeName;
        }
      } catch {}
    }

    const area = await prisma.fieldArea.create({
      data: {
        name: cleanName,
        district: district ? String(district).trim() : null,
        state: String(state).trim(),
        address: resolvedAddress,
        centerLat: resolvedLat !== null && !isNaN(resolvedLat) ? resolvedLat : null,
        centerLng: resolvedLng !== null && !isNaN(resolvedLng) ? resolvedLng : null,
        radiusMeters: cleanRadius,
        isActive: true,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'FIELD_AREA_CREATED',
      entityType: 'FIELD_WORK',
      entityId: area.id,
      details: `Created new Field Work area: ${area.name} (${area.district || 'Telangana'})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_AREA_UPDATED' });
    return res.status(201).json(area);
  } catch (err: any) {
    console.error('Error creating field area:', err);
    return res.status(500).json({ error: err.message || 'Failed to create field area' });
  }
}

export async function updateFieldArea(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin authorization required' });
    }

    const { id } = req.params;
    const existing = await prisma.fieldArea.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Field area not found' });
    }

    const { name, district, state, address, centerLat, centerLng, radiusMeters, isActive } = req.body;
    const updateData: any = {};
    if (name !== undefined && String(name).trim()) updateData.name = String(name).trim();
    if (district !== undefined) updateData.district = district ? String(district).trim() : null;
    if (state !== undefined && String(state).trim()) updateData.state = String(state).trim();
    if (address !== undefined) updateData.address = address ? String(address).trim() : null;
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (radiusMeters !== undefined) {
      updateData.radiusMeters = Math.min(25000, Math.max(250, Number(radiusMeters) || 3000));
    }

    if (centerLat !== undefined && centerLng !== undefined && centerLat !== '' && centerLng !== '') {
      const nLat = Number(centerLat);
      const nLng = Number(centerLng);
      if (!isNaN(nLat) && !isNaN(nLng)) {
        updateData.centerLat = nLat;
        updateData.centerLng = nLng;
      }
    }

    const updated = await prisma.fieldArea.update({
      where: { id },
      data: updateData,
    });

    notifyLiveSync({ type: 'FIELD_AREA_UPDATED', entityId: updated.id });
    return res.json(updated);
  } catch (err: any) {
    console.error('Error updating field area:', err);
    return res.status(500).json({ error: err.message || 'Failed to update field area' });
  }
}

export async function assignAreaToEmployee(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin authorization required' });
    }

    const { employeeId, areaId, areaIds, notes, isPrimary = false, replaceExisting = false } = req.body;
    const targetAreaIds: string[] = Array.isArray(areaIds) && areaIds.length > 0
      ? Array.from(new Set(areaIds.map((id: any) => String(id).trim()).filter(Boolean)))
      : areaId
      ? [String(areaId).trim()]
      : [];

    if (!employeeId || targetAreaIds.length === 0) {
      return res.status(400).json({ error: 'employeeId and areaId/areaIds are required' });
    }

    const [emp, foundAreas, allBuyers] = await Promise.all([
      prisma.employee.findUnique({ where: { id: employeeId } }),
      prisma.fieldArea.findMany({
        where: { id: { in: targetAreaIds } },
        include: {
          assignments: {
            where: { isActive: true },
            include: { employee: { select: { id: true, employeeId: true, fullName: true, status: true } } },
          },
        },
      }),
      prisma.buyerProfile.findMany({
        include: { assignedEmployee: { select: { id: true, employeeId: true, fullName: true } } },
      }),
    ]);

    if (!emp || emp.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'Active employee not found' });
    }
    if (foundAreas.length === 0) return res.status(404).json({ error: 'Area not found' });

    const createdAssignments = [];
    const reassignmentPrompts: Array<any> = [];

    for (const area of foundAreas) {
      const priorRes = resolveResponsibleEmployeeForArea(area);
      const otherActive = area.assignments.filter((a) => a.employeeId !== employeeId);
      const prevEmp = priorRes.responsibleEmployee || otherActive[0]?.employee || null;

      if (replaceExisting && otherActive.length > 0) {
        await prisma.fieldAreaAssignment.deleteMany({
          where: { areaId: area.id, employeeId: { not: employeeId } },
        });
      }

      const shouldBePrimary = Boolean(replaceExisting || isPrimary || otherActive.length === 0);
      if (shouldBePrimary && otherActive.length > 0 && !replaceExisting) {
        await prisma.fieldAreaAssignment.updateMany({
          where: { areaId: area.id, employeeId: { not: employeeId }, isActive: true },
          data: { isPrimary: false },
        });
      }

      const assignment = await prisma.fieldAreaAssignment.upsert({
        where: {
          employeeId_areaId: {
            employeeId,
            areaId: area.id,
          },
        },
        update: {
          isActive: true,
          isPrimary: shouldBePrimary,
          notes: notes ? String(notes).trim() : undefined,
          assignedById: req.user?.id,
          assignedAt: new Date(),
        },
        create: {
          employeeId,
          areaId: area.id,
          notes: notes ? String(notes).trim() : undefined,
          assignedById: req.user?.id,
          isActive: true,
          isPrimary: shouldBePrimary,
        },
        include: {
          area: true,
          employee: true,
        },
      });
      createdAssignments.push(assignment);

      const actionType =
        prevEmp && prevEmp.id !== emp.id
          ? 'REASSIGNED'
          : otherActive.length > 0 && shouldBePrimary
          ? 'CONFLICT_RESOLVED'
          : 'ASSIGNED';

      await prisma.fieldAreaAssignmentHistory.create({
        data: {
          areaId: area.id,
          previousEmployeeId: prevEmp?.id || null,
          previousEmployeeName: prevEmp?.fullName || null,
          previousEmployeeCode: prevEmp?.employeeId || null,
          newEmployeeId: emp.id,
          newEmployeeName: emp.fullName,
          newEmployeeCode: emp.employeeId,
          action: actionType,
          changedById: req.user?.id || null,
          changedByName: req.user?.name || 'Admin',
          notes: notes ? String(notes).trim() : null,
        },
      });

      // Check affected existing customers in this area without silently changing them!
      const affected = allBuyers
        .filter((b) => {
          const match = matchBuyerToFieldArea(b, [area]);
          const inThisArea = b.fieldAreaId === area.id || match.matchedArea?.id === area.id;
          return inThisArea && b.assignedEmployeeId !== emp.id;
        })
        .map((b) => ({
          id: b.id,
          buyerCode: b.buyerCode,
          businessName: b.businessName,
          area: b.area || area.name,
          currentEmployeeId: b.assignedEmployeeId,
          currentEmployeeName: b.assignedEmployee?.fullName || 'Unassigned',
        }));

      if (affected.length > 0) {
        reassignmentPrompts.push({
          areaId: area.id,
          areaName: area.name,
          newEmployeeId: emp.id,
          newEmployeeName: emp.fullName,
          newEmployeeCode: emp.employeeId,
          affectedBuyersCount: affected.length,
          affectedBuyers: affected,
        });
      }
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'FIELD_AREA_ASSIGNED',
      entityType: 'FIELD_WORK',
      entityId: createdAssignments[0].id,
      details: `Assigned area(s) ${foundAreas.map((a) => a.name).join(', ')} to employee ${emp.fullName} (${emp.employeeId})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_AREA_UPDATED' });
    return res.json(
      createdAssignments.length === 1
        ? {
            ...createdAssignments[0],
            reassignmentPrompt: reassignmentPrompts[0] || null,
          }
        : {
            assignments: createdAssignments,
            count: createdAssignments.length,
            reassignmentPrompts,
          }
    );
  } catch (err: any) {
    console.error('Error assigning field area:', err);
    return res.status(500).json({ error: err.message || 'Failed to assign area' });
  }
}

export async function removeAreaAssignment(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin authorization required' });
    }

    const { id } = req.params;
    const assignment = await prisma.fieldAreaAssignment.findUnique({
      where: { id },
      include: { area: true, employee: true },
    });

    if (!assignment) {
      return res.status(404).json({ error: 'Assignment not found' });
    }

    await prisma.fieldAreaAssignmentHistory.create({
      data: {
        areaId: assignment.areaId,
        previousEmployeeId: assignment.employeeId,
        previousEmployeeName: assignment.employee.fullName,
        previousEmployeeCode: assignment.employee.employeeId,
        action: 'REMOVED',
        changedById: req.user?.id || null,
        changedByName: req.user?.name || 'Admin',
        notes: 'Area assignment removed by Admin',
      },
    });

    await prisma.fieldAreaAssignment.delete({ where: { id } });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'FIELD_AREA_UNASSIGNED',
      entityType: 'FIELD_WORK',
      entityId: id,
      details: `Removed area ${assignment.area.name} assignment from ${assignment.employee.fullName}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_AREA_UPDATED' });
    return res.json({ message: 'Assignment removed successfully' });
  } catch (err: any) {
    console.error('Error removing assignment:', err);
    return res.status(500).json({ error: 'Failed to remove area assignment' });
  }
}

export async function resolveAreaConflictPrimary(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin authorization required' });
    }
    const { id } = req.params;
    const { primaryEmployeeId, removeOtherAssignments = false, notes } = req.body;
    if (!primaryEmployeeId) {
      return res.status(400).json({ error: 'primaryEmployeeId is required to resolve conflict' });
    }

    const area = await prisma.fieldArea.findUnique({
      where: { id },
      include: {
        assignments: {
          where: { isActive: true },
          include: { employee: { select: { id: true, employeeId: true, fullName: true, status: true } } },
        },
      },
    });
    if (!area) return res.status(404).json({ error: 'Area not found' });

    const chosen = area.assignments.find((a) => a.employeeId === primaryEmployeeId);
    if (!chosen || chosen.employee.status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Selected primary employee must have an active assignment in this area' });
    }

    await prisma.$transaction(async (tx) => {
      if (removeOtherAssignments) {
        await tx.fieldAreaAssignment.deleteMany({
          where: { areaId: area.id, employeeId: { not: primaryEmployeeId } },
        });
      } else {
        await tx.fieldAreaAssignment.updateMany({
          where: { areaId: area.id, employeeId: { not: primaryEmployeeId } },
          data: { isPrimary: false },
        });
      }

      await tx.fieldAreaAssignment.update({
        where: { id: chosen.id },
        data: { isPrimary: true, isActive: true, assignedById: req.user?.id },
      });

      await tx.fieldAreaAssignmentHistory.create({
        data: {
          areaId: area.id,
          newEmployeeId: chosen.employee.id,
          newEmployeeName: chosen.employee.fullName,
          newEmployeeCode: chosen.employee.employeeId,
          action: 'CONFLICT_RESOLVED',
          changedById: req.user?.id || null,
          changedByName: req.user?.name || 'Admin',
          notes: notes
            ? String(notes).trim()
            : `Resolved area conflict by setting ${chosen.employee.fullName} as primary${removeOtherAssignments ? ' and removing overlapping assignments' : ''}`,
        },
      });
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'FIELD_AREA_CONFLICT_RESOLVED',
      entityType: 'FIELD_WORK',
      entityId: area.id,
      details: `Resolved area assignment conflict on "${area.name}": Primary set to ${chosen.employee.fullName} (${chosen.employee.employeeId})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_AREA_UPDATED', entityId: area.id });

    // Return affected buyers prompt if any existing buyers in this area aren't yet assigned to chosen employee
    const allBuyers = await prisma.buyerProfile.findMany({
      include: { assignedEmployee: { select: { id: true, employeeId: true, fullName: true } } },
    });
    const affectedBuyers = allBuyers
      .filter((b) => {
        const m = matchBuyerToFieldArea(b, [area]);
        return (b.fieldAreaId === area.id || m.matchedArea?.id === area.id) && b.assignedEmployeeId !== chosen.employee.id;
      })
      .map((b) => ({
        id: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        area: b.area || area.name,
        currentEmployeeId: b.assignedEmployeeId,
        currentEmployeeName: b.assignedEmployee?.fullName || 'Unassigned',
      }));

    return res.json({
      message: `Area conflict resolved: ${chosen.employee.fullName} is now primary for "${area.name}".`,
      reassignmentPrompt:
        affectedBuyers.length > 0
          ? {
              areaId: area.id,
              areaName: area.name,
              newEmployeeId: chosen.employee.id,
              newEmployeeName: chosen.employee.fullName,
              newEmployeeCode: chosen.employee.employeeId,
              affectedBuyersCount: affectedBuyers.length,
              affectedBuyers,
            }
          : null,
    });
  } catch (err: any) {
    console.error('resolveAreaConflictPrimary error:', err);
    return res.status(500).json({ error: err.message || 'Failed to resolve area conflict' });
  }
}

export async function reassignAreaCustomers(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can reassign customers in an area' });
    }
    const { id } = req.params;
    const { employeeId, buyerIds, reason } = req.body;

    if (!employeeId) {
      return res.status(400).json({ error: 'Target employeeId is required' });
    }

    const [area, emp] = await Promise.all([
      prisma.fieldArea.findUnique({ where: { id } }),
      prisma.employee.findUnique({ where: { id: employeeId } }),
    ]);

    if (!area) return res.status(404).json({ error: 'Area not found' });
    if (!emp || emp.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'Target active Sales Employee not found' });
    }

    const candidates = await prisma.buyerProfile.findMany({
      where: Array.isArray(buyerIds) && buyerIds.length > 0 ? { id: { in: buyerIds } } : undefined,
      include: { assignedEmployee: { select: { id: true, employeeId: true, fullName: true } } },
    });

    const targets = candidates.filter((b) => {
      if (Array.isArray(buyerIds) && buyerIds.length > 0) return b.assignedEmployeeId !== emp.id;
      const m = matchBuyerToFieldArea(b, [area]);
      return (b.fieldAreaId === area.id || m.matchedArea?.id === area.id) && b.assignedEmployeeId !== emp.id;
    });

    if (targets.length === 0) {
      return res.json({ message: 'No eligible customers to transfer in this area.', transferredCount: 0 });
    }

    const cleanReason = reason?.trim() || `Area owner reassignment for "${area.name}" to ${emp.fullName}`;
    await prisma.$transaction(async (tx) => {
      for (const b of targets) {
        await applyBuyerOwnershipChangeTx(tx, {
          buyer: b,
          newEmployee: emp,
          fieldAreaId: area.id,
          actor: { id: req.user?.id, name: req.user?.name },
          transferType: 'AREA_REASSIGN',
          reason: cleanReason,
          transferNotes: `Reassigned via Area Management (${area.name})`,
        });
      }
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'AREA_CUSTOMERS_REASSIGNED',
      entityType: 'FIELD_WORK',
      entityId: area.id,
      details: `Transferred ${targets.length} customer(s) in "${area.name}" to ${emp.fullName} (${emp.employeeId})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'BUYER_UPDATED', entityId: area.id, metadata: { action: 'AREA_REASSIGN', employeeId: emp.id } });
    return res.json({
      message: `Transferred ${targets.length} customer(s) in "${area.name}" to ${emp.fullName}.`,
      transferredCount: targets.length,
    });
  } catch (err: any) {
    console.error('reassignAreaCustomers error:', err);
    return res.status(500).json({ error: err.message || 'Failed to reassign area customers' });
  }
}

export async function getAreaAssignmentHistory(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Admin authorization required' });
    }
    const { areaId } = req.query as { areaId?: string };

    const [history, employees, areas, buyers] = await Promise.all([
      prisma.fieldAreaAssignmentHistory.findMany({
        where: areaId && areaId !== 'ALL' ? { areaId } : undefined,
        include: { area: { select: { id: true, name: true, district: true } } },
        orderBy: { changedAt: 'desc' },
        take: 250,
      }),
      prisma.employee.findMany({
        where: { status: 'ACTIVE', OR: [{ isSalesEmployee: true }, { fieldAreaAssignments: { some: { isActive: true } } }] },
        select: {
          id: true,
          employeeId: true,
          fullName: true,
          designation: true,
          department: true,
          fieldAreaAssignments: {
            where: { isActive: true },
            include: { area: { select: { id: true, name: true, district: true } } },
          },
          _count: { select: { assignedBuyers: true } },
        },
        orderBy: { fullName: 'asc' },
      }),
      prisma.fieldArea.findMany({
        where: { isActive: true },
        include: {
          assignments: {
            where: { isActive: true },
            include: { employee: { select: { id: true, employeeId: true, fullName: true, status: true } } },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.buyerProfile.findMany({
        select: { id: true, area: true, villageTown: true, city: true, mandal: true, district: true, address: true, fieldAreaId: true, assignedEmployeeId: true },
      }),
    ]);

    const conflicts = areas
      .map((a) => ({ area: a, res: resolveResponsibleEmployeeForArea(a) }))
      .filter((x) => x.res.hasConflict || x.res.status === 'UNASSIGNED_AREA')
      .map((x) => ({
        areaId: x.area.id,
        areaName: x.area.name,
        district: x.area.district,
        issueType: x.res.hasConflict ? 'CONFLICT' : 'UNASSIGNED_AREA',
        employees: x.res.activeEmployees,
      }));

    // Count buyers per employee per area
    const employeeAllocations = employees.map((e) => ({
      id: e.id,
      employeeId: e.employeeId,
      fullName: e.fullName,
      designation: e.designation,
      department: e.department,
      assignedBuyersCount: e._count.assignedBuyers,
      areas: e.fieldAreaAssignments.map((fa) => ({
        assignmentId: fa.id,
        areaId: fa.area.id,
        areaName: fa.area.name,
        district: fa.area.district,
        isPrimary: fa.isPrimary,
        assignedAt: fa.assignedAt,
        customersInArea: buyers.filter((b) => b.fieldAreaId === fa.area.id).length,
      })),
    }));

    return res.json({ history, employeeAllocations, conflicts });
  } catch (err: any) {
    console.error('getAreaAssignmentHistory error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load area assignment history' });
  }
}

// ==========================================
// 2. LOCAL SELLERS & LEADS REGISTRATION
// ==========================================

export async function getFieldSellers(req: AuthRequest, res: Response) {
  try {
    const userRole = req.user?.role;
    const userId = req.user?.id;
    const { areaId, stage, search } = req.query;

    const where: any = {};

    if (userRole === 'EMPLOYEE' && userId) {
      const emp = await getEmployeeForUser(userId);
      if (!emp) return res.json([]);

      // Employee can see sellers registered by them or within their assigned areas
      const myAreas = await prisma.fieldAreaAssignment.findMany({
        where: { employeeId: emp.id, isActive: true },
        select: { areaId: true },
      });
      const areaIds = myAreas.map((a) => a.areaId);

      where.OR = [
        { registeredEmployeeId: emp.id },
        { areaId: { in: areaIds } },
      ];
    }

    if (areaId && typeof areaId === 'string' && areaId !== 'ALL') {
      where.areaId = areaId;
    }

    if (stage && typeof stage === 'string' && stage !== 'ALL') {
      where.stage = stage;
    }

    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { shopName: { contains: q, mode: 'insensitive' } },
            { ownerName: { contains: q, mode: 'insensitive' } },
            { mobile: { contains: q } },
            { sellerCode: { contains: q, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const sellers = await prisma.fieldSeller.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        area: true,
        registeredEmployee: {
          select: { id: true, fullName: true, employeeId: true, email: true },
        },
        visits: {
          orderBy: { visitDate: 'desc' },
          take: 3,
        },
        feedbacks: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    const formattedSellers = sellers.map((s) => ({
      ...s,
      mobileNumber: s.mobile,
      whatsappNumber: s.whatsapp,
      shopAddress: s.address,
      conversionStage: s.stage,
      registeredBy: s.registeredEmployee
        ? {
            id: s.registeredEmployee.id,
            name: s.registeredEmployee.fullName,
            fullName: s.registeredEmployee.fullName,
            employeeCode: s.registeredEmployee.employeeId,
          }
        : null,
      ordersCount: s.purchaseCount,
      totalPurchaseAmount: Number(s.totalPurchaseValue || 0),
    }));

    return res.json(formattedSellers);
  } catch (err: any) {
    console.error('Error fetching field sellers:', err);
    return res.status(500).json({ error: 'Failed to fetch sellers' });
  }
}

export async function createFieldSeller(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    const userRole = req.user?.role;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const {
      shopName,
      ownerName,
      mobile,
      whatsapp,
      address,
      areaId,
      businessType = 'RETAILER',
      fruitsInterested = [],
      estMonthlyQtyKg,
      estMonthlyValue,
      interestLevel = 'WARM',
      notes,
    } = req.body;

    const rawMobile = mobile || req.body.mobileNumber;
    const rawOwner = ownerName || req.body.ownerName;
    const rawWa = whatsapp || req.body.whatsappNumber;
    const rawAddress = address || req.body.shopAddress;
    const rawQty = estMonthlyQtyKg ?? req.body.estimatedMonthlyQty;
    const rawVal = estMonthlyValue ?? req.body.estimatedMonthlyValue;

    // Validation
    if (!shopName?.trim()) return res.status(400).json({ error: 'Shop name is required' });
    if (!rawMobile?.trim()) return res.status(400).json({ error: 'Mobile number is required' });
    if (!areaId) return res.status(400).json({ error: 'Assigned Area is required' });

    const cleanMobile = rawMobile.trim().replace(/\D/g, '').slice(-10);
    if (cleanMobile.length < 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number' });
    }

    // Duplicate check
    const existingSeller = await prisma.fieldSeller.findFirst({
      where: {
        mobile: { contains: cleanMobile },
      },
      include: {
        registeredEmployee: true,
        area: true,
      },
    });

    if (existingSeller) {
      return res.status(400).json({
        error: `Seller with mobile ${cleanMobile} already registered: '${existingSeller.shopName}' in ${existingSeller.area?.name || 'area'} by ${existingSeller.registeredEmployee?.fullName || 'Staff'}.`,
        isDuplicate: true,
        existingSeller,
      });
    }

    // Role check: If EMPLOYEE, verify area is assigned to them
    let targetEmployeeId = '';
    if (userRole === 'EMPLOYEE') {
      const emp = await getEmployeeForUser(userId);
      if (!emp) return res.status(400).json({ error: 'Employee profile not found' });
      targetEmployeeId = emp.id;

      // Verify area is assigned to this employee
      const assigned = await prisma.fieldAreaAssignment.findFirst({
        where: {
          employeeId: emp.id,
          areaId,
          isActive: true,
        },
      });

      if (!assigned) {
        return res.status(403).json({
          error: 'You are only authorized to register sellers inside your allocated territories.',
        });
      }
    } else {
      // Admin registering: allow assigning to selected employee or admin's choice
      targetEmployeeId = req.body.registeredEmployeeId;
      if (!targetEmployeeId) {
        const firstEmp = await prisma.employee.findFirst();
        targetEmployeeId = firstEmp?.id || '';
      }
    }

    // Generate Seller Code
    const count = await prisma.fieldSeller.count();
    const sellerCode = `FSL-${String(count + 1).padStart(3, '0')}`;

    const newSeller = await prisma.fieldSeller.create({
      data: {
        sellerCode,
        shopName: shopName.trim(),
        ownerName: (rawOwner || 'Owner').trim(),
        mobile: cleanMobile,
        whatsapp: rawWa ? rawWa.trim().replace(/\D/g, '').slice(-10) : cleanMobile,
        address: rawAddress ? rawAddress.trim() : 'Local Market',
        areaId,
        businessType: String(businessType).toUpperCase(),
        fruitsInterested: JSON.stringify(Array.isArray(fruitsInterested) ? fruitsInterested : [fruitsInterested]),
        estMonthlyQtyKg: rawQty ? Number(rawQty) : null,
        estMonthlyValue: rawVal ? Number(rawVal) : null,
        interestLevel: String(interestLevel).toUpperCase(),
        stage: 'REGISTERED',
        registeredEmployeeId: targetEmployeeId,
        isVerified: userRole === 'ADMIN',
        verifiedById: userRole === 'ADMIN' ? userId : null,
        verifiedAt: userRole === 'ADMIN' ? new Date() : null,
        notes: notes ? notes.trim() : null,
      },
      include: {
        area: true,
        registeredEmployee: true,
      },
    });

    // If Admin registered, award 10 points immediately; if Employee registered, points are awarded on Admin verification
    if (userRole === 'ADMIN') {
      const config = await prisma.fieldScoringConfig.findFirst();
      const points = config?.newSellerRegPoints || 10;
      const currentMonth = new Date().toISOString().slice(0, 7);

      await prisma.fieldPerformancePoint.create({
        data: {
          employeeId: targetEmployeeId,
          points,
          actionType: 'NEW_SELLER_REG',
          referenceId: newSeller.id,
          reason: `Verified registration of seller: ${newSeller.shopName} (${newSeller.sellerCode})`,
          monthYear: currentMonth,
          awardedById: userId,
        },
      });
    }

    await createAuditLog({
      userId,
      userName: req.user?.name || 'Staff',
      userRole: userRole || 'EMPLOYEE',
      action: 'FIELD_SELLER_REGISTERED',
      entityType: 'FIELD_WORK',
      entityId: newSeller.id,
      details: `Registered new fruit seller ${newSeller.shopName} (${newSeller.sellerCode}) in ${newSeller.area.name}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_SELLER_REGISTERED', entityId: newSeller.id });
    return res.status(201).json(newSeller);
  } catch (err: any) {
    console.error('Error creating field seller:', err);
    return res.status(500).json({ error: err.message || 'Failed to register seller' });
  }
}

export async function verifyFieldSeller(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin authorization required to verify sellers' });
    }

    const { id } = req.params;
    const seller = await prisma.fieldSeller.findUnique({
      where: { id },
      include: { registeredEmployee: true },
    });

    if (!seller) return res.status(404).json({ error: 'Seller not found' });
    if (seller.isVerified) {
      return res.json({ message: 'Seller is already verified', seller });
    }

    const updated = await prisma.fieldSeller.update({
      where: { id },
      data: {
        isVerified: true,
        verifiedById: req.user?.id,
        verifiedAt: new Date(),
        stage: seller.stage === 'LEAD_IDENTIFIED' ? 'REGISTERED' : seller.stage,
      },
    });

    // Award 10 points to registering employee
    const config = await prisma.fieldScoringConfig.findFirst();
    const pts = config?.newSellerRegPoints || 10;
    const currentMonth = new Date().toISOString().slice(0, 7);

    await prisma.fieldPerformancePoint.create({
      data: {
        employeeId: seller.registeredEmployeeId,
        points: pts,
        actionType: 'NEW_SELLER_REG',
        referenceId: seller.id,
        reason: `Verified registration of seller: ${seller.shopName} (${seller.sellerCode})`,
        monthYear: currentMonth,
        awardedById: req.user?.id,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'FIELD_SELLER_VERIFIED',
      entityType: 'FIELD_WORK',
      entityId: id,
      details: `Admin verified seller ${seller.shopName}. Awarded ${pts} pts to ${seller.registeredEmployee.fullName}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_SELLER_VERIFIED', entityId: id });
    return res.json(updated);
  } catch (err: any) {
    console.error('Error verifying field seller:', err);
    return res.status(500).json({ error: 'Failed to verify seller' });
  }
}

// ==========================================
// 3. RECORD FIELD VISITS
// ==========================================

export async function getFieldVisits(req: AuthRequest, res: Response) {
  try {
    const userRole = req.user?.role;
    const userId = req.user?.id;
    const { sellerId, employeeId } = req.query;

    const where: any = {};
    if (sellerId && typeof sellerId === 'string') {
      where.sellerId = sellerId;
    }

    if (userRole === 'EMPLOYEE' && userId) {
      const emp = await getEmployeeForUser(userId);
      if (!emp) return res.json([]);
      where.employeeId = emp.id;
    } else if (employeeId && typeof employeeId === 'string') {
      where.employeeId = employeeId;
    }

    const visits = await prisma.fieldVisit.findMany({
      where,
      orderBy: { visitDate: 'desc' },
      include: {
        seller: true,
        employee: {
          select: { id: true, fullName: true, employeeId: true },
        },
        area: true,
      },
    });

    return res.json(visits);
  } catch (err: any) {
    console.error('Error fetching field visits:', err);
    return res.status(500).json({ error: 'Failed to fetch field visits' });
  }
}

export async function createFieldVisit(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const emp = await getEmployeeForUser(userId);
    if (!emp && req.user?.role !== 'ADMIN') {
      return res.status(400).json({ error: 'Employee profile not found' });
    }

    const targetEmployeeId = emp ? emp.id : req.body.employeeId;
    const {
      sellerId,
      visitDate,
      purpose,
      visitPurpose,
      discussionSummary,
      fruitsDiscussed,
      customerRequirements,
      feedbackText,
      sellerFeedback,
      nextFollowUpDate,
      status = 'INTERESTED',
      visitStatus,
    } = req.body;

    const finalPurpose = (purpose || visitPurpose || 'Product Demonstration & Discussion').trim();
    const finalDiscussion = (discussionSummary || 'Discussion completed with shop owner').trim();
    const finalStatus = String(visitStatus || status || 'INTERESTED').toUpperCase();
    const finalFeedback = (feedbackText || sellerFeedback || '').trim() || null;

    if (!finalPurpose) return res.status(400).json({ error: 'Visit purpose is required' });
    if (!finalDiscussion) {
      return res.status(400).json({ error: 'Discussion summary is required' });
    }

    // Photo is strictly mandatory
    const uploadedFile = (req.files && Array.isArray(req.files) && req.files.length > 0)
      ? req.files[0]
      : req.file;

    const photoUrl = uploadedFile ? `/uploads/${uploadedFile.filename}` : req.body.photoUrl;

    if (!photoUrl) {
      return res.status(400).json({
        error: 'Shop / Visit photo is strictly mandatory. Please capture or upload a photo of the shop visit.',
      });
    }

    // Resolve seller: either selected from dropdown or manually entered
    let targetSellerId = sellerId;

    if (!targetSellerId) {
      const manualShopName = req.body.manualShopName || req.body.shopName;
      const manualOwner = req.body.manualOwner || req.body.ownerName;
      const manualMobile = req.body.manualMobile || req.body.mobileNumber;
      const manualAreaId = req.body.manualAreaId || req.body.areaId;

      if (!manualShopName?.trim()) {
        return res.status(400).json({ error: 'Please choose an existing seller or enter shop name manually.' });
      }

      let cleanMob = manualMobile ? manualMobile.trim().replace(/\D/g, '').slice(-10) : '';
      let existing = null;
      if (cleanMob && cleanMob.length >= 10) {
        existing = await prisma.fieldSeller.findFirst({
          where: { mobile: cleanMob },
        });
      }

      if (existing) {
        targetSellerId = existing.id;
      } else {
        // Resolve area
        let resolvedAreaId = manualAreaId;
        if (!resolvedAreaId) {
          const firstAss = await prisma.fieldAreaAssignment.findFirst({
            where: { employeeId: targetEmployeeId, isActive: true },
          });
          resolvedAreaId = firstAss?.areaId;
        }

        if (!resolvedAreaId) {
          const firstArea = await prisma.fieldArea.findFirst();
          resolvedAreaId = firstArea?.id;
        }

        const count = await prisma.fieldSeller.count();
        const sellerCode = `FSL-${String(count + 1).padStart(3, '0')}`;

        const createdSeller = await prisma.fieldSeller.create({
          data: {
            sellerCode,
            shopName: manualShopName.trim(),
            ownerName: manualOwner ? manualOwner.trim() : 'Owner',
            mobile: cleanMob || `TEMP-${Date.now().toString().slice(-8)}`,
            whatsapp: cleanMob || null,
            address: req.body.manualAddress || req.body.address || 'Local Market Area',
            areaId: resolvedAreaId!,
            businessType: req.body.businessType || 'RETAILER',
            stage: 'INTERESTED',
            registeredEmployeeId: targetEmployeeId,
            isVerified: false,
          },
        });
        targetSellerId = createdSeller.id;
      }
    }

    const seller = await prisma.fieldSeller.findUnique({
      where: { id: targetSellerId },
    });
    if (!seller) return res.status(404).json({ error: 'Seller not found' });

    // Check if this is the employee's FIRST visit to this seller (unique visit check)
    const prevVisits = await prisma.fieldVisit.count({
      where: {
        sellerId: targetSellerId,
        employeeId: targetEmployeeId,
      },
    });

    const isFirstUniqueVisit = prevVisits === 0;
    const config = await prisma.fieldScoringConfig.findFirst();
    const visitPoints = isFirstUniqueVisit ? config?.uniqueVisitPoints || 5 : 0;

    const visit = await prisma.fieldVisit.create({
      data: {
        sellerId: targetSellerId,
        employeeId: targetEmployeeId,
        areaId: seller.areaId,
        visitDate: visitDate ? new Date(visitDate) : new Date(),
        purpose: finalPurpose,
        discussionSummary: finalDiscussion,
        fruitsDiscussed: fruitsDiscussed ? String(fruitsDiscussed).trim() : null,
        customerRequirements: customerRequirements ? String(customerRequirements).trim() : null,
        feedbackText: finalFeedback,
        nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
        status: finalStatus,
        photoUrl,
        isVerified: true,
        pointsAwarded: visitPoints,
      },
      include: {
        seller: true,
        employee: true,
        area: true,
      },
    });

    // Update seller stage based on visit outcome
    let nextStage = seller.stage;
    if (status === 'CONVERTED') {
      nextStage = seller.purchaseCount > 0 ? 'REPEAT_CUSTOMER' : 'FIRST_PURCHASE';
    } else if (status === 'INTERESTED' && seller.stage === 'LEAD_IDENTIFIED') {
      nextStage = 'INTERESTED';
    } else if (status === 'FOLLOW_UP_REQUIRED') {
      nextStage = 'FOLLOW_UP';
    }

    await prisma.fieldSeller.update({
      where: { id: targetSellerId },
      data: {
        stage: nextStage,
        interestLevel: status === 'NOT_INTERESTED' ? 'COLD' : seller.interestLevel,
      },
    });

    // Award unique visit points if applicable
    if (visitPoints > 0) {
      const currentMonth = new Date().toISOString().slice(0, 7);
      await prisma.fieldPerformancePoint.create({
        data: {
          employeeId: targetEmployeeId,
          points: visitPoints,
          actionType: 'UNIQUE_VISIT',
          referenceId: visit.id,
          reason: `Approved unique field visit to: ${seller.shopName}`,
          monthYear: currentMonth,
          awardedById: req.user?.id,
        },
      });
    }

    await createAuditLog({
      userId,
      userName: req.user?.name || 'Staff',
      userRole: req.user?.role || 'EMPLOYEE',
      action: 'FIELD_VISIT_RECORDED',
      entityType: 'FIELD_WORK',
      entityId: visit.id,
      details: `Recorded visit to ${seller.shopName} (${seller.sellerCode}) by ${emp?.fullName || 'Staff'}`,
      ipAddress: req.ip,
    });

    // Auto-increment today's active FieldWorkTarget progress for this employee & area
    try {
      const bizDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        visitDate ? new Date(visitDate) : new Date()
      );
      await prisma.fieldWorkTarget.updateMany({
        where: {
          employeeId: targetEmployeeId,
          areaId: seller.areaId,
          targetDate: bizDate,
          status: { in: ['PENDING', 'IN_PROGRESS'] },
        },
        data: {
          completedShops: { increment: 1 },
          status: 'IN_PROGRESS',
        },
      });
    } catch (targetErr) {
      console.warn('Could not auto-increment fieldWorkTarget:', targetErr);
    }

    notifyLiveSync({ type: 'FIELD_VISIT_RECORDED', entityId: visit.id });
    return res.status(201).json(visit);
  } catch (err: any) {
    console.error('Error recording field visit:', err);
    return res.status(500).json({ error: err.message || 'Failed to record field visit' });
  }
}

// ==========================================
// 4. DAILY FIELD WORK REPORTS
// ==========================================

export async function getDailyFieldReports(req: AuthRequest, res: Response) {
  try {
    const userRole = req.user?.role;
    const userId = req.user?.id;
    const { employeeId, status, date } = req.query;

    const where: any = {};
    if (userRole === 'EMPLOYEE' && userId) {
      const emp = await getEmployeeForUser(userId);
      if (!emp) return res.json([]);
      where.employeeId = emp.id;
    } else if (employeeId && typeof employeeId === 'string' && employeeId !== 'ALL') {
      where.employeeId = employeeId;
    }

    if (status && typeof status === 'string' && status !== 'ALL') {
      where.status = status;
    }

    if (date && typeof date === 'string') {
      where.reportDate = new Date(date);
    }

    const reports = await prisma.dailyFieldReport.findMany({
      where,
      orderBy: { reportDate: 'desc' },
      include: {
        employee: {
          select: { id: true, fullName: true, employeeId: true, email: true },
        },
        area: true,
      },
    });

    const formattedReports = reports.map((r) => ({
      ...r,
      shopsVisitedCount: r.shopsVisited,
      sellersContactedCount: r.newSellersContacted,
      sellersRegisteredCount: r.sellersRegistered,
      interestedSellersCount: r.interestedSellers,
      followUpsCompletedCount: r.followUpsCompleted,
      conversionsCount: r.purchaseConversions,
      status: r.status === 'PENDING_APPROVAL' ? 'PENDING' : r.status,
    }));

    return res.json(formattedReports);
  } catch (err: any) {
    console.error('Error fetching daily reports:', err);
    return res.status(500).json({ error: 'Failed to fetch daily field reports' });
  }
}

export async function submitDailyFieldReport(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const emp = await getEmployeeForUser(userId);
    if (!emp && req.user?.role !== 'ADMIN') {
      return res.status(400).json({ error: 'Employee record not found' });
    }

    const targetEmployeeId = emp ? emp.id : req.body.employeeId;
    const {
      reportDate,
      areaId,
      shopsVisited = 0,
      newSellersContacted = 0,
      sellersRegistered = 0,
      interestedSellers = 0,
      followUpsCompleted = 0,
      purchaseConversions = 0,
      majorAchievements,
      problemsFaced,
      tomorrowPlan,
    } = req.body;

    if (!areaId) return res.status(400).json({ error: 'Area is required' });

    const cleanDate = reportDate ? new Date(reportDate) : new Date();

    const shops = req.body.shopsVisited ?? req.body.shopsVisitedCount ?? 0;
    const contacted = req.body.newSellersContacted ?? req.body.sellersContactedCount ?? 0;
    const registered = req.body.sellersRegistered ?? req.body.sellersRegisteredCount ?? 0;
    const interested = req.body.interestedSellers ?? req.body.interestedSellersCount ?? 0;
    const followups = req.body.followUpsCompleted ?? req.body.followUpsCompletedCount ?? 0;
    const conversions = req.body.purchaseConversions ?? req.body.conversionsCount ?? 0;

    const report = await prisma.dailyFieldReport.upsert({
      where: {
        employeeId_reportDate_areaId: {
          employeeId: targetEmployeeId,
          reportDate: cleanDate,
          areaId,
        },
      },
      update: {
        shopsVisited: Number(shops) || 0,
        newSellersContacted: Number(contacted) || 0,
        sellersRegistered: Number(registered) || 0,
        interestedSellers: Number(interested) || 0,
        followUpsCompleted: Number(followups) || 0,
        purchaseConversions: Number(conversions) || 0,
        majorAchievements: majorAchievements ? String(majorAchievements).trim() : null,
        problemsFaced: problemsFaced ? String(problemsFaced).trim() : null,
        tomorrowPlan: tomorrowPlan ? String(tomorrowPlan).trim() : null,
        status: 'PENDING_APPROVAL',
      },
      create: {
        employeeId: targetEmployeeId,
        reportDate: cleanDate,
        areaId,
        shopsVisited: Number(shops) || 0,
        newSellersContacted: Number(contacted) || 0,
        sellersRegistered: Number(registered) || 0,
        interestedSellers: Number(interested) || 0,
        followUpsCompleted: Number(followups) || 0,
        purchaseConversions: Number(conversions) || 0,
        majorAchievements: majorAchievements ? String(majorAchievements).trim() : null,
        problemsFaced: problemsFaced ? String(problemsFaced).trim() : null,
        tomorrowPlan: tomorrowPlan ? String(tomorrowPlan).trim() : null,
        status: 'PENDING_APPROVAL',
      },
      include: {
        employee: true,
        area: true,
      },
    });

    await createAuditLog({
      userId,
      userName: req.user?.name || 'Staff',
      userRole: req.user?.role || 'EMPLOYEE',
      action: 'DAILY_REPORT_SUBMITTED',
      entityType: 'FIELD_WORK',
      entityId: report.id,
      details: `Submitted daily field report for ${report.area.name} on ${cleanDate.toLocaleDateString('en-GB')}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'DAILY_FIELD_REPORT_SUBMITTED', entityId: report.id });
    return res.status(201).json(report);
  } catch (err: any) {
    console.error('Error submitting daily field report:', err);
    return res.status(500).json({ error: err.message || 'Failed to submit report' });
  }
}

export async function reviewDailyFieldReport(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin approval required' });
    }

    const { id } = req.params;
    const { status, reviewComments } = req.body;

    if (!['APPROVED', 'REJECTED'].includes(status)) {
      return res.status(400).json({ error: "Status must be 'APPROVED' or 'REJECTED'" });
    }

    const report = await prisma.dailyFieldReport.findUnique({
      where: { id },
      include: { employee: true, area: true },
    });

    if (!report) return res.status(404).json({ error: 'Report not found' });

    const config = await prisma.fieldScoringConfig.findFirst();
    const points = status === 'APPROVED' ? config?.dailyReportPoints || 5 : 0;

    const updated = await prisma.dailyFieldReport.update({
      where: { id },
      data: {
        status,
        reviewedById: req.user?.id,
        reviewedAt: new Date(),
        reviewComments: reviewComments ? String(reviewComments).trim() : null,
        pointsAwarded: points,
      },
    });

    // If approved, award points
    if (status === 'APPROVED' && points > 0) {
      const currentMonth = new Date().toISOString().slice(0, 7);
      await prisma.fieldPerformancePoint.create({
        data: {
          employeeId: report.employeeId,
          points,
          actionType: 'DAILY_REPORT',
          referenceId: report.id,
          reason: `Approved Daily Field Work Report for ${report.area.name} (${new Date(report.reportDate).toLocaleDateString('en-GB')})`,
          monthYear: currentMonth,
          awardedById: req.user?.id,
        },
      });
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: status === 'APPROVED' ? 'DAILY_REPORT_APPROVED' : 'DAILY_REPORT_REJECTED',
      entityType: 'FIELD_WORK',
      entityId: id,
      details: `${status} daily field report of ${report.employee.fullName} for ${report.area.name} with ${points} pts awarded`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'DAILY_FIELD_REPORT_REVIEWED', entityId: id });
    return res.json(updated);
  } catch (err: any) {
    console.error('Error reviewing daily field report:', err);
    return res.status(500).json({ error: 'Failed to review daily report' });
  }
}

// ==========================================
// 5. SELLER CONVERSION & REAL PURCHASE LINKING
// ==========================================

export async function linkPurchaseConversion(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin permission required to verify and link purchases' });
    }

    const { sellerId, orderId, purchaseAmount } = req.body;
    if (!sellerId) return res.status(400).json({ error: 'sellerId is required' });

    const seller = await prisma.fieldSeller.findUnique({
      where: { id: sellerId },
      include: { registeredEmployee: true },
    });
    if (!seller) return res.status(404).json({ error: 'Seller not found' });

    let verifiedAmount = Number(purchaseAmount) || 0;

    // Link real PurchaseOrder/CustomerDue if orderId is provided
    if (orderId) {
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: orderId },
      });
      if (po) {
        verifiedAmount = Number(po.grandTotal || po.subtotal || 0);
      }
    }

    if (verifiedAmount <= 0) {
      return res.status(400).json({
        error: 'A verified purchase transaction with positive amount is required to record conversion',
      });
    }

    const isFirstTime = seller.purchaseCount === 0;
    const config = await prisma.fieldScoringConfig.findFirst();
    const pointsToAward = isFirstTime
      ? config?.firstPurchasePoints || 50
      : config?.repeatPurchasePoints || 20;

    const newPurchaseCount = seller.purchaseCount + 1;
    const newTotalPurchaseVal = Number(seller.totalPurchaseValue || 0) + verifiedAmount;
    const newStage = isFirstTime ? 'FIRST_PURCHASE' : 'REPEAT_CUSTOMER';

    const updatedSeller = await prisma.fieldSeller.update({
      where: { id: sellerId },
      data: {
        stage: newStage,
        purchaseCount: newPurchaseCount,
        totalPurchaseValue: newTotalPurchaseVal,
        firstPurchaseDate: isFirstTime ? new Date() : seller.firstPurchaseDate,
        firstPurchaseAmount: isFirstTime ? verifiedAmount : seller.firstPurchaseAmount,
        lastPurchaseDate: new Date(),
        isVerified: true,
      },
    });

    // Award Points to the Employee who converted the seller
    const currentMonth = new Date().toISOString().slice(0, 7);
    await prisma.fieldPerformancePoint.create({
      data: {
        employeeId: seller.registeredEmployeeId,
        points: pointsToAward,
        actionType: isFirstTime ? 'FIRST_PURCHASE' : 'REPEAT_PURCHASE',
        referenceId: seller.id,
        reason: `${isFirstTime ? 'First-time purchasing conversion' : 'Repeat customer conversion'}: ${seller.shopName} (₹${verifiedAmount.toLocaleString('en-IN')})`,
        monthYear: currentMonth,
        awardedById: req.user?.id,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'FIELD_SELLER_CONVERSION_VERIFIED',
      entityType: 'FIELD_WORK',
      entityId: sellerId,
      details: `Verified purchase conversion of ${seller.shopName} (₹${verifiedAmount.toLocaleString('en-IN')}). Awarded ${pointsToAward} pts to ${seller.registeredEmployee.fullName}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_SELLER_CONVERTED', entityId: sellerId });
    return res.json({
      ...updatedSeller,
      pointsAwarded: pointsToAward,
      conversionStage: newStage,
    });
  } catch (err: any) {
    console.error('Error linking purchase conversion:', err);
    return res.status(500).json({ error: err.message || 'Failed to record purchase conversion' });
  }
}

// ==========================================
// 6. PERFORMANCE, POINTS & LEADERBOARD
// ==========================================

export async function getPointsAndLeaderboard(req: AuthRequest, res: Response) {
  try {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const dateObj = new Date();
    dateObj.setMonth(dateObj.getMonth() - 1);
    const prevMonth = dateObj.toISOString().slice(0, 7);

    // Fetch all active employees
    const employees = await prisma.employee.findMany({
      where: { status: 'ACTIVE' },
      include: {
        performancePoints: true,
        registeredSellers: true,
        fieldAreaAssignments: {
          where: { isActive: true },
          include: { area: true },
        },
      },
    });

    const leaderboard = employees.map((emp) => {
      const allPoints = emp.performancePoints || [];
      const currentMonthPoints = allPoints
        .filter((p) => p.monthYear === currentMonth)
        .reduce((sum, p) => sum + p.points, 0);

      const prevMonthPoints = allPoints
        .filter((p) => p.monthYear === prevMonth)
        .reduce((sum, p) => sum + p.points, 0);

      const totalAllTimePoints = allPoints.reduce((sum, p) => sum + p.points, 0);

      const sellers = emp.registeredSellers || [];
      const convertedSellers = sellers.filter((s) => s.purchaseCount > 0);
      const totalPurchaseVal = convertedSellers.reduce(
        (sum, s) => sum + Number(s.totalPurchaseValue || 0),
        0
      );

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeId,
        fullName: emp.fullName,
        email: emp.email,
        assignedAreas: emp.fieldAreaAssignments.map((a) => a.area.name),
        currentMonthPoints,
        prevMonthPoints,
        totalAllTimePoints,
        sellersRegistered: sellers.length,
        sellersConverted: convertedSellers.length,
        totalPurchaseValueGenerated: totalPurchaseVal,
      };
    });

    // Sort descending by current month points
    leaderboard.sort((a, b) => b.currentMonthPoints - a.currentMonthPoints);

    // Assign rank
    const rankedLeaderboard = leaderboard.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    return res.json({
      currentMonth,
      prevMonth,
      leaderboard: rankedLeaderboard,
    });
  } catch (err: any) {
    console.error('Error fetching points leaderboard:', err);
    return res.status(500).json({ error: 'Failed to fetch leaderboard' });
  }
}

export async function getMyPerformancePoints(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const emp = await getEmployeeForUser(userId);
    if (!emp) return res.json({ points: [], currentMonthPoints: 0, prevMonthPoints: 0 });

    const currentMonth = new Date().toISOString().slice(0, 7);
    const dateObj = new Date();
    dateObj.setMonth(dateObj.getMonth() - 1);
    const prevMonth = dateObj.toISOString().slice(0, 7);

    const points = await prisma.fieldPerformancePoint.findMany({
      where: { employeeId: emp.id },
      orderBy: { createdAt: 'desc' },
    });

    const currentMonthPoints = points
      .filter((p) => p.monthYear === currentMonth)
      .reduce((sum, p) => sum + p.points, 0);

    const prevMonthPoints = points
      .filter((p) => p.monthYear === prevMonth)
      .reduce((sum, p) => sum + p.points, 0);

    // Target for current month
    const target = await prisma.employeeMonthlyTarget.findUnique({
      where: {
        employeeId_monthYear: {
          employeeId: emp.id,
          monthYear: currentMonth,
        },
      },
    });

    return res.json({
      employeeId: emp.id,
      employeeName: emp.fullName,
      currentMonth,
      currentMonthPoints,
      prevMonthPoints,
      totalPoints: currentMonthPoints,
      targetPoints: target?.targetPoints || 500,
      pointsHistory: points,
      history: points,
    });
  } catch (err: any) {
    console.error('Error fetching my performance points:', err);
    return res.status(500).json({ error: 'Failed to fetch points' });
  }
}

export async function adjustPointsManually(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin permission required to adjust points' });
    }

    const { employeeId, points, reason, monthYear } = req.body;
    if (!employeeId || typeof points !== 'number') {
      return res.status(400).json({ error: 'employeeId and numeric points are required' });
    }
    if (!reason?.trim()) {
      return res.status(400).json({ error: 'Audit reason is mandatory for manual point adjustments' });
    }

    const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const currentMonth = monthYear || new Date().toISOString().slice(0, 7);

    const adjustment = await prisma.fieldPerformancePoint.create({
      data: {
        employeeId,
        points,
        actionType: 'MANUAL_ADJUSTMENT',
        reason: reason.trim(),
        monthYear: currentMonth,
        awardedById: req.user?.id,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: 'ADMIN',
      action: 'MANUAL_POINT_ADJUSTMENT',
      entityType: 'FIELD_WORK',
      entityId: adjustment.id,
      details: `Admin adjusted ${points} pts for ${emp.fullName}. Reason: ${reason.trim()}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'FIELD_POINTS_UPDATED', entityId: employeeId });
    return res.json(adjustment);
  } catch (err: any) {
    console.error('Error adjusting points:', err);
    return res.status(500).json({ error: 'Failed to adjust points' });
  }
}

// ==========================================
// 7. DASHBOARD METRICS & KPI AGGREGATIONS
// ==========================================

export async function getEmployeeFieldDashboard(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const emp = await getEmployeeForUser(userId);
    if (!emp) {
      return res.status(404).json({ error: 'Employee profile not found' });
    }

    const currentMonth = new Date().toISOString().slice(0, 7);

    // 1. Assigned Areas
    const assignments = await prisma.fieldAreaAssignment.findMany({
      where: { employeeId: emp.id, isActive: true },
      include: { area: true },
    });
    const totalAssignedAreas = assignments.length;
    const areaIds = assignments.map((a) => a.areaId);

    // 2. Visits & Unique Areas Visited
    const visits = await prisma.fieldVisit.findMany({
      where: { employeeId: emp.id },
      include: { seller: true, area: true },
      orderBy: { visitDate: 'desc' },
    });
    const uniqueAreasVisited = new Set(visits.map((v) => v.areaId)).size;

    // 3. Sellers
    const sellers = await prisma.fieldSeller.findMany({
      where: { registeredEmployeeId: emp.id },
      include: { area: true },
    });

    const totalSellersContacted = sellers.length;
    const verifiedSellers = sellers.filter((s) => s.isVerified).length;
    const firstTimePurchasers = sellers.filter((s) => s.purchaseCount === 1).length;
    const repeatPurchasers = sellers.filter((s) => s.purchaseCount > 1).length;
    const totalVerifiedPurchaseValue = sellers.reduce(
      (sum, s) => sum + Number(s.totalPurchaseValue || 0),
      0
    );

    // 4. Points
    const points = await prisma.fieldPerformancePoint.findMany({
      where: { employeeId: emp.id },
    });
    const monthlyPoints = points
      .filter((p) => p.monthYear === currentMonth)
      .reduce((sum, p) => sum + p.points, 0);

    // 5. Follow-ups pending
    const upcomingFollowUps = await prisma.fieldVisit.findMany({
      where: {
        employeeId: emp.id,
        nextFollowUpDate: { gte: new Date(Date.now() - 86400000 * 2) },
      },
      include: { seller: true, area: true },
      orderBy: { nextFollowUpDate: 'asc' },
      take: 5,
    });

    // 6. Area-wise Breakdown
    const areaStats = assignments.map((a) => {
      const aSellers = sellers.filter((s) => s.areaId === a.areaId);
      const aVisits = visits.filter((v) => v.areaId === a.areaId);
      const aPurchasers = aSellers.filter((s) => s.purchaseCount > 0);
      return {
        areaId: a.areaId,
        areaName: a.area.name,
        sellersCount: aSellers.length,
        visitsCount: aVisits.length,
        purchasingCount: aPurchasers.length,
      };
    });

    // 7. Funnel Breakdown
    const stages = [
      'LEAD_IDENTIFIED',
      'FIRST_CONTACT',
      'INTERESTED',
      'FOLLOW_UP',
      'REGISTERED',
      'FIRST_PURCHASE',
      'REPEAT_CUSTOMER',
    ];
    const conversionStages: Record<string, number> = {};
    const conversionFunnel = stages.map((stg) => {
      const count = sellers.filter((s) => s.stage === stg).length;
      conversionStages[stg] = count;
      return { stage: stg, count };
    });

    const pendingFollowups = upcomingFollowUps.map((f: any) => ({
      sellerId: f.sellerId,
      sellerName: f.seller?.shopName || 'Local Shop',
      areaName: f.area?.name || 'Assigned Area',
      mobileNumber: f.seller?.mobile || '',
      nextFollowUpDate: f.nextFollowUpDate,
      discussionSummary: f.discussionSummary || f.purpose || '',
    }));

    // Find rank in field team
    const allPoints = await prisma.fieldPerformancePoint.findMany({
      where: { monthYear: currentMonth },
    });
    const ptsByEmp: Record<string, number> = {};
    allPoints.forEach((p) => {
      ptsByEmp[p.employeeId] = (ptsByEmp[p.employeeId] || 0) + p.points;
    });
    const sortedRanks = Object.entries(ptsByEmp).sort((a, b) => b[1] - a[1]);
    const myRankIdx = sortedRanks.findIndex(([eId]) => eId === emp.id);
    const myRank = myRankIdx >= 0 ? myRankIdx + 1 : 1;

    return res.json({
      employee: {
        id: emp.id,
        fullName: emp.fullName,
        employeeCode: emp.employeeId,
      },
      kpis: {
        totalAssignedAreas,
        totalAreasVisited: uniqueAreasVisited,
        totalSellersContacted,
        newSellersRegistered: sellers.length,
        verifiedSellers,
        firstTimePurchasingSellers: firstTimePurchasers,
        repeatPurchasingSellers: repeatPurchasers,
        totalVerifiedPurchaseValue,
        monthlyPerformancePoints: monthlyPoints,
        monthlyPoints,
      },
      areas: assignments.map((a) => a.area),
      areaStats,
      conversionStages,
      conversionFunnel,
      recentVisits: visits.slice(0, 6),
      upcomingFollowUps,
      pendingFollowups,
      pointsData: {
        currentMonth,
        rank: myRank,
        monthlyPoints,
      },
    });
  } catch (err: any) {
    console.error('Error fetching employee field dashboard:', err);
    return res.status(500).json({ error: 'Failed to fetch dashboard metrics' });
  }
}

export async function getAdminFieldDashboard(req: AuthRequest, res: Response) {
  try {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'ACCOUNTANT') {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const currentMonth = new Date().toISOString().slice(0, 7);

    const [employees, areas, sellers, visits, reports, points] = await Promise.all([
      prisma.employee.findMany({
        where: { status: 'ACTIVE' },
        include: {
          fieldAreaAssignments: { where: { isActive: true }, include: { area: true } },
          registeredSellers: true,
          fieldVisits: true,
          performancePoints: true,
        },
      }),
      prisma.fieldArea.findMany({
        include: { assignments: { where: { isActive: true } } },
      }),
      prisma.fieldSeller.findMany({
        include: { area: true, registeredEmployee: true },
      }),
      prisma.fieldVisit.findMany({
        include: { seller: true, employee: true, area: true },
        orderBy: { visitDate: 'desc' },
        take: 10,
      }),
      prisma.dailyFieldReport.findMany({
        include: { employee: true, area: true },
        orderBy: { reportDate: 'desc' },
      }),
      prisma.fieldPerformancePoint.findMany(),
    ]);

    const totalFieldEmployees = employees.length;
    const totalAssignedAreas = areas.length;
    const areasCovered = new Set(visits.map((v) => v.areaId)).size;
    const totalSellersContacted = sellers.length;
    const totalRegisteredSellers = sellers.length;
    const totalVerifiedSellers = sellers.filter((s) => s.isVerified).length;
    const firstTimePurchasers = sellers.filter((s) => s.purchaseCount === 1).length;
    const repeatCustomers = sellers.filter((s) => s.purchaseCount > 1).length;
    const totalVerifiedPurchaseValue = sellers.reduce(
      (sum, s) => sum + Number(s.totalPurchaseValue || 0),
      0
    );
    const totalEmployeePoints = points
      .filter((p) => p.monthYear === currentMonth)
      .reduce((sum, p) => sum + p.points, 0);

    const pendingReportsCount = reports.filter((r) => r.status === 'PENDING_APPROVAL').length;

    // Employee performance comparison table
    const employeeTable = employees.map((emp) => {
      const empSellers = emp.registeredSellers || [];
      const empPurchasers = empSellers.filter((s) => s.purchaseCount > 0);
      const purchaseVal = empPurchasers.reduce(
        (sum, s) => sum + Number(s.totalPurchaseValue || 0),
        0
      );
      const monthlyPts = (emp.performancePoints || [])
        .filter((p) => p.monthYear === currentMonth)
        .reduce((sum, p) => sum + p.points, 0);

      return {
        id: emp.id,
        employeeId: emp.id,
        employeeCode: emp.employeeId,
        fullName: emp.fullName,
        employeeName: emp.fullName,
        email: emp.email,
        assignedAreas: emp.fieldAreaAssignments.map((a) => a.area.name),
        visitsCount: (emp.fieldVisits || []).length,
        sellersRegistered: empSellers.length,
        purchasingSellers: empPurchasers.length,
        purchaseValue: purchaseVal,
        totalPurchaseValue: purchaseVal,
        points: monthlyPts,
      };
    });

    const metricsOverview = {
      totalEmployees: totalFieldEmployees,
      totalFieldEmployees,
      totalAssignedAreas,
      totalAreasCovered: areasCovered,
      totalSellersContacted,
      totalRegisteredSellers,
      totalVerifiedSellers,
      firstTimePurchasingSellers: firstTimePurchasers,
      totalRepeatCustomers: repeatCustomers,
      firstTimePurchasers,
      repeatCustomers,
      totalVerifiedPurchaseValue,
      totalEmployeePoints,
      pendingReportsCount,
    };

    return res.json({
      overview: metricsOverview,
      kpis: metricsOverview,
      employeePerformance: employeeTable,
      employeeTable,
      recentVisits: visits,
      recentReports: reports.slice(0, 10),
    });
  } catch (err: any) {
    console.error('Error in getAdminFieldDashboard:', err);
    return res.status(500).json({ error: 'Failed to fetch admin field metrics' });
  }
}

// ==========================================
// 7. EMPLOYEE LIVE FIELD LOCATION TRACKING
// ==========================================

export async function getMyActiveFieldSession(req: AuthRequest, res: Response) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const emp = await getEmployeeForUser(req.user.id);
    if (!emp) return res.status(404).json({ error: 'Employee profile not found' });

    const [activeSession, assignments] = await Promise.all([
      prisma.employeeFieldSession.findFirst({
        where: { employeeId: emp.id, status: 'ACTIVE' },
        include: {
          area: true,
          gpsHistory: {
            orderBy: { recordedAt: 'desc' },
            take: 300,
            select: { lat: true, lng: true, accuracy: true, speed: true, bearing: true, isInsideArea: true, recordedAt: true },
          },
        },
        orderBy: { startedAt: 'desc' },
      }),
      prisma.fieldAreaAssignment.findMany({
        where: { employeeId: emp.id, isActive: true },
        include: { area: true },
        orderBy: { assignedAt: 'desc' },
      }),
    ]);

    return res.json({
      employee: {
        id: emp.id,
        employeeId: emp.employeeId,
        fullName: emp.fullName,
        phone: emp.phone,
        designation: emp.designation,
      },
      activeSession: activeSession
        ? { ...activeSession, gpsHistory: cleanFieldBreadcrumbs([...(activeSession.gpsHistory || [])].reverse()) }
        : null,
      assignedAreas: assignments.map((a) => a.area),
    });
  } catch (err: any) {
    console.error('Error in getMyActiveFieldSession:', err);
    return res.status(500).json({ error: err.message || 'Failed to load field tracking session' });
  }
}

export async function startFieldTrackingSession(req: AuthRequest, res: Response) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const emp = await getEmployeeForUser(req.user.id);
    if (!emp) return res.status(404).json({ error: 'Employee profile not found' });

    const { areaId, lat, lng, accuracy, speed, bearing, batteryLevel, source } = req.body || {};

    // Resolve area (requested areaId -> employee's first assigned area -> fallback)
    let targetArea = areaId
      ? await prisma.fieldArea.findUnique({ where: { id: String(areaId) } })
      : null;

    if (!targetArea) {
      const assignment = await prisma.fieldAreaAssignment.findFirst({
        where: { employeeId: emp.id, isActive: true },
        include: { area: true },
        orderBy: { assignedAt: 'desc' },
      });
      if (assignment) targetArea = assignment.area;
    }

    // Backfill area center coords via geocoding if area exists without coordinates
    if (targetArea && (targetArea.centerLat === null || targetArea.centerLng === null)) {
      try {
        const matches = await geocodeLocation([targetArea.name, targetArea.district, targetArea.state].filter(Boolean).join(', '));
        if (matches.length > 0) {
          targetArea = await prisma.fieldArea.update({
            where: { id: targetArea.id },
            data: {
              centerLat: matches[0].lat,
              centerLng: matches[0].lng,
              address: targetArea.address || matches[0].placeName,
            },
          });
        }
      } catch {}
    }

    const nLat = lat !== undefined && lat !== null ? Number(lat) : null;
    const nLng = lng !== undefined && lng !== null ? Number(lng) : null;
    const hasCoords = nLat !== null && nLng !== null && !isNaN(nLat) && !isNaN(nLng);
    const nAcc = accuracy !== undefined && accuracy !== null ? Number(accuracy) : 15;
    let areaLat = targetArea?.centerLat ?? null;
    let areaLng = targetArea?.centerLng ?? null;
    let radiusMeters = targetArea?.radiusMeters ?? 3000;

    // Evaluate against ALL active assigned areas so multi-area employees match any allotted zone
    const allAssigned = await prisma.fieldAreaAssignment.findMany({
      where: { employeeId: emp.id, isActive: true },
      include: { area: true },
    });
    const candidateAreas: any[] = [];
    const seenAreaIds = new Set<string>();
    if (targetArea) {
      candidateAreas.push(targetArea);
      seenAreaIds.add(targetArea.id);
    }
    for (const a of allAssigned) {
      if (a.area && !seenAreaIds.has(a.area.id)) {
        candidateAreas.push(a.area);
        seenAreaIds.add(a.area.id);
      }
    }

    let distFromAreaKm: number | null =
      hasCoords && areaLat !== null && areaLng !== null
        ? Math.round(calculateHaversineKm(nLat!, nLng!, areaLat, areaLng) * 100) / 100
        : null;
    let isInside = distFromAreaKm !== null ? distFromAreaKm * 1000 <= radiusMeters : true;

    if (hasCoords && candidateAreas.length > 0) {
      let bestArea: any = null;
      let bestDistKm = Infinity;
      let insideAreaMatch: any = null;
      let insideDistKm = Infinity;

      for (const cand of candidateAreas) {
        if (cand.centerLat == null || cand.centerLng == null) continue;
        const dKm = Math.round(calculateHaversineKm(nLat!, nLng!, cand.centerLat, cand.centerLng) * 100) / 100;
        const rM = cand.radiusMeters || 3000;
        if (dKm < bestDistKm) {
          bestDistKm = dKm;
          bestArea = cand;
        }
        if (dKm * 1000 <= rM && dKm < insideDistKm) {
          insideDistKm = dKm;
          insideAreaMatch = cand;
        }
      }

      const matched = insideAreaMatch || bestArea;
      if (matched) {
        if (!areaId || insideAreaMatch) {
          targetArea = matched;
          areaLat = matched.centerLat;
          areaLng = matched.centerLng;
          radiusMeters = matched.radiusMeters || 3000;
        }
        distFromAreaKm = insideAreaMatch ? insideDistKm : bestDistKm;
        isInside = Boolean(insideAreaMatch);
      }
    }

    // Complete any old active sessions from previous calendar day; resume if already started today
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const existingActive = await prisma.employeeFieldSession.findFirst({
      where: { employeeId: emp.id, status: 'ACTIVE' },
      orderBy: { startedAt: 'desc' },
    });

    if (existingActive) {
      if (new Date(existingActive.startedAt) < startOfToday) {
        await prisma.employeeFieldSession.update({
          where: { id: existingActive.id },
          data: { status: 'COMPLETED', endedAt: new Date() },
        });
      } else {
        const resumed = await prisma.employeeFieldSession.update({
          where: { id: existingActive.id },
          data: {
            areaId: targetArea?.id ?? existingActive.areaId,
            areaName: targetArea?.name ?? existingActive.areaName,
            areaLat: areaLat ?? existingActive.areaLat,
            areaLng: areaLng ?? existingActive.areaLng,
            areaRadiusMeters: radiusMeters,
            ...(hasCoords
              ? {
                  currentLat: nLat,
                  currentLng: nLng,
                  currentAccuracy: nAcc,
                  currentSpeed: speed ? Number(speed) * 3.6 : existingActive.currentSpeed,
                  currentBearing: bearing ? Number(bearing) : existingActive.currentBearing,
                  distanceFromAreaKm: distFromAreaKm ?? existingActive.distanceFromAreaKm,
                  isInsideAssignedArea: distFromAreaKm !== null ? isInside : existingActive.isInsideAssignedArea,
                  lastPingAt: new Date(),
                }
              : {}),
            batteryLevel: batteryLevel !== undefined && batteryLevel !== null ? Number(batteryLevel) : existingActive.batteryLevel,
            gpsSource: source ? String(source) : existingActive.gpsSource,
          },
          include: { area: true, gpsHistory: { orderBy: { recordedAt: 'asc' }, take: 250 } },
        });

        notifyLiveSync({
          type: 'EMPLOYEE_FIELD_PING',
          entityId: resumed.id,
          role: 'ADMIN',
          metadata: { employeeId: emp.id },
        });
        return res.json(resumed);
      }
    }

    const sessionNumber = await generateNextFieldSessionNumber();
    const created = await prisma.employeeFieldSession.create({
      data: {
        sessionNumber,
        employeeId: emp.id,
        areaId: targetArea?.id || null,
        areaName: targetArea?.name || 'General Field Territory',
        areaLat,
        areaLng,
        areaRadiusMeters: radiusMeters,
        status: 'ACTIVE',
        originLat: hasCoords ? nLat : null,
        originLng: hasCoords ? nLng : null,
        currentLat: hasCoords ? nLat : null,
        currentLng: hasCoords ? nLng : null,
        currentBearing: bearing ? Number(bearing) : 0,
        currentSpeed: speed ? Math.round(Number(speed) * 3.6) : 0,
        currentAccuracy: hasCoords ? nAcc : null,
        distanceFromAreaKm: distFromAreaKm,
        isInsideAssignedArea: isInside,
        batteryLevel: batteryLevel !== undefined && batteryLevel !== null ? Number(batteryLevel) : null,
        gpsSource: source ? String(source) : 'BROWSER',
        lastPingAt: hasCoords ? new Date() : null,
        ...(hasCoords
          ? {
              gpsHistory: {
                create: {
                  lat: nLat!,
                  lng: nLng!,
                  accuracy: nAcc,
                  speed: speed ? Math.round(Number(speed) * 3.6) : 0,
                  bearing: bearing ? Number(bearing) : 0,
                  isInsideArea: isInside,
                  batteryLevel: batteryLevel !== undefined && batteryLevel !== null ? Number(batteryLevel) : null,
                },
              },
            }
          : {}),
      },
      include: {
        area: true,
        gpsHistory: true,
      },
    });

    notifyLiveSync({
      type: 'EMPLOYEE_FIELD_PING',
      entityId: created.id,
      role: 'ADMIN',
      metadata: { employeeId: emp.id, sessionNumber: created.sessionNumber },
    });

    return res.status(201).json(created);
  } catch (err: any) {
    console.error('Error in startFieldTrackingSession:', err);
    return res.status(500).json({ error: err.message || 'Failed to start live field tracking' });
  }
}

export async function pingFieldTracking(req: AuthRequest, res: Response) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const emp = await getEmployeeForUser(req.user.id);
    if (!emp) return res.status(404).json({ error: 'Employee profile not found' });

    const { sessionId, lat, lng, accuracy, speed, bearing, batteryLevel, source } = req.body || {};
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (isNaN(nLat) || isNaN(nLng) || nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
      return res.status(400).json({ error: 'Invalid GPS coordinates' });
    }

    const session = sessionId
      ? await prisma.employeeFieldSession.findFirst({ where: { id: String(sessionId), employeeId: emp.id } })
      : await prisma.employeeFieldSession.findFirst({
          where: { employeeId: emp.id, status: 'ACTIVE' },
          orderBy: { startedAt: 'desc' },
        });

    if (!session) {
      return res.status(404).json({ error: 'No active field tracking session. Please start your field shift first.' });
    }

    const nowTime = new Date();
    const distFromPrevKm =
      session.currentLat !== null && session.currentLng !== null
        ? calculateHaversineKm(session.currentLat, session.currentLng, nLat, nLng)
        : 0;

    const nAcc = Number(accuracy) || 15;
    const lastPingAgeMs = session.lastPingAt ? Math.max(1000, nowTime.getTime() - new Date(session.lastPingAt).getTime()) : Infinity;
    const elapsedHours = lastPingAgeMs === Infinity ? Infinity : lastPingAgeMs / 3600000;

    if (
      session.currentLat !== null &&
      session.currentLng !== null &&
      distFromPrevKm > 150 &&
      ((elapsedHours < 0.5 && distFromPrevKm / elapsedHours > 220) || (nAcc > 500 && elapsedHours < 2))
    ) {
      return res.status(400).json({ error: 'GPS reading rejected due to abnormal jump' });
    }

    const prevAcc = Number(session.currentAccuracy || 20);
    if (
      session.currentLat !== null &&
      session.currentLng !== null &&
      nAcc > 180 &&
      distFromPrevKm < 0.25 &&
      prevAcc <= 50 &&
      lastPingAgeMs < 90 * 1000
    ) {
      const touched = await prisma.employeeFieldSession.update({
        where: { id: session.id },
        data: { lastPingAt: nowTime },
      });
      return res.json({
        success: true,
        ignoredCoarseJump: true,
        session: touched,
      });
    }

    let calcBearing = Number(bearing);
    if ((isNaN(calcBearing) || calcBearing === 0) && session.currentLat !== null && session.currentLng !== null) {
      calcBearing = distFromPrevKm > 0.02
        ? calculateBearing(session.currentLat, session.currentLng, nLat, nLng)
        : (session.currentBearing || 0);
    } else if (isNaN(calcBearing)) {
      calcBearing = 0;
    }

    const nSpeed = computeLiveSpeedKmH({
      deviceSpeedMs: speed,
      prevLat: session.currentLat,
      prevLng: session.currentLng,
      prevTime: session.lastPingAt,
      nextLat: nLat,
      nextLng: nLng,
      nowTime,
      prevSpeedKmH: session.currentSpeed,
    });

    // Check against ALL active assigned areas for multi-area employees
    const activeAssignments = await prisma.fieldAreaAssignment.findMany({
      where: { employeeId: emp.id, isActive: true },
      include: { area: true },
    });

    const evalAreas: Array<{ id?: string; name?: string; centerLat: number | null; centerLng: number | null; radiusMeters: number }> = [];
    for (const a of activeAssignments) {
      if (a.area) {
        evalAreas.push({
          id: a.area.id,
          name: a.area.name,
          centerLat: a.area.centerLat,
          centerLng: a.area.centerLng,
          radiusMeters: a.area.radiusMeters || 3000,
        });
      }
    }
    if (session.areaLat !== null && session.areaLng !== null && (!session.areaId || !evalAreas.some((x) => x.id === session.areaId))) {
      evalAreas.push({
        id: session.areaId || undefined,
        name: session.areaName,
        centerLat: session.areaLat,
        centerLng: session.areaLng,
        radiusMeters: session.areaRadiusMeters || 3000,
      });
    }

    let distFromAreaKm: number | null =
      session.areaLat !== null && session.areaLng !== null
        ? Math.round(calculateHaversineKm(nLat, nLng, session.areaLat, session.areaLng) * 100) / 100
        : null;
    let isInside = distFromAreaKm !== null ? distFromAreaKm * 1000 <= (session.areaRadiusMeters || 3000) : true;
    let matchedArea = {
      id: session.areaId,
      name: session.areaName,
      centerLat: session.areaLat,
      centerLng: session.areaLng,
      radiusMeters: session.areaRadiusMeters || 3000,
    };

    const withCoords = evalAreas.filter((a) => a.centerLat !== null && a.centerLng !== null);
    if (withCoords.length > 0) {
      let bestArea = withCoords[0];
      let bestDistKm = Infinity;
      let insideMatch: (typeof withCoords)[0] | null = null;
      let insideDistKm = Infinity;

      for (const a of withCoords) {
        const dKm = Math.round(calculateHaversineKm(nLat, nLng, a.centerLat!, a.centerLng!) * 100) / 100;
        if (dKm < bestDistKm) {
          bestDistKm = dKm;
          bestArea = a;
        }
        if (dKm * 1000 <= a.radiusMeters && dKm < insideDistKm) {
          insideDistKm = dKm;
          insideMatch = a;
        }
      }

      const chosen = insideMatch || bestArea;
      distFromAreaKm = insideMatch ? insideDistKm : bestDistKm;
      isInside = Boolean(insideMatch);
      if (insideMatch && insideMatch.id && insideMatch.id !== session.areaId) {
        matchedArea = {
          id: insideMatch.id,
          name: insideMatch.name || session.areaName,
          centerLat: insideMatch.centerLat,
          centerLng: insideMatch.centerLng,
          radiusMeters: insideMatch.radiusMeters,
        };
      }
    }

    const dtSeconds = session.lastPingAt ? Math.max(1, (nowTime.getTime() - new Date(session.lastPingAt).getTime()) / 1000) : 60;
    const impliedKmH = (distFromPrevKm / dtSeconds) * 3600;
    const shouldAddHistory = nAcc <= 65 && distFromPrevKm >= 0.03 && !(dtSeconds < 120 && impliedKmH > 160);

    if (shouldAddHistory || (session.originLat === null && nAcc <= 100)) {
      await prisma.employeeFieldGPSHistory.create({
        data: {
          sessionId: session.id,
          lat: nLat,
          lng: nLng,
          speed: nSpeed,
          bearing: calcBearing,
          accuracy: nAcc,
          isInsideArea: isInside,
          batteryLevel: batteryLevel !== undefined && batteryLevel !== null ? Number(batteryLevel) : null,
        },
      });
    }

    const addedDistance = shouldAddHistory && session.currentLat !== null ? distFromPrevKm : 0;

    const updated = await prisma.employeeFieldSession.update({
      where: { id: session.id },
      data: {
        areaId: matchedArea.id,
        areaName: matchedArea.name,
        areaLat: matchedArea.centerLat,
        areaLng: matchedArea.centerLng,
        areaRadiusMeters: matchedArea.radiusMeters,
        originLat: session.originLat ?? nLat,
        originLng: session.originLng ?? nLng,
        currentLat: nLat,
        currentLng: nLng,
        currentBearing: calcBearing,
        currentSpeed: nSpeed,
        currentAccuracy: nAcc,
        distanceFromAreaKm: distFromAreaKm,
        isInsideAssignedArea: isInside,
        totalDistanceKm: Math.round(((session.totalDistanceKm || 0) + addedDistance) * 100) / 100,
        batteryLevel: batteryLevel !== undefined && batteryLevel !== null ? Number(batteryLevel) : session.batteryLevel,
        gpsSource: source ? String(source) : session.gpsSource,
        lastPingAt: nowTime,
      },
      include: {
        area: true,
      },
    });

    notifyLiveSync({
      type: 'EMPLOYEE_FIELD_PING',
      entityId: updated.id,
      role: 'ADMIN',
      metadata: {
        employeeId: emp.id,
        lat: nLat,
        lng: nLng,
        isInsideAssignedArea: isInside,
      },
    });

    return res.json({ success: true, session: updated });
  } catch (err: any) {
    console.error('Error in pingFieldTracking:', err);
    return res.status(500).json({ error: err.message || 'Failed to record GPS ping' });
  }
}

export async function stopFieldTrackingSession(req: AuthRequest, res: Response) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const { sessionId, employeeId: targetEmpId } = req.body || {};

    let whereClause: any = { status: 'ACTIVE' };
    if (req.user.role === 'ADMIN' && (sessionId || targetEmpId)) {
      if (sessionId) whereClause = { id: String(sessionId) };
      else whereClause = { employeeId: String(targetEmpId), status: 'ACTIVE' };
    } else {
      const emp = await getEmployeeForUser(req.user.id);
      if (!emp) return res.status(404).json({ error: 'Employee profile not found' });
      whereClause = sessionId ? { id: String(sessionId), employeeId: emp.id } : { employeeId: emp.id, status: 'ACTIVE' };
    }

    const active = await prisma.employeeFieldSession.findFirst({ where: whereClause });
    if (!active) {
      return res.json({ success: true, message: 'No active session found.' });
    }

    const stopped = await prisma.employeeFieldSession.update({
      where: { id: active.id },
      data: {
        status: 'COMPLETED',
        endedAt: new Date(),
      },
    });

    notifyLiveSync({
      type: 'EMPLOYEE_FIELD_PING',
      entityId: stopped.id,
      role: 'ADMIN',
      metadata: { employeeId: stopped.employeeId, status: 'COMPLETED' },
    });

    return res.json({ success: true, session: stopped });
  } catch (err: any) {
    console.error('Error in stopFieldTrackingSession:', err);
    return res.status(500).json({ error: err.message || 'Failed to end field tracking' });
  }
}

export async function getActiveEmployeeFieldSessions(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [sessions, assignments, todayVisits] = await Promise.all([
      prisma.employeeFieldSession.findMany({
        where: {
          OR: [
            { status: 'ACTIVE' },
            { startedAt: { gte: startOfToday } },
          ],
        },
        include: {
          employee: {
            select: { id: true, employeeId: true, fullName: true, phone: true, designation: true, department: true },
          },
          area: true,
          gpsHistory: {
            orderBy: { recordedAt: 'desc' },
            take: 300,
            select: { lat: true, lng: true, speed: true, bearing: true, accuracy: true, isInsideArea: true, recordedAt: true },
          },
        },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      }),
      prisma.fieldAreaAssignment.findMany({
        where: { isActive: true },
        include: {
          employee: {
            select: { id: true, employeeId: true, fullName: true, phone: true, designation: true, department: true },
          },
          area: true,
        },
      }),
      prisma.fieldVisit.findMany({
        where: { visitDate: { gte: startOfToday } },
        select: { employeeId: true, id: true },
      }),
    ]);

    const visitsCountByEmp = new Map<string, number>();
    for (const v of todayVisits) {
      visitsCountByEmp.set(v.employeeId, (visitsCountByEmp.get(v.employeeId) || 0) + 1);
    }

    const nowMs = Date.now();
    // Group ALL active assigned areas per employee
    const assignedAreasByEmp = new Map<string, any[]>();
    for (const a of assignments) {
      if (!a.area) continue;
      const list = assignedAreasByEmp.get(a.employeeId) || [];
      if (!list.some((x) => x.id === a.area.id)) {
        list.push(a.area);
      }
      assignedAreasByEmp.set(a.employeeId, list);
    }

    // Deduplicate to latest relevant session per employee (prefer ACTIVE)
    const latestByEmployee = new Map<string, any>();
    for (const s of sessions) {
      const existing = latestByEmployee.get(s.employeeId);
      if (!existing || (existing.status !== 'ACTIVE' && s.status === 'ACTIVE')) {
        latestByEmployee.set(s.employeeId, s);
      }
    }

    const enrichedSessions = Array.from(latestByEmployee.values()).map((s) => {
      const lastPingAgeSec = s.lastPingAt ? Math.round((nowMs - new Date(s.lastPingAt).getTime()) / 1000) : null;
      const isLiveNow = s.status === 'ACTIVE' && lastPingAgeSec !== null && lastPingAgeSec <= 180;
      const isDelayedGps = s.status === 'ACTIVE' && (lastPingAgeSec === null || lastPingAgeSec > 180);

      const empAreas = [...(assignedAreasByEmp.get(s.employeeId) || [])];
      if (s.area && !empAreas.some((x) => x.id === s.area.id)) {
        empAreas.unshift(s.area);
      }

      return {
        ...s,
        assignedAreas: empAreas,
        gpsHistory: cleanFieldBreadcrumbs([...(s.gpsHistory || [])].reverse()),
        todayVisitsCount: visitsCountByEmp.get(s.employeeId) || 0,
        lastPingAgeSeconds: lastPingAgeSec,
        isLiveNow,
        isDelayedGps,
      };
    });

    // Build Awaiting Start list keeping ALL assigned areas for each employee
    const awaitingEmployeesMap = new Map<string, any>();
    for (const a of assignments) {
      if (latestByEmployee.has(a.employeeId)) continue;
      const existing = awaitingEmployeesMap.get(a.employeeId);
      if (!existing) {
        awaitingEmployeesMap.set(a.employeeId, {
          employee: a.employee,
          assignedArea: a.area,
          assignedAreas: a.area ? [a.area] : [],
          todayVisitsCount: visitsCountByEmp.get(a.employeeId) || 0,
        });
      } else if (a.area && !existing.assignedAreas.some((x: any) => x.id === a.area.id)) {
        existing.assignedAreas.push(a.area);
      }
    }

    return res.json({
      sessions: enrichedSessions,
      awaitingStart: Array.from(awaitingEmployeesMap.values()),
    });
  } catch (err: any) {
    console.error('Error in getActiveEmployeeFieldSessions:', err);
    return res.status(500).json({ error: err.message || 'Failed to fetch active employee tracking sessions' });
  }
}

// ==========================================
// 8. MANUAL FIELD WORK TARGETS & AREA COMPLETION
// ==========================================

function getIstDateString(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

export async function getFieldWorkTargets(req: AuthRequest, res: Response) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });

    const { date, employeeId, status } = req.query as {
      date?: string;
      employeeId?: string;
      status?: string;
    };

    const isAdminOrAccountant = ['ADMIN', 'ACCOUNTANT'].includes(req.user.role);
    const where: any = {};

    if (!isAdminOrAccountant) {
      const emp = await getEmployeeForUser(req.user.id);
      if (!emp) return res.status(404).json({ error: 'Employee profile not found' });
      where.employeeId = emp.id;
    } else if (employeeId && employeeId !== 'ALL') {
      where.employeeId = employeeId;
    }

    if (date && date !== 'all') {
      where.targetDate = date;
    } else if (!date) {
      where.targetDate = getIstDateString();
    }

    if (status && status !== 'ALL') {
      where.status = status;
    }

    const targets = await prisma.fieldWorkTarget.findMany({
      where,
      include: {
        employee: {
          select: { id: true, employeeId: true, fullName: true, phone: true, designation: true, department: true },
        },
        area: true,
      },
      orderBy: [{ targetDate: 'desc' }, { status: 'asc' }, { updatedAt: 'desc' }],
    });

    return res.json({
      targets,
      targetDate: date && date !== 'all' ? date : getIstDateString(),
    });
  } catch (err: any) {
    console.error('Error in getFieldWorkTargets:', err);
    return res.status(500).json({ error: err.message || 'Failed to fetch field work targets' });
  }
}

export async function upsertFieldWorkTarget(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const { id, employeeId, areaId, title, targetDate, targetShops, targetOrders, targetAmount, notes } =
      req.body || {};

    if (!employeeId || !areaId || !title || !String(title).trim()) {
      return res.status(400).json({ error: 'Employee, Area, and Work Target Title are required' });
    }

    const cleanTitle = String(title).trim();
    const cleanDate = targetDate && String(targetDate).trim() ? String(targetDate).trim() : getIstDateString();
    const cleanShops = Math.max(0, Number(targetShops ?? 5) || 0);
    const cleanOrders = Math.max(0, Number(targetOrders ?? 0) || 0);
    const cleanAmount = Math.max(0, Number(targetAmount ?? 0) || 0);
    const cleanNotes = notes ? String(notes).trim() : null;

    const [employee, area] = await Promise.all([
      prisma.employee.findUnique({ where: { id: String(employeeId) } }),
      prisma.fieldArea.findUnique({ where: { id: String(areaId) } }),
    ]);

    if (!employee) return res.status(404).json({ error: 'Employee not found' });
    if (!area) return res.status(404).json({ error: 'Field Area not found' });

    // Ensure the employee has an active territory assignment for this area so they appear on the map & checklist
    const existingAssign = await prisma.fieldAreaAssignment.findFirst({
      where: { employeeId: employee.id, areaId: area.id },
    });
    if (existingAssign) {
      if (!existingAssign.isActive) {
        await prisma.fieldAreaAssignment.update({
          where: { id: existingAssign.id },
          data: { isActive: true },
        });
      }
    } else {
      await prisma.fieldAreaAssignment.create({
        data: {
          employeeId: employee.id,
          areaId: area.id,
          isActive: true,
        },
      });
    }

    let saved: any;
    const includeBlock = {
      employee: {
        select: { id: true, employeeId: true, fullName: true, phone: true, designation: true, department: true },
      },
      area: true,
    };

    if (id) {
      saved = await prisma.fieldWorkTarget.update({
        where: { id: String(id) },
        data: {
          employeeId: employee.id,
          areaId: area.id,
          title: cleanTitle,
          targetDate: cleanDate,
          targetShops: cleanShops,
          targetOrders: cleanOrders,
          targetAmount: cleanAmount,
          notes: cleanNotes,
        },
        include: includeBlock,
      });
    } else {
      saved = await prisma.fieldWorkTarget.upsert({
        where: {
          employeeId_areaId_targetDate_title: {
            employeeId: employee.id,
            areaId: area.id,
            targetDate: cleanDate,
            title: cleanTitle,
          },
        },
        create: {
          employeeId: employee.id,
          areaId: area.id,
          title: cleanTitle,
          targetDate: cleanDate,
          targetShops: cleanShops,
          targetOrders: cleanOrders,
          targetAmount: cleanAmount,
          notes: cleanNotes,
          assignedById: req.user.id,
        },
        update: {
          targetShops: cleanShops,
          targetOrders: cleanOrders,
          targetAmount: cleanAmount,
          notes: cleanNotes,
        },
        include: includeBlock,
      });
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name || 'Admin',
      userRole: req.user.role,
      action: 'FIELD_TARGET_ASSIGNED',
      entityType: 'FIELD_WORK',
      entityId: saved.id,
      details: `Assigned target "${cleanTitle}" (${cleanShops} shops) to ${employee.fullName} in ${area.name} for ${cleanDate}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({
      type: 'FIELD_TARGET_UPDATED',
      entityId: saved.id,
      metadata: { employeeId: employee.id, areaId: area.id, targetDate: cleanDate },
    });

    return res.status(id ? 200 : 201).json({ target: saved });
  } catch (err: any) {
    console.error('Error in upsertFieldWorkTarget:', err);
    return res.status(500).json({ error: err.message || 'Failed to save field work target' });
  }
}

export async function completeFieldWorkTarget(req: AuthRequest, res: Response) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });

    const { id } = req.params;
    const { lat, lng, completedShops, achievedAmount, completionRemarks } = req.body || {};

    const target = await prisma.fieldWorkTarget.findUnique({
      where: { id: String(id) },
      include: { area: true, employee: true },
    });
    if (!target) return res.status(404).json({ error: 'Target not found' });

    const isAdminOrAccountant = ['ADMIN', 'ACCOUNTANT'].includes(req.user.role);
    if (!isAdminOrAccountant) {
      const emp = await getEmployeeForUser(req.user.id);
      if (!emp || emp.id !== target.employeeId) {
        return res.status(403).json({ error: 'You can only complete your own assigned field targets' });
      }
    }

    let nLat = lat !== undefined && lat !== null ? Number(lat) : null;
    let nLng = lng !== undefined && lng !== null ? Number(lng) : null;

    if ((nLat === null || nLng === null || isNaN(nLat) || isNaN(nLng)) && !isAdminOrAccountant) {
      // Fallback to active live GPS session if browser geo didn't come in body
      const activeSession = await prisma.employeeFieldSession.findFirst({
        where: { employeeId: target.employeeId, status: 'ACTIVE' },
        orderBy: { lastPingAt: 'desc' },
      });
      if (activeSession?.currentLat != null && activeSession?.currentLng != null) {
        nLat = activeSession.currentLat;
        nLng = activeSession.currentLng;
      }
    }

    const hasCoords = nLat !== null && nLng !== null && !isNaN(nLat) && !isNaN(nLng);
    let distanceFromAreaKm: number | null = null;
    let completedInsideArea = false;

    if (hasCoords && target.area.centerLat !== null && target.area.centerLng !== null) {
      distanceFromAreaKm =
        Math.round(calculateHaversineKm(nLat!, nLng!, target.area.centerLat, target.area.centerLng) * 100) / 100;
      completedInsideArea = distanceFromAreaKm * 1000 <= (target.area.radiusMeters || 3000);
    } else if (isAdminOrAccountant && !hasCoords) {
      completedInsideArea = false;
    }

    const finalShops =
      completedShops !== undefined && completedShops !== null && !isNaN(Number(completedShops))
        ? Math.max(0, Number(completedShops))
        : Math.max(target.completedShops, target.targetShops > 0 ? target.targetShops : 1);

    const finalAmount =
      achievedAmount !== undefined && achievedAmount !== null && !isNaN(Number(achievedAmount))
        ? Math.max(0, Number(achievedAmount))
        : target.achievedAmount;

    const updated = await prisma.fieldWorkTarget.update({
      where: { id: target.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        completedShops: finalShops,
        achievedAmount: finalAmount,
        completedLat: hasCoords ? nLat : null,
        completedLng: hasCoords ? nLng : null,
        completedInsideArea,
        completionRemarks: completionRemarks ? String(completionRemarks).trim() : target.completionRemarks,
      },
      include: {
        employee: {
          select: { id: true, employeeId: true, fullName: true, phone: true, designation: true, department: true },
        },
        area: true,
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name || target.employee.fullName,
      userRole: req.user.role,
      action: 'FIELD_TARGET_COMPLETED',
      entityType: 'FIELD_WORK',
      entityId: updated.id,
      details: `${target.employee.fullName} completed "${target.title}" in ${target.area.name} (Shops: ${finalShops}, Inside Area: ${completedInsideArea ? 'Yes' : 'No'})`,
      ipAddress: req.ip,
    });

    notifyLiveSync({
      type: 'FIELD_TARGET_UPDATED',
      entityId: updated.id,
      metadata: {
        employeeId: target.employeeId,
        status: 'COMPLETED',
        completedInsideArea,
      },
    });

    return res.json({
      target: updated,
      distanceFromAreaKm,
      completedInsideArea,
    });
  } catch (err: any) {
    console.error('Error in completeFieldWorkTarget:', err);
    return res.status(500).json({ error: err.message || 'Failed to complete field work target' });
  }
}

export async function deleteFieldWorkTarget(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }
    const { id } = req.params;
    const existing = await prisma.fieldWorkTarget.findUnique({ where: { id: String(id) } });
    if (!existing) return res.status(404).json({ error: 'Target not found' });

    await prisma.fieldWorkTarget.delete({ where: { id: String(id) } });

    notifyLiveSync({
      type: 'FIELD_TARGET_UPDATED',
      entityId: String(id),
      metadata: { deleted: true, employeeId: existing.employeeId },
    });

    return res.json({ success: true });
  } catch (err: any) {
    console.error('Error in deleteFieldWorkTarget:', err);
    return res.status(500).json({ error: err.message || 'Failed to delete field work target' });
  }
}
