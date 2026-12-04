/**
 * Safal Mandi Consignment Settlement Helper
 *
 * Mandi Commercial Settlement Rules:
 * - 5% Safal Platform Admin Share
 * - 1% APMC Mandi Market Cess Fee
 * Total Deductions = 6%
 *
 * Net Vendor Payable = Gross Consignment Total - (5% Admin Share + 1% APMC Cess)
 * Final Balance Due = Net Vendor Payable - Advance Amount Disbursed
 */

export interface ConsignmentSettlementDetails {
  advanceDisbursed: boolean;
  advanceAmount: number;
  advancePaymentDate?: string;
  advancePaymentMode?: string;
  advancePaymentUtr?: string;
  advancePayingHub?: string;
  advanceProofUrl?: string | null;
  advanceProofUrls?: string[];
  advanceNotes?: string;
  advanceDisbursedAt?: string;
  advanceDisbursedBy?: string;

  hasSettlementEntry: boolean; // True once Safal Admin records Mandi sales realization settlement
  hasSafalSettlementImages?: boolean; // True once at least 1 Safal Settlement slip/statement image is uploaded
  settlementCompleted: boolean;
  grossConsignmentTotal: number;
  totalSaleValue: number;
  totalBoxes: number;
  adminSharePercent: number; // 5%
  adminShareAmount: number;
  apmcSharePercent: number;  // 1%
  apmcShareAmount: number;
  transportRatePerBox: number;
  transportationCost: number;
  insuranceCost: number;
  otherDeductions: number;
  totalMandiDeductions: number;
  netVendorPayable: number;
  lotwiseSalesItems?: Array<{ itemGrade: string; boxes: number; ratePerBox: number; amount: number }>;
  advanceAlreadyPaid: number;
  finalBalanceDue: number;
  finalBalancePaid: number;
  calculatedPotentialDue: number; // Theoretical balance before admin records realization
  finalPaymentDate?: string;
  finalPaymentMode?: string;
  finalPaymentUtr?: string;
  finalSettlingHub?: string;
  finalSettlementProofUrl?: string | null;
  finalSettlementProofUrls?: string[];
  finalSettlementNotes?: string;
  settledAt?: string;
  settledBy?: string;

  vendorRealizedGain: number;
  platformRevenue: number;
  mandiCessPaid: number;
}

export function calculatePOCommission(grandTotal: number, creatorRole: string = 'ADMIN') {
  const isVendor = creatorRole === 'VENDOR';
  const safalRate = isVendor ? 5 : 0;
  const apmcRate = isVendor ? 1 : 0;
  const safalAmount = isVendor ? Math.round((grandTotal * 0.05) * 100) / 100 : 0;
  const apmcAmount = isVendor ? Math.round((grandTotal * 0.01) * 100) / 100 : 0;
  const totalCommission = Math.round((safalAmount + apmcAmount) * 100) / 100;
  const netPayable = isVendor ? Math.max(0, grandTotal - totalCommission) : grandTotal;

  return {
    creatorRole: isVendor ? 'VENDOR' : 'ADMIN',
    safalCommissionRate: safalRate,
    safalCommissionAmount: safalAmount,
    apmcCommissionRate: apmcRate,
    apmcCommissionAmount: apmcAmount,
    totalCommissionAmount: totalCommission,
    netPayableAmount: netPayable,
    commissionSettlementRule: 'DEDUCTION_FROM_PAYABLE',
  };
}

