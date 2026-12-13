import crypto from 'crypto';
import { notifyLiveSync } from '../services/liveSyncService.js';
import { Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import {
  VENDOR_WHITELISTED_LOCATIONS,
  isValidVendorLocation,
  resolveSafalHubCoordinates,
  resolveOrangeRateFromSetting,
} from '../constants/vendorConstants.js';
import { generateNextPONumber, extractPaymentProofs } from './purchaseOrderController.js';
import { revokeUserSessions } from './authController.js';
import { clearDashboardCache } from './adminController.js';
import { generateNextTripNumber } from './trackingController.js';
import { geocodeLocation } from '../services/mapboxService.js';
import { enrichPOWithSettlementDetails, splitSafalCommission } from '../utils/settlementHelper.js';
export { enrichPOWithSettlementDetails } from '../utils/settlementHelper.js';

interface GradedDispatchItem {
  fruitName: string;
  category: string;
  varietyGrade: string;
  quantity: number;
  unit: string;
  ratePerUnit: number;
  lineTotal: number;
}

/** Resolve Admin-fixed fruit rates and build graded line items for Apples (4L/5L/Roll) and Orange (Grade A/B/C). */
async function resolveGradedConsignmentItems(
  body: any,
  existingItems: GradedDispatchItem[],
  fruitLabelFallback = 'Kashmir Apples'
): Promise<GradedDispatchItem[]> {
  let officialFruitRates: any = null;
  try {
    const setting = await prisma.applicationSetting.findUnique({
      where: { key: 'fruitProcurementRates' },
    });
    if (setting?.value) officialFruitRates = JSON.parse(setting.value);
  } catch {}

  const default4L = Number(officialFruitRates?.apples?.layer4L) || 0;
  const default5L = Number(officialFruitRates?.apples?.layer5L) || 0;
  const defaultRoll = Number(officialFruitRates?.apples?.roll) || 0;

  const rawOrange = officialFruitRates?.orange;
  const defaultOrangeA = resolveOrangeRateFromSetting(rawOrange, 'Grade A', body.orangeCount);
  const defaultOrangeB = resolveOrangeRateFromSetting(rawOrange, 'Grade B', body.orangeCount);
  const defaultOrangeC = resolveOrangeRateFromSetting(rawOrange, 'Grade C', body.orangeCount);

  const appleSpecs = [
    { boxes: Number(body.layer4LBoxes) || 0, rate: Number(body.layer4LRate) || default4L, grade: '4L (4-Layer Large Size)' },
    { boxes: Number(body.layer5LBoxes) || 0, rate: Number(body.layer5LRate) || default5L, grade: '5L (5-Layer Medium Size)' },
    { boxes: Number(body.rollBoxes) || 0, rate: Number(body.rollRate) || defaultRoll, grade: 'Roll (Roller Mixed Run)' },
  ];
  if (appleSpecs.some((s) => s.boxes > 0)) {
    const fruitLabel = body.fruitName || fruitLabelFallback;
    return appleSpecs
      .filter((s) => s.boxes > 0)
      .map((s) => ({
        fruitName: fruitLabel,
        category: 'Fresh Fruits',
        varietyGrade: s.grade,
        quantity: s.boxes,
        unit: 'BOX',
        ratePerUnit: s.rate,
        lineTotal: s.boxes * s.rate,
      }));
  }

  const orangeCountSuffix = body.orangeCount
    ? String(body.orangeCount).toLowerCase().includes('size')
      ? ` · ${body.orangeCount}`
      : ` · Count ${body.orangeCount}`
    : '';
  const orangeSpecs = [
    { boxes: Number(body.orangeGradeABoxes) || 0, rate: Number(body.orangeGradeARate) || defaultOrangeA, grade: `Grade A${orangeCountSuffix}` },
    { boxes: Number(body.orangeGradeBBoxes) || 0, rate: Number(body.orangeGradeBRate) || defaultOrangeB, grade: `Grade B${orangeCountSuffix}` },
    { boxes: Number(body.orangeGradeCBoxes) || 0, rate: Number(body.orangeGradeCRate) || defaultOrangeC, grade: `Grade C${orangeCountSuffix}` },
  ];
  if (orangeSpecs.some((s) => s.boxes > 0)) {
    const fruitLabel = body.fruitName || 'Orange';
    return orangeSpecs
      .filter((s) => s.boxes > 0)
      .map((s) => ({
        fruitName: fruitLabel,
        category: 'Fresh Fruits',
        varietyGrade: s.grade,
        quantity: s.boxes,
        unit: 'BOX',
        ratePerUnit: s.rate,
        lineTotal: s.boxes * s.rate,
      }));
  }

  // Enforce Admin official per-size & per-grade rates for Orange items submitted via items JSON
  return existingItems.map((it) => {
    if (!String(it.fruitName || '').toLowerCase().includes('orange')) {
      return it;
    }
    const officialRate = resolveOrangeRateFromSetting(rawOrange, it.varietyGrade, body.orangeCount);
    const resolvedRate = officialRate > 0 ? officialRate : it.ratePerUnit;
    return {
      ...it,
      ratePerUnit: resolvedRate,
      lineTotal: it.quantity * resolvedRate,
    };
  });
}

/**
 * Generates reverse sequential Vendor ID starting from VND-599 downwards:
 * VND-599, VND-598, VND-597, etc.
 */
export async function generateNextVendorId(tx: any = prisma): Promise<string> {
  const existingVendors = await tx.vendorProfile.findMany({
    select: { vendorId: true },
  });

  const reverseSeqNums: number[] = [];
  for (const v of existingVendors) {
    const match = (v.vendorId || '').match(/^VND-(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      // Collect numbers in the reverse range [2..599]
      if (num >= 2 && num <= 599) {
        reverseSeqNums.push(num);
      }
    }
  }

  // If no vendor exists in reverse sequence yet, start at 599
  let nextSeq = 599;
  if (reverseSeqNums.length > 0) {
    // Next ID is 1 less than the lowest existing number in the reverse sequence
    const minSeq = Math.min(...reverseSeqNums);
    nextSeq = minSeq - 1;
  }

  // Safety loop: decrement until an unused ID candidate is found
  while (nextSeq >= 2) {
    const candidate = `VND-${String(nextSeq).padStart(3, '0')}`;
    const exists = await tx.vendorProfile.findUnique({
      where: { vendorId: candidate },
      select: { id: true },
    });
    if (!exists) {
      return candidate;
    }
    nextSeq--;
  }

  // Fallback safety if 2..599 are somehow exhausted
  let fallback = 599;
  while (true) {
    const candidate = `VND-${String(fallback).padStart(3, '0')}`;
    const exists = await tx.vendorProfile.findUnique({
      where: { vendorId: candidate },
      select: { id: true },
    });
    if (!exists) return candidate;
    fallback--;
  }
}

/**
 * Mask Aadhaar number: XXXX-XXXX-1234
 */
function maskAadhaar(aadhaar: string): string {
  if (!aadhaar || aadhaar.length < 4) return aadhaar || '';
  const last4 = aadhaar.slice(-4);
  return `XXXX-XXXX-${last4}`;
}

/**
 * Mask Bank Account Number: XXXXXX1234
 */
function maskBankAccount(acc: string): string {
  if (!acc || acc.length < 4) return acc || '';
  const last4 = acc.slice(-4);
  return `XXXXXX${last4}`;
}

/**
 * GET /api/vendor/profile
 * Returns profile of the logged-in vendor.
 */
export async function getVendorProfile(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'VENDOR') {
      return res.status(403).json({ error: 'Vendor access required' });
    }

    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user.id },
      include: {
        user: {
          select: {
            email: true,
            name: true,
            phone: true,
            isActive: true,
          },
        },
      },
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    if (profile.status === 'SUSPENDED') {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    return res.json({
      vendor: {
        id: profile.id,
        vendorId: profile.vendorId,
        businessName: profile.businessName,
        contactPerson: profile.contactPerson,
        phone: profile.phone,
        email: profile.email || profile.user.email,
        primaryLocation: profile.primaryLocation,
        aadharNumberMasked: maskAadhaar(profile.aadharNumber),
        aadharNumber: profile.aadharNumber,
        panNumber: profile.panNumber,
        bankAccountNumberMasked: maskBankAccount(profile.bankAccountNumber),
        bankAccountNumber: profile.bankAccountNumber,
        bankIfscCode: profile.bankIfscCode,
        bankAccountHolder: profile.bankAccountHolder,
        bankName: profile.bankName,
        bankBranch: profile.bankBranch,
        isKycLocked: profile.isKycLocked,
        kycLockedAt: profile.kycLockedAt,
        status: profile.status,
        allowedLocations: VENDOR_WHITELISTED_LOCATIONS,
      },
    });
  } catch (error: any) {
    console.error('getVendorProfile error:', error);
    return res.status(500).json({ error: 'Failed to retrieve vendor profile' });
  }
}

/**
 * PUT /api/vendor/profile
 * Allows vendor to update business name, contact person, phone, primary location,
 * banking coordinates and tax IDs.
 */
export async function updateVendorProfile(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'VENDOR') {
      return res.status(403).json({ error: 'Vendor access required' });
    }

    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user.id },
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    if (profile.status === 'SUSPENDED') {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    const {
      businessName,
      contactPerson,
      phone,
      email,
      primaryLocation,
      bankAccountNumber,
      bankIfscCode,
      bankAccountHolder,
      bankName,
      bankBranch,
      aadharNumber,
      panNumber,
    } = req.body;

    if (primaryLocation && !isValidVendorLocation(primaryLocation)) {
      return res.status(400).json({
        error: `Invalid primary hub location "${primaryLocation}". Must be one of: ${VENDOR_WHITELISTED_LOCATIONS.join(', ')}`,
      });
    }

    const updated = await prisma.vendorProfile.update({
      where: { id: profile.id },
      data: {
        businessName: businessName?.trim() || profile.businessName,
        contactPerson: contactPerson?.trim() || profile.contactPerson,
        phone: phone?.trim() || profile.phone,
        email: email !== undefined ? (email ? email.trim() : null) : profile.email,
        primaryLocation: primaryLocation || profile.primaryLocation,
        bankAccountNumber: bankAccountNumber?.trim() || profile.bankAccountNumber,
        bankIfscCode: bankIfscCode ? bankIfscCode.toUpperCase().trim() : profile.bankIfscCode,
        bankAccountHolder: bankAccountHolder?.trim() || profile.bankAccountHolder,
        bankName: bankName?.trim() || profile.bankName,
        bankBranch: bankBranch?.trim() || profile.bankBranch,
        aadharNumber: aadharNumber?.trim() || profile.aadharNumber,
        panNumber: panNumber ? panNumber.toUpperCase().trim() : profile.panNumber,
      },
    });

    // Synchronize linked supplier record if exists
    if (businessName || contactPerson || phone) {
      await prisma.supplier.updateMany({
        where: {
          OR: [
            { supplierCode: profile.vendorId },
            { name: profile.businessName },
          ],
        },
        data: {
          name: businessName?.trim() || profile.businessName,
          contactPerson: contactPerson?.trim() || profile.contactPerson,
          phone: phone?.trim() || profile.phone,
        },
      }).catch((err) => console.warn('Supplier sync error on vendor profile update:', err));

      // Keep user display name synced
      await prisma.user.update({
        where: { id: req.user.id },
        data: {
          name: contactPerson?.trim() || businessName?.trim() || req.user.name,
          phone: phone?.trim() || undefined,
        },
      }).catch((err) => console.warn('User sync error on vendor profile update:', err));
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VENDOR_PROFILE_UPDATED',
      entityType: 'VENDOR',
      entityId: profile.id,
      details: `Vendor ${profile.vendorId} updated profile details`,
      ipAddress: req.ip,
    });

    return res.json({
      message: 'Profile updated successfully',
      vendor: updated,
    });
  } catch (error: any) {
    console.error('updateVendorProfile error:', error);
    return res.status(500).json({ error: error.message || 'Failed to update profile' });
  }
}

/**
 * GET /api/vendor/purchase-orders
 * Lists all purchase orders assigned to this vendor.
 */
export async function getVendorPOs(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'VENDOR') {
      return res.status(403).json({ error: 'Vendor access required' });
    }

    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user.id },
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    if (profile.status === 'SUSPENDED') {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    // Match either via vendorProfileId OR createdById OR via supplierCode matching vendorId OR supplier name containing vendor business name
    const pos = await prisma.purchaseOrder.findMany({
      where: {
        OR: [
          { vendorProfileId: profile.id },
          { createdById: req.user.id },
          { supplier: { supplierCode: profile.vendorId } },
          { supplier: { name: { contains: profile.businessName, mode: 'insensitive' } } },
        ],
      },
      include: {
        items: true,
        financialRecord: true,
        supplier: {
          select: {
            name: true,
            supplierCode: true,
          },
        },
      },
      orderBy: [{ poDate: 'desc' }, { createdAt: 'desc' }],
    });

    const sanitizedPOs = pos.map((p) => {
      // An order is strictly in transit ONLY if:
      // 1. Vehicle is allotted
      // 2. Loading proof (photo) is uploaded
      // 3. Dispatch has actually been submitted by vendor (dispatchDate is recorded)
      const hasVehicle = Boolean(p.dispatchVehicleNumber && p.dispatchVehicleNumber !== '-');
      const hasProof = Boolean(p.vehiclePhotoUrl);
      const hasDispatchDate = Boolean(p.dispatchDate);
      let dispatchStatus = p.dispatchStatus;
      if ((dispatchStatus === 'LOADED_AND_DISPATCHED' || dispatchStatus === 'IN_TRANSIT') && (!hasVehicle || !hasProof || !hasDispatchDate)) {
        dispatchStatus = 'PENDING_DISPATCH';
      }
      return {
        ...p,
        dispatchStatus,
      };
    });

    const enriched = sanitizedPOs.map((p) => {
      const withSettlement = enrichPOWithSettlementDetails(p);
      return {
        ...withSettlement,
        paymentProofs: extractPaymentProofs(p),
      };
    });
    return res.json(enriched);
  } catch (error: any) {
    console.error('getVendorPOs error:', error);
    return res.status(500).json({ error: 'Failed to retrieve purchase orders' });
  }
}

