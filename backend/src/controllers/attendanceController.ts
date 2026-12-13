import { Response } from 'express';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { getEmployeeShiftConfig } from '../utils/shiftConfig.js';

/**
 * Official Attendance Reference Location:
 * Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011.
 * Latitude: 18.0094182, Longitude: 79.5793840, Allowed Radius: 100m
 */
export const OFFICIAL_OFFICE_LOCATION = {
  name: 'SAFAL Head Office (Sri Sri Sri Ford Service)',
  address: 'Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011',
  latitude: 18.0094182,
  longitude: 79.5793840,
  allowedRadiusMeters: 100,
  googleMapsUrl: 'https://www.google.com/maps?q=18.0094182,79.5793840',
};

/**
 * Returns YYYY-MM-DD date in Asia/Kolkata timezone as a UTC Date object
 */
export function getTodayDate(inputDate?: string): Date {
  if (inputDate) {
    const trimmed = inputDate.split('T')[0];
    return new Date(`${trimmed}T00:00:00.000Z`);
  }
  const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return new Date(`${dateStr}T00:00:00.000Z`);
}

/**
 * Get current time details in IST
 */
export function getIstTimeDetails(date = new Date()) {
  const istFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = istFormatter.formatToParts(date);
  const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
  const timeFormatted = date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return { hour, minute, timeFormatted };
}

/**
 * Calculates distance in meters between two GPS coordinates using the Haversine formula
 */
export function calculateHaversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const rad = Math.PI / 180;
  const φ1 = lat1 * rad;
  const φ2 = lat2 * rad;
  const Δφ = (lat2 - lat1) * rad;
  const Δλ = (lon2 - lon1) * rad;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

/**
 * Processes attendance photo (base64 or uploaded file):
 * Retains the base64 data URI directly for persistent, cloud-resilient photo storage in PostgreSQL.
 */
function processAttendancePhoto(dataString?: string, file?: Express.Multer.File): string | null {
  if (file) {
    try {
      const buffer = fs.readFileSync(file.path);
      const mime = file.mimetype || 'image/jpeg';
      return `data:${mime};base64,${buffer.toString('base64')}`;
    } catch {
      return `/uploads/${file.filename}`;
    }
  }

  if (!dataString || typeof dataString !== 'string') return null;

  const trimmed = dataString.trim();
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }

  return `data:image/jpeg;base64,${trimmed}`;
}

/**
 * POST /api/attendance/clock-in
 * Record employee punch-in arrival at workplace with GPS geofence verification
 * and automatic late arrival penalty calculation.
 */
export async function clockIn(req: AuthRequest, res: Response) {
  try {
    const userPayload = req.user;
    if (!userPayload?.id) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    const userId = userPayload.id;

    const today = getTodayDate();
    const now = new Date();
    const { hour, minute, timeFormatted } = getIstTimeDetails(now);

    // 1. Check if user already clocked in today
    const existing = await prisma.attendanceRecord.findUnique({
      where: {
        userId_date: {
          userId,
          date: today,
        },
      },
    });

    if (existing) {
      const existingIst = getIstTimeDetails(existing.clockInTime);
      return res.status(400).json({
        message: `Attendance already recorded today at ${existingIst.timeFormatted}.`,
        attendance: existing,
      });
    }

    // 2. Retrieve linked employee record
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { employee: true },
    });

    let linkedEmployee = user?.employee;
    if (!linkedEmployee && user?.email) {
      linkedEmployee = await prisma.employee.findFirst({
        where: {
          OR: [
            { userId: user.id },
            { email: { equals: user.email, mode: 'insensitive' } },
          ],
        },
      });
      if (linkedEmployee && !linkedEmployee.userId) {
        await prisma.employee.update({
          where: { id: linkedEmployee.id },
          data: { userId: user.id, status: 'ACTIVE' },
        });
      }
    } else if (linkedEmployee) {
      await prisma.employee.update({
        where: { id: linkedEmployee.id },
        data: { status: 'ACTIVE' },
      });
    }

    // 3. Fetch Attendance Policy Configuration
    let policy = await prisma.attendancePolicyConfig.findFirst();
    if (!policy) {
      policy = await prisma.attendancePolicyConfig.create({
        data: {
          gracePeriodMinutes: 59,
          penaltyPerHourAmount: 100,
          requireGps: true,
          maxAllowedAccuracyMeters: 150,
        },
      });
    }

    // 4. Exact GPS Geofence Verification against Approved Office Location
    // Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011 (18.0094182, 79.5793840, Radius: 100m)
    const rawLat = req.body.latitude ? parseFloat(req.body.latitude) : null;
    const rawLng = req.body.longitude ? parseFloat(req.body.longitude) : null;
    const rawAccuracy = req.body.gpsAccuracyMeters || req.body.accuracy ? parseFloat(req.body.gpsAccuracyMeters || req.body.accuracy) : null;

    if (rawLat === null || rawLng === null || isNaN(rawLat) || isNaN(rawLng)) {
      return res.status(400).json({
        message: 'Please enable device location to continue.',
      });
    }

    const maxAllowedAccuracy = policy?.maxAllowedAccuracyMeters || 100;
    if (rawAccuracy !== null && !isNaN(rawAccuracy) && rawAccuracy > maxAllowedAccuracy) {
      return res.status(400).json({
        message: 'Unable to verify your location accurately. Please retry outdoors.',
        details: { accuracy: rawAccuracy, maxAllowed: maxAllowedAccuracy },
      });
    }

    // Always compare employee GPS coordinates against the fixed company location
    const distanceMeters = calculateHaversineDistance(
      rawLat,
      rawLng,
      OFFICIAL_OFFICE_LOCATION.latitude,
      OFFICIAL_OFFICE_LOCATION.longitude
    );

    const allowedRadius = OFFICIAL_OFFICE_LOCATION.allowedRadiusMeters; // 100 meters
    let locationStatus = 'VERIFIED';

    if (distanceMeters > allowedRadius) {
      locationStatus = 'OUT_OF_BOUNDS';
      return res.status(400).json({
        message: 'Attendance denied. You must be physically present at the approved SAFAL office location.',
        details: {
          workplaceName: OFFICIAL_OFFICE_LOCATION.name,
          address: OFFICIAL_OFFICE_LOCATION.address,
          distanceMeters,
          allowedRadiusMeters: allowedRadius,
          latitude: rawLat,
          longitude: rawLng,
          officeLatitude: OFFICIAL_OFFICE_LOCATION.latitude,
          officeLongitude: OFFICIAL_OFFICE_LOCATION.longitude,
          googleMapsUrl: OFFICIAL_OFFICE_LOCATION.googleMapsUrl,
        },
      });
    }

    const officialWp = await prisma.workplaceLocation.findFirst({
      where: {
        OR: [
          { name: OFFICIAL_OFFICE_LOCATION.name },
          { address: { contains: 'Kakatiya', mode: 'insensitive' } },
        ],
      },
    });
    const workplaceLocationId = officialWp?.id || null;
    const workplaceName = OFFICIAL_OFFICE_LOCATION.name;

    // Check mandatory live selfie photo
    const uploadedPhoto = processAttendancePhoto(req.body.photo || req.body.image, req.file);
    if (!uploadedPhoto) {
      return res.status(400).json({
        message: 'Camera permission is required for attendance verification.',
      });
    }

    // 5. Determine Individual Employee Shift Configuration & Timing
    const shift = getEmployeeShiftConfig({
      email: user?.email,
      name: user?.name,
      fullName: linkedEmployee?.fullName || user?.employee?.fullName,
      employeeId: linkedEmployee?.employeeId,
    });

    const shiftStartTotalMinutes = shift.startHour * 60 + shift.startMinute;
    const actualArrivalTotalMinutes = hour * 60 + minute;
    const lateMinutes = Math.max(0, actualArrivalTotalMinutes - shiftStartTotalMinutes);

    const isLate = lateMinutes > 0;
    const status = isLate ? 'LATE' : 'PRESENT';

    // 6. Calculate Late Arrival Penalty
    // Rule: Lateness <= gracePeriodMinutes (59 min) => ₹0.
    // >= 60 min (1 hr) => ₹100, +₹100 for each additional completed hour.
    let penaltyAmount = 0;
    if (lateMinutes > policy.gracePeriodMinutes) {
      const completedLateHours = Math.floor(lateMinutes / 60);
      penaltyAmount = completedLateHours * Number(policy.penaltyPerHourAmount);
      if (policy.maxDailyPenalty && penaltyAmount > Number(policy.maxDailyPenalty)) {
        penaltyAmount = Number(policy.maxDailyPenalty);
      }
    }

    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'Office Network';

    const locationDisplay =
      req.body.location ||
      `${OFFICIAL_OFFICE_LOCATION.name} (GPS Verified ${distanceMeters}m)`;

    let notes = isLate
      ? `Late arrival by ${lateMinutes}m at ${timeFormatted} (Assigned Shift: ${shift.displayTiming} · ${shift.shiftName} · GPS Verified ${distanceMeters}m).`
      : `On-time arrival at ${timeFormatted} (Assigned Shift: ${shift.displayTiming} · ${shift.shiftName} · GPS Verified ${distanceMeters}m).`;

    if (penaltyAmount > 0) {
      notes += ` Automatic late penalty generated: ₹${penaltyAmount} (${Math.floor(lateMinutes / 60)} completed hours late).`;
    }

    // 7. Create Attendance Record
    const record = await prisma.attendanceRecord.create({
      data: {
        userId,
        employeeId: linkedEmployee?.id || user?.employee?.id || null,
        date: today,
        clockInTime: now,
        status: status as any,
        photoUrl: uploadedPhoto,
        location: locationDisplay,
        clockInIp: clientIp,
        notes,
        // GPS Fields
        latitude: rawLat !== null ? rawLat : undefined,
        longitude: rawLng !== null ? rawLng : undefined,
        gpsAccuracyMeters: rawAccuracy !== null ? rawAccuracy : undefined,
        workplaceLocationId,
        workplaceName,
        distanceMeters,
        locationStatus,
        // Shift & Late Penalty Fields
        assignedShiftName: shift.shiftName,
        shiftStartTime: shift.startTimeFormatted,
        shiftEndTime: shift.endTimeFormatted,
        lateMinutes,
        penaltyAmount,
        penaltyWaived: false,
      },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        employee: { select: { id: true, employeeId: true, fullName: true, department: true, designation: true } },
        workplaceLocation: true,
      },
    });

    // 8. Create Attendance Salary Deduction Record if Penalty Generated
    let deductionRecord = null;
    if (penaltyAmount > 0 && linkedEmployee) {
      const monthYear = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
      deductionRecord = await prisma.attendanceSalaryDeduction.create({
        data: {
          attendanceRecordId: record.id,
          employeeId: linkedEmployee.id,
          date: today,
          lateDurationMinutes: lateMinutes,
          penaltyAmount,
          status: 'PENDING_APPROVAL',
          payPeriodMonthYear: monthYear,
          notes: `Automatic penalty for ${lateMinutes}m late arrival on ${today.toISOString().split('T')[0]} (${Math.floor(lateMinutes / 60)} completed hours × ₹${policy.penaltyPerHourAmount}).`,
        },
      });
    }

    await createAuditLog({
      userId,
      userName: userPayload.name,
      userRole: userPayload.role,
      action: 'CLOCK_IN',
      entityType: 'ATTENDANCE',
      entityId: record.id,
      details: `${userPayload.name} clocked in at ${timeFormatted} (${status}, Late: ${lateMinutes}m, Penalty: ₹${penaltyAmount}, Workplace: ${workplaceName}, Distance: ${distanceMeters ?? 'N/A'}m)`,
      ipAddress: clientIp,
    });

    return res.status(201).json({
      message: isLate
        ? penaltyAmount > 0
          ? `Location verified. Late arrival by ${lateMinutes}m (${Math.floor(lateMinutes / 60)}h late). Late penalty of ₹${penaltyAmount} logged.`
          : `Location verified. Late arrival by ${lateMinutes}m (within grace period). No penalty applied.`
        : `Location verified. You can mark attendance. On-time arrival recorded at ${timeFormatted}!`,
      attendance: record,
      deduction: deductionRecord,
      shift,
    });
  } catch (error: any) {
    console.error('Clock-in error:', error);
    return res.status(500).json({ message: 'Failed to record clock-in', error: error.message });
  }
}