export function enrichPOWithSettlementDetails(po: any): any {
  if (!po) return po;

  const isCD = String(po.poNumber || '').startsWith('CD/');
  const grandTotal = Number(po.grandTotal || 0);
  const autoAdvance = Math.round(grandTotal * 0.70); // 70% advance policy

  // Identify Creator Role & Vendor Status
  const creatorRole = po.creatorRole || (po.vendorProfileId || po.isVendor ? 'VENDOR' : 'ADMIN');
  const isVendorPO = !isCD && creatorRole === 'VENDOR';

  // Role-based Commission Rule:
  // Vendor-created PO: SAFAL 5%, APMC 1% (plus optional Transportation / Insurance from Lotwise Sales Statement)
  // Admin-created PO: SAFAL 0%, APMC 0%
  const adminSharePercent = isVendorPO ? Number(po.safalCommissionRate ?? 5) : 0;
  const apmcSharePercent = isVendorPO ? Number(po.apmcCommissionRate ?? 1) : 0;

  let storedAdvance: any = null;
  let storedSettlement: any = null;

  if (po.financialRecord?.costNotes) {
    try {
      if (typeof po.financialRecord.costNotes === 'string' && po.financialRecord.costNotes.startsWith('{')) {
        storedAdvance = JSON.parse(po.financialRecord.costNotes);
      }
    } catch {}
  }

  if (po.financialRecord?.revenueNotes) {
    try {
      if (typeof po.financialRecord.revenueNotes === 'string' && po.financialRecord.revenueNotes.startsWith('{')) {
        storedSettlement = JSON.parse(po.financialRecord.revenueNotes);
      }
    } catch {}
  }

  const totalSaleValue = Number(storedSettlement?.totalSaleValue ?? grandTotal);
  const itemSumBoxes = Array.isArray(po.items)
    ? po.items.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0)
    : 0;
  const totalBoxes = Number(storedSettlement?.totalBoxes ?? itemSumBoxes);

  const adminShareAmount = storedSettlement?.adminShareAmount !== undefined
    ? Number(storedSettlement.adminShareAmount)
    : isVendorPO
    ? (po.safalCommissionAmount !== undefined && po.safalCommissionAmount !== null
        ? Number(po.safalCommissionAmount)
        : Math.round(totalSaleValue * (adminSharePercent / 100) * 100) / 100)
    : 0;
  const apmcShareAmount = storedSettlement?.apmcShareAmount !== undefined
    ? Number(storedSettlement.apmcShareAmount)
    : isVendorPO
    ? (po.apmcCommissionAmount !== undefined && po.apmcCommissionAmount !== null
        ? Number(po.apmcCommissionAmount)
        : Math.round(totalSaleValue * (apmcSharePercent / 100) * 100) / 100)
    : 0;
  const transportRatePerBox = Number(storedSettlement?.transportRatePerBox || 0);
  const transportationCost = Number(storedSettlement?.transportationCost || 0);
  const insuranceCost = Number(storedSettlement?.insuranceCost || 0);
  const otherDeductions = Number(storedSettlement?.otherDeductions || 0);

  const totalDeductions =
    storedSettlement?.totalMandiDeductions !== undefined
      ? Number(storedSettlement.totalMandiDeductions)
      : adminShareAmount + apmcShareAmount + transportationCost + insuranceCost + otherDeductions;
  const netVendorPayable =
    storedSettlement?.netVendorPayable !== undefined
      ? Number(storedSettlement.netVendorPayable)
      : (isVendorPO ? Math.max(0, totalSaleValue - totalDeductions) : totalSaleValue);

  // If advance was set at 55% previously, upgrade to 70% as requested by user
  const rawAdv = storedAdvance?.advanceAmount !== undefined ? Number(storedAdvance.advanceAmount) : Number(po.advanceAmount || 0);
  const isOld55Percent = rawAdv > 0 && Math.abs(rawAdv - Math.round(grandTotal * 0.55)) <= 5;
  const advanceAmount = rawAdv > 0 && !isOld55Percent ? rawAdv : autoAdvance;

  // Collect all advance proof URLs (single or multiple)
  let advanceProofUrls: string[] = [];
  if (Array.isArray(storedAdvance?.advanceProofUrls) && storedAdvance.advanceProofUrls.length > 0) {
    advanceProofUrls = [...storedAdvance.advanceProofUrls];
  } else if (storedAdvance?.advanceProofUrl) {
    advanceProofUrls = [storedAdvance.advanceProofUrl];
  } else if (po.paymentProofUrl) {
    advanceProofUrls = [po.paymentProofUrl];
  }

  // Also collect any proofs from paymentProofNotes JSON if present
  if (po.paymentProofNotes && typeof po.paymentProofNotes === 'string' && po.paymentProofNotes.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(po.paymentProofNotes);
      if (parsed && Array.isArray(parsed.proofs)) {
        for (const prf of parsed.proofs) {
          if (prf && prf.url && !advanceProofUrls.includes(prf.url)) {
            advanceProofUrls.push(prf.url);
          }
        }
      }
    } catch {}
  }

  // Collect all final settlement proof URLs
  let finalSettlementProofUrls: string[] = [];
  if (Array.isArray(storedSettlement?.finalSettlementProofUrls) && storedSettlement.finalSettlementProofUrls.length > 0) {
    finalSettlementProofUrls = storedSettlement.finalSettlementProofUrls;
  } else if (storedSettlement?.finalSettlementProofUrl) {
    finalSettlementProofUrls = [storedSettlement.finalSettlementProofUrl];
  }

  const hasAdvanceSlip = Boolean(
    advanceProofUrls.length > 0 ||
    storedAdvance?.advanceProofUrl ||
    po.paymentProofUrl
  );

  // Strict Rule: Advance is ONLY considered disbursed/PAID when an official payment slip/receipt is actually uploaded
  const advanceDisbursed = Boolean(
    hasAdvanceSlip && (storedAdvance?.advanceDisbursed || po.paymentProofUrl || po.advancePaymentUtr)
  );

  // Theoretical balance due: Total minus Paid
  const calculatedPotentialDue = Math.max(0, grandTotal - advanceAmount);

  // Check if Safal Admin has explicitly recorded Mandi Sales Realization settlement
  const hasSettlementEntry = Boolean(
    storedSettlement && (
      storedSettlement.settlementCompleted !== undefined ||
      storedSettlement.finalBalancePaid !== undefined ||
      storedSettlement.finalBalanceDue !== undefined
    )
  );

  let finalBalancePaid = 0;
  let remainingDue = 0;
  let settlementCompleted = false;

  if (hasSettlementEntry) {
    finalBalancePaid = Number(storedSettlement.finalBalancePaid || 0);
    remainingDue = Number(storedSettlement.finalBalanceDue ?? 0);
    // STRICT RULE: Consignment is ONLY CLEARED if remainingDue === 0 AND (settlementCompleted is true OR (po.status === 'CLOSED' && Number(po.pendingAmount || 0) === 0 && finalBalancePaid > 0))
    settlementCompleted = remainingDue === 0 && Boolean(
      storedSettlement.settlementCompleted ||
      (po.status === 'CLOSED' && Number(po.pendingAmount || 0) === 0 && finalBalancePaid > 0)
    );
  } else if (po.status === 'CLOSED' && Number(po.pendingAmount || 0) === 0 && Boolean(po.paymentProofUrl) && !po.poNumber?.startsWith('PO/SF/')) {
    finalBalancePaid = calculatedPotentialDue;
    remainingDue = 0;
    settlementCompleted = true;
  } else {
    // Safal Admin has NOT recorded Mandi Sales Realization yet!
    // As per user specification: Vendor's Net Balance Due must remain 0 until Safal enters the realized settlement.
    finalBalancePaid = 0;
    remainingDue = 0;
    settlementCompleted = false;
  }

  const finalBalanceDue = settlementCompleted ? 0 : remainingDue;

  const settlementDetails: ConsignmentSettlementDetails = {
    advanceDisbursed,
    advanceAmount,
    advancePaymentDate: storedAdvance?.advancePaymentDate || (po.dispatchDate ? new Date(po.dispatchDate).toISOString().split('T')[0] : (po.poDate ? new Date(po.poDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0])),
    advancePaymentMode: storedAdvance?.advancePaymentMode || 'Bank Transfer (RTGS / NEFT)',
    advancePaymentUtr: storedAdvance?.advancePaymentUtr || po.paymentProofNotes || 'RTGS-MANDI-ADV',
    advancePayingHub: storedAdvance?.advancePayingHub || po.orderPersonPlace || 'Warangal Hub',
    advanceProofUrl: advanceProofUrls[0] || storedAdvance?.advanceProofUrl || null,
    advanceProofUrls,
    advanceNotes: storedAdvance?.advanceNotes || 'Consignment advance payment cleared for mandi transit',
    advanceDisbursedAt: storedAdvance?.advanceDisbursedAt || (po.dispatchDate ? new Date(po.dispatchDate).toISOString() : new Date().toISOString()),
    advanceDisbursedBy: storedAdvance?.advanceDisbursedBy || 'Safal Regional Hub Accounts',

    hasSettlementEntry,
    hasSafalSettlementImages: finalSettlementProofUrls.length > 0,
    settlementCompleted,
    grossConsignmentTotal: grandTotal,
    totalSaleValue,
    totalBoxes,
    adminSharePercent,
    adminShareAmount,
    apmcSharePercent,
    apmcShareAmount,
    transportRatePerBox,
    transportationCost,
    insuranceCost,
    otherDeductions,
    totalMandiDeductions: totalDeductions,
    netVendorPayable,
    lotwiseSalesItems: Array.isArray(storedSettlement?.lotwiseSalesItems) ? storedSettlement.lotwiseSalesItems : undefined,
    advanceAlreadyPaid: advanceAmount,
    finalBalanceDue: settlementCompleted ? 0 : finalBalanceDue,
    finalBalancePaid,
    calculatedPotentialDue,
    finalPaymentDate: storedSettlement?.finalPaymentDate || (settlementCompleted ? new Date().toISOString().split('T')[0] : undefined),
    finalPaymentMode: storedSettlement?.finalPaymentMode || (settlementCompleted ? 'Bank Transfer (RTGS / NEFT)' : undefined),
    finalPaymentUtr: storedSettlement?.finalPaymentUtr || (settlementCompleted ? 'RTGS-MANDI-SETTLE' : undefined),
    finalSettlingHub: storedSettlement?.finalSettlingHub || po.orderPersonPlace || 'Warangal Hub',
    finalSettlementProofUrl: finalSettlementProofUrls[0] || storedSettlement?.finalSettlementProofUrl || null,
    finalSettlementProofUrls,
    finalSettlementNotes: storedSettlement?.finalSettlementNotes || (settlementCompleted ? 'Cleared after Safal Mandi Sales Realization & Settlements' : undefined),
    settledAt: storedSettlement?.settledAt || (settlementCompleted ? new Date().toISOString() : undefined),
    settledBy: storedSettlement?.settledBy || (settlementCompleted ? 'Safal Admin' : undefined),

    vendorRealizedGain: netVendorPayable,
    platformRevenue: adminShareAmount,
    mandiCessPaid: apmcShareAmount,
  };

  return {
    ...po,
    settlementDetails,
  };
}