/**
 * POST /api/vendor/dispatch
 * Submits vehicle number, vehicle photo (with number plate), and transport bill.
 * Expects multipart/form-data with fields:
 * - poId (string)
 * - dispatchVehicleNumber (string)
 * - transporterName (string, optional)
 * - driverPhone (string, optional)
 * Files:
 * - vehiclePhoto (file)
 * - transportBill (file)
 */
export async function submitPODispatch(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'VENDOR') {
      return res.status(403).json({ error: 'Vendor access required' });
    }

    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user.id },
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    if (profile.status === 'SUSPENDED') {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    const { poId, dispatchVehicleNumber, transporterName, driverPhone } = req.body;

    if (!poId) {
      return res.status(400).json({ error: 'Purchase Order ID (poId) is required' });
    }

    if (!dispatchVehicleNumber || !dispatchVehicleNumber.trim()) {
      return res.status(400).json({ error: 'Vehicle Registration Number is required' });
    }

    // Handle files from multer
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    let vehiclePhotoUrl = req.body.vehiclePhotoUrl;
    let transportBillUrl = req.body.transportBillUrl || req.body.vendorSignature;

    if (files && files['vehiclePhoto'] && files['vehiclePhoto'][0]) {
      vehiclePhotoUrl = `/uploads/${files['vehiclePhoto'][0].filename}`;
    }

    if (files && files['transportBill'] && files['transportBill'][0]) {
      transportBillUrl = `/uploads/${files['transportBill'][0].filename}`;
    } else if (files && files['vendorSignature'] && files['vendorSignature'][0]) {
      transportBillUrl = `/uploads/${files['vendorSignature'][0].filename}`;
    }

    if (!vehiclePhotoUrl) {
      return res.status(400).json({
        error:
          'Vehicle Photo is required! Please upload a clear photo showing the vehicle number plate.',
      });
    }

    if (!transportBillUrl) {
      return res.status(400).json({
        error:
          'Vendor Digital E-Signature or Transport Bill is required! Please complete your signature or upload transport bilty.',
      });
    }

    // Verify PO belongs to this vendor
    const po = await prisma.purchaseOrder.findFirst({
      where: {
        id: poId,
        OR: [
          { vendorProfileId: profile.id },
          { supplier: { supplierCode: profile.vendorId } },
        ],
      },
      include: {
        items: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found or not assigned to your account' });
    }

    // Preserve the Admin-uploaded Bilty, with fallback to any newly supplied transport bill or signature
    const finalBilty = po.transportBillUrl || transportBillUrl;

    // Process loaded items if submitted during dispatch
    let dispatchItems: Array<{
      fruitName: string;
      category: string;
      varietyGrade: string;
      quantity: number;
      unit: string;
      ratePerUnit: number;
      lineTotal: number;
    }> = [];

    if (req.body.items) {
      try {
        const parsed = typeof req.body.items === 'string' ? JSON.parse(req.body.items) : req.body.items;
        if (Array.isArray(parsed) && parsed.length > 0) {
          dispatchItems = parsed.map((it: any) => ({
            fruitName: it.fruitName || req.body.fruitName || 'Kashmir Apples',
            category: 'Fresh Fruits',
            varietyGrade: it.varietyGrade || 'Grade A',
            quantity: Number(it.quantity) || 0,
            unit: it.unit || 'BOX',
            ratePerUnit: Number(it.ratePerUnit) || 0,
            lineTotal: Number(it.lineTotal) || (Number(it.quantity) * Number(it.ratePerUnit)),
          }));
        }
      } catch {}
    }

    dispatchItems = await resolveGradedConsignmentItems(req.body, dispatchItems, 'Kashmir Apples');

    let calculatedGrandTotal = Number(po.grandTotal);
    if (dispatchItems.length > 0) {
      await prisma.purchaseOrderItem.deleteMany({
        where: { purchaseOrderId: po.id },
      });
      await prisma.purchaseOrderItem.createMany({
        data: dispatchItems.map((it) => ({
          purchaseOrderId: po.id,
          fruitName: it.fruitName,
          category: it.category,
          varietyGrade: it.varietyGrade,
          quantity: it.quantity,
          unit: it.unit,
          ratePerUnit: it.ratePerUnit,
          lineTotal: it.lineTotal,
        })),
      });
      calculatedGrandTotal = dispatchItems.reduce((sum, it) => sum + (it.lineTotal > 0 ? it.lineTotal : 0), 0);
    }

    const existingAdv = Number(po.advanceAmount || 0);
    const hasCustomDispAdv =
      req.body.advanceAmount !== undefined && String(req.body.advanceAmount).trim() !== '';
    const finalDispatchAdv = hasCustomDispAdv ? Math.max(0, Number(req.body.advanceAmount) || 0) : existingAdv;

    const isDeductRule = po.commissionSettlementRule === 'DEDUCTION_FROM_PAYABLE' || po.creatorRole === 'VENDOR';
    const sRate = isDeductRule ? Number(po.safalCommissionRate || 5) : 0;
    const aRate = isDeductRule ? Number(po.apmcCommissionRate || 1) : 0;
    const sCommAmt = isDeductRule ? Math.round(calculatedGrandTotal * (sRate / 100) * 100) / 100 : 0;
    const aCommAmt = isDeductRule ? Math.round(calculatedGrandTotal * (aRate / 100) * 100) / 100 : 0;
    const totCommAmt = Math.round((sCommAmt + aCommAmt) * 100) / 100;
    const computedNetPay = Math.max(0, Math.round((calculatedGrandTotal - totCommAmt) * 100) / 100);

    const updatedPO = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        ...(dispatchItems.length > 0
          ? {
              subtotal: calculatedGrandTotal,
              grandTotal: calculatedGrandTotal,
              advanceAmount: finalDispatchAdv,
              pendingAmount: Math.max(0, calculatedGrandTotal - finalDispatchAdv),
              safalCommissionRate: sRate,
              apmcCommissionRate: aRate,
              safalCommissionAmount: sCommAmt,
              apmcCommissionAmount: aCommAmt,
              totalCommissionAmount: totCommAmt,
              netPayableAmount: computedNetPay,
            }
          : {}),
        dispatchVehicleNumber: dispatchVehicleNumber.trim().toUpperCase(),
        vehiclePhotoUrl,
        transportBillUrl: finalBilty,
        transporterName: transporterName || po.transporterName || null,
        driverPhone: driverPhone || po.driverPhone || null,
        dispatchDate: new Date(),
        dispatchStatus: 'LOADED_AND_DISPATCHED',
      },
    });

    // Create Audit Log
    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VENDOR_PO_DISPATCHED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Vendor ${profile.vendorId} dispatched PO ${po.poNumber} with vehicle ${dispatchVehicleNumber.toUpperCase()}`,
      ipAddress: req.ip,
    });

    // Send notifications to Admin and Accountant
    const adminUsers = await prisma.user.findMany({
      where: {
        role: { in: ['ADMIN', 'ACCOUNTANT'] },
        isActive: true,
      },
      select: { id: true },
    });

    for (const admin of adminUsers) {
      await prisma.notification.create({
        data: {
          userId: admin.id,
          title: `Truck Dispatched: ${po.poNumber}`,
          message: `Vendor ${profile.businessName} (${profile.vendorId}) dispatched PO ${po.poNumber} with Vehicle ${dispatchVehicleNumber.toUpperCase()}. Transport bill and vehicle photo attached.`,
          type: 'INFO',
          linkUrl: '/vendors',
        },
      });
    }

    notifyLiveSync({ type: 'PO_DISPATCHED', entityId: po.id, role: 'VENDOR', metadata: { poNumber: po.poNumber } });
    notifyLiveSync({
      type: 'PO_DISPATCHED',
      entityId: po.id,
      role: 'VENDOR',
      metadata: { poNumber: po.poNumber },
    });

    return res.json({
      message: 'Dispatch details recorded successfully! Safal Admin has been notified.',
      purchaseOrder: updatedPO,
    });
  } catch (error: any) {
    console.error('submitPODispatch error:', error);
    return res.status(500).json({ error: error.message || 'Failed to record dispatch details' });
  }
}

/**
 * GET /api/vendor/dashboard-stats
 * Returns live KPI metrics for vendor operations dashboard.
 */
export async function getVendorDashboardStats(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'VENDOR') {
      return res.status(403).json({ error: 'Vendor access required' });
    }

    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user.id },
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    if (profile.status === 'SUSPENDED') {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    const pos = await prisma.purchaseOrder.findMany({
      where: {
        OR: [
          { vendorProfileId: profile.id },
          { supplier: { supplierCode: profile.vendorId } },
          { supplier: { name: { contains: profile.businessName, mode: 'insensitive' } } },
        ],
      },
      include: {
        financialRecord: true,
      },
    });

    const isPORejected = (p: any) =>
      p.status === 'REJECTED' || Boolean(p.rejectionReason && String(p.rejectionReason).trim() !== '');

    // Exclude rejected, cancelled, or draft POs from live vendor commitments and KPI stat cards
    const activePos = pos.filter((p) => !isPORejected(p) && p.status !== 'CANCELLED' && p.status !== 'DRAFT');
    const enriched = activePos.map((p) => enrichPOWithSettlementDetails(p));

    const totalPOs = activePos.length;
    const inTransitPOs = activePos.filter(
      (p) =>
        (p.dispatchStatus === 'LOADED_AND_DISPATCHED' || p.dispatchStatus === 'IN_TRANSIT') &&
        Boolean(p.dispatchVehicleNumber && p.dispatchVehicleNumber !== '-') &&
        Boolean(p.vehiclePhotoUrl) &&
        Boolean(p.dispatchDate) &&
        p.status !== 'CLOSED'
    ).length;
    const pendingDispatchPOs = activePos.filter(
      (p) => (!p.dispatchStatus || p.dispatchStatus === 'PENDING_DISPATCH') && p.status !== 'CLOSED'
    ).length;
    const awaitingClearancePOs = activePos.filter(
      (p) => (p.dispatchStatus === 'DELIVERED_AT_HUB' || p.dispatchVehicleNumber) && p.status !== 'CLOSED'
    ).length;
    const deliveredPOs = enriched.filter(
      (p) => p.settlementDetails?.settlementCompleted && Number(p.settlementDetails?.finalBalanceDue || 0) === 0
    ).length;

    const totalOrderValue = enriched.reduce((sum, p) => sum + Number(p.grandTotal || 0), 0);
    // STRICT RULE: Only count advance as received if Admin actually uploaded payment slip / proof!
    const totalAdvanceReceived = enriched
      .filter((p) => Boolean(p.settlementDetails?.advanceDisbursed || p.paymentProofUrl || p.settlementDetails?.advanceProofUrl))
      .reduce((sum, p) => sum + Number(p.settlementDetails?.advanceAmount || p.advanceAmount || 0), 0);
    const totalAdvancePending = enriched
      .filter((p) => !Boolean(p.settlementDetails?.advanceDisbursed || p.paymentProofUrl || p.settlementDetails?.advanceProofUrl))
      .reduce((sum, p) => sum + Number(p.settlementDetails?.advanceAmount || p.advanceAmount || 0), 0);
    const totalSafalShare = enriched.reduce((sum, p) => sum + Number(p.settlementDetails?.adminShareAmount || 0), 0);
    const totalApmcShare = enriched.reduce((sum, p) => sum + Number(p.settlementDetails?.apmcShareAmount || 0), 0);
    const totalNetPayable = enriched.reduce((sum, p) => sum + Number(p.settlementDetails?.netVendorPayable || 0), 0);
    const totalPendingBalance = enriched.reduce((sum, p) => sum + Number(p.settlementDetails?.finalBalanceDue || 0), 0);

    return res.json({
      vendorId: profile.vendorId,
      businessName: profile.businessName,
      location: profile.primaryLocation,
      stats: {
        totalPOs,
        inTransitPOs,
        pendingDispatchPOs,
        deliveredPOs,
        totalOrderValue,
        totalAdvanceReceived,
        totalAdvancePending,
        totalPendingBalance,
        totalSafalShare,
        totalApmcShare,
        totalNetPayable,
      },
      whitelistedLocations: VENDOR_WHITELISTED_LOCATIONS,
    });
  } catch (error: any) {
    console.error('getVendorDashboardStats error:', error);
    return res.status(500).json({ error: 'Failed to retrieve vendor dashboard stats' });
  }
}

// ============================================================================
// ADMIN VENDOR MANAGEMENT APIS
// ============================================================================

/**
 * GET /api/vendor/admin/all
 * Lists all registered vendors with full details and stats.
 */
export async function getAllVendors(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const vendors = await prisma.vendorProfile.findMany({
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            phone: true,
            isActive: true,
            lastLoginAt: true,
          },
        },
        _count: {
          select: {
            purchaseOrders: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.json(vendors);
  } catch (error: any) {
    console.error('getAllVendors error:', error);
    return res.status(500).json({ error: 'Failed to list vendors' });
  }
}

/**
 * GET /api/vendor/admin/operations
 * Returns all vendor consignments, dispatches, and weighbridge scale slips for Admin & Accountant.
 */
export async function getVendorOperationsForAdmin(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const operations = await prisma.purchaseOrder.findMany({
      where: {
        OR: [
          { vendorProfileId: { not: null } },
          { supplier: { supplierCode: { startsWith: 'VND' } } },
          { dispatchVehicleNumber: { not: null } },
          { weighbridgeGrossKg: { not: null } },
          { createdBy: { role: 'VENDOR' } },
          { poNumber: { startsWith: 'PO/' } },
        ],
      },
      include: {
        items: true,
        financialRecord: true,
        supplier: {
          select: {
            id: true,
            name: true,
            supplierCode: true,
            phone: true,
            address: true,
          },
        },
        vendorProfile: {
          select: {
            id: true,
            vendorId: true,
            businessName: true,
            contactPerson: true,
            phone: true,
            primaryLocation: true,
            bankAccountNumber: true,
            bankIfscCode: true,
            bankName: true,
            bankBranch: true,
          },
        },
      },
      orderBy: { poDate: 'desc' },
    });

    const formatted = operations.map((op) => {
      const isRejected = op.status === 'REJECTED' || Boolean(op.rejectionReason && String(op.rejectionReason).trim() !== '');
      if (isRejected) {
        op.status = 'REJECTED';
      }
      return enrichPOWithSettlementDetails(op);
    });
    return res.json(formatted);
  } catch (error: any) {
    console.error('getVendorOperationsForAdmin error:', error);
    return res.status(500).json({ error: 'Failed to list vendor operations' });
  }
}

/**
 * POST /api/vendor/admin/create
 * Admin creates a new vendor with verified KYC & bank details.
 * Auto-generates VND-XXX ID and sets isKycLocked: true.
 */
export async function createVendor(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Full Administrator access required to create vendors' });
    }

    const {
      businessName,
      contactPerson,
      phone,
      email,
      primaryLocation,
      aadharNumber,
      panNumber,
      bankAccountNumber,
      bankIfscCode,
      bankAccountHolder,
      bankName,
      bankBranch,
      password,
      isKycLocked = true,
    } = req.body;

    if (!businessName || !contactPerson || !phone || !aadharNumber || !panNumber || !bankAccountNumber || !bankIfscCode || !bankAccountHolder) {
      return res.status(400).json({
        error:
          'Required fields missing: Business Name, Contact Person, Phone, Aadhaar, PAN, and Bank Details are mandatory.',
      });
    }

    // Validate location
    if (!isValidVendorLocation(primaryLocation)) {
      return res.status(400).json({
        error: `Invalid location "${primaryLocation}". Please enter a valid vendor origin location.`,
      });
    }

    // Check duplicate email / phone
    const normalizedEmail = email ? email.toLowerCase().trim() : `${phone.trim()}@vendor.safalexports.com`;
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: normalizedEmail }, { phone: phone.trim() }],
      },
    });

    if (existingUser) {
      return res.status(400).json({
        error: `A user with email ${normalizedEmail} or phone ${phone} already exists in the system.`,
      });
    }

    // Generate next Vendor ID (e.g. VND-001)
    const vendorId = await generateNextVendorId();

    // Password
    const initialPassword = password || 'Safal@2026';
    const passwordHash = await bcrypt.hash(initialPassword, 10);

    // Create User, VendorProfile, and corresponding Supplier record inside a transaction
    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          name: contactPerson,
          role: 'VENDOR',
          department: 'Vendor Procurement',
          designation: 'Wholesale Supplier',
          phone: phone.trim(),
          isActive: true,
        },
      });

      const vendor = await tx.vendorProfile.create({
        data: {
          vendorId,
          userId: user.id,
          businessName: businessName.trim(),
          contactPerson: contactPerson.trim(),
          phone: phone.trim(),
          email: email ? email.trim() : null,
          primaryLocation: primaryLocation.trim(),
          aadharNumber: aadharNumber.trim(),
          panNumber: panNumber.trim().toUpperCase(),
          bankAccountNumber: bankAccountNumber.trim(),
          bankIfscCode: bankIfscCode.trim().toUpperCase(),
          bankAccountHolder: bankAccountHolder.trim(),
          bankName: bankName ? bankName.trim() : null,
          bankBranch: bankBranch ? bankBranch.trim() : null,
          isKycLocked: Boolean(isKycLocked),
          kycLockedAt: isKycLocked ? new Date() : null,
          status: 'ACTIVE',
        },
      });

      // Also ensure a Supplier record exists with supplierCode = vendorId for seamless procurement linking
      const existingSupplier = await tx.supplier.findUnique({
        where: { supplierCode: vendorId },
      });

      if (!existingSupplier) {
        await tx.supplier.create({
          data: {
            supplierCode: vendorId,
            name: businessName.trim(),
            contactPerson: contactPerson.trim(),
            email: email ? email.trim() : null,
            phone: phone.trim(),
            address: `${primaryLocation.trim()}, India`,
            category: 'Wholesale Fruits (Vendor)',
            paymentTerms: '70% Advance / Balance on Delivery',
            status: 'ACTIVE',
            notes: `Auto-linked to Vendor Portal ${vendorId} (Aadhaar: ${maskAadhaar(
              aadharNumber
            )}, PAN: ${panNumber.trim().toUpperCase()})`,
          },
        });
      }

      return { user, vendor };
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'ADMIN_CREATE_VENDOR',
      entityType: 'VENDOR',
      entityId: result.vendor.id,
      details: `Admin created vendor ${vendorId} (${businessName}) for location ${primaryLocation} with frozen KYC`,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      message: `Vendor ${vendorId} created successfully!`,
      vendorId,
      initialPassword,
      vendor: result.vendor,
    });
  } catch (error: any) {
    console.error('createVendor error:', error);
    return res.status(500).json({ error: error.message || 'Failed to create vendor' });
  }
}

/**
 * PATCH /api/vendor/admin/:id/toggle-lock
 * Admin toggles KYC freeze lock for a vendor.
 */
export async function toggleVendorKycLock(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Full Administrator can lock or unlock vendor KYC' });
    }

    const { id } = req.params;
    const vendor = await prisma.vendorProfile.findUnique({ where: { id } });

    if (!vendor) {
      return res.status(404).json({ error: 'Vendor not found' });
    }

    const newLockState = !vendor.isKycLocked;
    const updated = await prisma.vendorProfile.update({
      where: { id },
      data: {
        isKycLocked: newLockState,
        kycLockedAt: newLockState ? new Date() : null,
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: newLockState ? 'ADMIN_LOCK_VENDOR_KYC' : 'ADMIN_UNLOCK_VENDOR_KYC',
      entityType: 'VENDOR',
      entityId: vendor.id,
      details: `Admin ${req.user.name} ${newLockState ? 'locked' : 'unlocked'} KYC for vendor ${vendor.vendorId}`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `Vendor ${vendor.vendorId} KYC has been ${newLockState ? 'permanently locked' : 'unlocked for editing'}.`,
      vendor: updated,
    });
  } catch (error: any) {
    console.error('toggleVendorKycLock error:', error);
    return res.status(500).json({ error: error.message || 'Failed to toggle KYC lock' });
  }
}

/**
 * PUT /api/vendor/admin/:id
 * Admin updates vendor bank & KYC details.
 */
export async function updateVendorByAdmin(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Full Administrator can update vendor records' });
    }

    const { id } = req.params;
    const {
      vendorId,
      businessName,
      contactPerson,
      phone,
      email,
      primaryLocation,
      aadharNumber,
      panNumber,
      bankAccountNumber,
      bankIfscCode,
      bankAccountHolder,
      bankName,
      bankBranch,
      password,
      status,
      isKycLocked,
    } = req.body;

    if (primaryLocation && !isValidVendorLocation(primaryLocation)) {
      return res.status(400).json({
        error: `Invalid location "${primaryLocation}". Please enter a valid vendor origin location.`,
      });
    }

    const existingProfile = await prisma.vendorProfile.findUnique({
      where: { id },
      include: { user: true },
    });

    if (!existingProfile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    // Check duplicate vendorId if modified
    let newVendorId = existingProfile.vendorId;
    if (vendorId && vendorId.trim().toUpperCase() !== existingProfile.vendorId) {
      newVendorId = vendorId.trim().toUpperCase();
      const duplicateVendor = await prisma.vendorProfile.findFirst({
        where: {
          vendorId: newVendorId,
          id: { not: id },
        },
      });
      if (duplicateVendor) {
        return res.status(400).json({
          error: `Vendor ID "${newVendorId}" is already assigned to vendor ${duplicateVendor.businessName}`,
        });
      }
    }

    // Check duplicate phone if modified
    if (phone && phone.trim() !== existingProfile.phone) {
      const duplicatePhone = await prisma.vendorProfile.findFirst({
        where: {
          phone: phone.trim(),
          id: { not: id },
        },
      });
      if (duplicatePhone) {
        return res.status(400).json({
          error: `Phone number ${phone} is already registered to vendor ${duplicatePhone.vendorId}`,
        });
      }
    }

    const updated = await prisma.vendorProfile.update({
      where: { id },
      data: {
        vendorId: newVendorId,
        businessName: businessName?.trim() || existingProfile.businessName,
        contactPerson: contactPerson?.trim() || existingProfile.contactPerson,
        phone: phone?.trim() || existingProfile.phone,
        email: email !== undefined ? (email ? email.trim() : null) : existingProfile.email,
        primaryLocation: primaryLocation?.trim() || existingProfile.primaryLocation,
        aadharNumber: aadharNumber?.trim() || existingProfile.aadharNumber,
        panNumber: panNumber ? panNumber.trim().toUpperCase() : existingProfile.panNumber,
        bankAccountNumber: bankAccountNumber?.trim() || existingProfile.bankAccountNumber,
        bankIfscCode: bankIfscCode ? bankIfscCode.trim().toUpperCase() : existingProfile.bankIfscCode,
        bankAccountHolder: bankAccountHolder?.trim() || existingProfile.bankAccountHolder,
        bankName: bankName?.trim() || existingProfile.bankName,
        bankBranch: bankBranch?.trim() || existingProfile.bankBranch,
        status: status || existingProfile.status,
        isKycLocked: typeof isKycLocked === 'boolean' ? isKycLocked : existingProfile.isKycLocked,
        kycLockedAt:
          typeof isKycLocked === 'boolean'
            ? isKycLocked
              ? existingProfile.kycLockedAt || new Date()
              : null
            : undefined,
      },
    });

    // Synchronize linked user credentials, active status and contact details
    if (existingProfile.userId) {
      const userUpdates: any = {};
      if (status) {
        userUpdates.isActive = status !== 'SUSPENDED';
      }
      if (contactPerson || businessName) {
        userUpdates.name = contactPerson?.trim() || businessName?.trim();
      }
      if (phone) {
        userUpdates.phone = phone.trim();
      }
      if (email !== undefined) {
        userUpdates.email = email
          ? email.trim().toLowerCase()
          : `${(phone || existingProfile.phone).trim()}@vendor.safalexports.com`;
      }
      if (password && password.trim()) {
        userUpdates.passwordHash = await bcrypt.hash(password.trim(), 10);
      }
      if (Object.keys(userUpdates).length > 0) {
        await prisma.user
          .update({
            where: { id: existingProfile.userId },
            data: userUpdates,
          })
          .catch((err) => console.warn('User sync error on vendor admin update:', err));
        if (userUpdates.passwordHash) {
          await revokeUserSessions(existingProfile.userId, 'PASSWORD_RESET');
          notifyLiveSync({
            type: 'AUTH_FORCE_LOGOUT',
            entityId: existingProfile.userId,
            metadata: { targetUserId: existingProfile.userId, newPwdSig: userUpdates.passwordHash.slice(-10) },
          });
        }
      }
    }

    // Synchronize linked supplier record if exists
    if (newVendorId !== existingProfile.vendorId || businessName || contactPerson || phone) {
      await prisma.supplier
        .updateMany({
          where: {
            OR: [
              { supplierCode: existingProfile.vendorId },
              { name: existingProfile.businessName },
            ],
          },
          data: {
            supplierCode: newVendorId,
            name: businessName?.trim() || existingProfile.businessName,
            contactPerson: contactPerson?.trim() || existingProfile.contactPerson,
            phone: phone?.trim() || existingProfile.phone,
          },
        })
        .catch((err) => console.warn('Supplier sync error on vendor admin update:', err));
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'ADMIN_UPDATE_VENDOR',
      entityType: 'VENDOR',
      entityId: id,
      details: `Admin ${req.user.name} updated vendor ${updated.vendorId} (${updated.businessName}) details`,
      ipAddress: req.ip,
    });

    return res.json({
      message: `Vendor ${updated.vendorId} updated successfully`,
      vendor: updated,
    });
  } catch (error: any) {
    console.error('updateVendorByAdmin error:', error);
    return res.status(500).json({ error: error.message || 'Failed to update vendor' });
  }
}

/**
 * POST /api/vendor/po/:id/qc-inspection
 * Records Hub Weighbridge (Gross, Tare, Net KG) and QC Quality Grading inspection.
 * Uploads weighbridge slip photo or PDF.
 */
export async function submitHubQCInspection(req: AuthRequest, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { id } = req.params;
    const {
      weighbridgeGrossKg,
      weighbridgeTareKg,
      qcInspectionStatus = 'PASSED',
      qcGradeARatio,
      qcGradeBRatio,
      qcWastageKg,
      qcInspectorName,
      qcInspectionRemarks,
    } = req.body;

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        vendorProfile: { include: { user: true } },
        supplier: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    // If caller is a Vendor, ensure the PO belongs to this vendor
    if (req.user.role === 'VENDOR') {
      const profile = await prisma.vendorProfile.findUnique({
        where: { userId: req.user.id },
      });
      if (
        !profile ||
        (po.vendorProfileId &&
          po.vendorProfileId !== profile.id &&
          po.supplier?.supplierCode !== profile.vendorId &&
          !po.supplier?.name?.includes(profile.businessName))
      ) {
        return res.status(403).json({ error: 'You are only authorized to record weighbridge slips for your own consignments' });
      }
    }

    const gross = Number(weighbridgeGrossKg) || 0;
    const tare = Number(weighbridgeTareKg) || 0;
    const net = Math.max(0, gross - tare);

    const slipFile = req.file;
    const weighbridgeSlipUrl = slipFile ? `/uploads/${slipFile.filename}` : undefined;

    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: {
        weighbridgeGrossKg: gross > 0 ? gross : undefined,
        weighbridgeTareKg: tare > 0 ? tare : undefined,
        weighbridgeNetKg: net > 0 ? net : undefined,
        weighbridgeSlipUrl: weighbridgeSlipUrl || po.weighbridgeSlipUrl,
        qcInspectionStatus: qcInspectionStatus || 'PASSED',
        qcGradeARatio: qcGradeARatio ? Number(qcGradeARatio) : undefined,
        qcGradeBRatio: qcGradeBRatio ? Number(qcGradeBRatio) : undefined,
        qcWastageKg: qcWastageKg ? Number(qcWastageKg) : undefined,
        qcInspectorName: qcInspectorName || req.user.name,
        qcInspectionDate: new Date(),
        qcInspectionRemarks: qcInspectionRemarks || undefined,
        dispatchStatus: 'DELIVERED_AT_HUB',
      },
    });

    // Notify Vendor User
    if (po.vendorProfile?.user?.id) {
      await prisma.notification.create({
        data: {
          userId: po.vendorProfile.user.id,
          recipientRole: 'VENDOR',
          title: `Weighbridge & QC Verified: ${po.poNumber}`,
          message: `Consignment Net Weight: ${net.toLocaleString('en-IN')} KG verified. Status: ${qcInspectionStatus}. Inspect digital slip in your dashboard.`,
          type: 'INFO',
          linkUrl: `/dashboard`,
        },
      });
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'PO_QC_WEIGHBRIDGE_RECORDED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      details: `${po.poNumber} weighbridge net: ${net} KG, QC: ${qcInspectionStatus}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'QC_INSPECTED', entityId: po.id, metadata: { poNumber: po.poNumber } });
    notifyLiveSync({
      type: 'QC_INSPECTED',
      entityId: po.id,
      metadata: { poNumber: po.poNumber },
    });

    return res.json({
      message: 'Weighbridge & QC Inspection recorded successfully',
      purchaseOrder: updated,
    });
  } catch (error: any) {
    console.error('submitHubQCInspection error:', error);
    return res.status(500).json({ error: error.message || 'Failed to record QC inspection' });
  }
}

