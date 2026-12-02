import { notifyLiveSync } from '../services/liveSyncService.js';
import { Response } from 'express';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';

const defaultSettings: Record<string, any> = {
  companyName: 'SAFAL EXPORT AND IMPORT PVT LTD',
  applicationName: 'SAFAL APP',
  businessType: 'Fruits Import & Export',
  currency: 'INR (₹)',
  timezone: 'Asia/Kolkata (IST)',
  poNumberPrefix: 'PO/SF',
  poApprovalRequired: true,
  expenseMaxNoReceipt: 500,
  expenseCategories: [
    'Official Travel',
    'Fuel & Transportation',
    'Food & Refreshments',
    'Accommodation',
    'Client Meetings',
    'Loading & Unloading',
    'Office Supplies',
    'Packaging Material',
    'Miscellaneous',
  ],
  departments: ['Procurement', 'Finance & Accounts', 'Logistics & Supply', 'Operations', 'Quality Control'],
  wageTypes: ['Monthly Salary', 'Daily Wages', 'Hourly Wages'],
  fruitProcurementRates: {
    apples: {
      layer4L: '',
      layer5L: '',
      roll: '',
    },
    pomegranate: '',
    watermelon: '',
    muskmelon: '',
    banana: '',
    orange: {
      gradeA: '',
      gradeB: '',
      gradeC: '',
    },
    plum: '',
  },
  vendorCommissionRates: {
    safalPercent: 5,
    apmcPercent: 1,
    totalPercent: 6,
    settlementRule: 'DEDUCTION_FROM_PAYABLE',
    calculationBasis: 'GROSS_PO_AMOUNT',
    effectiveDate: '2026-04-01',
    applicableTypes: ['VENDOR_CONSIGNMENT', 'VENDOR_PORTAL'],
  },
  adminCommissionRates: {
    safalPercent: 0,
    apmcPercent: 0,
    totalPercent: 0,
    settlementRule: 'NO_COMMISSION',
    calculationBasis: 'GROSS_PO_AMOUNT',
    effectiveDate: '2026-04-01',
    applicableTypes: ['ADMIN_DIRECT_PROCUREMENT'],
  },
};

export async function getSettings(_req: AuthRequest, res: Response) {
  try {
    const dbSettings = await prisma.applicationSetting.findMany();
    const result: Record<string, any> = { ...defaultSettings };

    dbSettings.forEach((s) => {
      try {
        result[s.key] = JSON.parse(s.value);
      } catch {
        result[s.key] = s.value;
      }
    });

    // Clear legacy hardcoded dummy rates if present so Admin enters rates manually
    if (result.fruitProcurementRates) {
      const fr = result.fruitProcurementRates;
      const isLegacyDummy =
        (fr.apples?.layer4L === 1300 || fr.apples?.layer4L === '1300') &&
        (fr.apples?.layer5L === 1400 || fr.apples?.layer5L === '1400') &&
        (fr.apples?.roll === 600 || fr.apples?.roll === '600') &&
        (fr.pomegranate === 950 || fr.pomegranate === '950') &&
        (fr.watermelon === 14000 || fr.watermelon === '14000') &&
        (fr.muskmelon === 18000 || fr.muskmelon === '18000');
      if (isLegacyDummy) {
        result.fruitProcurementRates = {
          apples: { layer4L: '', layer5L: '', roll: '' },
          pomegranate: '',
          watermelon: '',
          muskmelon: '',
          banana: '',
          orange: { gradeA: '', gradeB: '', gradeC: '' },
          plum: '',
        };
        await prisma.applicationSetting
          .updateMany({
            where: { key: 'fruitProcurementRates' },
            data: { value: JSON.stringify(result.fruitProcurementRates) },
          })
          .catch(() => {});
      } else {
        // Normalize orange rates to { gradeA, gradeB, gradeC } for backward compatibility
        const rawOrange = result.fruitProcurementRates.orange;
        result.fruitProcurementRates = {
          ...result.fruitProcurementRates,
          orange:
            rawOrange && typeof rawOrange === 'object'
              ? {
                  gradeA: rawOrange.gradeA ?? '',
                  gradeB: rawOrange.gradeB ?? '',
                  gradeC: rawOrange.gradeC ?? '',
                }
              : {
                  gradeA: rawOrange ?? '',
                  gradeB: '',
                  gradeC: '',
                },
        };
      }
    }

    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to fetch settings' });
  }
}

export async function updateSettings(req: AuthRequest, res: Response) {
  try {
    const entries = Object.entries(req.body);

    for (const [key, value] of entries) {
      const stringValue = typeof value === 'object' ? JSON.stringify(value) : String(value);
      await prisma.applicationSetting.upsert({
        where: { key },
        create: {
          key,
          value: stringValue,
          category: 'APPLICATION',
        },
        update: {
          value: stringValue,
        },
      });
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'SETTINGS_UPDATED',
      entityType: 'SETTINGS',
      details: `Updated settings: ${entries.map(([k]) => k).join(', ')}`,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Settings saved successfully' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to update settings' });
  }
}

