export function getDestinationHub(po: any, fallback: string = 'Warangal Regional Hub'): string {
  if (!po) return fallback;
  let target = '';
  if (po.destinationHub) {
    target = String(po.destinationHub).trim();
  } else {
    const addr = String(po.deliveryAddress || '').trim();
    if (addr.includes('➔') || addr.includes('->')) {
      const parts = addr.split(/➔|->/);
      const right = parts[parts.length - 1].replace(/Receiving Desk/i, '').replace(/Receiving D.*/i, '').trim();
      if (right) target = right;
    } else if (addr) {
      const clean = addr.replace(/Receiving Desk/i, '').replace(/Receiving D.*/i, '').trim();
      if (clean) target = clean;
    } else if (po.notes) {
      const m = String(po.notes).match(/(?:for|to)\s+([A-Za-z]+)\s+(?:Regional\s+)?Hub/i);
      if (m && m[1]) target = `${m[1]} Regional Hub`;
    }
  }

  if (!target) target = fallback;

  // Clean any duplicated "Hub Hub" or "Regional Hub Regional Hub"
  target = target.replace(/\b(Regional\s+Hub)(\s+Regional\s+Hub)+\b/gi, '$1');
  target = target.replace(/\b(Hub)(\s+Hub)+\b/gi, '$1');

  if (!target.toLowerCase().includes('hub')) {
    target = `${target} Regional Hub`;
  }
  return target;
}

export const isPORejected = (p: any): boolean =>
  Boolean(p) && (p.status === 'REJECTED' || Boolean(p.rejectionReason && String(p.rejectionReason).trim() !== ''));
