import { Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import { revokeUserSessions } from './authController.js';
import { getEmployeeShiftConfig } from '../utils/shiftConfig.js';

export async function getEmployees(req: AuthRequest, res: Response) {
  try {
    const { search, department, wageType, status } = req.query;

    const where: any = {};
    if (department && department !== 'All') {
      where.department = department as string;
    }
    if (wageType && wageType !== 'All') {
      where.wageType = wageType as any;
    }
    if (status && status !== 'All') {
      where.status = status as string;
    }
    if (search) {
      where.OR = [
        { fullName: { contains: search as string, mode: 'insensitive' } },
        { employeeId: { contains: search as string, mode: 'insensitive' } },
        { email: { contains: search as string, mode: 'insensitive' } },
        { designation: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const today = new Date(`${dateStr}T00:00:00.000Z`);

    const [employees, allEmployees, todayAttendances] = await Promise.all([
      prisma.employee.findMany({
        where,
        include: {
          wageRecords: {
            take: 1,
            orderBy: { createdAt: 'desc' },
          },
          expenseClaims: {
            select: { id: true, amountSpent: true, status: true },
          },
          user: true,
        },
        orderBy: { employeeId: 'asc' },
      }),
      prisma.employee.findMany({
        include: { user: true },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          date: today,
        },
        include: {
          user: true,
        },
      }),
    ]);

    const attendedUserIds = new Set(todayAttendances.map((a) => a.userId));
    const attendedEmpIds = new Set(todayAttendances.filter((a) => a.employeeId).map((a) => a.employeeId!));
    const attendedEmails = new Set(
      todayAttendances
        .map((a) => a.user?.email?.toLowerCase())
        .filter(Boolean) as string[]
    );

    const isEmployeeActiveToday = (e: any) => {
      if (e.status !== 'ACTIVE') return false;
      const emailMatch = e.email && attendedEmails.has(e.email.toLowerCase());
      const idMatch = attendedEmpIds.has(e.id);
      const userMatch = e.userId && attendedUserIds.has(e.userId);
      return emailMatch || idMatch || userMatch;
    };

    // Summary calculations (Exclude externally funded payroll from company commitment)
    const totalEmployees = allEmployees.length;
    const activeEmployees = allEmployees.filter((e) => e.status === 'ACTIVE').length;
    const departments = Array.from(new Set(allEmployees.map((e) => e.department))).length;
    const monthlyCommitment = allEmployees
      .filter((e) => e.status === 'ACTIVE' && e.wageType === 'MONTHLY')
      .reduce((sum, e) => sum + (e.isExternalPayroll ? Number(e.companyWageRate || 0) : Number(e.baseWageRate)), 0);

    const formatted = employees.map((e) => {
      const activeToday = isEmployeeActiveToday(e);
      const shiftConfig = getEmployeeShiftConfig(e);
      const isExternal = Boolean(e.isExternalPayroll);
      const companyCost = isExternal ? Number(e.companyWageRate || 0) : Number(e.baseWageRate);

      return {
        id: e.id,
        employeeId: e.employeeId,
        userId: e.userId || e.user?.id || null,
        fullName: e.fullName,
        email: e.email,
        phone: e.phone,
        department: e.department,
        designation: e.designation,
        joiningDate: e.joiningDate,
        wageType: e.wageType,
        baseWageRate: Number(e.baseWageRate),
        isExternalPayroll: isExternal,
        companyWageRate: companyCost,
        payrollFundingNotes: e.payrollFundingNotes || null,
        adminWageRate: companyCost, // In Admin views, company liability is ₹0 for externally paid staff
        status: e.status, // preserve real employment status stored in DB
        hasAttendedToday: activeToday,
        attendanceToday: activeToday ? 'PRESENT' : 'NOT_MARKED',
        shiftConfig,
        shiftTiming: shiftConfig.displayTiming,
        totalClaims: e.expenseClaims.length,
        latestWageRecord: e.wageRecords[0]
          ? {
              payPeriod: e.wageRecords[0].payPeriod,
              netPayable: Number(e.wageRecords[0].netPayable),
              status: e.wageRecords[0].status,
            }
          : null,
      };
    });

    return res.json({
      summary: {
        totalEmployees,
        activeEmployees,
        departments,
        monthlyCommitment,
      },
      employees: formatted,
    });
  } catch (error) {
    console.error('Error fetching employees:', error);
    return res.status(500).json({ error: 'Failed to fetch employees' });
  }
}

export async function getEmployeeById(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;

    const employee = await prisma.employee.findUnique({
      where: { id },
      include: {
        user: {
          select: { id: true, email: true, role: true, isActive: true, lastLoginAt: true },
        },
        wageRecords: {
          orderBy: { createdAt: 'desc' },
          take: 24,
          include: { payments: true },
        },
        expenseClaims: {
          orderBy: { expenseDate: 'desc' },
          take: 30,
          include: { payments: true },
        },
        attendanceRecords: {
          orderBy: { date: 'desc' },
          take: 30,
        },
        fieldAreaAssignments: {
          where: { isActive: true },
          include: {
            area: {
              select: {
                id: true,
                name: true,
                district: true,
                state: true,
                address: true,
                _count: { select: { buyers: true, sellers: true } },
              },
            },
          },
          orderBy: { assignedAt: 'desc' },
        },
        assignedBuyers: {
          include: {
            fieldArea: { select: { id: true, name: true, district: true } },
            invoices: {
              where: { status: { not: 'CANCELLED' } },
              select: { grandTotal: true, amountPaid: true, balanceDue: true, invoiceDate: true },
            },
            orders: {
              where: { orderStatus: { not: 'CANCELLED' }, linkedInvoiceId: null },
              select: { orderValue: true, paidAmount: true, dueAmount: true, orderDate: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        assignedSalesLeads: {
          orderBy: { createdAt: 'desc' },
          take: 30,
        },
        buyerFollowUps: {
          orderBy: { scheduledAt: 'desc' },
          take: 25,
          include: {
            buyer: { select: { id: true, buyerCode: true, businessName: true } },
            lead: { select: { id: true, leadCode: true, businessName: true } },
          },
        },
        fieldVisits: {
          orderBy: { visitDate: 'desc' },
          take: 30,
          include: {
            seller: { select: { id: true, sellerCode: true, shopName: true, mobile: true } },
            area: { select: { id: true, name: true } },
          },
        },
        assignedSellers: {
          orderBy: { createdAt: 'desc' },
          take: 40,
          include: { area: { select: { id: true, name: true } } },
        },
        fieldWorkTargets: {
          orderBy: { targetDate: 'desc' },
          take: 25,
          include: { area: { select: { id: true, name: true } } },
        },
        fieldTrackingSessions: {
          orderBy: { startedAt: 'desc' },
          take: 15,
        },
        dailyFieldReports: {
          orderBy: { reportDate: 'desc' },
          take: 15,
        },
      },
    });

    if (!employee) {
      return res.status(404).json({ error: 'Employee not found' });
    }

    // Load Customer Dues (CDs) & Purchase Orders owned/created by this employee's login user
    const rawCDs = employee.userId
      ? await prisma.purchaseOrder.findMany({
          where: { createdById: employee.userId },
          include: {
            supplier: { select: { id: true, supplierCode: true, name: true, address: true } },
            buyer: { select: { id: true, buyerCode: true, businessName: true, area: true } },
            items: { select: { fruitName: true, quantity: true, unit: true } },
          },
          orderBy: { poDate: 'desc' },
          take: 100,
        })
      : [];

    const cds = rawCDs
      .filter((po) => String(po.poNumber || '').startsWith('CD/'))
      .map((po) => {
        const total = Number(po.grandTotal || 0);
        const paid = Number(po.advanceAmount || 0);
        const due = po.status === 'CLOSED' || po.status === 'REJECTED' || po.status === 'CANCELLED'
          ? 0
          : Math.max(0, Number(po.pendingAmount ?? total - paid));
        return {
          id: po.id,
          poNumber: po.poNumber,
          poDate: po.poDate,
          status: po.status,
          createdById: po.createdById,
          supplierName: po.buyer?.businessName || po.supplier?.name || 'Customer',
          area: po.buyer?.area || po.orderPersonPlace || po.deliveryAddress || '—',
          deliveryAddress: po.deliveryAddress || po.orderPersonPlace || '—',
          grandTotal: total,
          advanceAmount: paid,
          pendingAmount: due,
          itemsSummary: (po.items || [])
            .map((it) => `${it.fruitName} (${Number(it.quantity)} ${it.unit})`)
            .join(', '),
        };
      });

    const assignedBuyers = (employee.assignedBuyers || []).map((b) => {
      const invTotal = (b.invoices || []).reduce((s, i) => s + Number(i.grandTotal || 0), 0);
      const ordTotal = (b.orders || []).reduce((s, o) => s + Number(o.orderValue || 0), 0);
      const invDue = (b.invoices || []).reduce((s, i) => s + Number(i.balanceDue || 0), 0);
      const ordDue = (b.orders || []).reduce((s, o) => s + Number(o.dueAmount || 0), 0);
      return {
        id: b.id,
        buyerCode: b.buyerCode,
        businessName: b.businessName,
        contactPerson: b.contactPerson,
        mobile: b.mobile,
        area: b.fieldArea?.name || b.area || b.villageTown || b.city || '—',
        status: b.status,
        category: b.category,
        totalPurchases: Math.round((invTotal + ordTotal) * 100) / 100,
        outstandingDue: Math.round((invDue + ordDue) * 100) / 100,
      };
    });

    const areas = (employee.fieldAreaAssignments || []).map((a) => ({
      assignmentId: a.id,
      areaId: a.area.id,
      name: a.area.name,
      district: a.area.district,
      state: a.area.state,
      address: a.area.address,
      isPrimary: a.isPrimary,
      assignedAt: a.assignedAt,
      notes: a.notes,
      buyersCount: a.area._count?.buyers || 0,
      sellersCount: a.area._count?.sellers || 0,
    }));

    const isExternal = Boolean(employee.isExternalPayroll);
    const companyCost = isExternal ? Number(employee.companyWageRate || 0) : Number(employee.baseWageRate);
    const shiftConfig = getEmployeeShiftConfig(employee);

    const openCDs = cds.filter((c) => c.pendingAmount > 0 && c.status !== 'CLOSED' && c.status !== 'CANCELLED' && c.status !== 'REJECTED');
    const expensesTotal = (employee.expenseClaims || []).reduce((s, c) => s + Number(c.amountSpent || 0), 0);
    const wagesTotalPaid = (employee.wageRecords || []).reduce((s, w) => s + Number(w.amountPaid || 0), 0);

    return res.json({
      ...employee,
      baseWageRate: Number(employee.baseWageRate),
      companyWageRate: companyCost,
      adminWageRate: companyCost,
      shiftConfig,
      shiftTiming: shiftConfig.displayTiming,
      operations: {
        summary: {
          areasCount: areas.length,
          cdsCount: cds.length,
          openCDsCount: openCDs.length,
          totalCDAmount: Math.round(cds.reduce((s, c) => s + c.grandTotal, 0) * 100) / 100,
          totalCDPaid: Math.round(cds.reduce((s, c) => s + c.advanceAmount, 0) * 100) / 100,
          totalCDDue: Math.round(cds.reduce((s, c) => s + c.pendingAmount, 0) * 100) / 100,
          buyersCount: assignedBuyers.length,
          buyersSalesTotal: Math.round(assignedBuyers.reduce((s, b) => s + b.totalPurchases, 0) * 100) / 100,
          buyersDueTotal: Math.round(assignedBuyers.reduce((s, b) => s + b.outstandingDue, 0) * 100) / 100,
          sellersCount: (employee.assignedSellers || []).length,
          visitsCount: (employee.fieldVisits || []).length,
          leadsCount: (employee.assignedSalesLeads || []).length,
          pendingFollowUpsCount: (employee.buyerFollowUps || []).filter((f) => ['PENDING', 'OVERDUE', 'RESCHEDULED'].includes(f.status)).length,
          targetsCount: (employee.fieldWorkTargets || []).length,
          completedTargetsCount: (employee.fieldWorkTargets || []).filter((t) => t.status === 'COMPLETED').length,
          attendanceCount: (employee.attendanceRecords || []).length,
          expensesCount: (employee.expenseClaims || []).length,
          expensesTotal: Math.round(expensesTotal * 100) / 100,
          wagesTotalPaid: Math.round(wagesTotalPaid * 100) / 100,
        },
        areas,
        cds,
        assignedBuyers,
        sellers: employee.assignedSellers || [],
        visits: employee.fieldVisits || [],
        leads: employee.assignedSalesLeads || [],
        followUps: employee.buyerFollowUps || [],
        targets: employee.fieldWorkTargets || [],
        trackingSessions: employee.fieldTrackingSessions || [],
        dailyReports: employee.dailyFieldReports || [],
        attendanceRecords: employee.attendanceRecords || [],
      },
    });
  } catch (error) {
    console.error('getEmployeeById error:', error);
    return res.status(500).json({ error: 'Failed to fetch employee details' });
  }
}

/**
 * Generates sequential, collision-safe Employee ID: EMP-001, EMP-002, etc.
 * Finds the highest numerical sequence among existing employee IDs and increments.
 */
export async function generateNextEmployeeId(tx: any = prisma): Promise<string> {
  const existingEmployees = await tx.employee.findMany({
    select: { employeeId: true },
  });

  let maxSeq = 0;
  for (const emp of existingEmployees) {
    if (emp.employeeId) {
      const match = emp.employeeId.match(/EMP-(\d+)/i);
      if (match && match[1]) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxSeq) {
          maxSeq = num;
        }
      }
    }
  }

  let nextSeq = maxSeq + 1;
  while (true) {
    const candidate = `EMP-${String(nextSeq).padStart(3, '0')}`;
    const exists = await tx.employee.findUnique({
      where: { employeeId: candidate },
      select: { id: true },
    });
    if (!exists) {
      return candidate;
    }
    nextSeq++;
  }
}

export async function createEmployee(req: AuthRequest, res: Response) {
  try {
    const {
      fullName,
      email,
      phone,
      department,
      designation,
      wageType = 'MONTHLY',
      baseWageRate,
      isExternalPayroll = false,
      companyWageRate = 0,
      payrollFundingNotes,
      joiningDate,
      password,
    } = req.body;

    if (!fullName || !email || !department || !designation || baseWageRate === undefined) {
      return res.status(400).json({
        error: 'Full name, email, department, designation, and base wage rate are required',
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();

    // Check if an employee with this email already exists
    const existingEmployee = await prisma.employee.findFirst({
      where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
    });
    if (existingEmployee) {
      return res.status(400).json({
        error: `An employee with email '${normalizedEmail}' already exists (${existingEmployee.fullName} - ${existingEmployee.employeeId})`,
      });
    }

    // Provision or Link Login User if password provided
    let userId: string | null = null;
    if (password && String(password).trim()) {
      const pwd = String(password).trim();
      if (pwd.length < 6) {
        return res.status(400).json({ error: 'Login password must be at least 6 characters' });
      }

      const existingUser = await prisma.user.findFirst({
        where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
      });

      if (existingUser) {
        // Verify this user is not already assigned to another employee
        const assignedEmployee = await prisma.employee.findFirst({
          where: { userId: existingUser.id },
        });
        if (assignedEmployee) {
          return res.status(400).json({
            error: `User account '${normalizedEmail}' is already assigned to employee ${assignedEmployee.fullName} (${assignedEmployee.employeeId})`,
          });
        }

        // Update password and profile details for the existing user
        const passwordHash = await bcrypt.hash(pwd, 10);
        await prisma.user.update({
          where: { id: existingUser.id },
          data: {
            passwordHash,
            name: fullName.trim(),
            role: 'EMPLOYEE',
            phone: phone ? String(phone).trim() : existingUser.phone,
            department: department || existingUser.department,
            designation: designation ? String(designation).trim() : existingUser.designation,
            isActive: true,
          },
        });
        userId = existingUser.id;
      } else {
        const passwordHash = await bcrypt.hash(pwd, 10);
        const newUser = await prisma.user.create({
          data: {
            email: normalizedEmail,
            passwordHash,
            name: fullName.trim(),
            role: 'EMPLOYEE',
            phone: phone ? String(phone).trim() : null,
            department: department || null,
            designation: designation ? String(designation).trim() : null,
            isActive: true,
          },
        });
        userId = newUser.id;
      }
    } else {
      // If password wasn't provided, check if a user with this email already exists unlinked
      const existingUser = await prisma.user.findFirst({
        where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
      });
      if (existingUser) {
        const assignedEmployee = await prisma.employee.findFirst({
          where: { userId: existingUser.id },
        });
        if (!assignedEmployee) {
          userId = existingUser.id;
        }
      }
    }

    // Auto-generate employeeId safely with zero collision risk
    const employeeId = await generateNextEmployeeId();

    const newEmployee = await prisma.employee.create({
      data: {
        employeeId,
        userId,
        fullName: fullName.trim(),
        email: normalizedEmail,
        phone: phone ? String(phone).trim() : null,
        department,
        designation: String(designation).trim(),
        wageType,
        baseWageRate: Number(baseWageRate),
        isExternalPayroll: Boolean(isExternalPayroll),
        companyWageRate: isExternalPayroll ? Number(companyWageRate || 0) : Number(baseWageRate),
        payrollFundingNotes: payrollFundingNotes ? String(payrollFundingNotes).trim() : null,
        joiningDate: joiningDate ? new Date(joiningDate) : new Date(),
        status: 'ACTIVE',
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'EMPLOYEE_CREATED',
      entityType: 'EMPLOYEE',
      entityId: newEmployee.id,
      details: `Created employee ${newEmployee.fullName} (${newEmployee.employeeId})`,
      ipAddress: req.ip,
    });

    return res.status(201).json(newEmployee);
  } catch (error: any) {
    console.error('Error creating employee:', error);
    return res.status(500).json({
      error: error?.message || 'Failed to create employee',
      code: error?.code,
    });
  }
}

export async function updateEmployee(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const {
      fullName,
      email,
      phone,
      department,
      designation,
      wageType,
      baseWageRate,
      isExternalPayroll,
      companyWageRate,
      payrollFundingNotes,
      status,
      joiningDate,
      password,
    } = req.body;

    const existing = await prisma.employee.findUnique({
      where: { id },
      include: { user: true },
    });
    if (!existing) {
      return res.status(404).json({ error: 'Employee not found' });
    }

    const cleanEmail = email ? email.toLowerCase().trim() : undefined;

    // Check if new email is already used by another employee
    if (cleanEmail && cleanEmail !== existing.email.toLowerCase()) {
      const duplicateEmp = await prisma.employee.findFirst({
        where: {
          email: { equals: cleanEmail, mode: 'insensitive' },
          id: { not: id },
        },
      });
      if (duplicateEmp) {
        return res.status(400).json({
          error: `Email ${cleanEmail} is already used by employee ${duplicateEmp.fullName} (${duplicateEmp.employeeId})`,
        });
      }
    }

    const updated = await prisma.employee.update({
      where: { id },
      data: {
        fullName: fullName ? String(fullName).trim() : undefined,
        email: cleanEmail,
        phone: phone !== undefined ? (phone ? String(phone).trim() : null) : undefined,
        department: department || undefined,
        designation: designation ? String(designation).trim() : undefined,
        wageType: wageType || undefined,
        baseWageRate: baseWageRate !== undefined && baseWageRate !== '' ? Number(baseWageRate) : undefined,
        isExternalPayroll: isExternalPayroll !== undefined ? Boolean(isExternalPayroll) : undefined,
        companyWageRate: companyWageRate !== undefined ? Number(companyWageRate) : (isExternalPayroll ? 0 : undefined),
        payrollFundingNotes: payrollFundingNotes !== undefined ? (payrollFundingNotes ? String(payrollFundingNotes).trim() : null) : undefined,
        status: status || undefined,
        joiningDate: joiningDate ? new Date(joiningDate) : undefined,
      },
      include: {
        wageRecords: {
          orderBy: { createdAt: 'desc' },
          include: { payments: true },
        },
        expenseClaims: {
          orderBy: { createdAt: 'desc' },
          include: { payments: true },
        },
        user: true,
      },
    });

    // Sync or Provision login User account
    const targetEmail = cleanEmail || existing.email.toLowerCase().trim();
    const hasPassword = Boolean(password && String(password).trim().length >= 6);

    // 1. If employee already has a linked user
    if (existing.userId) {
      const userData: any = {};
      if (fullName) userData.name = String(fullName).trim();
      if (cleanEmail) userData.email = cleanEmail;
      if (department) userData.department = department;
      if (designation) userData.designation = String(designation).trim();
      if (hasPassword) {
        userData.passwordHash = await bcrypt.hash(String(password).trim(), 10);
      }
      if (status) {
        userData.isActive = status === 'ACTIVE';
      }
      if (Object.keys(userData).length > 0) {
        await prisma.user.update({
          where: { id: existing.userId },
          data: userData,
        });
        if (userData.passwordHash) {
          await revokeUserSessions(existing.userId, 'PASSWORD_RESET');
          notifyLiveSync({
            type: 'AUTH_FORCE_LOGOUT',
            entityId: existing.userId,
            metadata: { targetUserId: existing.userId, newPwdSig: userData.passwordHash.slice(-10) },
          });
        }
      }
    } else {
      // 2. Employee does not have userId set. Check if a User with targetEmail already exists.
      const existingUser = await prisma.user.findFirst({
        where: { email: { equals: targetEmail, mode: 'insensitive' } },
      });

      if (existingUser) {
        // Link employee to this existing user!
        await prisma.employee.update({
          where: { id },
          data: { userId: existingUser.id },
        });

        const userData: any = {
          name: updated.fullName,
          department: updated.department,
          designation: updated.designation,
        };
        if (hasPassword) {
          userData.passwordHash = await bcrypt.hash(String(password).trim(), 10);
        }
        if (status) {
          userData.isActive = status === 'ACTIVE';
        }
        await prisma.user.update({
          where: { id: existingUser.id },
          data: userData,
        });
        if (userData.passwordHash) {
          await revokeUserSessions(existingUser.id, 'PASSWORD_RESET');
          notifyLiveSync({
            type: 'AUTH_FORCE_LOGOUT',
            entityId: existingUser.id,
            metadata: { targetUserId: existingUser.id, newPwdSig: userData.passwordHash.slice(-10) },
          });
        }
      } else if (hasPassword) {
        // Create new user account and link to employee
        const passwordHash = await bcrypt.hash(String(password).trim(), 10);
        const newUser = await prisma.user.create({
          data: {
            name: updated.fullName,
            email: targetEmail,
            passwordHash,
            role: 'EMPLOYEE',
            department: updated.department,
            designation: updated.designation,
            isActive: status !== 'INACTIVE',
          },
        });
        await prisma.employee.update({
          where: { id },
          data: { userId: newUser.id },
        });
      }
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'EMPLOYEE_UPDATED',
      entityType: 'EMPLOYEE',
      entityId: id,
      details: `Updated employee ${updated.employeeId} (${updated.fullName})`,
      ipAddress: req.ip,
    });

    return res.json(updated);
  } catch (error: any) {
    console.error('Error updating employee:', error);
    return res.status(500).json({ error: error.message || 'Failed to update employee' });
  }
}

export async function toggleEmployeeStatus(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const employee = await prisma.employee.findUnique({ where: { id } });

    if (!employee) {
      return res.status(404).json({ error: 'Employee not found' });
    }

    const nextStatus = employee.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const updated = await prisma.employee.update({
      where: { id },
      data: { status: nextStatus },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'EMPLOYEE_STATUS_CHANGED',
      entityType: 'EMPLOYEE',
      entityId: id,
      details: `Employee ${employee.employeeId} set to ${nextStatus}`,
      ipAddress: req.ip,
    });

    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to change employee status' });
  }
}

/**
 * DELETE /api/employees/:id
 * Relieve/remove an employee and permanently revoke/delete their login credentials
 */
export async function deleteEmployee(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const adminId = req.user?.id;

    // Find employee by id or employeeId
    const employee = await prisma.employee.findFirst({
      where: {
        OR: [{ id }, { employeeId: id }],
      },
      include: { user: true },
    });

    if (!employee) {
      return res.status(404).json({ error: 'Employee not found' });
    }

    // Find linked user credentials record
    let linkedUser = employee.user;
    if (!linkedUser && employee.email) {
      linkedUser = await prisma.user.findFirst({
        where: { email: { equals: employee.email, mode: 'insensitive' } },
      });
    }

    const empName = employee.fullName;
    const empCode = employee.employeeId;
    const empEmail = linkedUser?.email || employee.email;

    // 1. Reassign POs created or approved by this user to current Admin to preserve FK integrity
    if (linkedUser && adminId) {
      await prisma.purchaseOrder.updateMany({
        where: { createdById: linkedUser.id },
        data: { createdById: adminId },
      });
      await prisma.purchaseOrder.updateMany({
        where: { approvedById: linkedUser.id },
        data: { approvedById: adminId },
      });
    }

    // 2. Delete the employee record (cascades wage records and expense claims)
    await prisma.employee.delete({
      where: { id: employee.id },
    });

    // 3. Delete linked user credentials completely so they cannot log in again
    if (linkedUser) {
      await prisma.user.delete({
        where: { id: linkedUser.id },
      });
    }

    // 4. Create audit log
    await createAuditLog({
      userId: adminId,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'EMPLOYEE_REMOVED',
      entityType: 'EMPLOYEE',
      entityId: employee.id,
      details: `Relieved / Removed employee ${empCode} (${empName}, Email: ${empEmail}) and permanently deleted login credentials.`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `Employee ${empName} (${empCode}) relieved and login credentials permanently removed.`,
      deletedId: employee.id,
    });
  } catch (error: any) {
    console.error('Failed to relieve/delete employee:', error);
    return res.status(500).json({ error: 'Failed to relieve employee', details: error.message });
  }
}