/**
 * POST /api/attendance/clock-out
 * Record employee punch-out departure from office
 */
export async function clockOut(req: AuthRequest, res: Response) {
  try {
    const userPayload = req.user;
    if (!userPayload?.id) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    const userId = userPayload.id;

    const today = getTodayDate();
    const now = new Date();
    const outIst = getIstTimeDetails(now);
    const { timeFormatted } = outIst;

    const existing = await prisma.attendanceRecord.findUnique({
      where: {
        userId_date: {
          userId,
          date: today,
        },
      },
      include: {
        employee: true,
      },
    });

    if (!existing) {
      return res.status(400).json({
        message: 'No clock-in recorded for today. Please clock in before clocking out.',
      });
    }

    if (existing.clockOutTime) {
      const outIst = getIstTimeDetails(existing.clockOutTime);
      return res.status(400).json({
        message: `Already clocked out today at ${outIst.timeFormatted}.`,
        attendance: existing,
      });
    }

    // 4. Exact GPS Geofence Verification against Approved Office Location for Office Out
    // Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011 (18.0094182, 79.5793840, Radius: 100m)
    const rawLat = req.body.latitude ? parseFloat(req.body.latitude) : null;
    const rawLng = req.body.longitude ? parseFloat(req.body.longitude) : null;
    const rawAccuracy = req.body.gpsAccuracyMeters || req.body.accuracy ? parseFloat(req.body.gpsAccuracyMeters || req.body.accuracy) : null;

    let policy = await prisma.attendancePolicyConfig.findFirst();
    const maxAllowedAccuracy = policy?.maxAllowedAccuracyMeters || 100;

    if (rawLat === null || rawLng === null || isNaN(rawLat) || isNaN(rawLng)) {
      return res.status(400).json({
        message: 'Please enable device location to continue.',
      });
    }

    if (rawAccuracy !== null && !isNaN(rawAccuracy) && rawAccuracy > maxAllowedAccuracy) {
      return res.status(400).json({
        message: 'Unable to verify your location accurately. Please retry outdoors.',
        details: { accuracy: rawAccuracy, maxAllowed: maxAllowedAccuracy },
      });
    }

    // Always compare employee GPS coordinates against the fixed company location
    const distanceMeters = calculateHaversineDistance(
      rawLat,
      rawLng,
      OFFICIAL_OFFICE_LOCATION.latitude,
      OFFICIAL_OFFICE_LOCATION.longitude
    );

    const allowedRadius = OFFICIAL_OFFICE_LOCATION.allowedRadiusMeters; // 100 meters
    if (distanceMeters > allowedRadius) {
      return res.status(400).json({
        message: 'Attendance denied. You must be physically present at the approved SAFAL office location.',
        details: {
          workplaceName: OFFICIAL_OFFICE_LOCATION.name,
          address: OFFICIAL_OFFICE_LOCATION.address,
          distanceMeters,
          allowedRadiusMeters: allowedRadius,
          latitude: rawLat,
          longitude: rawLng,
          officeLatitude: OFFICIAL_OFFICE_LOCATION.latitude,
          officeLongitude: OFFICIAL_OFFICE_LOCATION.longitude,
          googleMapsUrl: OFFICIAL_OFFICE_LOCATION.googleMapsUrl,
        },
      });
    }

    const uploadedOutPhoto = processAttendancePhoto(req.body.photo || req.body.image, req.file);
    if (!uploadedOutPhoto) {
      return res.status(400).json({
        message: 'Camera permission is required for attendance verification.',
      });
    }

    // Calculate total minutes worked
    const diffMs = now.getTime() - existing.clockInTime.getTime();
    const totalMinutes = Math.max(0, Math.round(diffMs / (1000 * 60)));

    // Individual employee shift configuration
    const shift = getEmployeeShiftConfig({
      email: userPayload.email,
      name: userPayload.name,
      fullName: (existing as any).employee?.fullName,
      employeeId: (existing as any).employee?.employeeId,
    });

    // Progressive Early Departure Detection & Penalty (₹100 per 30-min block early before shift end)
    const shiftEndTotalMinutes = shift.endHour * 60 + shift.endMinute;
    const actualOutTotalMinutes = outIst.hour * 60 + outIst.minute;
    const earlyMinutes = Math.max(0, shiftEndTotalMinutes - actualOutTotalMinutes);
    const earlyBlocks30 = earlyMinutes > 0 ? Math.ceil(earlyMinutes / 30) : 0;
    const earlyPenalty = earlyBlocks30 * 100;
    const earlyPercentage =
      earlyMinutes > 0
        ? Math.max(1, Math.min(100, Math.round((earlyMinutes / Math.max(1, shift.totalMinutes)) * 100)))
        : 0;
    const totalCombinedPenalty = Number(existing.penaltyAmount || 0) + earlyPenalty;

    // If worked less than half of their shift duration, mark as HALF_DAY unless already LATE
    const halfShiftMinutes = Math.floor(shift.totalMinutes / 2);
    let finalStatus = existing.status;
    if (totalMinutes < halfShiftMinutes && existing.status !== 'LATE') {
      finalStatus = 'HALF_DAY';
    }

    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    const durationStr = `${hours}h ${mins}m`;

    const earlyNote =
      earlyMinutes > 0
        ? ` | Early departure by ${earlyMinutes}m (${earlyPercentage}% before ${shift.endTimeFormatted}) — Deduction: ₹${earlyPenalty} (${earlyBlocks30} × 30m @ ₹100)`
        : '';

    const updated = await prisma.attendanceRecord.update({
      where: { id: existing.id },
      data: {
        clockOutTime: now,
        totalMinutes,
        status: finalStatus,
        earlyDepartureMinutes: earlyMinutes,
        earlyDeparturePenalty: earlyPenalty,
        earlyDeparturePercentage: earlyPercentage,
        penaltyAmount: totalCombinedPenalty,
        clockOutPhotoUrl: uploadedOutPhoto,
        clockOutLatitude: rawLat,
        clockOutLongitude: rawLng,
        clockOutGpsAccuracyMeters: rawAccuracy,
        clockOutDistanceMeters: distanceMeters,
        clockOutLocationStatus: 'VERIFIED',
        notes: `${existing.notes ? existing.notes + ' | ' : ''}Office Out at ${timeFormatted} (Worked: ${durationStr} / ${shift.displayTiming} · ${shift.shiftName} · GPS Verified ${distanceMeters}m)${earlyNote}`,
      },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        employee: { select: { id: true, employeeId: true, fullName: true, department: true, designation: true } },
        workplaceLocation: true,
      },
    });

    let deductionRecord = null;
    if (earlyPenalty > 0 && existing.employeeId) {
      const monthYear = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
      const existingDeduction = await prisma.attendanceSalaryDeduction.findUnique({
        where: { attendanceRecordId: existing.id },
      });
      const earlyDedNote = `Early departure by ${earlyMinutes}m (${earlyPercentage}% early before ${shift.endTimeFormatted}) on ${today.toISOString().split('T')[0]}: ₹${earlyPenalty} (${earlyBlocks30} × 30m @ ₹100).`;
      if (existingDeduction) {
        deductionRecord = await prisma.attendanceSalaryDeduction.update({
          where: { id: existingDeduction.id },
          data: {
            lateDurationMinutes: existingDeduction.lateDurationMinutes + earlyMinutes,
            penaltyAmount: Number(existingDeduction.penaltyAmount) + earlyPenalty,
            notes: `${existingDeduction.notes ? existingDeduction.notes + ' | ' : ''}${earlyDedNote}`,
          },
        });
      } else {
        deductionRecord = await prisma.attendanceSalaryDeduction.create({
          data: {
            attendanceRecordId: existing.id,
            employeeId: existing.employeeId,
            date: today,
            lateDurationMinutes: earlyMinutes,
            penaltyAmount: earlyPenalty,
            status: 'PENDING_APPROVAL',
            payPeriodMonthYear: monthYear,
            notes: earlyDedNote,
          },
        });
      }
    }

    await createAuditLog({
      userId,
      userName: userPayload.name,
      userRole: userPayload.role,
      action: 'CLOCK_OUT',
      entityType: 'ATTENDANCE',
      entityId: updated.id,
      details: `${userPayload.name} clocked out at ${timeFormatted}. Total duration: ${durationStr}${earlyMinutes > 0 ? `, Early: ${earlyMinutes}m (${earlyPercentage}%), Early Penalty: ₹${earlyPenalty}` : ''} (GPS Verified ${distanceMeters}m)`,
    });

    return res.json({
      message:
        earlyMinutes > 0
          ? `Location verified. Office Out recorded at ${timeFormatted} (${earlyMinutes}m early before ${shift.endTimeFormatted} · ${earlyPercentage}% early). Early departure deduction: ₹${earlyPenalty}.`
          : `Location verified. Office Out recorded at ${timeFormatted}. Shift completed (${durationStr}). Have a great evening!`,
      attendance: updated,
      deduction: deductionRecord,
      earlyDeparture: {
        minutes: earlyMinutes,
        percentage: earlyPercentage,
        penaltyAmount: earlyPenalty,
        shiftEndTime: shift.endTimeFormatted,
      },
    });
  } catch (error: any) {
    console.error('Clock-out error:', error);
    return res.status(500).json({ message: 'Failed to record clock-out', error: error.message });
  }
}

/**
 * GET /api/attendance/today
 * Retrieve current user's attendance state for today
 */
export async function getTodayStatus(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const today = getTodayDate();
    const record = await prisma.attendanceRecord.findUnique({
      where: {
        userId_date: {
          userId,
          date: today,
        },
      },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        employee: { select: { id: true, employeeId: true, fullName: true, department: true, designation: true } },
        workplaceLocation: true,
        payrollDeduction: true,
        correctionRequests: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // Company-wide today count for quick stats
    const todayRecords = await prisma.attendanceRecord.findMany({
      where: { date: today },
    });

    const activeInOfficeCount = todayRecords.filter((r) => !r.clockOutTime).length;
    const totalPresentCount = todayRecords.length;
    const lateCount = todayRecords.filter((r) => r.status === 'LATE').length;

    // Get user and individual shift config
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { employee: true },
    });
    const shiftConfig = getEmployeeShiftConfig({
      email: user?.email,
      name: user?.name,
      fullName: user?.employee?.fullName,
      employeeId: user?.employee?.employeeId,
    });

    // Also get active workplaces so client modal knows authorized locations
    const workplaces = await prisma.workplaceLocation.findMany({
      where: { isActive: true },
      select: { id: true, name: true, address: true, latitude: true, longitude: true, allowedRadiusMeters: true },
    });

    const policy = await prisma.attendancePolicyConfig.findFirst();
    const todayHolidays = await prisma.attendanceHoliday.findMany({
      where: { date: today },
      include: { employee: { select: { id: true, employeeId: true, fullName: true } } },
    });
    const todayHoliday =
      todayHolidays.find(
        (h) =>
          h.appliesToAll ||
          (user?.employee?.id && h.employeeId === user.employee.id) ||
          (!h.employeeId && h.department && user?.employee?.department?.toLowerCase().includes(h.department.toLowerCase()))
      ) || null;

    return res.json({
      record: record || null,
      isClockedIn: !!record,
      isClockedOut: !!record?.clockOutTime,
      shiftConfig,
      workplaces,
      todayHoliday,
      hubGeofenceRadiusMeters: HUB_PRESENCE_RADIUS_METERS,
      officialOfficeLocation: OFFICIAL_OFFICE_LOCATION,
      policy: policy || {
        gracePeriodMinutes: 59,
        penaltyPerHourAmount: 100,
        requireGps: true,
        maxAllowedAccuracyMeters: 100,
      },
      officeOverview: {
        totalPresent: totalPresentCount,
        activeInOffice: activeInOfficeCount,
        lateArrivals: lateCount,
      },
    });
  } catch (error: any) {
    console.error('getTodayStatus error:', error);
    return res.status(500).json({ message: 'Failed to load today status', error: error.message });
  }
}

/**
 * GET /api/attendance/my-history
 * Retrieve current user's past attendance records and monthly statistics
 */