/**
 * POST /api/vendor/supply-po
 * Specialized Wholesale Fruit Supply Consignment creation for Vendors.
 * Supports:
 * - Dynamic Apple Sizing (4L, 5L, Roll, Total Boxes, Total Amount)
 * - Direct upload of Vehicle Photo and Transport Bill (Bilty)
 * - 70% automatic advance guarantee calculation
 * - Direct mapping to destination regional hub
 */
export async function createVendorSupplyPO(req: AuthRequest, res: Response) {
  try {
    if (!req.user || req.user.role !== 'VENDOR') {
      return res.status(403).json({ error: 'Vendor access required' });
    }

    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user.id },
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    if (profile.status === 'SUSPENDED') {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    // Resolve or find supplier record linked to this vendor
    let supplier = await prisma.supplier.findFirst({
      where: {
        OR: [
          { supplierCode: profile.vendorId },
          { name: profile.businessName },
        ],
      },
    });

    if (!supplier) {
      supplier = await prisma.supplier.create({
        data: {
          supplierCode: profile.vendorId,
          name: profile.businessName,
          contactPerson: profile.contactPerson,
          phone: profile.phone,
          category: 'Wholesale Fruits',
          paymentTerms: '70% Advance on Dispatch + 30% on QC Acceptance',
          status: 'ACTIVE',
        },
      });
    }

    const {
      destinationHub,
      originLocation,
      startingLocation,
      vendorSignature,
      expectedDeliveryDate,
      poInitiateDate,
      poDate,
      fruitName,
      items: rawItems,
      dispatchVehicleNumber,
      transporterName,
      driverPhone,
      notes,
    } = req.body;

    const resolvedOrigin = (startingLocation || originLocation || '').trim();
    const targetHub = destinationHub || profile.primaryLocation || 'Warangal';
    if (!isValidVendorLocation(targetHub)) {
      return res.status(400).json({
        error: `Invalid destination hub "${targetHub}". Allowed hubs: ${VENDOR_WHITELISTED_LOCATIONS.join(', ')}`,
      });
    }

    // Parse items if passed as stringified JSON or construct from layer fields
    let itemsToProcess: Array<{
      fruitName: string;
      category: string;
      varietyGrade: string;
      quantity: number;
      unit: string;
      ratePerUnit: number;
      lineTotal: number;
    }> = [];

    if (rawItems) {
      try {
        const parsed = typeof rawItems === 'string' ? JSON.parse(rawItems) : rawItems;
        if (Array.isArray(parsed) && parsed.length > 0) {
          itemsToProcess = parsed.map((it: any) => ({
            fruitName: it.fruitName || fruitName || 'Kashmir Apples',
            category: 'Fresh Fruits',
            varietyGrade: it.varietyGrade || 'Grade A',
            quantity: Number(it.quantity) || 0,
            unit: it.unit || 'BOX',
            ratePerUnit: Number(it.ratePerUnit) || 0,
            lineTotal: Number(it.lineTotal) || (Number(it.quantity) * Number(it.ratePerUnit)),
          }));
        }
      } catch (e) {
        console.warn('Could not parse items JSON:', e);
      }
    }

    itemsToProcess = await resolveGradedConsignmentItems(req.body, itemsToProcess, fruitName || 'Kashmir Apples');

    if (itemsToProcess.length === 0) {
      const preferredFruit = fruitName || 'Wholesale Fruit Consignment';
      itemsToProcess.push({
        fruitName: preferredFruit,
        category: 'Fresh Fruits',
        varietyGrade: 'Route Allotment Requested (Box counts to be confirmed on loading)',
        quantity: 0,
        unit: 'BOX',
        ratePerUnit: 0,
        lineTotal: 0,
      });
    }

    const grandTotal = itemsToProcess.reduce((sum, it) => sum + (it.lineTotal > 0 ? it.lineTotal : 0), 0);
    const hasManualAdv =
      req.body.advanceAmount !== undefined && String(req.body.advanceAmount).trim() !== '';
    const initialAdvance = hasManualAdv ? Math.max(0, Number(req.body.advanceAmount) || 0) : 0;
    const adminShare = Math.round(grandTotal * 0.05);
    const apmcShare = Math.round(grandTotal * 0.01);
    const netVendorPayable = Math.max(0, grandTotal - (adminShare + apmcShare));
    const pendingBalance = Math.max(0, netVendorPayable - initialAdvance);

    // Handle files if uploaded with creation
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    let vehiclePhotoUrl: string | null = null;
    let transportBillUrl: string | null = null;

    if (files && files['vehiclePhoto'] && files['vehiclePhoto'][0]) {
      vehiclePhotoUrl = `/uploads/${files['vehiclePhoto'][0].filename}`;
    }
    if (files && files['transportBill'] && files['transportBill'][0]) {
      transportBillUrl = `/uploads/${files['transportBill'][0].filename}`;
    }

    // Phase 1: PO Creation by Vendor requests vehicle allotment from Safal Hub.
    // Vehicle, loading proof photos, and dispatch date remain null until Admin allots vehicle and Vendor submits dispatch.
    const dispatchStatus = 'PENDING_DISPATCH';

    // Atomic transaction to generate next PO number and create PO
    const newPO = await prisma.$transaction(async (tx) => {
      const poNumber = await generateNextPONumber(tx);

      return await tx.purchaseOrder.create({
        data: {
          poNumber,
          poDate: poInitiateDate ? new Date(poInitiateDate) : (poDate ? new Date(poDate) : new Date()),
          expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : null,
          supplierId: supplier.id,
          vendorProfileId: profile.id,
          createdById: req.user!.id,
          orderPersonPlace: resolvedOrigin || targetHub,
          deliveryAddress: resolvedOrigin
            ? `${resolvedOrigin} ➔ ${targetHub} Regional Hub Receiving Desk`
            : `${targetHub} Regional Hub Receiving Desk`,
          paymentTerms: 'Manual Advance + Balance on Settlement',
          dispatchVehicleNumber: null,
          transporterName: null,
          driverPhone: null,
          vehiclePhotoUrl: null,
          transportBillUrl: null,
          dispatchStatus,
          dispatchDate: null,
          subtotal: grandTotal,
          grandTotal,
          advanceAmount: initialAdvance,
          autoAdvanceCalculated: null,
          pendingAmount: pendingBalance,
          creatorRole: 'VENDOR',
          safalCommissionRate: 5,
          safalCommissionAmount: Math.round((grandTotal * 0.05) * 100) / 100,
          apmcCommissionRate: 1,
          apmcCommissionAmount: Math.round((grandTotal * 0.01) * 100) / 100,
          totalCommissionAmount: Math.round((grandTotal * 0.06) * 100) / 100,
          netPayableAmount: Math.round((grandTotal * 0.94) * 100) / 100,
          commissionSettlementRule: 'DEDUCTION_FROM_PAYABLE',
          status: 'PENDING_APPROVAL',
          notes: notes ? `Vendor Consignment: ${notes}` : `Vendor supply consignment for ${targetHub} Hub`,
          items: {
            create: itemsToProcess.map((it) => ({
              fruitName: it.fruitName,
              category: it.category,
              varietyGrade: it.varietyGrade,
              quantity: it.quantity,
              unit: it.unit,
              ratePerUnit: it.ratePerUnit,
              discountPercent: 0,
              taxPercent: 0,
              lineTotal: it.lineTotal,
            })),
          },
          statusHistory: {
            create: {
              status: 'PENDING_APPROVAL',
              changedById: req.user!.id,
              comment: 'Vendor created supply consignment order with 70% auto-advance guarantee',
            },
          },
          financialRecord: {
            create: {
              financialStatus: 'PENDING_COST_DATA',
            },
          },
        },
        include: {
          items: true,
          supplier: true,
        },
      });
    });

    // Notify Safal Admin & Accountants that a vehicle allotment is required
    const adminAndAccountants = await prisma.user.findMany({
      where: { role: { in: ['ADMIN', 'ACCOUNTANT'] }, isActive: true },
      select: { id: true },
    });

    for (const u of adminAndAccountants) {
      await prisma.notification.create({
        data: {
          userId: u.id,
          recipientRole: 'ADMIN',
          type: 'PURCHASE_ORDER',
          title: `🚚 Vehicle Allotment Required: ${newPO.poNumber}`,
          message: `Vendor ${profile.businessName} requested Consignment PO ${newPO.poNumber} (Value: ₹${grandTotal.toLocaleString('en-IN')}) for ${resolvedOrigin || 'Farm Origin'} ➔ ${targetHub} Hub. Please allot a refrigerated vehicle.`,
          linkUrl: '/vendors',
        },
      }).catch(() => null);
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'CREATE_VENDOR_SUPPLY_PO',
      entityType: 'PURCHASE_ORDER',
      entityId: newPO.id,
      details: JSON.stringify({
        poNumber: newPO.poNumber,
        grandTotal,
        initialAdvance,
        targetHub,
        itemsCount: itemsToProcess.length,
      }),
    }).catch(() => null);

    notifyLiveSync({ type: 'SUPPLY_PO_CREATED', entityId: newPO.id, role: 'VENDOR', metadata: { poNumber: newPO.poNumber, vendorName: profile.businessName } });
    notifyLiveSync({
      type: 'SUPPLY_PO_CREATED',
      entityId: newPO.id,
      role: 'VENDOR',
      metadata: { poNumber: newPO.poNumber, vendorName: profile.businessName },
    });

    return res.status(201).json({
      message: `Consignment Supply PO ${newPO.poNumber} created successfully!`,
      po: newPO,
    });
  } catch (error: any) {
    console.error('createVendorSupplyPO error:', error);
    return res.status(500).json({ error: error.message || 'Failed to create vendor supply PO' });
  }
}

