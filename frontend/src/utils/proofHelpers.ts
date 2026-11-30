import { PaymentProofItem } from '../types';

/**
 * Extracts all unique proof image/document URLs associated with a Purchase Order / Consignment.
 * Checks paymentProofs, settlementDetails, paymentProofNotes JSON, financialRecord, paymentProofUrl, and statusHistory.
 */
export function extractAllProofUrls(po: any): string[] {
  if (!po) return [];
  const urls: string[] = [];
  const add = (u?: string | null) => {
    if (u && typeof u === 'string' && u.trim() && !urls.includes(u.trim())) {
      urls.push(u.trim());
    }
  };

  // 1. Array of paymentProofs
  if (Array.isArray(po.paymentProofs)) {
    for (const prf of po.paymentProofs) {
      if (typeof prf === 'string') add(prf);
      else if (prf && prf.url) add(prf.url);
    }
  }

  // 2. settlementDetails.advanceProofUrls / advanceProofUrl
  const settle = po.settlementDetails;
  if (settle) {
    if (Array.isArray(settle.advanceProofUrls)) {
      settle.advanceProofUrls.forEach(add);
    }
    add(settle.advanceProofUrl);

    if (Array.isArray(settle.finalSettlementProofUrls)) {
      settle.finalSettlementProofUrls.forEach(add);
    }
    add(settle.finalSettlementProofUrl);
  }

  // 3. po.paymentProofNotes (JSON with proofs array)
  if (po.paymentProofNotes && typeof po.paymentProofNotes === 'string' && po.paymentProofNotes.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(po.paymentProofNotes);
      if (parsed && Array.isArray(parsed.proofs)) {
        for (const prf of parsed.proofs) {
          if (prf && prf.url) add(prf.url);
        }
      }
    } catch {}
  }

  // 4. po.financialRecord costNotes and revenueNotes
  if (po.financialRecord?.costNotes) {
    try {
      const cn = typeof po.financialRecord.costNotes === 'string' && po.financialRecord.costNotes.trim().startsWith('{')
        ? JSON.parse(po.financialRecord.costNotes)
        : po.financialRecord.costNotes;
      if (Array.isArray(cn?.advanceProofUrls)) cn.advanceProofUrls.forEach(add);
      add(cn?.advanceProofUrl);
    } catch {}
  }
  if (po.financialRecord?.revenueNotes) {
    try {
      const rn = typeof po.financialRecord.revenueNotes === 'string' && po.financialRecord.revenueNotes.trim().startsWith('{')
        ? JSON.parse(po.financialRecord.revenueNotes)
        : po.financialRecord.revenueNotes;
      if (Array.isArray(rn?.finalSettlementProofUrls)) rn.finalSettlementProofUrls.forEach(add);
      add(rn?.finalSettlementProofUrl);
    } catch {}
  }

  // 5. po.paymentProofUrl
  add(po.paymentProofUrl);

  // 6. statusHistory [Proof Attached: ...]
  if (Array.isArray(po.statusHistory)) {
    for (const h of po.statusHistory) {
      const match = (h.comment || '').match(/\[Proof Attached:\s*([^\]]+)\]/i);
      if (match && match[1]) add(match[1]);
    }
  }

  return urls;
}

/**
 * Extracts and normalizes all PaymentProofItem objects from a Purchase Order.
 */
export function extractAllProofItems(po: any): PaymentProofItem[] {
  if (!po) return [];
  const map = new Map<string, PaymentProofItem>();

  const add = (item: PaymentProofItem) => {
    if (item && item.url && !map.has(item.url)) {
      map.set(item.url, item);
    }
  };

  // 1. po.paymentProofs
  if (Array.isArray(po.paymentProofs)) {
    for (const p of po.paymentProofs) {
      if (p && p.url) add(p);
    }
  }

  // 2. po.paymentProofNotes JSON
  if (po.paymentProofNotes && typeof po.paymentProofNotes === 'string' && po.paymentProofNotes.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(po.paymentProofNotes);
      if (parsed && Array.isArray(parsed.proofs)) {
        for (let i = 0; i < parsed.proofs.length; i++) {
          const it = parsed.proofs[i];
          if (it && it.url) {
            add({
              id: it.id || `prf_note_${i + 1}`,
              url: it.url,
              amount: it.amount !== undefined ? Number(it.amount) : undefined,
              paymentMode: it.paymentMode || po.paymentProofType || 'BANK_TRANSFER',
              reference: it.reference || '',
              notes: it.notes || `Payment Proof #${map.size + 1}`,
              submittedBy: it.submittedBy || 'Accounts',
              submittedAt: it.submittedAt || '',
              verified: it.verified ?? Boolean(parsed.adminVerified),
            });
          }
        }
      }
    } catch {}
  }

  // 3. settlementDetails
  const settle = po.settlementDetails;
  if (settle) {
    const advList: string[] = Array.isArray(settle.advanceProofUrls) ? settle.advanceProofUrls : (settle.advanceProofUrl ? [settle.advanceProofUrl] : []);
    advList.forEach((u, idx) => {
      if (u) {
        add({
          id: `adv_proof_${idx + 1}`,
          url: u,
          amount: idx === 0 ? Number(settle.advanceAmount || po.advanceAmount || 0) : undefined,
          paymentMode: settle.advancePaymentMode || 'Bank Transfer (RTGS / NEFT)',
          notes: `Advance Payment Slip #${idx + 1}`,
          verified: true,
        });
      }
    });

    const setList: string[] = Array.isArray(settle.finalSettlementProofUrls) ? settle.finalSettlementProofUrls : (settle.finalSettlementProofUrl ? [settle.finalSettlementProofUrl] : []);
    setList.forEach((u, idx) => {
      if (u) {
        add({
          id: `settle_proof_${idx + 1}`,
          url: u,
          amount: idx === 0 ? Number(settle.finalBalancePaid || 0) : undefined,
          paymentMode: settle.finalPaymentMode || 'Bank Transfer (RTGS / NEFT)',
          notes: `Settlement Slip #${idx + 1}`,
          verified: true,
        });
      }
    });
  }

  // 4. financialRecord
  if (po.financialRecord?.costNotes) {
    try {
      const cn = typeof po.financialRecord.costNotes === 'string' && po.financialRecord.costNotes.trim().startsWith('{')
        ? JSON.parse(po.financialRecord.costNotes)
        : po.financialRecord.costNotes;
      const advList: string[] = Array.isArray(cn?.advanceProofUrls) ? cn.advanceProofUrls : (cn?.advanceProofUrl ? [cn.advanceProofUrl] : []);
      advList.forEach((u, idx) => {
        if (u) {
          add({
            id: `fn_adv_${idx + 1}`,
            url: u,
            amount: idx === 0 ? Number(cn.advanceAmount || po.advanceAmount || 0) : undefined,
            paymentMode: cn.advancePaymentMode || 'Bank Transfer (RTGS / NEFT)',
            notes: `Advance Payment Slip #${idx + 1}`,
            verified: true,
          });
        }
      });
    } catch {}
  }

  // 5. po.paymentProofUrl
  if (po.paymentProofUrl) {
    add({
      id: 'prf_single',
      url: po.paymentProofUrl,
      amount: po.grandTotal,
      paymentMode: po.paymentProofType || 'BANK_TRANSFER',
      notes: typeof po.paymentProofNotes === 'string' && !po.paymentProofNotes.trim().startsWith('{') ? po.paymentProofNotes : '',
    });
  }

  return Array.from(map.values());
}