export async function getMyHistory(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const records = await prisma.attendanceRecord.findMany({
      where: { userId },
      orderBy: { date: 'desc' },
      take: 90,
      include: {
        employee: { select: { id: true, employeeId: true, fullName: true, designation: true, department: true } },
        workplaceLocation: true,
        payrollDeduction: true,
        correctionRequests: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // Calculate metrics
    const totalDays = records.length;
    const onTimeDays = records.filter((r) => r.status === 'PRESENT').length;
    const lateDays = records.filter((r) => r.status === 'LATE').length;
    const halfDays = records.filter((r) => r.status === 'HALF_DAY').length;
    const totalMinutes = records.reduce((sum, r) => sum + (r.totalMinutes || 0), 0);
    const totalHours = Math.round((totalMinutes / 60) * 10) / 10;
    const onTimePercentage = totalDays > 0 ? Math.round((onTimeDays / totalDays) * 100) : 100;

    const totalPenalties = records.reduce((sum, r) => sum + Number(r.penaltyAmount || 0), 0);
    const totalWaivedPenalties = records
      .filter((r) => r.penaltyWaived)
      .reduce((sum, r) => sum + Number(r.penaltyAmount || 0), 0);

    return res.json({
      records,
      metrics: {
        totalDays,
        onTimeDays,
        lateDays,
        halfDays,
        totalHours,
        totalMinutes,
        onTimePercentage,
        totalPenalties,
        totalWaivedPenalties,
        netPenalties: totalPenalties - totalWaivedPenalties,
      },
    });
  } catch (error: any) {
    console.error('getMyHistory error:', error);
    return res.status(500).json({ message: 'Failed to load attendance history', error: error.message });
  }
}

/**
 * GET /api/attendance/summary/employee
 * Dedicated endpoint for Employee Dashboard "Attendance & Salary Deductions" tab:
 * - Attendance summary (working days, present, on-time, late, total late hours)
 * - Salary deduction summary (penalties this month, pending, approved, estimated salary after deductions)
 * - Detailed attendance history with GPS, photos, late penalties, and dispute requests.
 */
export async function getEmployeeAttendanceSummary(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const { month } = req.query; // format: "2026-11"
    const now = new Date();
    const currentMonthYear =
      typeof month === 'string' && month.match(/^\d{4}-\d{2}$/)
        ? month
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const [yearStr, monthStr] = currentMonthYear.split('-');
    const year = parseInt(yearStr, 10);
    const monthIndex = parseInt(monthStr, 10) - 1;

    const startDate = new Date(Date.UTC(year, monthIndex, 1));
    const endDate = new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59, 999));

    // Get employee details and base wage rate
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        employee: {
          include: {
            wageRecords: {
              where: {
                payPeriod: { contains: currentMonthYear },
              },
            },
          },
        },
      },
    });

    const employee = user?.employee;
    const baseWageRate = employee ? Number(employee.baseWageRate) : 0;
    const shift = getEmployeeShiftConfig({
      email: user?.email,
      name: user?.name,
      fullName: employee?.fullName,
      employeeId: employee?.employeeId,
    });

    // Query attendance records for the selected month
    const records = await prisma.attendanceRecord.findMany({
      where: {
        userId,
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
      orderBy: { date: 'desc' },
      include: {
        workplaceLocation: true,
        payrollDeduction: true,
        correctionRequests: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // Sundays are INCLUDED as working days; only Admin-declared holidays (All, Employee-specific, or Dept) are excluded
    const totalDaysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const rawMonthHolidays = await prisma.attendanceHoliday.findMany({
      where: { date: { gte: startDate, lte: endDate } },
      include: { employee: { select: { id: true, employeeId: true, fullName: true } } },
      orderBy: { date: 'asc' },
    });
    const monthHolidays = rawMonthHolidays.filter(
      (h) =>
        h.appliesToAll ||
        (employee?.id && h.employeeId === employee.id) ||
        (!h.employeeId && h.department && employee?.department?.toLowerCase().includes(h.department.toLowerCase()))
    );
    const uniqueHolidayDays = new Set(monthHolidays.map((h) => new Date(h.date).toISOString().slice(0, 10)));
    const holidaysCount = uniqueHolidayDays.size;
    const totalWorkingDaysInMonth = Math.max(0, totalDaysInMonth - holidaysCount);

    const presentDays = records.length;
    const onTimeArrivals = records.filter((r) => r.status === 'PRESENT').length;
    const lateArrivals = records.filter((r) => r.status === 'LATE').length;
    const halfDays = records.filter((r) => r.status === 'HALF_DAY').length;
    const totalLateMinutes = records.reduce((sum, r) => sum + (r.lateMinutes || 0), 0);
    const totalLateHours = Math.round((totalLateMinutes / 60) * 10) / 10;

    // Deductions calculations
    const deductions = await prisma.attendanceSalaryDeduction.findMany({
      where: {
        employeeId: employee?.id || '',
        payPeriodMonthYear: currentMonthYear,
      },
      include: {
        attendanceRecord: true,
      },
    });

    const totalPenaltyAccrued = deductions.reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
    const approvedDeductions = deductions
      .filter((d) => d.status === 'APPROVED' || d.status === 'APPLIED_TO_PAYROLL')
      .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
    const pendingDeductions = deductions
      .filter((d) => d.status === 'PENDING_APPROVAL')
      .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
    const waivedDeductions = deductions
      .filter((d) => d.status === 'WAIVED')
      .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);

    const estimatedNetSalary = Math.max(0, baseWageRate - approvedDeductions);

    return res.json({
      monthYear: currentMonthYear,
      employee: {
        id: employee?.id,
        employeeId: employee?.employeeId,
        fullName: employee?.fullName || user?.name,
        department: employee?.department,
        designation: employee?.designation,
        baseWageRate,
      },
      shift,
      attendanceSummary: {
        totalDaysInMonth,
        holidaysCount,
        totalWorkingDaysInMonth,
        presentDays,
        onTimeArrivals,
        lateArrivals,
        halfDays,
        totalLateMinutes,
        totalLateHours,
      },
      holidays: monthHolidays,
      deductionSummary: {
        baseWageRate,
        totalPenaltyAccrued,
        approvedDeductions,
        pendingDeductions,
        waivedDeductions,
        estimatedNetSalary,
      },
      records,
      deductions,
    });
  } catch (error: any) {
    console.error('getEmployeeAttendanceSummary error:', error);
    return res.status(500).json({ message: 'Failed to load employee attendance summary', error: error.message });
  }
}

/**
 * POST /api/attendance/correction-request
 * Submit an attendance dispute/correction request for an attendance record
 */
export async function submitCorrectionRequest(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const { attendanceRecordId, requestedTime, reason } = req.body;

    if (!attendanceRecordId || !reason || !reason.trim()) {
      return res.status(400).json({ message: 'Attendance record ID and valid reason are required.' });
    }

    // Verify record ownership
    const record = await prisma.attendanceRecord.findUnique({
      where: { id: attendanceRecordId },
      include: { employee: true },
    });

    if (!record) {
      return res.status(404).json({ message: 'Attendance record not found.' });
    }

    if (record.userId !== userId && req.user?.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Permission denied: Cannot dispute another employee’s attendance record.' });
    }

    // Check if employee is linked
    let employeeId = record.employeeId;
    if (!employeeId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: { employee: true },
      });
      employeeId = user?.employee?.id || null;
    }

    if (!employeeId) {
      return res.status(400).json({ message: 'No linked employee profile found to file dispute.' });
    }

    const correction = await prisma.attendanceCorrectionRequest.create({
      data: {
        attendanceRecordId,
        employeeId,
        requestedTime: requestedTime ? new Date(requestedTime) : undefined,
        reason: reason.trim(),
        status: 'PENDING',
      },
      include: {
        attendanceRecord: true,
        employee: { select: { employeeId: true, fullName: true } },
      },
    });

    await createAuditLog({
      userId,
      userName: req.user?.name || 'Employee',
      userRole: req.user?.role || 'EMPLOYEE',
      action: 'ATTENDANCE_CORRECTION_REQUESTED',
      entityType: 'ATTENDANCE',
      entityId: record.id,
      details: `Correction requested for record ${record.id}: "${reason.trim()}"`,
    });

    return res.status(201).json({
      message: 'Attendance correction request submitted successfully. Awaiting Admin/HR review.',
      correction,
    });
  } catch (error: any) {
    console.error('submitCorrectionRequest error:', error);
    return res.status(500).json({ message: 'Failed to submit correction request', error: error.message });
  }
}

/**
 * POST /api/attendance/admin/correction/:id/review
 * Admin reviews and approves or rejects an employee's attendance correction request
 */