/**
 * POST /api/vendor/admin/po/:id/disburse-advance
 * Admin disburses advance payment to Vendor's registered bank account and uploads payment receipt.
 */
export async function disburseVendorAdvance(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const { id } = req.params;
    const {
      advanceAmount: rawAdvanceAmount,
      paymentMode = 'Bank Transfer (RTGS / NEFT)',
      utrNumber,
      paymentDate,
      payingHub,
      notes,
    } = req.body;

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        vendorProfile: { include: { user: true } },
        supplier: true,
        financialRecord: true,
        items: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    const rawFiles: Express.Multer.File[] = Array.isArray(req.files)
      ? (req.files as Express.Multer.File[])
      : (req.file ? [req.file] : []);

    const newProofUrls = rawFiles.map((f) => `/uploads/${f.filename}`);

    let existingProofUrls: string[] = [];
    if (req.body.existingProofUrls) {
      try {
        existingProofUrls = typeof req.body.existingProofUrls === 'string'
          ? JSON.parse(req.body.existingProofUrls)
          : (Array.isArray(req.body.existingProofUrls) ? req.body.existingProofUrls : [req.body.existingProofUrls]);
      } catch {
        existingProofUrls = [String(req.body.existingProofUrls)];
      }
    } else if (req.body.advanceProofUrl && !newProofUrls.includes(req.body.advanceProofUrl)) {
      existingProofUrls = [req.body.advanceProofUrl];
    }

    // Recover existing stored proofs if any
    if (existingProofUrls.length === 0 && po.financialRecord?.costNotes) {
      try {
        const prevCostNotes = JSON.parse(po.financialRecord.costNotes);
        if (Array.isArray(prevCostNotes.advanceProofUrls) && prevCostNotes.advanceProofUrls.length > 0) {
          existingProofUrls = prevCostNotes.advanceProofUrls;
        } else if (prevCostNotes.advanceProofUrl) {
          existingProofUrls = [prevCostNotes.advanceProofUrl];
        }
      } catch {}
    }

    const allProofUrls = Array.from(new Set([...existingProofUrls, ...newProofUrls])).filter(Boolean);
    const advanceProofUrl = allProofUrls[0] || po.paymentProofUrl || null;

    const grandTotal = Number(po.grandTotal || 0);
    const hasRawAdv = rawAdvanceAmount !== undefined && rawAdvanceAmount !== null && String(rawAdvanceAmount).trim() !== '';
    const advanceAmount = hasRawAdv && Number(rawAdvanceAmount) >= 0 ? Number(rawAdvanceAmount) : Number(po.advanceAmount || 0);

    const adminShareAmount = Math.round(grandTotal * 0.05);
    const apmcShareAmount = Math.round(grandTotal * 0.01);
    const totalDeductions = adminShareAmount + apmcShareAmount;
    const netVendorPayable = Math.max(0, grandTotal - totalDeductions);
    const pendingBalance = Math.max(0, netVendorPayable - advanceAmount);

    const hubName = payingHub || po.orderPersonPlace || 'Warangal Hub';
    const payDate = paymentDate || new Date().toISOString().split('T')[0];

    const advancePayload = {
      advanceDisbursed: true,
      advanceAmount,
      advancePaymentDate: payDate,
      advancePaymentMode: paymentMode,
      advancePaymentUtr: utrNumber || `RTGS-${Date.now()}`,
      advancePayingHub: hubName,
      advanceProofUrl,
      advanceProofUrls: allProofUrls,
      advanceNotes: notes || `Advance payment disbursed by ${hubName}`,
      advanceDisbursedAt: new Date().toISOString(),
      advanceDisbursedBy: req.user.name,
    };

    // Update paymentProofNotes JSON so extractPaymentProofs(po) returns all slips in ProofViewerModal
    let paymentProofObj: any = { adminVerified: true, verifiedBy: req.user.name, verifiedAt: new Date().toISOString(), proofs: [] };
    if (po.paymentProofNotes) {
      try {
        const parsed = JSON.parse(po.paymentProofNotes);
        if (parsed && Array.isArray(parsed.proofs)) {
          paymentProofObj = parsed;
        }
      } catch {}
    }

    for (let i = 0; i < allProofUrls.length; i++) {
      const url = allProofUrls[i];
      const exists = paymentProofObj.proofs.some((p: any) => p.url === url);
      if (!exists) {
        paymentProofObj.proofs.push({
          id: `adv_proof_${Date.now()}_${i}`,
          url,
          amount: i === 0 ? advanceAmount : 0,
          paymentMode,
          reference: utrNumber || `RTGS-${Date.now()}`,
          notes: `Advance payment slip #${i + 1}`,
          submittedBy: req.user.name,
          submittedAt: new Date().toISOString(),
          verified: true,
          verifiedBy: req.user.name,
          verifiedAt: new Date().toISOString(),
        });
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (po.financialRecord) {
        await tx.purchaseOrderFinancialRecord.update({
          where: { id: po.financialRecord.id },
          data: {
            costNotes: JSON.stringify(advancePayload),
            verifiedCost: advanceAmount,
          },
        });
      } else {
        await tx.purchaseOrderFinancialRecord.create({
          data: {
            purchaseOrderId: po.id,
            financialStatus: 'PENDING_COST_DATA',
            costNotes: JSON.stringify(advancePayload),
            verifiedCost: advanceAmount,
          },
        });
      }

      return await tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          advanceAmount,
          pendingAmount: po.status === 'CLOSED' ? 0 : pendingBalance,
          paymentProofUrl: advanceProofUrl || po.paymentProofUrl,
          paymentProofNotes: JSON.stringify(paymentProofObj),
          statusHistory: {
            create: {
              status: po.status,
              changedById: req.user!.id,
              comment: `Advance payment of ₹${advanceAmount.toLocaleString('en-IN')} (${allProofUrls.length} slip${allProofUrls.length > 1 ? 's' : ''}) disbursed by ${hubName} via ${paymentMode}. UTR: ${utrNumber || 'N/A'}.`,
            },
          },
        },
        include: {
          items: true,
          supplier: true,
          vendorProfile: true,
          financialRecord: true,
        },
      });
    });

    // Notify vendor
    const vendorUserId = po.vendorProfile?.user?.id;
    if (vendorUserId) {
      await prisma.notification.create({
        data: {
          userId: vendorUserId,
          recipientRole: 'VENDOR',
          type: 'INFO',
          title: `Advance Paid by ${hubName}: ${po.poNumber}`,
          message: `Safal ${hubName} has cleared advance of ₹${advanceAmount.toLocaleString('en-IN')} via ${paymentMode} (UTR: ${utrNumber || 'N/A'}). Bank receipt proof attached.`,
          linkUrl: '/dashboard',
        },
      }).catch(() => null);
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VENDOR_ADVANCE_DISBURSED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Advance ₹${advanceAmount.toLocaleString('en-IN')} paid by ${hubName} for ${po.poNumber} with proof`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'ADVANCE_DISBURSED', entityId: po.id, role: 'ADMIN', metadata: { poNumber: po.poNumber } });
    notifyLiveSync({
      type: 'ADVANCE_DISBURSED',
      entityId: po.id,
      role: 'ADMIN',
      metadata: { poNumber: po.poNumber },
    });

    return res.json({
      message: `Advance payment of ₹${advanceAmount.toLocaleString('en-IN')} successfully recorded for ${po.poNumber}!`,
      purchaseOrder: enrichPOWithSettlementDetails(updated),
    });
  } catch (error: any) {
    console.error('disburseVendorAdvance error:', error);
    return res.status(500).json({ error: error.message || 'Failed to disburse advance' });
  }
}

/**
 * POST /api/vendor/admin/po/:id/settle-balance
 * Settle final balance with 5% Admin Share and 1% APMC Market Cess deductions.
 * Marks PO as CLOSED (Cleared ✓).
 */
export async function settleVendorBalance(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const { id } = req.params;
    const {
      finalBalancePaid: rawFinalPaid,
      paymentMode = 'Bank Transfer (RTGS / NEFT)',
      utrNumber,
      settlingHub,
      paymentDate,
      notes,
    } = req.body;

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        vendorProfile: { include: { user: true } },
        supplier: true,
        financialRecord: true,
        items: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    const rawFiles: Express.Multer.File[] = Array.isArray(req.files)
      ? (req.files as Express.Multer.File[])
      : (req.file ? [req.file] : []);

    const newProofUrls = rawFiles.map((f) => `/uploads/${f.filename}`);

    let existingProofUrls: string[] = [];
    if (req.body.existingProofUrls) {
      try {
        existingProofUrls = typeof req.body.existingProofUrls === 'string'
          ? JSON.parse(req.body.existingProofUrls)
          : (Array.isArray(req.body.existingProofUrls) ? req.body.existingProofUrls : [req.body.existingProofUrls]);
      } catch {
        existingProofUrls = [String(req.body.existingProofUrls)];
      }
    } else if (req.body.settlementProofUrl && !newProofUrls.includes(req.body.settlementProofUrl)) {
      existingProofUrls = [req.body.settlementProofUrl];
    }

    // Recover existing stored settlement proofs if any
    if (existingProofUrls.length === 0 && po.financialRecord?.revenueNotes) {
      try {
        const prevRevNotes = JSON.parse(po.financialRecord.revenueNotes);
        if (Array.isArray(prevRevNotes.finalSettlementProofUrls) && prevRevNotes.finalSettlementProofUrls.length > 0) {
          existingProofUrls = prevRevNotes.finalSettlementProofUrls;
        } else if (prevRevNotes.finalSettlementProofUrl) {
          existingProofUrls = [prevRevNotes.finalSettlementProofUrl];
        }
      } catch {}
    }

    const allProofUrls = Array.from(new Set([...existingProofUrls, ...newProofUrls])).filter(Boolean);
    const settlementProofUrl = allProofUrls[0] || null;

    const grandTotal = Number(po.grandTotal || 0);
    const hasCustomAdvance =
      req.body.advanceAmount !== undefined && String(req.body.advanceAmount).trim() !== '';
    const parsedAdvanceAmount = Number(req.body.advanceAmount);
    const advanceAmount =
      hasCustomAdvance && Number.isFinite(parsedAdvanceAmount) && parsedAdvanceAmount >= 0
        ? parsedAdvanceAmount
        : Number(po.advanceAmount || 0);
    const isVendorPO =
      po.creatorRole === 'VENDOR' ||
      Boolean(po.vendorProfileId) ||
      Boolean(po.supplier?.supplierCode?.startsWith('VND'));

    // Lotwise / Manual Sales Statement realization & charges (matching Lotwise Sales Statement)
    let lotwiseSalesItems: any[] | undefined = undefined;
    if (req.body.lotwiseSalesItems) {
      try {
        const parsedLots = typeof req.body.lotwiseSalesItems === 'string'
          ? JSON.parse(req.body.lotwiseSalesItems)
          : req.body.lotwiseSalesItems;
        if (Array.isArray(parsedLots) && parsedLots.length > 0) {
          lotwiseSalesItems = parsedLots;
        }
      } catch {}
    }

    const itemsSumBoxes = po.items?.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0) || 0;
    const totalBoxes = req.body.totalBoxes !== undefined && String(req.body.totalBoxes).trim() !== ''
      ? Math.max(0, Number(req.body.totalBoxes) || 0)
      : (lotwiseSalesItems ? lotwiseSalesItems.reduce((s, r) => s + (Number(r.boxes) || 0), 0) : itemsSumBoxes);

    const totalSaleValue = req.body.totalSaleValue !== undefined && String(req.body.totalSaleValue).trim() !== ''
      ? Math.max(0, Number(req.body.totalSaleValue) || 0)
      : (lotwiseSalesItems ? lotwiseSalesItems.reduce((s, r) => s + (Number(r.amount) || 0), 0) : grandTotal);

    const hasCustomSafal = req.body.adminShareAmount !== undefined && String(req.body.adminShareAmount).trim() !== '';
    const hasCustomApmc = req.body.apmcShareAmount !== undefined && String(req.body.apmcShareAmount).trim() !== '';
    const adminShareAmount = hasCustomSafal
      ? Math.max(0, Number(req.body.adminShareAmount) || 0)
      : (isVendorPO ? Math.round(totalSaleValue * 0.05) : 0);
    const apmcShareAmount = hasCustomApmc
      ? Math.max(0, Number(req.body.apmcShareAmount) || 0)
      : (isVendorPO ? Math.round(totalSaleValue * 0.01) : 0);

    const transportRatePerBox = req.body.transportRatePerBox !== undefined && String(req.body.transportRatePerBox).trim() !== ''
      ? Math.max(0, Number(req.body.transportRatePerBox) || 0)
      : 0;
    const transportationCost = req.body.transportationCost !== undefined && String(req.body.transportationCost).trim() !== ''
      ? Math.max(0, Number(req.body.transportationCost) || 0)
      : Math.round(totalBoxes * transportRatePerBox);
    const insuranceCost = req.body.insuranceCost !== undefined && String(req.body.insuranceCost).trim() !== ''
      ? Math.max(0, Number(req.body.insuranceCost) || 0)
      : 0;
    const otherDeductions = req.body.otherDeductions !== undefined && String(req.body.otherDeductions).trim() !== ''
      ? Math.max(0, Number(req.body.otherDeductions) || 0)
      : 0;

    const totalDeductions = adminShareAmount + apmcShareAmount + transportationCost + insuranceCost + otherDeductions;
    const netVendorPayable = Math.max(0, totalSaleValue - totalDeductions);
    const finalBalanceDue = Math.max(0, netVendorPayable - advanceAmount);
    const closePO = req.body.closePO === undefined ? true : String(req.body.closePO) !== 'false';
    const hasExplicitPaid = rawFinalPaid !== undefined && rawFinalPaid !== null && String(rawFinalPaid).trim() !== '';
    const finalBalancePaid = hasExplicitPaid ? Math.max(0, Number(rawFinalPaid) || 0) : finalBalanceDue;

    const hubName = settlingHub || po.orderPersonPlace || 'Warangal Hub';
    const payDate = paymentDate || new Date().toISOString().split('T')[0];

    const hasSettlementImages = allProofUrls.length > 0;
    const isFullySettled = closePO || finalBalancePaid >= finalBalanceDue;
    const remainingBalanceDue = isFullySettled ? 0 : Math.max(0, finalBalanceDue - finalBalancePaid);
    // Strict Rule: Vendor PO stays OPEN (Settled) until at least 1 Safal Settlement image is uploaded; only then can status transition to CLOSED
    const canClosePO = isFullySettled && (!isVendorPO || hasSettlementImages);
    const updatedStatus = canClosePO ? 'CLOSED' : 'APPROVED';

    // Preserve or dynamically calculate trading P&L based on what Admin enters:
    const existingFin = po.financialRecord;
    let finalProfitLoss: number | null = existingFin?.realizedProfitLoss !== null && existingFin?.realizedProfitLoss !== undefined
      ? Number(existingFin.realizedProfitLoss)
      : null;
    let finalStatus: any = existingFin?.financialStatus || (finalProfitLoss !== null ? (finalProfitLoss >= 0 ? 'PROFIT' : 'LOSS') : 'PENDING_SALES_DATA');
    let verifiedCost = existingFin?.verifiedCost !== null && existingFin?.verifiedCost !== undefined
      ? Number(existingFin.verifiedCost)
      : grandTotal;
    let transport = Number(existingFin?.allocatedTransportCost || 0);
    let labor = Number(existingFin?.allocatedLaborCost || 0);
    let linkedRev = existingFin?.linkedRevenue !== null && existingFin?.linkedRevenue !== undefined
      ? Number(existingFin.linkedRevenue)
      : null;

    if (req.body.linkedRevenue !== undefined || req.body.closingPrice !== undefined) {
      if (req.body.closingPrice) {
        const totalQty = po.items?.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0) || 1;
        linkedRev = Math.round(Number(req.body.closingPrice) * totalQty);
      } else if (req.body.linkedRevenue) {
        linkedRev = Number(req.body.linkedRevenue);
      }
      if (req.body.allocatedTransportCost !== undefined) transport = Number(req.body.allocatedTransportCost) || 0;
      if (req.body.allocatedLaborCost !== undefined) labor = Number(req.body.allocatedLaborCost) || 0;
      if (req.body.verifiedCost !== undefined) verifiedCost = Number(req.body.verifiedCost) || grandTotal;

      const totalAssociatedCost = verifiedCost + transport + labor;
      finalProfitLoss = linkedRev! - totalAssociatedCost;
      finalStatus = finalProfitLoss > 0 ? 'PROFIT' : (finalProfitLoss < 0 ? 'LOSS' : 'BREAK_EVEN');
    }

    const resolvedAdminSharePercent = totalSaleValue > 0 ? Math.round((adminShareAmount / totalSaleValue) * 10000) / 100 : 5;
    const safalSplit = splitSafalCommission(adminShareAmount, resolvedAdminSharePercent);

    const settlementPayload = {
      settlementCompleted: isFullySettled,
      grossConsignmentTotal: grandTotal,
      totalSaleValue,
      totalBoxes,
      adminSharePercent: resolvedAdminSharePercent,
      adminShareAmount,
      ninjacartSharePercent: safalSplit.ninjacartSharePercent,
      ninjacartShareAmount: safalSplit.ninjacartShareAmount,
      safalNetProfitPercent: safalSplit.safalNetProfitPercent,
      safalNetProfitAmount: safalSplit.safalNetProfitAmount,
      apmcSharePercent: totalSaleValue > 0 ? Math.round((apmcShareAmount / totalSaleValue) * 10000) / 100 : 1,
      apmcShareAmount,
      transportRatePerBox,
      transportationCost,
      insuranceCost,
      otherDeductions,
      totalMandiDeductions: totalDeductions,
      netVendorPayable,
      lotwiseSalesItems,
      advanceAlreadyPaid: advanceAmount,
      finalBalanceDue: remainingBalanceDue,
      finalBalancePaid,
      finalPaymentDate: payDate,
      finalPaymentMode: paymentMode,
      finalPaymentUtr: utrNumber || `MANUAL-${Date.now()}`,
      finalSettlingHub: hubName,
      finalSettlementProofUrl: settlementProofUrl,
      finalSettlementProofUrls: allProofUrls,
      finalSettlementNotes:
        notes ||
        `Lotwise Sale: ₹${totalSaleValue.toLocaleString('en-IN')} (${totalBoxes} Boxes) • Deductions: ₹${totalDeductions.toLocaleString('en-IN')} • Net Payable: ₹${netVendorPayable.toLocaleString('en-IN')}`,
      settledAt: new Date().toISOString(),
      settledBy: req.user.name,
      vendorRealizedGain: netVendorPayable,
      platformRevenue: safalSplit.safalNetProfitAmount,
      mandiCessPaid: apmcShareAmount,
      realizedProfitLoss: finalProfitLoss,
    };

    // Append settlement proofs to paymentProofNotes JSON
    let paymentProofObj: any = { adminVerified: true, verifiedBy: req.user.name, verifiedAt: new Date().toISOString(), proofs: [] };
    if (po.paymentProofNotes) {
      try {
        const parsed = JSON.parse(po.paymentProofNotes);
        if (parsed && Array.isArray(parsed.proofs)) {
          paymentProofObj = parsed;
        }
      } catch {}
    }

    for (let i = 0; i < allProofUrls.length; i++) {
      const url = allProofUrls[i];
      const exists = paymentProofObj.proofs.some((p: any) => p.url === url);
      if (!exists) {
        paymentProofObj.proofs.push({
          id: `settle_proof_${Date.now()}_${i}`,
          url,
          amount: i === 0 ? finalBalancePaid : 0,
          paymentMode,
          reference: utrNumber || `RTGS-SETTLE-${Date.now()}`,
          notes: `Settlement payment slip #${i + 1}`,
          submittedBy: req.user.name,
          submittedAt: new Date().toISOString(),
          verified: true,
          verifiedBy: req.user.name,
          verifiedAt: new Date().toISOString(),
        });
      }
    }

    let updatedCostNotes: string | undefined = existingFin?.costNotes || undefined;
    if (hasCustomAdvance && Number.isFinite(parsedAdvanceAmount) && parsedAdvanceAmount >= 0) {
      let costObj: any = {};
      if (existingFin?.costNotes && typeof existingFin.costNotes === 'string' && existingFin.costNotes.trim().startsWith('{')) {
        try {
          costObj = JSON.parse(existingFin.costNotes);
        } catch {}
      }
      costObj.advanceAmount = advanceAmount;
      costObj.advanceDisbursed =
        advanceAmount > 0 ? (costObj.advanceDisbursed ?? Boolean(po.paymentProofUrl || costObj.advanceProofUrl)) : false;
      updatedCostNotes = JSON.stringify(costObj);
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (existingFin) {
        await tx.purchaseOrderFinancialRecord.update({
          where: { id: existingFin.id },
          data: {
            revenueNotes: JSON.stringify(settlementPayload),
            ...(updatedCostNotes !== undefined ? { costNotes: updatedCostNotes } : {}),
            linkedRevenue: linkedRev,
            verifiedCost,
            allocatedTransportCost: transport,
            allocatedLaborCost: labor,
            realizedProfitLoss: finalProfitLoss,
            financialStatus: finalStatus,
          },
        });
      } else {
        await tx.purchaseOrderFinancialRecord.create({
          data: {
            purchaseOrderId: po.id,
            financialStatus: finalStatus,
            revenueNotes: JSON.stringify(settlementPayload),
            ...(updatedCostNotes !== undefined ? { costNotes: updatedCostNotes } : {}),
            linkedRevenue: linkedRev,
            verifiedCost,
            allocatedTransportCost: transport,
            allocatedLaborCost: labor,
            realizedProfitLoss: finalProfitLoss,
          },
        });
      }

      return await tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          status: updatedStatus,
          dispatchStatus: 'DELIVERED_AT_HUB',
          ...(hasCustomAdvance && Number.isFinite(parsedAdvanceAmount) && parsedAdvanceAmount >= 0
            ? { advanceAmount }
            : {}),
          pendingAmount: remainingBalanceDue,
          ...(canClosePO
            ? {
                closureType: 'FULLY_SETTLED',
                closureLossAmount: 0,
                dueBeforeClosure: finalBalanceDue,
                closedById: req.user!.id,
                closedAt: new Date(),
                closureRemarks: notes || `Manual Safal Settlement & PO Closure (${hubName})`,
              }
            : {}),
          paymentProofUrl: settlementProofUrl || po.paymentProofUrl,
          paymentProofNotes: JSON.stringify(paymentProofObj),
          statusHistory: {
            create: {
              status: updatedStatus,
              changedById: req.user!.id,
              comment: isFullySettled
                ? `Final settlement of ₹${finalBalancePaid.toLocaleString('en-IN')} (${allProofUrls.length} slip${allProofUrls.length > 1 ? 's' : ''}) paid by ${hubName} (5% Admin Share: ₹${adminShareAmount.toLocaleString('en-IN')}, 1% APMC Cess: ₹${apmcShareAmount.toLocaleString('en-IN')}). Consignment Cleared ✓.`
                : `Partial payment of ₹${finalBalancePaid.toLocaleString('en-IN')} paid by ${hubName}. Remaining Due: ₹${remainingBalanceDue.toLocaleString('en-IN')} (Consignment remains OPEN).`,
            },
          },
        },
        include: {
          items: true,
          supplier: true,
          vendorProfile: true,
          financialRecord: true,
        },
      });
    });

    // Notify vendor
    const vendorUserId = po.vendorProfile?.user?.id;
    if (vendorUserId) {
      await prisma.notification.create({
        data: {
          userId: vendorUserId,
          recipientRole: 'VENDOR',
          type: 'INFO',
          title: isFullySettled ? `Consignment Closed & Cleared: ${po.poNumber}` : `Consignment Payment Received: ${po.poNumber}`,
          message: isFullySettled
            ? `Final balance of ₹${finalBalancePaid.toLocaleString('en-IN')} settled by ${hubName} (after 5% Admin Share & 1% APMC Cess). Consignment is Cleared ✓. Digital statement & settlement slip available.`
            : `Payment of ₹${finalBalancePaid.toLocaleString('en-IN')} received from ${hubName}. Remaining balance due: ₹${remainingBalanceDue.toLocaleString('en-IN')}. Consignment remains OPEN.`,
          linkUrl: '/dashboard',
        },
      }).catch(() => null);
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: isFullySettled ? 'VENDOR_FINAL_SETTLEMENT_CLOSED' : 'VENDOR_PARTIAL_PAYMENT_RECORDED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `PO ${po.poNumber} settlement: ₹${finalBalancePaid.toLocaleString('en-IN')} paid, remaining: ₹${remainingBalanceDue.toLocaleString('en-IN')}, 5% Admin Share: ₹${adminShareAmount}, 1% APMC: ₹${apmcShareAmount}`,
      ipAddress: req.ip,
    });

    clearDashboardCache();
    notifyLiveSync({ type: 'BALANCE_SETTLED', entityId: po.id, role: 'ADMIN', metadata: { poNumber: po.poNumber } });
    return res.json({
      message: isFullySettled
        ? `Consignment ${po.poNumber} settled and marked as CLEARED ✓! 5% Admin Share (₹${adminShareAmount.toLocaleString('en-IN')}) and 1% APMC Cess (₹${apmcShareAmount.toLocaleString('en-IN')}) realized.`
        : `Payment of ₹${finalBalancePaid.toLocaleString('en-IN')} recorded for ${po.poNumber}. Remaining Due: ₹${remainingBalanceDue.toLocaleString('en-IN')} (Consignment remains OPEN).`,
      purchaseOrder: enrichPOWithSettlementDetails(updated),
    });
  } catch (error: any) {
    console.error('settleVendorBalance error:', error);
    return res.status(500).json({ error: error.message || 'Failed to settle balance' });
  }
}