export async function reviewCorrectionRequest(req: AuthRequest, res: Response) {
  try {
    const adminId = req.user?.id;
    const { id } = req.params;
    const { status, adminComments, waivePenalty } = req.body;

    if (!['APPROVED', 'REJECTED'].includes(status)) {
      return res.status(400).json({ message: 'Status must be either APPROVED or REJECTED' });
    }

    const correction = await prisma.attendanceCorrectionRequest.findUnique({
      where: { id },
      include: {
        attendanceRecord: {
          include: {
            payrollDeduction: true,
          },
        },
        employee: true,
      },
    });

    if (!correction) {
      return res.status(404).json({ message: 'Correction request not found' });
    }

    const updated = await prisma.attendanceCorrectionRequest.update({
      where: { id },
      data: {
        status,
        adminComments: adminComments || undefined,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
    });

    // If approved and waiver requested or penalty should be cleared
    if (status === 'APPROVED') {
      const recordId = correction.attendanceRecordId;
      await prisma.attendanceRecord.update({
        where: { id: recordId },
        data: {
          penaltyWaived: true,
          waiverReason: adminComments || 'Approved by Admin upon dispute review',
        },
      });

      // Update linked salary deduction if exists
      if (correction.attendanceRecord?.payrollDeduction) {
        await prisma.attendanceSalaryDeduction.update({
          where: { attendanceRecordId: recordId },
          data: {
            status: 'WAIVED',
            notes: `${correction.attendanceRecord.payrollDeduction.notes || ''} [WAIVED by Admin: ${adminComments || 'Dispute Approved'}]`,
          },
        });
      }
    }

    await createAuditLog({
      userId: adminId,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'ATTENDANCE_CORRECTION_REVIEWED',
      entityType: 'ATTENDANCE',
      entityId: correction.attendanceRecordId,
      details: `Dispute request ${id} ${status} by Admin. Comments: ${adminComments || 'None'}`,
    });

    return res.json({
      message: `Correction request has been ${status}.`,
      correction: updated,
    });
  } catch (error: any) {
    console.error('reviewCorrectionRequest error:', error);
    return res.status(500).json({ message: 'Failed to review correction request', error: error.message });
  }
}

/**
 * POST /api/attendance/admin/deduction/:id/review
 * Admin reviews and approves, waives, or adjusts an attendance salary deduction
 */
export async function reviewSalaryDeduction(req: AuthRequest, res: Response) {
  try {
    const adminId = req.user?.id;
    const { id } = req.params;
    const { status, waiverReason, adjustedAmount } = req.body;

    if (!['APPROVED', 'WAIVED', 'PENDING_APPROVAL'].includes(status)) {
      return res.status(400).json({ message: 'Invalid deduction status' });
    }

    const deduction = await prisma.attendanceSalaryDeduction.findUnique({
      where: { id },
      include: { attendanceRecord: true, employee: true },
    });

    if (!deduction) {
      return res.status(404).json({ message: 'Salary deduction record not found' });
    }

    const updated = await prisma.attendanceSalaryDeduction.update({
      where: { id },
      data: {
        status,
        ...(adjustedAmount !== undefined && !isNaN(Number(adjustedAmount))
          ? { penaltyAmount: Number(adjustedAmount) }
          : {}),
        notes: waiverReason
          ? `${deduction.notes || ''} [HR Status: ${status} - Reason: ${waiverReason}]`
          : deduction.notes,
      },
    });

    // Synchronize attendance record waiver status
    if (status === 'WAIVED') {
      await prisma.attendanceRecord.update({
        where: { id: deduction.attendanceRecordId },
        data: {
          penaltyWaived: true,
          waiverReason: waiverReason || 'Waived by Admin',
        },
      });
    } else if (status === 'APPROVED') {
      await prisma.attendanceRecord.update({
        where: { id: deduction.attendanceRecordId },
        data: {
          penaltyWaived: false,
          waiverReason: null,
          ...(adjustedAmount !== undefined && !isNaN(Number(adjustedAmount))
            ? { penaltyAmount: Number(adjustedAmount) }
            : {}),
        },
      });
    }

    await createAuditLog({
      userId: adminId,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'SALARY_DEDUCTION_REVIEWED',
      entityType: 'ATTENDANCE',
      entityId: deduction.id,
      details: `Deduction ${id} for ${deduction.employee.fullName} marked as ${status}. Amount: ₹${updated.penaltyAmount}`,
    });

    return res.json({
      message: `Salary deduction marked as ${status}.`,
      deduction: updated,
    });
  } catch (error: any) {
    console.error('reviewSalaryDeduction error:', error);
    return res.status(500).json({ message: 'Failed to review salary deduction', error: error.message });
  }
}

/**
 * GET /api/attendance/admin/management
 * Admin master console to view all attendance logs with GPS verification, late minutes,
 * penalty deductions, and correction requests.
 */
export async function getAdminAttendanceManagement(req: AuthRequest, res: Response) {
  try {
    const { date, department, employeeId, locationStatus, status, month } = req.query;

    const where: any = {};

    if (date) {
      where.date = getTodayDate(date as string);
    } else if (month && typeof month === 'string' && month.match(/^\d{4}-\d{2}$/)) {
      const [yearStr, monthStr] = month.split('-');
      const year = parseInt(yearStr, 10);
      const monthIndex = parseInt(monthStr, 10) - 1;
      where.date = {
        gte: new Date(Date.UTC(year, monthIndex, 1)),
        lte: new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59, 999)),
      };
    }

    if (status && status !== 'All') {
      where.status = status as any;
    }

    if (locationStatus && locationStatus !== 'All') {
      where.locationStatus = locationStatus as string;
    }

    if (employeeId && employeeId !== 'All') {
      where.employeeId = employeeId as string;
    }

    if (department && department !== 'All') {
      where.employee = {
        department: department as string,
      };
    }

    const records = await prisma.attendanceRecord.findMany({
      where,
      orderBy: [{ date: 'desc' }, { clockInTime: 'desc' }],
      take: 200,
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        employee: { select: { id: true, employeeId: true, fullName: true, department: true, designation: true } },
        workplaceLocation: true,
        payrollDeduction: true,
        correctionRequests: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // Also get all pending correction requests for admin badge
    const pendingCorrections = await prisma.attendanceCorrectionRequest.findMany({
      where: { status: 'PENDING' },
      include: {
        employee: true,
        attendanceRecord: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Deductions pending approval
    const pendingDeductions = await prisma.attendanceSalaryDeduction.findMany({
      where: { status: 'PENDING_APPROVAL' },
      include: {
        employee: true,
        attendanceRecord: true,
      },
      orderBy: { date: 'desc' },
    });

    return res.json({
      records,
      pendingCorrections,
      pendingDeductions,
    });
  } catch (error: any) {
    console.error('getAdminAttendanceManagement error:', error);
    return res.status(500).json({ message: 'Failed to load attendance management data', error: error.message });
  }
}

/**
 * GET /api/attendance/admin/penalties
 * Monthly penalty and salary deduction analytics across all employees
 */
export async function getAdminPenaltyReports(req: AuthRequest, res: Response) {
  try {
    const { month } = req.query;
    const now = new Date();
    const currentMonthYear =
      typeof month === 'string' && month.match(/^\d{4}-\d{2}$/)
        ? month
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const [yearStr, monthStr] = currentMonthYear.split('-');
    const year = parseInt(yearStr, 10);
    const monthIndex = parseInt(monthStr, 10) - 1;

    const startDate = new Date(Date.UTC(year, monthIndex, 1));
    const endDate = new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59, 999));

    const deductions = await prisma.attendanceSalaryDeduction.findMany({
      where: {
        payPeriodMonthYear: currentMonthYear,
      },
      include: {
        employee: true,
        attendanceRecord: true,
      },
      orderBy: { date: 'desc' },
    });

    const employees = await prisma.employee.findMany({
      select: {
        id: true,
        employeeId: true,
        fullName: true,
        department: true,
        designation: true,
        baseWageRate: true,
        isExternalPayroll: true,
        companyWageRate: true,
      },
    });

    // Calculate aggregated metrics
    const totalPenaltiesCount = deductions.length;
    const totalPenaltyAmount = deductions.reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
    const approvedAmount = deductions
      .filter((d) => d.status === 'APPROVED' || d.status === 'APPLIED_TO_PAYROLL')
      .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
    const waivedAmount = deductions
      .filter((d) => d.status === 'WAIVED')
      .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
    const pendingAmount = deductions
      .filter((d) => d.status === 'PENDING_APPROVAL')
      .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);

    // Employee-wise penalty summary
    const employeeBreakdown = employees.map((emp) => {
      const empDeductions = deductions.filter((d) => d.employeeId === emp.id);
      const totalLateMinutes = empDeductions.reduce((sum, d) => sum + d.lateDurationMinutes, 0);
      const totalAmount = empDeductions.reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
      const approved = empDeductions
        .filter((d) => d.status === 'APPROVED' || d.status === 'APPLIED_TO_PAYROLL')
        .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
      const waived = empDeductions
        .filter((d) => d.status === 'WAIVED')
        .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);
      const pending = empDeductions
        .filter((d) => d.status === 'PENDING_APPROVAL')
        .reduce((sum, d) => sum + Number(d.penaltyAmount), 0);

      return {
        employeeId: emp.employeeId,
        id: emp.id,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
        baseWageRate: Number(emp.baseWageRate),
        isExternalPayroll: Boolean(emp.isExternalPayroll),
        companyWageRate: emp.isExternalPayroll ? Number(emp.companyWageRate || 0) : Number(emp.baseWageRate),
        adminWageRate: emp.isExternalPayroll ? Number(emp.companyWageRate || 0) : Number(emp.baseWageRate),
        lateCount: empDeductions.length,
        totalLateMinutes,
        totalLateHours: Math.round((totalLateMinutes / 60) * 10) / 10,
        totalAmount,
        approvedAmount: approved,
        waivedAmount: waived,
        pendingAmount: pending,
        netPayableDeduction: approved,
        deductions: empDeductions,
      };
    });

    return res.json({
      monthYear: currentMonthYear,
      summary: {
        totalPenaltiesCount,
        totalPenaltyAmount,
        approvedAmount,
        waivedAmount,
        pendingAmount,
      },
      employeeBreakdown,
      deductions,
    });
  } catch (error: any) {
    console.error('getAdminPenaltyReports error:', error);
    return res.status(500).json({ message: 'Failed to load penalty reports', error: error.message });
  }
}

/**
 * GET /api/attendance/all
 * Existing admin attendance roster overview
 */
export async function getAllAttendanceRecords(req: AuthRequest, res: Response) {
  try {
    const { date, department } = req.query;
    const targetDate = getTodayDate(date as string);

    let employees: any[] = [];
    try {
      employees = await prisma.employee.findMany({
        where: {
          ...(department && department !== 'All' ? { department: department as string } : {}),
        },
        include: {
          user: true,
        },
      });
    } catch (empErr) {
      console.warn('Could not load employees with user relation in getAllAttendanceRecords:', empErr);
      try {
        employees = await prisma.employee.findMany({
          where: {
            ...(department && department !== 'All' ? { department: department as string } : {}),
          },
        });
      } catch (e2) {
        employees = [];
      }
    }

    let records: any[] = [];
    try {
      records = await prisma.attendanceRecord.findMany({
        where: { date: targetDate },
        include: {
          user: true,
          employee: true,
          workplaceLocation: true,
          payrollDeduction: true,
          correctionRequests: true,
        },
      });
    } catch (recErr) {
      console.warn('Could not load detailed attendance relations, falling back to base records:', recErr);
      try {
        records = await prisma.attendanceRecord.findMany({
          where: { date: targetDate },
          include: {
            user: true,
            employee: true,
          },
        });
      } catch (e2) {
        records = [];
      }
    }

    const dayHolidays = await prisma.attendanceHoliday.findMany({
      where: { date: targetDate },
      include: { employee: { select: { id: true, employeeId: true, fullName: true } } },
    });
    const dayHoliday = dayHolidays.find((h) => h.appliesToAll) || dayHolidays[0] || null;

    const roster = employees.map((emp) => {
      const record = records.find(
        (r) => r.employeeId === emp.id || (r.userId && emp.userId && r.userId === emp.userId)
      );

      const empHoliday = dayHolidays.find(
        (h) =>
          h.appliesToAll ||
          h.employeeId === emp.id ||
          (!h.employeeId && h.department && emp.department.toLowerCase().includes(h.department.toLowerCase()))
      );

      let displayStatus = empHoliday ? 'HOLIDAY' : 'NOT_YET_CLOCKED_IN';
      if (record) {
        displayStatus = record.status;
      }

      const shiftConfig = getEmployeeShiftConfig({
        email: emp.email || emp.user?.email,
        name: emp.fullName || emp.user?.name,
        fullName: emp.fullName,
        employeeId: emp.employeeId,
      });

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeId,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
        displayStatus,
        attendance: record || null,
        shiftConfig,
      };
    });

    const totalStaff = roster.length;
    const presentCount = roster.filter((r) => r.attendance !== null).length;
    const onTimeCount = roster.filter((r) => r.attendance?.status === 'PRESENT').length;
    const lateCount = roster.filter((r) => r.attendance?.status === 'LATE').length;
    const absentCount = totalStaff - presentCount;
    const totalLatePenalties = roster.reduce(
      (sum, r) => sum + Number(r.attendance?.penaltyAmount || 0),
      0
    );

    return res.json({
      date: targetDate,
      holidayInfo: dayHoliday || null,
      summary: {
        totalStaff,
        presentCount,
        onTimeCount,
        lateCount,
        absentCount,
        totalLatePenalties,
      },
      officialOfficeLocation: OFFICIAL_OFFICE_LOCATION,
      roster,
    });
  } catch (error: any) {
    console.error('getAllAttendanceRecords error:', error);
    return res.status(500).json({ message: 'Failed to fetch attendance roster', error: error.message });
  }
}

/**
 * Workplace Geofence CRUD Handlers
 */
export async function getWorkplaces(req: AuthRequest, res: Response) {
  try {
    const workplaces = await prisma.workplaceLocation.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return res.json({
      workplaces,
      officialOfficeLocation: OFFICIAL_OFFICE_LOCATION,
    });
  } catch (error: any) {
    console.warn('Could not query workplace locations:', error?.message);
    return res.json({
      workplaces: [
        {
          id: 'default-hq',
          name: 'SAFAL Head Office & Operations Facility',
          address: '3-4-693/5/1/A/1, Raipura, Kakatiya colony, Hanamkonda, Telangana, 506011',
          latitude: 18.0065,
          longitude: 79.5584,
          allowedRadiusMeters: 100,
        },
      ],
    });
  }
}

export async function createWorkplace(req: AuthRequest, res: Response) {
  try {
    const { name, address, latitude, longitude, allowedRadiusMeters } = req.body;
    if (!name || !address || latitude === undefined || longitude === undefined) {
      return res.status(400).json({ message: 'Name, address, latitude, and longitude are required' });
    }

    const wp = await prisma.workplaceLocation.create({
      data: {
        name,
        address,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        allowedRadiusMeters: allowedRadiusMeters ? parseInt(allowedRadiusMeters, 10) : 100,
        isActive: true,
      },
    });

    return res.status(201).json({ message: 'Workplace geofence created successfully', workplace: wp });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to create workplace geofence', error: error.message });
  }
}

export async function updateWorkplace(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const { name, address, latitude, longitude, allowedRadiusMeters, isActive } = req.body;

    const wp = await prisma.workplaceLocation.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(address ? { address } : {}),
        ...(latitude !== undefined ? { latitude: parseFloat(latitude) } : {}),
        ...(longitude !== undefined ? { longitude: parseFloat(longitude) } : {}),
        ...(allowedRadiusMeters !== undefined ? { allowedRadiusMeters: parseInt(allowedRadiusMeters, 10) } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
    });

    return res.json({ message: 'Workplace geofence updated successfully', workplace: wp });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to update workplace geofence', error: error.message });
  }
}

export async function deleteWorkplace(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    await prisma.workplaceLocation.delete({ where: { id } });
    return res.json({ message: 'Workplace geofence removed successfully' });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to delete workplace geofence', error: error.message });
  }
}

/**
 * Attendance Policy Config Handlers
 */
export async function getAttendancePolicy(req: AuthRequest, res: Response) {
  try {
    let policy = await prisma.attendancePolicyConfig.findFirst();
    if (!policy) {
      policy = await prisma.attendancePolicyConfig.create({
        data: {
          gracePeriodMinutes: 59,
          penaltyPerHourAmount: 100,
          requireGps: true,
          maxAllowedAccuracyMeters: 150,
        },
      });
    }
    return res.json({ policy });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to load attendance policy', error: error.message });
  }
}

export async function updateAttendancePolicy(req: AuthRequest, res: Response) {
  try {
    const { gracePeriodMinutes, penaltyPerHourAmount, maxDailyPenalty, requireGps, maxAllowedAccuracyMeters } = req.body;
    let policy = await prisma.attendancePolicyConfig.findFirst();

    const data: any = {
      ...(gracePeriodMinutes !== undefined ? { gracePeriodMinutes: parseInt(gracePeriodMinutes, 10) } : {}),
      ...(penaltyPerHourAmount !== undefined ? { penaltyPerHourAmount: parseFloat(penaltyPerHourAmount) } : {}),
      ...(maxDailyPenalty !== undefined ? { maxDailyPenalty: maxDailyPenalty ? parseFloat(maxDailyPenalty) : null } : {}),
      ...(requireGps !== undefined ? { requireGps: Boolean(requireGps) } : {}),
      ...(maxAllowedAccuracyMeters !== undefined ? { maxAllowedAccuracyMeters: parseInt(maxAllowedAccuracyMeters, 10) } : {}),
      updatedById: req.user?.id,
    };

    if (policy) {
      policy = await prisma.attendancePolicyConfig.update({
        where: { id: policy.id },
        data,
      });
    } else {
      policy = await prisma.attendancePolicyConfig.create({
        data,
      });
    }

    return res.json({ message: 'Attendance policy updated successfully', policy });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to update attendance policy', error: error.message });
  }
}

function escapeCsvCell(val: unknown): string {
  return `"${String(val ?? '').replace(/"/g, '""')}"`;
}

function resolveReportDateRange(query: any): { startStr: string; endStr: string; startDate: Date; endDate: Date } {
  const { startDate: qStart, endDate: qEnd, month } = query;
  if (typeof qStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(qStart) && typeof qEnd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(qEnd)) {
    const startDate = new Date(`${qStart}T00:00:00.000Z`);
    let endDate = new Date(`${qEnd}T23:59:59.999Z`);
    let resolvedEndStr = qEnd;

    // If Admin picks exact 1-to-1 monthly boundary (e.g. 2026-12-01 to 2027-01-01 or 2026-11-01 to 2026-12-01),
    // follow exact calendar days of that month (31 days for Dec, 30 days for Nov, 28/29 for Feb) instead of 32!
    const [sY, sM, sD] = qStart.split('-').map(Number);
    const [eY, eM, eD] = qEnd.split('-').map(Number);
    const expectedNextMonth = new Date(Date.UTC(sY, sM, 1));
    if (sD === 1 && eD === 1 && eY === expectedNextMonth.getUTCFullYear() && eM === expectedNextMonth.getUTCMonth() + 1) {
      endDate = new Date(Date.UTC(sY, sM, 0, 23, 59, 59, 999));
      resolvedEndStr = endDate.toISOString().slice(0, 10);
    }

    return { startStr: qStart, endStr: resolvedEndStr, startDate, endDate };
  }

  // Follow exact calendar month days (e.g. Dec = 31 days, Nov = 30 days, Feb = 28/29 days)
  const nowIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const [curY, curM] = nowIst.split('-').map(Number);
  let y = curY;
  let m = curM;
  if (typeof month === 'string' && /^\d{4}-\d{2}$/.test(month)) {
    const parts = month.split('-').map(Number);
    y = parts[0];
    m = parts[1];
  }

  const startDate = new Date(Date.UTC(y, m - 1, 1));
  const endDate = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
  const startStr = startDate.toISOString().slice(0, 10);
  const endStr = endDate.toISOString().slice(0, 10);
  return { startStr, endStr, startDate, endDate };
}

/**
 * GET /api/attendance/admin/monthly-report
 * Downloadable & previewable All-Employee-Types Monthly Attendance Report supporting 1-to-1 cycles (e.g. Dec 1 to Jan 1)
 */