/**
 * POST /api/vendor/admin/po/:id/reached-hub
 * Marks consignment as DELIVERED_AT_HUB without prematurely closing/writing off the PO.
 */
export async function markPOReachedHub(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const { id } = req.params;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: { vendorProfile: { include: { user: true } } },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: {
        dispatchStatus: 'DELIVERED_AT_HUB',
        statusHistory: {
          create: {
            status: po.status,
            changedById: req.user.id,
            comment: `Consignment arrived at ${po.orderPersonPlace || 'SAFAL Hub'} — verified by ${req.user.name}. Ready for sell & Safal settlement.`,
          },
        },
      },
      include: {
        items: true,
        supplier: true,
        vendorProfile: true,
        financialRecord: true,
      },
    });

    const vendorUserId = po.vendorProfile?.user?.id;
    if (vendorUserId) {
      await prisma.notification.create({
        data: {
          userId: vendorUserId,
          recipientRole: 'VENDOR',
          type: 'INFO',
          title: `Vehicle Reached Hub: ${po.poNumber}`,
          message: `Your vehicle reached ${po.orderPersonPlace || 'SAFAL Hub'} and is marked Ready for Sell & Safal Settlement.`,
          linkUrl: '/dashboard',
        },
      }).catch(() => null);
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VENDOR_PO_REACHED_HUB',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `PO ${po.poNumber} marked DELIVERED_AT_HUB (Ready for Sell & Safal Settlement)`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PO_UPDATED', entityId: po.id, metadata: { poNumber: po.poNumber } });
    return res.json({
      message: `Consignment ${po.poNumber} marked as Vehicle Reached Hub (Ready for Safal Settlement).`,
      purchaseOrder: enrichPOWithSettlementDetails(updated),
    });
  } catch (error: any) {
    console.error('markPOReachedHub error:', error);
    return res.status(500).json({ error: error.message || 'Failed to mark reached hub' });
  }
}