export async function getAdminMonthlyAttendanceReport(req: AuthRequest, res: Response) {
  try {
    const { department = 'All', wageType = 'All', role = 'All', employeeId = 'All', format = 'json' } = req.query as Record<string, string>;
    const { startStr, endStr, startDate, endDate } = resolveReportDateRange(req.query);

    if (endDate < startDate) {
      return res.status(400).json({ message: 'End date must be on or after start date' });
    }

    // Sundays are INCLUDED as working days; only Admin-declared holidays in range are excluded
    let calendarDays = 0;
    const cursor = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
    const endDayUtc = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate()));
    while (cursor <= endDayUtc) {
      calendarDays++;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    const empWhere: any = {};
    if (department && department !== 'All') {
      empWhere.department = { contains: department, mode: 'insensitive' };
    }
    if (wageType && wageType !== 'All') {
      empWhere.wageType = wageType as any;
    }
    if (employeeId && employeeId !== 'All') {
      empWhere.id = employeeId;
    }

    const [employees, extraStaffUsers, records, deductions, holidaysInRange] = await Promise.all([
      prisma.employee.findMany({
        where: empWhere,
        include: {
          user: { select: { id: true, email: true, role: true, isActive: true, name: true } },
        },
        orderBy: [{ department: 'asc' }, { employeeId: 'asc' }],
      }),
      department === 'All' && wageType === 'All' && employeeId === 'All'
        ? prisma.user.findMany({
            where: {
              role: { in: ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'] },
              isActive: true,
              employee: null,
            },
            select: { id: true, email: true, name: true, role: true, department: true, designation: true },
          })
        : Promise.resolve([]),
      prisma.attendanceRecord.findMany({
        where: {
          date: { gte: startDate, lte: endDate },
        },
        include: {
          workplaceLocation: { select: { name: true } },
          payrollDeduction: true,
        },
        orderBy: [{ date: 'asc' }, { clockInTime: 'asc' }],
      }),
      prisma.attendanceSalaryDeduction.findMany({
        where: {
          date: { gte: startDate, lte: endDate },
        },
      }),
      prisma.attendanceHoliday.findMany({
        where: { date: { gte: startDate, lte: endDate } },
        orderBy: { date: 'asc' },
      }),
    ]);

    const companyWideHolidayCount = holidaysInRange.filter((h) => h.appliesToAll).length;
    const workingDays = Math.max(0, calendarDays - companyWideHolidayCount);

    type StaffEntry = {
      id: string;
      employeeCode: string;
      userId: string | null;
      fullName: string;
      email: string;
      department: string;
      designation: string;
      role: string;
      wageType: string;
      status: string;
    };

    const staffList: StaffEntry[] = employees.map((e) => ({
      id: e.id,
      employeeCode: e.employeeId,
      userId: e.userId || e.user?.id || null,
      fullName: e.fullName,
      email: e.email,
      department: e.department,
      designation: e.designation,
      role: e.user?.role || (e.isSalesEmployee ? 'SALES_EMPLOYEE' : 'EMPLOYEE'),
      wageType: e.wageType,
      status: e.status,
    }));

    for (const u of extraStaffUsers) {
      staffList.push({
        id: `user:${u.id}`,
        employeeCode: u.role === 'ADMIN' ? 'ADM' : u.role.slice(0, 3),
        userId: u.id,
        fullName: u.name,
        email: u.email,
        department: u.department || (u.role === 'ADMIN' ? 'Administration' : 'Operations'),
        designation: u.designation || u.role,
        role: u.role,
        wageType: 'MONTHLY',
        status: 'ACTIVE',
      });
    }

    const filteredStaff =
      role && role !== 'All'
        ? staffList.filter((s) => s.role.toUpperCase() === role.toUpperCase())
        : staffList;

    const employeeRows = filteredStaff.map((staff) => {
      const empRecords = records.filter(
        (r) =>
          (r.employeeId && r.employeeId === staff.id) ||
          (staff.userId && r.userId === staff.userId)
      );
      const empDeductions = deductions.filter((d) => d.employeeId === staff.id);

      const empHolidays = holidaysInRange.filter(
        (h) =>
          h.appliesToAll ||
          h.employeeId === staff.id ||
          (!h.employeeId && h.department && staff.department.toLowerCase().includes(h.department.toLowerCase()))
      );
      const uniqueEmpHolDates = new Set(empHolidays.map((h) => new Date(h.date).toISOString().slice(0, 10)));
      const holidayDays = uniqueEmpHolDates.size;
      const empWorkingDays = Math.max(0, calendarDays - holidayDays);

      const presentDays = empRecords.length;
      const onTimeDays = empRecords.filter((r) => r.status === 'PRESENT').length;
      const lateDays = empRecords.filter((r) => r.status === 'LATE').length;
      const halfDays = empRecords.filter((r) => r.status === 'HALF_DAY').length;
      const absentDays = Math.max(0, empWorkingDays - presentDays);
      const totalWorkedMinutes = empRecords.reduce((s, r) => s + (r.totalMinutes || 0), 0);
      const totalWorkedHours = Math.round((totalWorkedMinutes / 60) * 10) / 10;
      const totalLateMinutes = empRecords.reduce((s, r) => s + (r.lateMinutes || 0), 0);
      const totalPenaltyAmount = Math.round(
        empRecords.reduce((s, r) => s + Number(r.penaltyAmount || 0), 0) * 100
      ) / 100;
      const waivedAmount = Math.round(
        empRecords
          .filter((r) => r.penaltyWaived)
          .reduce((s, r) => s + Number(r.penaltyAmount || 0), 0) * 100
      ) / 100;
      const approvedDeductionAmount = Math.round(
        empDeductions
          .filter((d) => d.status === 'APPROVED' || d.status === 'APPLIED_TO_PAYROLL')
          .reduce((s, d) => s + Number(d.penaltyAmount || 0), 0) * 100
      ) / 100;

      const shift = getEmployeeShiftConfig({
        email: staff.email,
        fullName: staff.fullName,
        employeeId: staff.employeeCode,
      });

      return {
        ...staff,
        shiftTiming: shift.displayTiming,
        calendarDays,
        holidayDays,
        workingDays: empWorkingDays,
        presentDays,
        onTimeDays,
        lateDays,
        halfDays,
        absentDays,
        attendancePct: empWorkingDays > 0 ? Math.round((presentDays / empWorkingDays) * 1000) / 10 : 0,
        totalWorkedHours,
        totalLateMinutes,
        totalPenaltyAmount,
        waivedAmount,
        approvedDeductionAmount,
        records: empRecords.map((r) => ({
          id: r.id,
          date: new Date(r.date).toISOString().slice(0, 10),
          clockInTime: r.clockInTime,
          clockOutTime: r.clockOutTime,
          status: r.status,
          lateMinutes: r.lateMinutes,
          earlyDepartureMinutes: r.earlyDepartureMinutes || 0,
          earlyDeparturePenalty: Number(r.earlyDeparturePenalty || 0),
          earlyDeparturePercentage: r.earlyDeparturePercentage || 0,
          totalMinutes: r.totalMinutes || 0,
          penaltyAmount: Number(r.penaltyAmount || 0),
          penaltyWaived: r.penaltyWaived,
          locationStatus: r.locationStatus,
          workplaceName: r.workplaceLocation?.name || r.workplaceName || 'SAFAL Office',
        })),
      };
    });

    const dailyRecords = employeeRows.flatMap((emp) =>
      emp.records.map((r) => ({
        date: r.date,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
        role: emp.role,
        wageType: emp.wageType,
        status: r.status,
        clockInTime: r.clockInTime
          ? new Date(r.clockInTime).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })
          : '--',
        clockOutTime: r.clockOutTime
          ? new Date(r.clockOutTime).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })
          : '--',
        workedHours: Math.round(((r.totalMinutes || 0) / 60) * 10) / 10,
        lateMinutes: r.lateMinutes,
        penaltyAmount: r.penaltyAmount,
        penaltyWaived: r.penaltyWaived ? 'YES' : 'NO',
        locationStatus: r.locationStatus,
        workplaceName: r.workplaceName,
      }))
    );

    const summary = {
      startDate: startStr,
      endDate: endStr,
      calendarDays,
      holidaysCount: holidaysInRange.length,
      workingDays,
      sundaysIncluded: true,
      totalEmployees: employeeRows.length,
      totalPresentLogs: employeeRows.reduce((s, e) => s + e.presentDays, 0),
      totalOnTimeLogs: employeeRows.reduce((s, e) => s + e.onTimeDays, 0),
      totalLateLogs: employeeRows.reduce((s, e) => s + e.lateDays, 0),
      totalWorkedHours: Math.round(employeeRows.reduce((s, e) => s + e.totalWorkedHours, 0) * 10) / 10,
      totalPenalties: Math.round(employeeRows.reduce((s, e) => s + e.totalPenaltyAmount, 0) * 100) / 100,
      totalApprovedDeductions: Math.round(employeeRows.reduce((s, e) => s + e.approvedDeductionAmount, 0) * 100) / 100,
    };

    if (format === 'csv') {
      const lines: string[] = [];
      lines.push([`SAFAL EXPORT AND IMPORT PVT LTD - Attendance Report (${startStr} to ${endStr})`, `Dept: ${department}`, `WageType: ${wageType}`, `Role: ${role}`].map(escapeCsvCell).join(','));
      lines.push('');
      lines.push(['EMPLOYEE MONTHLY SUMMARY'].map(escapeCsvCell).join(','));
      lines.push([
        'Employee Code',
        'Full Name',
        'Department',
        'Designation',
        'Role',
        'Wage Type',
        'Shift Timing',
        'Working Days',
        'Present Days',
        'On-Time Days',
        'Late Days',
        'Half Days',
        'Absent Days',
        'Attendance %',
        'Worked Hours',
        'Late Minutes',
        'Penalty Generated (INR)',
        'Waived (INR)',
        'Approved Deduction (INR)',
      ].map(escapeCsvCell).join(','));

      for (const e of employeeRows) {
        lines.push([
          e.employeeCode,
          e.fullName,
          e.department,
          e.designation,
          e.role,
          e.wageType,
          e.shiftTiming,
          e.workingDays,
          e.presentDays,
          e.onTimeDays,
          e.lateDays,
          e.halfDays,
          e.absentDays,
          `${e.attendancePct}%`,
          e.totalWorkedHours,
          e.totalLateMinutes,
          e.totalPenaltyAmount,
          e.waivedAmount,
          e.approvedDeductionAmount,
        ].map(escapeCsvCell).join(','));
      }

      lines.push('');
      lines.push(['DAY-BY-DAY ATTENDANCE REGISTER'].map(escapeCsvCell).join(','));
      lines.push([
        'Date',
        'Employee Code',
        'Full Name',
        'Department',
        'Role',
        'Wage Type',
        'Status',
        'Clock In (IST)',
        'Clock Out (IST)',
        'Worked Hours',
        'Late Mins',
        'Penalty (INR)',
        'Waived',
        'Location Status',
        'Workplace',
      ].map(escapeCsvCell).join(','));

      for (const d of dailyRecords) {
        lines.push([
          d.date,
          d.employeeCode,
          d.fullName,
          d.department,
          d.role,
          d.wageType,
          d.status,
          d.clockInTime,
          d.clockOutTime,
          d.workedHours,
          d.lateMinutes,
          d.penaltyAmount,
          d.penaltyWaived,
          d.locationStatus,
          d.workplaceName,
        ].map(escapeCsvCell).join(','));
      }

      const csvBody = '\uFEFF' + lines.join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="SAFAL_Attendance_${startStr}_to_${endStr}.csv"`);
      return res.send(csvBody);
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ margin: 32, size: 'A4', layout: 'landscape' });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="SAFAL_Attendance_${startStr}_to_${endStr}.pdf"`);
      doc.pipe(res);

      doc.rect(0, 0, 842, 66).fill('#064D2B');
      doc.fillColor('#FFFFFF').fontSize(15).font('Helvetica-Bold').text('SAFAL EXPORT AND IMPORT PVT LTD', 32, 16);
      doc.fontSize(10).font('Helvetica').fillColor('#A7F3D0').text(`All-Employee Monthly Attendance Report (${startStr} to ${endStr}) · Filter: ${department} / ${wageType} / ${role}`, 32, 37);

      doc.fillColor('#111827').fontSize(9).font('Helvetica-Bold');
      doc.text(
        `Employees: ${summary.totalEmployees}   |   Working Days: ${summary.workingDays}   |   Present Logs: ${summary.totalPresentLogs}   |   On-Time: ${summary.totalOnTimeLogs}   |   Late: ${summary.totalLateLogs}   |   Worked Hours: ${summary.totalWorkedHours}h   |   Approved Deductions: Rs. ${summary.totalApprovedDeductions}`,
        32,
        78
      );

      let y = 104;
      const drawHeader = () => {
        doc.rect(32, y, 778, 20).fill('#087A3E');
        doc.fillColor('#FFFFFF').fontSize(8).font('Helvetica-Bold');
        doc.text('Code', 36, y + 6, { width: 52 });
        doc.text('Employee Name', 90, y + 6, { width: 130 });
        doc.text('Department / Type', 222, y + 6, { width: 115 });
        doc.text('Wage', 340, y + 6, { width: 50 });
        doc.text('Present', 392, y + 6, { width: 45, align: 'right' });
        doc.text('On-Time', 440, y + 6, { width: 48, align: 'right' });
        doc.text('Late', 492, y + 6, { width: 40, align: 'right' });
        doc.text('Absent', 535, y + 6, { width: 45, align: 'right' });
        doc.text('Att %', 582, y + 6, { width: 45, align: 'right' });
        doc.text('Hours', 630, y + 6, { width: 50, align: 'right' });
        doc.text('Penalty(Rs)', 685, y + 6, { width: 58, align: 'right' });
        doc.text('Approved(Rs)', 745, y + 6, { width: 60, align: 'right' });
        y += 22;
      };
      drawHeader();

      for (const e of employeeRows) {
        if (y > 540) {
          doc.addPage({ margin: 32, size: 'A4', layout: 'landscape' });
          y = 40;
          drawHeader();
        }
        doc.fillColor('#111827').fontSize(8).font('Helvetica');
        doc.text(e.employeeCode, 36, y + 3, { width: 52 });
        doc.text(e.fullName, 90, y + 3, { width: 130 });
        doc.text(`${e.department} (${e.role})`, 222, y + 3, { width: 115 });
        doc.text(e.wageType, 340, y + 3, { width: 50 });
        doc.text(String(e.presentDays), 392, y + 3, { width: 45, align: 'right' });
        doc.text(String(e.onTimeDays), 440, y + 3, { width: 48, align: 'right' });
        doc.text(String(e.lateDays), 492, y + 3, { width: 40, align: 'right' });
        doc.text(String(e.absentDays), 535, y + 3, { width: 45, align: 'right' });
        doc.text(`${e.attendancePct}%`, 582, y + 3, { width: 45, align: 'right' });
        doc.text(`${e.totalWorkedHours}h`, 630, y + 3, { width: 50, align: 'right' });
        doc.text(String(e.totalPenaltyAmount), 685, y + 3, { width: 58, align: 'right' });
        doc.text(String(e.approvedDeductionAmount), 745, y + 3, { width: 60, align: 'right' });
        doc.moveTo(32, y + 17).lineTo(810, y + 17).strokeColor('#E5E7EB').stroke();
        y += 18;
      }

      doc.end();
      return;
    }

    return res.json({
      summary,
      filters: { department, wageType, role, employeeId },
      holidays: holidaysInRange,
      employees: employeeRows,
      dailyRecords,
    });
  } catch (error: any) {
    console.error('getAdminMonthlyAttendanceReport error:', error);
    return res.status(500).json({ message: 'Failed to generate monthly attendance report', error: error.message });
  }
}

/**
 * GET /api/attendance/holidays
 * List declared SAFAL holidays (Sundays are working days by default unless Admin declares a holiday)
 */
export async function getHolidays(req: AuthRequest, res: Response) {
  try {
    const { month } = req.query as Record<string, string>;
    const where: any = {};
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [y, m] = month.split('-').map(Number);
      where.date = {
        gte: new Date(Date.UTC(y, m - 1, 1)),
        lte: new Date(Date.UTC(y, m, 0, 23, 59, 59, 999)),
      };
    }
    const holidays = await prisma.attendanceHoliday.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeId: true, fullName: true, department: true } },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'desc' }],
    });
    return res.json({ holidays, sundaysIncludedByDefault: true });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to load holidays', error: error.message });
  }
}

/**
 * POST /api/attendance/admin/holidays
 * Declare custom holiday for specific employee(s), department, or all employees
 */
export async function createHoliday(req: AuthRequest, res: Response) {
  try {
    const {
      date,
      endDate,
      name,
      type = 'COMPANY_HOLIDAY',
      description,
      appliesToAll = false,
      employeeIds,
      employeeId,
      department,
    } = req.body;
    if (!date || !name?.trim()) {
      return res.status(400).json({ message: 'Holiday date and name are required' });
    }

    const startDt = new Date(`${String(date).slice(0, 10)}T00:00:00.000Z`);
    const endDt = endDate ? new Date(`${String(endDate).slice(0, 10)}T00:00:00.000Z`) : startDt;
    if (isNaN(startDt.getTime()) || isNaN(endDt.getTime()) || endDt < startDt) {
      return res.status(400).json({ message: 'Valid holiday date range is required' });
    }

    const targetEmployeeIds: string[] = Array.isArray(employeeIds)
      ? employeeIds.filter(Boolean)
      : employeeId
      ? [String(employeeId)]
      : [];

    if (!appliesToAll && targetEmployeeIds.length === 0 && !department?.trim()) {
      return res.status(400).json({ message: 'Please select at least one employee or choose All Employees' });
    }

    const createdList: any[] = [];
    const cur = new Date(startDt);
    let safetyDays = 0;
    while (cur <= endDt && safetyDays < 31) {
      safetyDays++;
      const curDate = new Date(cur);

      if (appliesToAll) {
        const existingAll = await prisma.attendanceHoliday.findFirst({
          where: { date: curDate, appliesToAll: true },
        });
        const row = existingAll
          ? await prisma.attendanceHoliday.update({
              where: { id: existingAll.id },
              data: {
                name: name.trim(),
                type: String(type).toUpperCase(),
                description: description?.trim() || null,
                createdById: req.user?.id || null,
                createdByName: req.user?.name || 'Admin',
              },
              include: { employee: { select: { id: true, employeeId: true, fullName: true, department: true } } },
            })
          : await prisma.attendanceHoliday.create({
              data: {
                date: curDate,
                name: name.trim(),
                type: String(type).toUpperCase(),
                description: description?.trim() || null,
                appliesToAll: true,
                employeeId: null,
                department: null,
                createdById: req.user?.id || null,
                createdByName: req.user?.name || 'Admin',
              },
              include: { employee: { select: { id: true, employeeId: true, fullName: true, department: true } } },
            });
        createdList.push(row);
      } else if (targetEmployeeIds.length > 0) {
        for (const empId of targetEmployeeIds) {
          const existingEmp = await prisma.attendanceHoliday.findFirst({
            where: { date: curDate, employeeId: empId },
          });
          const row = existingEmp
            ? await prisma.attendanceHoliday.update({
                where: { id: existingEmp.id },
                data: {
                  name: name.trim(),
                  type: String(type).toUpperCase(),
                  description: description?.trim() || null,
                  createdById: req.user?.id || null,
                  createdByName: req.user?.name || 'Admin',
                },
                include: { employee: { select: { id: true, employeeId: true, fullName: true, department: true } } },
              })
            : await prisma.attendanceHoliday.create({
                data: {
                  date: curDate,
                  name: name.trim(),
                  type: String(type).toUpperCase(),
                  description: description?.trim() || null,
                  appliesToAll: false,
                  employeeId: empId,
                  department: null,
                  createdById: req.user?.id || null,
                  createdByName: req.user?.name || 'Admin',
                },
                include: { employee: { select: { id: true, employeeId: true, fullName: true, department: true } } },
              });
          createdList.push(row);
        }
      } else if (department?.trim()) {
        const existingDept = await prisma.attendanceHoliday.findFirst({
          where: { date: curDate, appliesToAll: false, department: department.trim(), employeeId: null },
        });
        const row = existingDept
          ? await prisma.attendanceHoliday.update({
              where: { id: existingDept.id },
              data: {
                name: name.trim(),
                type: String(type).toUpperCase(),
                description: description?.trim() || null,
                createdById: req.user?.id || null,
                createdByName: req.user?.name || 'Admin',
              },
            })
          : await prisma.attendanceHoliday.create({
              data: {
                date: curDate,
                name: name.trim(),
                type: String(type).toUpperCase(),
                description: description?.trim() || null,
                appliesToAll: false,
                employeeId: null,
                department: department.trim(),
                createdById: req.user?.id || null,
                createdByName: req.user?.name || 'Admin',
              },
            });
        createdList.push(row);
      }

      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'HOLIDAY_DECLARED',
      entityType: 'ATTENDANCE_HOLIDAY',
      entityId: createdList[0]?.id,
      details: `Declared ${createdList.length} holiday entry(ies): "${name.trim()}" from ${date}${endDate ? ` to ${endDate}` : ''}`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `${createdList.length} holiday(s) declared successfully.`,
      holidays: createdList,
    });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to declare holiday', error: error.message });
  }
}

/**
 * DELETE /api/attendance/admin/holidays/:id
 * Remove a declared holiday
 */
export async function deleteHoliday(req: AuthRequest, res: Response) {
  try {
    const existing = await prisma.attendanceHoliday.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ message: 'Holiday not found' });

    await prisma.attendanceHoliday.delete({ where: { id: req.params.id } });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'HOLIDAY_REMOVED',
      entityType: 'ATTENDANCE_HOLIDAY',
      entityId: existing.id,
      details: `Removed declared holiday "${existing.name}" (${new Date(existing.date).toISOString().slice(0, 10)})`,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Holiday removed successfully' });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to remove holiday', error: error.message });
  }
}

export const HUB_PRESENCE_RADIUS_METERS = 150;
export const OUTSIDE_HUB_GRACE_MS = 5 * 60 * 1000;
export const OUTSIDE_HUB_PENALTY_PER_HOUR = 100;

/**
 * POST /api/attendance/live-location
 * Continuous employee GPS ping from Morning Attendance Punch-In until Shift End.
 * Enforces 150m SAFAL Hub boundary: 5-minute warning grace, then ₹100/hr Without-Permission Out deduction.
 */
export async function recordEmployeeLiveLocation(req: AuthRequest, res: Response) {
  try {
    const userPayload = req.user;
    if (!userPayload?.id) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const nLat = Number(req.body?.lat);
    const nLng = Number(req.body?.lng);
    const nAcc = req.body?.accuracy !== undefined && req.body?.accuracy !== null ? Number(req.body.accuracy) : null;
    const batteryLevel = req.body?.batteryLevel !== undefined && req.body?.batteryLevel !== null ? Math.round(Number(req.body.batteryLevel)) : null;
    const gpsSource = String(req.body?.source || 'BROWSER').toUpperCase().slice(0, 30);

    if (Number.isNaN(nLat) || Number.isNaN(nLng) || nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
      return res.status(400).json({ message: 'Invalid GPS coordinates' });
    }

    const today = getTodayDate();
    const record = await prisma.attendanceRecord.findUnique({
      where: { userId_date: { userId: userPayload.id, date: today } },
      include: {
        workplaceLocation: true,
        employee: true,
        user: { select: { id: true, name: true, email: true, role: true } },
      },
    });

    if (!record) {
      return res.json({
        active: false,
        shouldStopService: true,
        reason: 'NOT_CLOCKED_IN',
        message: 'Morning attendance not punched in yet.',
      });
    }

    if (record.clockOutTime) {
      return res.json({
        active: false,
        shouldStopService: true,
        reason: 'CLOCKED_OUT',
        message: 'Shift clocked out. Live tracking ended for today.',
      });
    }

    const now = new Date();
    const istNow = getIstTimeDetails(now);
    const shift = getEmployeeShiftConfig({
      email: userPayload.email,
      name: userPayload.name,
      fullName: record.employee?.fullName,
      employeeId: record.employee?.employeeId,
    });

    const shiftEndTotalMin = shift.endHour * 60 + shift.endMinute;
    const nowTotalMin = istNow.hour * 60 + istNow.minute;
    if (nowTotalMin >= shiftEndTotalMin) {
      return res.json({
        active: false,
        shouldStopService: true,
        reason: 'SHIFT_END_REACHED',
        shiftEndTimeFormatted: shift.endTimeFormatted,
        message: `Shift ended at ${shift.endTimeFormatted}. Live Hub GPS stopped cleanly.`,
      });
    }

    const hubLat = record.workplaceLocation ? Number(record.workplaceLocation.latitude) : OFFICIAL_OFFICE_LOCATION.latitude;
    const hubLng = record.workplaceLocation ? Number(record.workplaceLocation.longitude) : OFFICIAL_OFFICE_LOCATION.longitude;
    const hubName = record.workplaceLocation?.name || OFFICIAL_OFFICE_LOCATION.name;
    const distanceMeters = calculateHaversineDistance(nLat, nLng, hubLat, hubLng);

    // Protect employees inside Hub against sudden coarse indoor cell-tower jumps (>180m error radius)
    if (nAcc !== null && nAcc > 180 && distanceMeters > HUB_PRESENCE_RADIUS_METERS && record.isInsideHub150m) {
      await prisma.attendanceRecord.update({
        where: { id: record.id },
        data: {
          lastLocationAt: now,
          lastAccuracyMeters: nAcc,
          gpsSource,
        },
      });
      return res.json({
        active: true,
        shouldStopService: false,
        ignoredCoarseJump: true,
        distanceMeters: record.lastDistanceFromHubMeters ?? 0,
        allowedHubRadiusMeters: HUB_PRESENCE_RADIUS_METERS,
        isInsideHub150m: record.isInsideHub150m,
        alertType: 'INSIDE_HUB',
        warningRemainingSec: 0,
        unauthorizedOutMinutes: record.unauthorizedOutMinutes,
        unauthorizedOutPenalty: Number(record.unauthorizedOutPenalty || 0),
        outOfHubPermissionApproved: record.outOfHubPermissionApproved,
        shiftEndTimeFormatted: shift.endTimeFormatted,
        hubName,
      });
    }

    const isExemptRole = userPayload.role === 'ADMIN' || userPayload.role === 'ACCOUNTANT';
    const isPermissionExempt = Boolean(record.outOfHubPermissionApproved || isExemptRole);
    const isInside = distanceMeters <= HUB_PRESENCE_RADIUS_METERS;

    // Throttle historical GPS crumbs to max 1 row every ~40s unless hub boundary status flips
    const lastLog = await prisma.employeeLocationLog.findFirst({
      where: { attendanceRecordId: record.id },
      orderBy: { recordedAt: 'desc' },
    });
    const shouldInsertLog =
      !lastLog ||
      now.getTime() - new Date(lastLog.recordedAt).getTime() >= 40_000 ||
      lastLog.isInsideHub !== isInside;

    if (shouldInsertLog) {
      await prisma.employeeLocationLog.create({
        data: {
          attendanceRecordId: record.id,
          employeeId: record.employeeId || null,
          lat: nLat,
          lng: nLng,
          accuracy: nAcc,
          distanceFromHubMeters: distanceMeters,
          isInsideHub: isInside,
          source: gpsSource,
          batteryLevel,
        },
      });
    }

    let outsideHubSince = record.outsideHubSince;
    let outsideWarningSentAt = record.outsideWarningSentAt;
    let unauthorizedOutMinutes = record.unauthorizedOutMinutes || 0;
    let unauthorizedOutPenalty = Number(record.unauthorizedOutPenalty || 0);
    let totalPenaltyAmount = Number(record.penaltyAmount || 0);
    let alertType: 'INSIDE_HUB' | 'PERMISSION_APPROVED' | 'WARNING_5MIN' | 'PENALTY_ACTIVE' = 'INSIDE_HUB';
    let warningRemainingSec = 0;

    if (isInside) {
      outsideHubSince = null;
      alertType = 'INSIDE_HUB';
    } else if (isPermissionExempt) {
      outsideHubSince = null;
      alertType = 'PERMISSION_APPROVED';
    } else {
      // Employee is >150m from SAFAL Hub without approved permission
      if (!outsideHubSince) {
        outsideHubSince = now;
        outsideWarningSentAt = now;
        alertType = 'WARNING_5MIN';
        warningRemainingSec = 300;

        await prisma.notification.createMany({
          data: [
            {
              userId: userPayload.id,
              title: 'Warning: Outside SAFAL Hub (>150m)',
              message: `You are ${distanceMeters}m away from ${hubName}. Return inside 150m within 5 minutes or ₹100/hr Without-Permission Out deduction will start.`,
              type: 'HUB_GEOFENCE_WARNING',
              linkUrl: 'Dashboard',
            },
            {
              recipientRole: 'ADMIN',
              title: `Employee Left Hub (${distanceMeters}m)`,
              message: `${userPayload.name} stepped ${distanceMeters}m outside ${hubName} (5-min warning countdown started).`,
              type: 'HUB_GEOFENCE_WARNING',
              linkUrl: 'Employees',
            },
          ],
        });
      } else {
        const elapsedOutMs = now.getTime() - new Date(outsideHubSince).getTime();
        if (elapsedOutMs < OUTSIDE_HUB_GRACE_MS) {
          alertType = 'WARNING_5MIN';
          warningRemainingSec = Math.max(1, Math.ceil((OUTSIDE_HUB_GRACE_MS - elapsedOutMs) / 1000));
        } else {
          alertType = 'PENALTY_ACTIVE';
          const graceEndMs = new Date(outsideHubSince).getTime() + OUTSIDE_HUB_GRACE_MS;
          const prevRefMs = record.lastLocationAt ? new Date(record.lastLocationAt).getTime() : graceEndMs;
          const countFromMs = Math.max(graceEndMs, prevRefMs);
          const deltaMs = Math.max(0, now.getTime() - countFromMs);
          // Cap single gap at 10m to prevent offline spikes; count 1m chunks cleanly
          const addedMins = deltaMs >= 45_000 ? Math.min(10, Math.max(1, Math.round(deltaMs / 60_000))) : unauthorizedOutMinutes === 0 ? 1 : 0;

          if (addedMins > 0) {
            unauthorizedOutMinutes += addedMins;
          }
          const nextPenalty = Math.max(OUTSIDE_HUB_PENALTY_PER_HOUR, Math.ceil(Math.max(1, unauthorizedOutMinutes) / 60) * OUTSIDE_HUB_PENALTY_PER_HOUR);
          const penaltyDelta = Math.max(0, nextPenalty - unauthorizedOutPenalty);

          if (penaltyDelta > 0) {
            unauthorizedOutPenalty = nextPenalty;
            totalPenaltyAmount += penaltyDelta;

            if (record.employeeId) {
              const monthYear = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
              const outDedNote = `Without Permission Out (>150m from SAFAL Hub): ${unauthorizedOutMinutes}m outside on ${today.toISOString().split('T')[0]} -> ₹${unauthorizedOutPenalty} (@ ₹100/hr).`;
              const existingDed = await prisma.attendanceSalaryDeduction.findUnique({
                where: { attendanceRecordId: record.id },
              });
              if (existingDed) {
                const preservedBase = Math.max(0, Number(existingDed.penaltyAmount) - Number(record.unauthorizedOutPenalty || 0));
                await prisma.attendanceSalaryDeduction.update({
                  where: { id: existingDed.id },
                  data: {
                    penaltyAmount: preservedBase + unauthorizedOutPenalty,
                    notes: existingDed.notes?.includes('Without Permission Out')
                      ? existingDed.notes.replace(/Without Permission Out.*?(\||$)/, `${outDedNote}$1`)
                      : `${existingDed.notes ? existingDed.notes + ' | ' : ''}${outDedNote}`,
                  },
                });
              } else {
                await prisma.attendanceSalaryDeduction.create({
                  data: {
                    attendanceRecordId: record.id,
                    employeeId: record.employeeId,
                    date: today,
                    lateDurationMinutes: unauthorizedOutMinutes,
                    penaltyAmount: unauthorizedOutPenalty,
                    status: 'PENDING_APPROVAL',
                    payPeriodMonthYear: monthYear,
                    notes: outDedNote,
                  },
                });
              }
            }

            await prisma.notification.createMany({
              data: [
                {
                  userId: userPayload.id,
                  title: `Without Permission Out: -₹${unauthorizedOutPenalty} Cut`,
                  message: `You have been outside 150m SAFAL Hub boundary (${distanceMeters}m away) for ${unauthorizedOutMinutes} mins after the 5-min warning. Salary deduction: ₹${unauthorizedOutPenalty} (₹100/hr).`,
                  type: 'HUB_PENALTY_ACTIVE',
                  linkUrl: 'Dashboard',
                },
                {
                  recipientRole: 'ADMIN',
                  title: `Unauthorized Out Cut: ${userPayload.name} (-₹${unauthorizedOutPenalty})`,
                  message: `${userPayload.name} stayed outside 150m SAFAL Hub without permission (${distanceMeters}m away · ${unauthorizedOutMinutes}m -> ₹${unauthorizedOutPenalty} deduction).`,
                  type: 'HUB_PENALTY_ACTIVE',
                  linkUrl: 'Employees',
                },
              ],
            });
          }
        }
      }
    }

    const updated = await prisma.attendanceRecord.update({
      where: { id: record.id },
      data: {
        lastLat: nLat,
        lastLng: nLng,
        lastAccuracyMeters: nAcc,
        lastLocationAt: now,
        lastDistanceFromHubMeters: distanceMeters,
        isInsideHub150m: isInside,
        outsideHubSince,
        outsideWarningSentAt,
        unauthorizedOutMinutes,
        unauthorizedOutPenalty,
        penaltyAmount: totalPenaltyAmount,
        gpsSource,
      },
    });

    return res.json({
      active: true,
      shouldStopService: false,
      distanceMeters,
      allowedHubRadiusMeters: HUB_PRESENCE_RADIUS_METERS,
      isInsideHub150m: updated.isInsideHub150m,
      alertType,
      warningRemainingSec,
      unauthorizedOutMinutes: updated.unauthorizedOutMinutes,
      unauthorizedOutPenalty: Number(updated.unauthorizedOutPenalty || 0),
      totalPenaltyAmount: Number(updated.penaltyAmount || 0),
      outOfHubPermissionApproved: updated.outOfHubPermissionApproved,
      shiftEndTimeFormatted: shift.endTimeFormatted,
      hubName,
      lastLocationAt: updated.lastLocationAt,
    });
  } catch (error: any) {
    console.error('recordEmployeeLiveLocation error:', error);
    return res.status(500).json({ message: 'Failed to record live location', error: error.message });
  }
}