/**
 * POST /api/vendor/admin/po/:id/allot-vehicle
 * Admin allots vehicle number, transporter, driver, and approves the vendor consignment PO.
 * Moves status to 'APPROVED' and sets dispatchStatus to 'PENDING_DISPATCH' (ready for vendor loading).
 * Sends notification to the vendor so they can proceed with farm loading, taking photo, and signing.
 */
export async function allotVendorPOVehicle(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const { id } = req.params;
    const { dispatchVehicleNumber, transporterName, driverPhone, driverName, allotmentNotes, destLat, destLng, destName } = req.body;

    if (!id) {
      return res.status(400).json({ error: 'Purchase Order ID is required' });
    }

    if (!dispatchVehicleNumber || !dispatchVehicleNumber.trim()) {
      return res.status(400).json({ error: 'Vehicle Registration Number is mandatory' });
    }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        vendorProfile: {
          include: { user: true },
        },
        supplier: true,
        createdBy: true,
        items: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    const vehiclePlate = dispatchVehicleNumber.trim().toUpperCase();
    const carrier = transporterName && transporterName.trim() ? transporterName.trim() : 'SAFAL Cold-Chain Express';
    const driver = driverPhone && driverPhone.trim() ? driverPhone.trim() : null;
    const resolvedDriverName = driverName && driverName.trim() ? driverName.trim() : carrier;

    // Handle Transporter Bilty (LR) upload from Admin
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    let transportBillUrl = req.body.transportBillUrl || req.body.biltyUrl;
    if (files && files['biltyFile'] && files['biltyFile'][0]) {
      transportBillUrl = `/uploads/${files['biltyFile'][0].filename}`;
    } else if (files && files['transportBill'] && files['transportBill'][0]) {
      transportBillUrl = `/uploads/${files['transportBill'][0].filename}`;
    }

    // Clear stale "Awaiting Vehicle & Box Grading" placeholder once a vehicle is allotted
    await prisma.purchaseOrderItem.updateMany({
      where: {
        purchaseOrderId: id,
        quantity: 0,
        OR: [
          { varietyGrade: { startsWith: 'Awaiting Vehicle' } },
          { varietyGrade: { startsWith: 'Route Allotment Requested' } },
          { varietyGrade: { startsWith: 'Vehicle Allotted' } },
        ],
      },
      data: {
        varietyGrade: `Vehicle Allotted (${vehiclePlate}) — Ready for Loading`,
      },
    });

    const updatedPO = await prisma.purchaseOrder.update({
      where: { id },
      data: {
        dispatchVehicleNumber: vehiclePlate,
        transporterName: carrier,
        driverPhone: driver,
        ...(transportBillUrl ? { transportBillUrl } : {}),
        status: 'APPROVED',
        dispatchStatus: 'PENDING_DISPATCH',
        approvedById: req.user.id,
        notes: allotmentNotes
          ? `${po.notes ? po.notes + ' | ' : ''}Vehicle Allotted: ${vehiclePlate} (${carrier}). Note: ${allotmentNotes}`
          : `${po.notes ? po.notes + ' | ' : ''}Vehicle Allotted: ${vehiclePlate} (${carrier})`,
        statusHistory: {
          create: {
            status: 'APPROVED',
            changedById: req.user.id,
            comment: `Refrigerated Vehicle ${vehiclePlate} (${carrier}) allotted by Admin (${req.user.name}) with Transporter Bilty. Order approved and truck dispatched to vendor farm loading origin.`,
          },
        },
      },
      include: {
        vendorProfile: true,
        supplier: true,
        items: true,
        financialRecord: true,
      },
    });

    // Automatically create a linked TruckTrip (status: ASSIGNED, NO fake GPS/route until driver starts!)
    const publicBaseUrl = (process.env.PUBLIC_APP_URL || 'https://safalexports.com').replace(/\/+$/, '');
    let createdTrip: any = null;
    let driverTrackingUrl: string | null = null;
    try {
      const existingTrip = await prisma.truckTrip.findFirst({
        where: { purchaseOrderId: po.id },
        include: { trackingTokens: { where: { revoked: false }, orderBy: { createdAt: 'desc' }, take: 1 } },
      });

      if (existingTrip) {
        createdTrip = await prisma.truckTrip.update({
          where: { id: existingTrip.id },
          data: {
            vehicleNumber: vehiclePlate,
            driverName: resolvedDriverName,
            driverPhone: driver || existingTrip.driverPhone,
            hiddenFromMap: false,
          },
          include: { trackingTokens: { where: { revoked: false }, orderBy: { createdAt: 'desc' }, take: 1 } },
        });
        if (createdTrip.trackingTokens[0]?.token) {
          driverTrackingUrl = `${publicBaseUrl}/track/${createdTrip.trackingTokens[0].token}`;
        }
        notifyLiveSync({
          type: 'TRUCK_STATUS_UPDATE',
          entityId: createdTrip.id,
          metadata: { purchaseOrderId: po.id, vehicleNumber: vehiclePlate },
        });
      } else {
        // Parse clean destination name from PO's deliveryAddress (e.g. "Shopian ➔ Warangal Regional Hub Receiving Desk")
        const rawDelivery = String(po.deliveryAddress || '');
        const arrowSplit = rawDelivery.includes('➔') ? rawDelivery.split('➔').pop() || rawDelivery : rawDelivery;
        const parsedDestName = (destName && String(destName).trim()) || arrowSplit.replace(/Receiving Desk/gi, '').trim() || 'Destination Hub';
        const exactHub = resolveSafalHubCoordinates(parsedDestName) || resolveSafalHubCoordinates(rawDelivery);
        const cleanDestName = exactHub ? exactHub.label : parsedDestName;

        let dLat = destLat ? Number(destLat) : exactHub ? exactHub.lat : NaN;
        let dLng = destLng ? Number(destLng) : exactHub ? exactHub.lng : NaN;
        if (isNaN(dLat) || isNaN(dLng) || dLat === 0 || dLng === 0) {
          const searchDestQuery = cleanDestName.replace(/Regional Hub|Central Hub|Cold Storage|Hub/gi, '').trim() || cleanDestName;
          const geoMatches = await geocodeLocation(searchDestQuery);
          if (geoMatches.length > 0) {
            dLat = geoMatches[0].lat;
            dLng = geoMatches[0].lng;
          }
        }

        if (!isNaN(dLat) && !isNaN(dLng) && !(dLat === 0 && dLng === 0)) {
          const tripNumber = await generateNextTripNumber();
          const totalBoxes = po.items?.reduce((s, it) => s + Number(it.quantity || 0), 0) || null;
          const cargoSummary =
            po.items?.map((it) => `${it.fruitName}${it.varietyGrade ? ` (${it.varietyGrade})` : ''}`).slice(0, 2).join(', ') ||
            'Cold-Chain Fruits';

          createdTrip = await prisma.truckTrip.create({
            data: {
              tripNumber,
              purchaseOrderId: po.id,
              vendorProfileId: po.vendorProfileId || null,
              vehicleNumber: vehiclePlate,
              driverName: resolvedDriverName,
              driverPhone: driver || 'Pending',
              originName: po.orderPersonPlace || 'Driver Start Point',
              originAddress: po.orderPersonPlace || '',
              originLat: 0,
              originLng: 0,
              destName: cleanDestName,
              destAddress: rawDelivery,
              destLat: dLat,
              destLng: dLng,
              plannedDistanceKm: null,
              plannedDurationMin: null,
              routeGeometry: null,
              currentBearing: 0,
              currentSpeed: 0,
              currentAccuracy: null,
              status: 'ASSIGNED',
              condition: 'NORMAL',
              cargoSummary,
              totalBoxes,
              createdById: req.user.id,
            },
          });

          const rawToken = crypto.randomBytes(20).toString('hex');
          const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
          await prisma.driverTrackingToken.create({
            data: {
              tripId: createdTrip.id,
              token: rawToken,
              driverPhone: driver || 'Pending',
              expiresAt,
            },
          });

          await prisma.tripMilestone.create({
            data: {
              tripId: createdTrip.id,
              type: 'TRIP_ASSIGNED',
              title: 'Vehicle Allotted & Trip Assigned',
              description: `Vehicle ${vehiclePlate} allotted to PO ${po.poNumber}. Awaiting driver GPS activation to start journey to ${cleanDestName}.`,
              lat: null,
              lng: null,
            },
          });

          driverTrackingUrl = `${publicBaseUrl}/track/${rawToken}`;
          notifyLiveSync({
            type: 'TRUCK_TRIP_CREATED',
            entityId: createdTrip.id,
            metadata: { tripNumber: createdTrip.tripNumber, vehicleNumber: vehiclePlate },
          });
        }
      }
    } catch (tripErr) {
      console.warn('[allotVendorPOVehicle] Auto-create TruckTrip notice:', tripErr);
    }

    // Notify Vendor or Admin creator
    const targetUserId = po.vendorProfile?.userId || po.vendorProfile?.user?.id || po.createdById;
    if (targetUserId) {
      await prisma.notification.create({
        data: {
          userId: targetUserId,
          recipientRole: po.vendorProfile ? 'VENDOR' : 'ADMIN',
          type: 'SUCCESS',
          title: `🚚 Vehicle Allotted: Truck ${vehiclePlate}`,
          message: po.vendorProfile
            ? `Safal Admin approved PO ${po.poNumber} and allotted Vehicle ${vehiclePlate} (${carrier}). Vehicle is heading to your farm loading origin. Please confirm cartons loaded, take truck photo, and digitally sign the dispatch authorization.`
            : `Vehicle ${vehiclePlate} (${carrier}) allotted to Admin PO ${po.poNumber} and live tracking activated.`,
          linkUrl: po.vendorProfile ? '/dashboard' : '/purchase-orders',
        },
      }).catch(() => null);
    }

    // Audit log
    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'ADMIN_ALLOTTED_VEHICLE',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Admin ${req.user.name} approved PO ${po.poNumber} and allotted truck ${vehiclePlate} (${carrier}) to vendor ${po.vendorProfile?.businessName || po.supplier?.name}`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'VEHICLE_ALLOTTED', entityId: po.id, role: 'ADMIN', metadata: { poNumber: po.poNumber, vehiclePlate } });
    return res.json({
      message: `Refrigerated Truck ${vehiclePlate} successfully allotted to PO ${po.poNumber}! Vendor has been notified to proceed with farm loading and dispatch signature.`,
      purchaseOrder: enrichPOWithSettlementDetails(updatedPO),
      truckTrip: createdTrip,
      driverTrackingUrl,
    });
  } catch (error: any) {
    console.error('allotVendorPOVehicle error:', error);
    return res.status(500).json({ error: error.message || 'Failed to allot vehicle and approve PO' });
  }
}

/**
 * DELETE /api/vendor/admin/po/:id/vehicle
 * Removes ONLY the allotted vehicle / dispatch assignment from a Purchase Order without deleting the PO.
 */
export async function removeVendorPOVehicle(req: AuthRequest, res: Response) {
  try {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'ACCOUNTANT')) {
      return res.status(403).json({ error: 'Admin or Accountant access required' });
    }

    const { id } = req.params;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        vendorProfile: { include: { user: true } },
        supplier: true,
        items: true,
        financialRecord: true,
      },
    });

    if (!po) {
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    const prevVehicle = po.dispatchVehicleNumber || 'Unassigned Vehicle';

    // Reset placeholder label back to Awaiting Vehicle & Box Grading when vehicle is removed
    await prisma.purchaseOrderItem.updateMany({
      where: {
        purchaseOrderId: id,
        quantity: 0,
        varietyGrade: { startsWith: 'Vehicle Allotted' },
      },
      data: {
        varietyGrade: 'Awaiting Vehicle & Box Grading',
      },
    });

    const updatedPO = await prisma.purchaseOrder.update({
      where: { id },
      data: {
        dispatchVehicleNumber: null,
        transporterName: null,
        driverPhone: null,
        vehiclePhotoUrl: null,
        transportBillUrl: null,
        dispatchStatus: 'PENDING_DISPATCH',
        statusHistory: {
          create: {
            status: po.status,
            changedById: req.user.id,
            comment: `Allotted vehicle (${prevVehicle}) removed by ${req.user.name}. Purchase Order & financial records preserved.`,
          },
        },
      },
      include: {
        vendorProfile: true,
        supplier: true,
        items: true,
        financialRecord: true,
      },
    });

    // Revoke tracking tokens & unlink/hide any TruckTrip created for this PO
    const linkedTrips = await prisma.truckTrip.findMany({
      where: { purchaseOrderId: po.id },
      select: { id: true },
    });

    if (linkedTrips.length > 0) {
      const tripIds = linkedTrips.map((t) => t.id);
      await prisma.driverTrackingToken.updateMany({
        where: { tripId: { in: tripIds }, revoked: false },
        data: { revoked: true, revokedAt: new Date() },
      });
      await prisma.truckTrip.updateMany({
        where: { id: { in: tripIds } },
        data: {
          hiddenFromMap: true,
          status: 'CANCELLED',
          purchaseOrderId: null,
        },
      });
      for (const tid of tripIds) {
        notifyLiveSync({ type: 'TRUCK_TRIP_REMOVED', entityId: tid, metadata: { purchaseOrderId: po.id } });
      }
    }

    const targetUserId = po.vendorProfile?.userId || po.vendorProfile?.user?.id;
    if (targetUserId) {
      await prisma.notification.create({
        data: {
          userId: targetUserId,
          recipientRole: 'VENDOR',
          type: 'INFO',
          title: `Vehicle Allotment Removed: ${po.poNumber}`,
          message: `Vehicle (${prevVehicle}) has been removed from PO ${po.poNumber} by Admin. Your Purchase Order remains active and awaits new vehicle allotment.`,
          linkUrl: '/dashboard',
        },
      }).catch(() => null);
    }

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VENDOR_VEHICLE_REMOVED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      details: `Removed vehicle (${prevVehicle}) from PO ${po.poNumber}; PO preserved intact.`,
      ipAddress: req.ip,
    });

    notifyLiveSync({ type: 'PO_UPDATED', entityId: po.id, metadata: { poNumber: po.poNumber } });
    return res.json({
      message: `Vehicle (${prevVehicle}) removed from PO ${po.poNumber}. Purchase Order remains safe and ready for re-allotment.`,
      purchaseOrder: enrichPOWithSettlementDetails(updatedPO),
    });
  } catch (error: any) {
    console.error('removeVendorPOVehicle error:', error);
    return res.status(500).json({ error: error.message || 'Failed to remove allotted vehicle' });
  }
}

/**
 * Shared internal helper: Shift a vehicle + live TruckTrip (preserving GPS trail & active driver token)
 * from either a source PO (`sourcePoId`) or a standalone TruckTrip (`tripId`) onto a Target PO (`targetPoId`).
 */
export async function executeShiftVehicleToPO(params: {
  sourcePoId?: string;
  tripId?: string;
  targetPoId: string;
  actor: { id: string; name: string; role: string };
  ipAddress?: string;
}) {
  const { sourcePoId, tripId, targetPoId, actor, ipAddress } = params;

  if (!targetPoId) {
    return { status: 400, body: { error: 'targetPoId is required' } };
  }
  if (sourcePoId && sourcePoId === targetPoId) {
    return { status: 400, body: { error: 'Source PO and Target PO cannot be the same' } };
  }

  const targetPO = await prisma.purchaseOrder.findUnique({
    where: { id: targetPoId },
    include: {
      vendorProfile: true,
      supplier: true,
      items: true,
      financialRecord: true,
    },
  });

  if (!targetPO) {
    return { status: 404, body: { error: 'Target Purchase Order not found' } };
  }
  if (targetPO.status === 'CANCELLED') {
    return { status: 400, body: { error: 'Cannot shift vehicle onto a CANCELLED Purchase Order' } };
  }

  // Locate source PO and linked / explicit TruckTrip
  let resolvedSourcePoId = sourcePoId || null;
  let sourceTrip = tripId
    ? await prisma.truckTrip.findUnique({
        where: { id: tripId },
        include: { trackingTokens: { where: { revoked: false }, orderBy: { createdAt: 'desc' }, take: 1 } },
      })
    : null;

  if (!sourceTrip && resolvedSourcePoId) {
    sourceTrip = await prisma.truckTrip.findFirst({
      where: { purchaseOrderId: resolvedSourcePoId },
      orderBy: [{ hiddenFromMap: 'asc' }, { createdAt: 'desc' }],
      include: { trackingTokens: { where: { revoked: false }, orderBy: { createdAt: 'desc' }, take: 1 } },
    });
  } else if (sourceTrip && !resolvedSourcePoId && sourceTrip.purchaseOrderId) {
    resolvedSourcePoId = sourceTrip.purchaseOrderId;
  }

  const isTripRemovedOrCancelled = Boolean(sourceTrip && (sourceTrip.hiddenFromMap || sourceTrip.status === 'CANCELLED'));
  if (resolvedSourcePoId && resolvedSourcePoId === targetPoId && !isTripRemovedOrCancelled) {
    return { status: 400, body: { error: 'This vehicle/trip is already assigned to the selected Purchase Order' } };
  }

  const shouldClearSourcePO = Boolean(resolvedSourcePoId && resolvedSourcePoId !== targetPoId);
  const sourcePO = shouldClearSourcePO
    ? await prisma.purchaseOrder.findUnique({
        where: { id: resolvedSourcePoId! },
        include: { vendorProfile: { include: { user: true } } },
      })
    : null;

  if (shouldClearSourcePO && !sourcePO) {
    return { status: 404, body: { error: 'Source Purchase Order not found' } };
  }

  const plate = sourcePO?.dispatchVehicleNumber || sourceTrip?.vehicleNumber || null;
  if (!plate && !sourceTrip) {
    // Fallback: check if sourcePO recently had its vehicle removed via removeVendorPOVehicle
    if (sourcePO) {
      const removedLog = await prisma.auditLog.findFirst({
        where: { entityId: sourcePO.id, action: 'VENDOR_VEHICLE_REMOVED' },
        orderBy: { createdAt: 'desc' },
      });
      const plateMatch = removedLog?.details?.match(/Removed vehicle \(([^)]+)\)/i);
      const removedPlate = plateMatch?.[1]?.trim();
      const recoveredTrip = await prisma.truckTrip.findFirst({
        where: {
          purchaseOrderId: null,
          OR: [{ status: 'CANCELLED' }, { hiddenFromMap: true }],
          ...(removedPlate && removedPlate !== 'Unassigned Vehicle' ? { vehicleNumber: removedPlate } : {}),
        },
        orderBy: { updatedAt: 'desc' },
        include: { trackingTokens: { orderBy: { createdAt: 'desc' }, take: 1 } },
      });
      if (recoveredTrip) {
        sourceTrip = recoveredTrip;
      }
    }
  }

  const finalPlate = sourcePO?.dispatchVehicleNumber || sourceTrip?.vehicleNumber || null;
  if (!finalPlate && !sourceTrip) {
    return {
      status: 400,
      body: { error: 'No allotted vehicle or live trip found on the source PO to shift.' },
    };
  }

  const carrier = sourcePO?.transporterName || sourceTrip?.driverName || 'SAFAL Cold-Chain Express';
  const phone = sourcePO?.driverPhone || (sourceTrip?.driverPhone && sourceTrip.driverPhone !== 'Pending' ? sourceTrip.driverPhone : null);
  const nextDispatchStatus =
    sourcePO?.dispatchStatus && sourcePO.dispatchStatus !== 'PENDING_DISPATCH'
      ? sourcePO.dispatchStatus
      : sourceTrip
      ? sourceTrip.status === 'DELIVERED'
        ? 'DELIVERED_AT_HUB'
        : 'IN_TRANSIT'
      : 'LOADED_AND_DISPATCHED';
  const nextDispatchDate = sourcePO?.dispatchDate || sourceTrip?.startedAt || sourceTrip?.createdAt || new Date();
  const nextTargetStatus =
    targetPO.status === 'DRAFT' || targetPO.status === 'PENDING_APPROVAL' ? 'APPROVED' : targetPO.status;

  // Clear only vehicle fields on source PO (keep financial & items untouched)
  let updatedSourcePO: any = null;
  if (sourcePO) {
    updatedSourcePO = await prisma.purchaseOrder.update({
      where: { id: sourcePO.id },
      data: {
        dispatchVehicleNumber: null,
        transporterName: null,
        driverPhone: null,
        vehiclePhotoUrl: null,
        transportBillUrl: null,
        dispatchStatus: 'PENDING_DISPATCH',
        dispatchDate: null,
        statusHistory: {
          create: {
            status: sourcePO.status,
            changedById: actor.id,
            comment: `Vehicle ${finalPlate || 'Trip'} & live GPS shifted to ${targetPO.poNumber} by ${actor.name}. Source PO preserved.`,
          },
        },
      },
      include: {
        vendorProfile: true,
        supplier: true,
        items: true,
        financialRecord: true,
      },
    });
  }

  // Assign vehicle fields to target PO
  const updatedTargetPO = await prisma.purchaseOrder.update({
    where: { id: targetPO.id },
    data: {
      status: nextTargetStatus,
      dispatchVehicleNumber: finalPlate,
      transporterName: carrier,
      driverPhone: phone,
      vehiclePhotoUrl: sourcePO?.vehiclePhotoUrl || targetPO.vehiclePhotoUrl || null,
      transportBillUrl: sourcePO?.transportBillUrl || targetPO.transportBillUrl || null,
      dispatchStatus: nextDispatchStatus,
      dispatchDate: nextDispatchDate,
      statusHistory: {
        create: {
          status: nextTargetStatus,
          changedById: actor.id,
          comment: `Vehicle ${finalPlate || 'Live Trip'} & GPS tracking shifted from ${sourcePO?.poNumber || sourceTrip?.tripNumber || 'Live Map'} by ${actor.name}.`,
        },
      },
    },
    include: {
      vendorProfile: true,
      supplier: true,
      items: true,
      financialRecord: true,
    },
  });

  // Shift all linked TruckTrips from source PO (or standalone/recovered tripId) to target PO
  const tripsToShift = sourcePO
    ? await prisma.truckTrip.findMany({ where: { purchaseOrderId: sourcePO.id } })
    : [];
  if (sourceTrip && !tripsToShift.some((t) => t.id === sourceTrip!.id)) {
    tripsToShift.push(sourceTrip);
  }

  // Resolve target PO hub coordinates if available
  const rawDelivery = String(targetPO.deliveryAddress || '');
  const arrowSplit = rawDelivery.includes('➔') ? rawDelivery.split('➔').pop() || rawDelivery : rawDelivery;
  const parsedDestName = arrowSplit.replace(/Receiving Desk/gi, '').trim();
  const exactHub = resolveSafalHubCoordinates(parsedDestName) || resolveSafalHubCoordinates(rawDelivery);
  let resolvedDestName: string | undefined = exactHub ? exactHub.label : parsedDestName || undefined;
  let resolvedDestLat: number | undefined = exactHub ? exactHub.lat : undefined;
  let resolvedDestLng: number | undefined = exactHub ? exactHub.lng : undefined;

  if (parsedDestName && (!resolvedDestLat || !resolvedDestLng)) {
    try {
      const searchDestQuery = parsedDestName.replace(/Regional Hub|Central Hub|Cold Storage|Hub/gi, '').trim() || parsedDestName;
      const geoMatches = await geocodeLocation(searchDestQuery);
      if (geoMatches.length > 0) {
        resolvedDestLat = geoMatches[0].lat;
        resolvedDestLng = geoMatches[0].lng;
      }
    } catch {
      // Keep existing trip destination coordinates if geocoding fails
    }
  }

  const targetTotalBoxes = targetPO.items?.reduce((s, it) => s + Number(it.quantity || 0), 0) || null;
  const targetCargoSummary =
    targetPO.items && targetPO.items.length > 0
      ? targetPO.items
          .map((it) => `${it.fruitName}${it.varietyGrade && it.varietyGrade !== 'Grade A' ? ` (${it.varietyGrade})` : ''}`)
          .slice(0, 3)
          .join(', ')
      : undefined;

  const shiftedTrips: any[] = [];
  for (const tr of tripsToShift) {
    const tripUpdateData: any = {
      purchaseOrderId: targetPO.id,
      vendorProfileId: targetPO.vendorProfileId || null,
      hiddenFromMap: false,
      ...(tr.status === 'CANCELLED' ? { status: tr.currentLat ? 'IN_TRANSIT' : 'ASSIGNED' } : {}),
    };
    if (targetTotalBoxes && targetTotalBoxes > 0) {
      tripUpdateData.totalBoxes = Math.round(targetTotalBoxes);
    }
    if (targetCargoSummary) {
      tripUpdateData.cargoSummary = targetCargoSummary;
    }
    if (resolvedDestName && resolvedDestLat && resolvedDestLng) {
      tripUpdateData.destName = resolvedDestName;
      tripUpdateData.destLat = resolvedDestLat;
      tripUpdateData.destLng = resolvedDestLng;
    }

    // Re-activate revoked driver tracking token & extend expiry so driver GPS keeps running seamlessly
    const freshExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const activeToken = await prisma.driverTrackingToken.findFirst({
      where: { tripId: tr.id, revoked: false },
    });
    if (!activeToken) {
      const latestToken = await prisma.driverTrackingToken.findFirst({
        where: { tripId: tr.id },
        orderBy: { createdAt: 'desc' },
      });
      if (latestToken) {
        await prisma.driverTrackingToken.update({
          where: { id: latestToken.id },
          data: { revoked: false, revokedAt: null, expiresAt: freshExpiry },
        });
      } else {
        await prisma.driverTrackingToken.create({
          data: {
            tripId: tr.id,
            token: crypto.randomBytes(20).toString('hex'),
            driverPhone: phone || tr.driverPhone || 'Pending',
            expiresAt: freshExpiry,
          },
        });
      }
    } else if (activeToken.expiresAt < new Date()) {
      await prisma.driverTrackingToken.update({
        where: { id: activeToken.id },
        data: { expiresAt: freshExpiry },
      });
    }

    const updatedTrip = await prisma.truckTrip.update({
      where: { id: tr.id },
      data: tripUpdateData,
      include: { trackingTokens: { where: { revoked: false }, orderBy: { createdAt: 'desc' }, take: 1 } },
    });

    await prisma.tripMilestone.create({
      data: {
        tripId: tr.id,
        type: 'PO_SHIFTED',
        title: `Shifted to ${targetPO.poNumber}`,
        description: `Live vehicle (${finalPlate || tr.vehicleNumber}) & GPS trip reassigned from ${sourcePO?.poNumber || tr.tripNumber} to ${targetPO.poNumber} by ${actor.name}.`,
      },
    });

    shiftedTrips.push(updatedTrip);
    notifyLiveSync({
      type: 'TRUCK_STATUS_UPDATE',
      entityId: updatedTrip.id,
      metadata: { purchaseOrderId: targetPO.id, vehicleNumber: updatedTrip.vehicleNumber },
    });
  }

  if (sourcePO) {
    notifyLiveSync({ type: 'PO_UPDATED', entityId: sourcePO.id, metadata: { poNumber: sourcePO.poNumber } });
  }
  notifyLiveSync({ type: 'PO_UPDATED', entityId: targetPO.id, metadata: { poNumber: targetPO.poNumber } });

  await createAuditLog({
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    action: 'VENDOR_VEHICLE_SHIFTED',
    entityType: 'PURCHASE_ORDER',
    entityId: targetPO.id,
    details: `Shifted vehicle (${finalPlate || sourceTrip?.tripNumber}) & ${shiftedTrips.length} live trip(s) from ${sourcePO?.poNumber || sourceTrip?.tripNumber || 'Live Map'} to ${targetPO.poNumber}.`,
    ipAddress,
  });

  return {
    status: 200,
    body: {
      message: `Vehicle ${finalPlate || ''} & live GPS tracking shifted from ${sourcePO?.poNumber || sourceTrip?.tripNumber || 'Trip'} to ${targetPO.poNumber} seamlessly!`,
      sourcePO: updatedSourcePO ? enrichPOWithSettlementDetails(updatedSourcePO) : null,
      targetPO: enrichPOWithSettlementDetails(updatedTargetPO),
      truckTrip: shiftedTrips[0] || null,
    },
  };
}

/**
 * Admin: Shift an assigned vehicle & live GPS tracking from Source PO (:id) to Target PO (targetPoId)
 * without interrupting driver tracking link or deleting the source PO.
 */
export async function shiftVendorPOVehicle(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Only Admin/Accountant/Staff can shift vehicles between POs' });
    }
    const { id } = req.params;
    const { targetPoId } = req.body || {};

    const result = await executeShiftVehicleToPO({
      sourcePoId: id,
      targetPoId,
      actor: { id: req.user.id, name: req.user.name, role: req.user.role },
      ipAddress: req.ip,
    });
    return res.status(result.status).json(result.body);
  } catch (error: any) {
    console.error('shiftVendorPOVehicle error:', error);
    return res.status(500).json({ error: error.message || 'Failed to shift vehicle between POs' });
  }
}

/**
 * Admin: List recently removed/cancelled TruckTrips (from Remove Vehicle) so they can be restored to any open PO (e.g. PO24 -> PO25)
 */
export async function getRemovedVehicles(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const [removedTrips, removalLogs] = await Promise.all([
      prisma.truckTrip.findMany({
        where: {
          OR: [
            { purchaseOrderId: null, hiddenFromMap: true },
            { purchaseOrderId: null, status: 'CANCELLED' },
            { hiddenFromMap: true },
            { status: 'CANCELLED' },
          ],
        },
        include: {
          purchaseOrder: { select: { id: true, poNumber: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 15,
      }),
      prisma.auditLog.findMany({
        where: { action: { in: ['VENDOR_VEHICLE_REMOVED', 'TRIP_REMOVED_FROM_MAP'] } },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
    ]);

    const items = removedTrips.map((t) => {
      const matchedLog = removalLogs.find((l) =>
        l.details && t.vehicleNumber && l.details.toUpperCase().includes(t.vehicleNumber.toUpperCase())
      );
      const poMatch = matchedLog?.details?.match(/from PO (PO\/[^\s;]+)/i);
      return {
        tripId: t.id,
        tripNumber: t.tripNumber,
        vehicleNumber: t.vehicleNumber,
        driverName: t.driverName,
        driverPhone: t.driverPhone,
        originName: t.originName,
        destName: t.destName,
        hasLiveGps: Boolean(t.currentLat && t.currentLng),
        sourcePoId: t.purchaseOrder?.id || matchedLog?.entityId || null,
        sourcePoNumber: t.purchaseOrder?.poNumber || poMatch?.[1] || null,
        removedAt: t.updatedAt,
      };
    });

    return res.json(items);
  } catch (error: any) {
    console.error('getRemovedVehicles error:', error);
    return res.status(500).json({ error: error.message || 'Failed to fetch removed vehicles' });
  }
}

/**
 * Admin: Restore a previously removed vehicle/trip onto Target PO (:id)
 */
export async function restoreRemovedVehicleToPO(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const { id } = req.params;
    const { tripId, sourcePoId } = req.body || {};

    const result = await executeShiftVehicleToPO({
      sourcePoId: sourcePoId && sourcePoId !== id ? sourcePoId : undefined,
      tripId: tripId || undefined,
      targetPoId: id,
      actor: { id: req.user.id, name: req.user.name, role: req.user.role },
      ipAddress: req.ip,
    });
    return res.status(result.status).json(result.body);
  } catch (error: any) {
    console.error('restoreRemovedVehicleToPO error:', error);
    return res.status(500).json({ error: error.message || 'Failed to restore removed vehicle to PO' });
  }
}