/**
 * GET /api/attendance/admin/live-locations
 * Admin live monitoring feed of all employees from morning attendance punch-in until shift end.
 */
export async function getAdminLiveEmployeeLocations(req: AuthRequest, res: Response) {
  try {
    const today = getTodayDate();
    const [activeWorkplace, employees, todayRecords] = await Promise.all([
      prisma.workplaceLocation.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }),
      prisma.employee.findMany({
        where: { status: 'ACTIVE' },
        include: { user: { select: { id: true, name: true, email: true, role: true } } },
        orderBy: { fullName: 'asc' },
      }),
      prisma.attendanceRecord.findMany({
        where: { date: today },
        include: {
          workplaceLocation: true,
          locationLogs: {
            take: 25,
            orderBy: { recordedAt: 'desc' },
          },
        },
      }),
    ]);

    const hub = {
      name: activeWorkplace?.name || OFFICIAL_OFFICE_LOCATION.name,
      address: activeWorkplace?.address || OFFICIAL_OFFICE_LOCATION.address,
      latitude: activeWorkplace ? Number(activeWorkplace.latitude) : OFFICIAL_OFFICE_LOCATION.latitude,
      longitude: activeWorkplace ? Number(activeWorkplace.longitude) : OFFICIAL_OFFICE_LOCATION.longitude,
      radiusMeters: HUB_PRESENCE_RADIUS_METERS,
    };

    const recordByEmpId = new Map<string, any>();
    const recordByUserId = new Map<string, any>();
    for (const r of todayRecords) {
      if (r.employeeId) recordByEmpId.set(r.employeeId, r);
      if (r.userId) recordByUserId.set(r.userId, r);
    }

    const nowMs = Date.now();
    const liveEmployees = employees.map((emp) => {
      const rec = recordByEmpId.get(emp.id) || (emp.userId ? recordByUserId.get(emp.userId) : null) || null;
      const shift = getEmployeeShiftConfig({
        email: emp.email || emp.user?.email,
        name: emp.user?.name,
        fullName: emp.fullName,
        employeeId: emp.employeeId,
      });

      let liveStatus:
        | 'NOT_CLOCKED_IN'
        | 'SHIFT_ENDED'
        | 'PERMISSION_APPROVED'
        | 'PENALTY_ACTIVE'
        | 'WARNING_5MIN'
        | 'INSIDE_HUB'
        | 'AWAITING_GPS' = 'NOT_CLOCKED_IN';
      let warningRemainingSec = 0;

      if (rec) {
        if (rec.clockOutTime) {
          liveStatus = 'SHIFT_ENDED';
        } else if (!rec.lastLocationAt) {
          liveStatus = 'AWAITING_GPS';
        } else if (rec.outOfHubPermissionApproved) {
          liveStatus = 'PERMISSION_APPROVED';
        } else if (!rec.isInsideHub150m && rec.outsideHubSince) {
          const outElapsed = nowMs - new Date(rec.outsideHubSince).getTime();
          if (outElapsed >= OUTSIDE_HUB_GRACE_MS || Number(rec.unauthorizedOutPenalty || 0) > 0) {
            liveStatus = 'PENALTY_ACTIVE';
          } else {
            liveStatus = 'WARNING_5MIN';
            warningRemainingSec = Math.max(1, Math.ceil((OUTSIDE_HUB_GRACE_MS - outElapsed) / 1000));
          }
        } else {
          liveStatus = 'INSIDE_HUB';
        }
      }

      const pingAgeSec = rec?.lastLocationAt
        ? Math.max(0, Math.floor((nowMs - new Date(rec.lastLocationAt).getTime()) / 1000))
        : null;

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeId,
        fullName: emp.fullName,
        phone: emp.phone,
        department: emp.department,
        designation: emp.designation,
        role: emp.user?.role || 'EMPLOYEE',
        shiftConfig: shift,
        attendanceRecordId: rec?.id || null,
        clockInTime: rec?.clockInTime || null,
        clockOutTime: rec?.clockOutTime || null,
        liveStatus,
        warningRemainingSec,
        pingAgeSec,
        isSignalStale: Boolean(rec && !rec.clockOutTime && pingAgeSec !== null && pingAgeSec > 180),
        lastLat: rec?.lastLat ?? (rec?.latitude ? Number(rec.latitude) : null),
        lastLng: rec?.lastLng ?? (rec?.longitude ? Number(rec.longitude) : null),
        lastAccuracyMeters: rec?.lastAccuracyMeters ?? null,
        lastLocationAt: rec?.lastLocationAt || rec?.clockInTime || null,
        distanceFromHubMeters: rec?.lastDistanceFromHubMeters ?? rec?.distanceMeters ?? null,
        isInsideHub150m: rec?.isInsideHub150m ?? true,
        unauthorizedOutMinutes: rec?.unauthorizedOutMinutes ?? 0,
        unauthorizedOutPenalty: Number(rec?.unauthorizedOutPenalty || 0),
        totalPenaltyAmount: Number(rec?.penaltyAmount || 0),
        outOfHubPermissionApproved: Boolean(rec?.outOfHubPermissionApproved),
        outOfHubPermissionNote: rec?.outOfHubPermissionNote || null,
        gpsSource: rec?.gpsSource || null,
        trail: (rec?.locationLogs || []).map((l: any) => ({
          lat: l.lat,
          lng: l.lng,
          distanceFromHubMeters: l.distanceFromHubMeters,
          isInsideHub: l.isInsideHub,
          recordedAt: l.recordedAt,
        })),
      };
    });

    return res.json({
      hub,
      generatedAt: new Date().toISOString(),
      summary: {
        totalActiveEmployees: liveEmployees.length,
        clockedInActive: liveEmployees.filter((e) => e.clockInTime && !e.clockOutTime).length,
        insideHub: liveEmployees.filter((e) => e.liveStatus === 'INSIDE_HUB').length,
        warningCount: liveEmployees.filter((e) => e.liveStatus === 'WARNING_5MIN').length,
        penaltyCount: liveEmployees.filter((e) => e.liveStatus === 'PENALTY_ACTIVE').length,
        totalUnauthorizedPenalty: liveEmployees.reduce((s, e) => s + e.unauthorizedOutPenalty, 0),
      },
      employees: liveEmployees,
    });
  } catch (error: any) {
    console.error('getAdminLiveEmployeeLocations error:', error);
    return res.status(500).json({ message: 'Failed to load live employee locations', error: error.message });
  }
}

/**
 * POST /api/attendance/admin/:recordId/hub-permission
 * Admin grants or revokes official Out-of-Hub permission for an employee's active shift.
 */
export async function setEmployeeOutOfHubPermission(req: AuthRequest, res: Response) {
  try {
    const { recordId } = req.params;
    const approved = Boolean(req.body?.approved);
    const waiveUnauthorizedPenalty = Boolean(req.body?.waiveUnauthorizedPenalty);
    const note = req.body?.note ? String(req.body.note).trim() : null;

    const record = await prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      include: { employee: true, user: true },
    });
    if (!record) return res.status(404).json({ message: 'Attendance record not found' });

    const prevUnauthorizedPenalty = Number(record.unauthorizedOutPenalty || 0);
    let nextUnauthorizedPenalty = prevUnauthorizedPenalty;
    let nextTotalPenalty = Number(record.penaltyAmount || 0);

    if (approved && waiveUnauthorizedPenalty && prevUnauthorizedPenalty > 0) {
      nextTotalPenalty = Math.max(0, nextTotalPenalty - prevUnauthorizedPenalty);
      nextUnauthorizedPenalty = 0;

      const ded = await prisma.attendanceSalaryDeduction.findUnique({
        where: { attendanceRecordId: record.id },
      });
      if (ded) {
        const reduced = Math.max(0, Number(ded.penaltyAmount) - prevUnauthorizedPenalty);
        if (reduced <= 0) {
          await prisma.attendanceSalaryDeduction.update({
            where: { id: ded.id },
            data: { penaltyAmount: 0, status: 'WAIVED', notes: `${ded.notes || ''} | Waived by Admin (${req.user?.name})` },
          });
        } else {
          await prisma.attendanceSalaryDeduction.update({
            where: { id: ded.id },
            data: { penaltyAmount: reduced },
          });
        }
      }
    }

    const updated = await prisma.attendanceRecord.update({
      where: { id: record.id },
      data: {
        outOfHubPermissionApproved: approved,
        outOfHubPermissionNote: note,
        outsideHubSince: approved ? null : record.outsideHubSince,
        unauthorizedOutPenalty: nextUnauthorizedPenalty,
        penaltyAmount: nextTotalPenalty,
      },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: approved ? 'HUB_OUT_PERMISSION_APPROVED' : 'HUB_OUT_PERMISSION_REVOKED',
      entityType: 'ATTENDANCE',
      entityId: record.id,
      details: `${approved ? 'Approved' : 'Revoked'} Out-of-Hub duty pass for ${record.employee?.fullName || record.user?.name}${note ? ` (${note})` : ''}${waiveUnauthorizedPenalty ? ' · Unauthorized penalty waived' : ''}`,
      ipAddress: req.ip,
    });

    return res.json({
      message: approved ? 'Out-of-Hub permission approved.' : 'Out-of-Hub permission revoked.',
      record: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ message: 'Failed to update hub permission', error: error.message });
  }
}
