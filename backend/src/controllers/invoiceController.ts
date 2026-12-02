import { Response } from 'express';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { createAuditLog } from '../services/auditService.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import {
  BUYER_SAFAL_CHARGE_PERCENT,
  computeBuyerItemsWithSafalCharge,
  extractFruitAndVariety,
  generateNextInvoiceNumber,
  generateNextPaymentRef,
} from './buyerController.js';
import { syncSalesAttributionOnVerifiedTransaction } from './salesTeamController.js';

export async function getInvoices(req: AuthRequest, res: Response) {
  try {
    const { search, status, type, fromDate, toDate } = req.query;

    const where: any = {};

    if (status && status !== 'All') {
      where.status = status as any;
    }

    if (type && type !== 'All') {
      where.invoiceType = type as any;
    }

    if (fromDate || toDate) {
      where.invoiceDate = {};
      if (fromDate) where.invoiceDate.gte = new Date(fromDate as string);
      if (toDate) where.invoiceDate.lte = new Date(toDate as string);
    }

    if (search) {
      where.OR = [
        { invoiceNumber: { contains: search as string, mode: 'insensitive' } },
        { partyName: { contains: search as string, mode: 'insensitive' } },
        { linkedPoNumber: { contains: search as string, mode: 'insensitive' } },
        { notes: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    const invoices = await prisma.invoice.findMany({
      where,
      include: {
        items: true,
      },
      orderBy: { invoiceDate: 'desc' },
    });

    // Summary statistics
    const allInvoices = await prisma.invoice.findMany({
      select: {
        grandTotal: true,
        amountPaid: true,
        balanceDue: true,
        status: true,
      },
    });

    const totalInvoices = allInvoices.length;
    let totalBilled = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let overdueCount = 0;

    for (const inv of allInvoices) {
      const g = Number(inv.grandTotal || 0);
      const p = Number(inv.amountPaid || 0);
      const b = Number(inv.balanceDue || 0);
      totalBilled += g;
      totalPaid += p;
      totalPending += b;
      if (inv.status === 'OVERDUE') overdueCount++;
    }

    res.json({
      invoices,
      stats: {
        totalInvoices,
        totalBilled,
        totalPaid,
        totalPending,
        overdueCount,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch invoices' });
  }
}

export async function getInvoiceById(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    res.json(invoice);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch invoice' });
  }
}

export async function createInvoice(req: AuthRequest, res: Response) {
  try {
    const {
      invoiceType = 'SALES',
      buyerId,
      partyName,
      partyGst,
      partyAddress,
      partyEmail,
      partyPhone,
      invoiceDate,
      dueDate,
      linkedPoNumber,
      taxRate = 5,
      freightShipping = 0,
      paymentTerms = 'Net 15 Days',
      notes,
      items: rawItems = [],
    } = req.body;

    let items = rawItems;
    if (typeof rawItems === 'string') {
      try {
        items = JSON.parse(rawItems);
      } catch {
        items = [];
      }
    }
    const billProofUrl = req.file ? `/api/uploads/${req.file.filename}` : null;

    // Resolve registered BuyerProfile automatically if buyerId provided or mobile matches
    let resolvedBuyer = buyerId
      ? await prisma.buyerProfile.findUnique({ where: { id: String(buyerId) } })
      : partyPhone && invoiceType === 'SALES'
      ? await prisma.buyerProfile.findFirst({ where: { mobile: String(partyPhone).replace(/\s+/g, '').trim() } })
      : null;

    const finalPartyName = partyName || resolvedBuyer?.businessName;
    if (!finalPartyName) {
      return res.status(400).json({ error: 'Party/Client name is required' });
    }

    // Auto-generate collision-safe invoice number (e.g. INV/SF/2026/001)
    const invoiceNumber = await generateNextInvoiceNumber(prisma);

    // Calculate line item totals (automatically bake 3% SAFAL charge into registered Buyer invoices)
    const chargePercent = resolvedBuyer ? BUYER_SAFAL_CHARGE_PERCENT : 0;
    const {
      parsedItems,
      baseSubtotal,
      safalMarkupRate,
      safalMarkupAmount,
      billedSubtotal: subtotal,
    } = computeBuyerItemsWithSafalCharge(
      items.map((item: any) => ({
        ...item,
        description: item.description || item.fruitName || 'Fruit Consignment Item',
        quantity: Number(item.quantity || 1),
        rate: Number(item.rate || 0),
      })),
      chargePercent
    );

    const parsedTaxRate = Number(taxRate || 0);
    const taxAmount = Math.round(((subtotal * parsedTaxRate) / 100 + Number.EPSILON) * 100) / 100;
    const parsedFreight = Number(freightShipping || 0);
    const grandTotal = Math.round((subtotal + taxAmount + parsedFreight + Number.EPSILON) * 100) / 100;

    const invDate = invoiceDate ? new Date(invoiceDate) : new Date();
    const dDate = dueDate ? new Date(dueDate) : new Date(Date.now() + 15 * 86400000);

    const invoice = await prisma.invoice.create({
      data: {
        invoiceNumber,
        invoiceType: invoiceType as any,
        buyerId: resolvedBuyer?.id || null,
        partyName: finalPartyName,
        partyGst: partyGst || resolvedBuyer?.gstNumber || null,
        partyAddress:
          partyAddress ||
          (resolvedBuyer ? [resolvedBuyer.address, resolvedBuyer.area, resolvedBuyer.city].filter(Boolean).join(', ') : null),
        partyEmail: partyEmail || resolvedBuyer?.email || null,
        partyPhone: partyPhone || resolvedBuyer?.mobile || null,
        invoiceDate: invDate,
        dueDate: dDate,
        linkedPoNumber,
        baseSubtotal: resolvedBuyer ? baseSubtotal : null,
        safalMarkupRate,
        safalMarkupAmount,
        subtotal,
        taxRate: parsedTaxRate,
        taxAmount,
        freightShipping: parsedFreight,
        grandTotal,
        amountPaid: 0,
        balanceDue: grandTotal,
        status: 'PENDING',
        paymentTerms,
        billProofUrl,
        notes,
        createdById: req.user?.id || null,
        createdByName: req.user?.name || 'Admin',
        items: {
          create: parsedItems,
        },
      },
      include: {
        items: true,
        buyer: { select: { id: true, buyerCode: true, businessName: true, userId: true } },
      },
    });

    if (resolvedBuyer) {
      await prisma.notification.create({
        data: {
          userId: resolvedBuyer.userId,
          title: `New SAFAL Bill ${invoiceNumber}`,
          message: `Invoice ${invoiceNumber} for ₹${grandTotal.toLocaleString('en-IN')} has been issued to your account.`,
          type: 'INFO',
          linkUrl: '/buyer/bills',
        },
      });
      notifyLiveSync({ type: 'BUYER_UPDATED', entityId: resolvedBuyer.id });
      await syncSalesAttributionOnVerifiedTransaction({
        buyerId: resolvedBuyer.id,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        amount: grandTotal,
        actorName: req.user?.name,
      });
    }

    if (req.user) {
      await createAuditLog({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'INVOICE_CREATED',
        entityType: 'INVOICE',
        entityId: invoice.id,
        details: `Created invoice ${invoiceNumber} for ${finalPartyName} worth ₹${grandTotal.toLocaleString('en-IN')}`,
      });
    }

    res.status(201).json(invoice);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create invoice' });
  }
}

export async function recordInvoicePayment(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const { amountPaid, paymentMethod = 'BANK_TRANSFER', referenceNumber, paymentDate, notes } = req.body;
    const proofUrl = req.file ? `/api/uploads/${req.file.filename}` : null;

    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: { buyer: true },
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const currentPaid = Number(invoice.amountPaid || 0);
    const addition = Number(amountPaid || 0);
    if (addition <= 0) {
      return res.status(400).json({ error: 'Payment amount must be greater than zero' });
    }
    const newPaid = Math.round((currentPaid + addition + Number.EPSILON) * 100) / 100;
    const grandTotal = Number(invoice.grandTotal || 0);
    if (newPaid > grandTotal + 0.01) {
      return res.status(400).json({ error: `Payment exceeds balance due (₹${Math.max(0, grandTotal - currentPaid).toLocaleString('en-IN')})` });
    }
    const newBalance = Math.max(0, Math.round((grandTotal - newPaid + Number.EPSILON) * 100) / 100);

    let newStatus = invoice.status;
    if (newBalance <= 0.01) {
      newStatus = 'PAID';
    } else if (newPaid > 0) {
      newStatus = 'PARTIALLY_PAID';
    }

    const updated = await prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.update({
        where: { id },
        data: {
          amountPaid: newPaid,
          balanceDue: newBalance,
          status: newStatus,
          paymentMethod: String(paymentMethod || 'BANK_TRANSFER').toUpperCase(),
          notes: notes ? `${invoice.notes ? invoice.notes + ' | ' : ''}${notes}` : invoice.notes,
        },
        include: { items: true },
      });

      if (invoice.buyerId) {
        const paymentRef = await generateNextPaymentRef(tx);
        await tx.buyerPayment.create({
          data: {
            paymentRef,
            buyerId: invoice.buyerId,
            invoiceId: invoice.id,
            paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
            referenceNumber: referenceNumber?.trim() || null,
            amountPaid: addition,
            paymentMode: String(paymentMethod || 'BANK_TRANSFER').toUpperCase().replace(/\s+/g, '_'),
            proofUrl,
            recordedById: req.user?.id || null,
            recordedByName: req.user?.name || 'Admin',
            remarks: notes?.trim() || `Payment recorded against ${invoice.invoiceNumber}`,
          },
        });

        await tx.fieldSellerOrder.updateMany({
          where: { linkedInvoiceId: invoice.id },
          data: {
            paidAmount: newPaid,
            dueAmount: newBalance,
            paymentStatus: newBalance <= 0.01 ? 'PAID' : 'PARTIAL',
          },
        });

        if (invoice.buyer) {
          await tx.notification.create({
            data: {
              userId: invoice.buyer.userId,
              title: `Payment Credited (${paymentRef})`,
              message: `₹${addition.toLocaleString('en-IN')} credited to ${invoice.invoiceNumber}. Remaining balance: ₹${newBalance.toLocaleString('en-IN')}.`,
              type: 'SUCCESS',
              linkUrl: '/buyer/payments',
            },
          });
        }
      }

      return inv;
    });

    if (invoice.buyerId) {
      notifyLiveSync({ type: 'BUYER_UPDATED', entityId: invoice.buyerId });
      await syncSalesAttributionOnVerifiedTransaction({
        buyerId: invoice.buyerId,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        amount: addition,
        isPaymentOnly: true,
        actorName: req.user?.name,
      });
    }

    if (req.user) {
      await createAuditLog({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'INVOICE_PAYMENT_RECORDED',
        entityType: 'INVOICE',
        entityId: invoice.id,
        details: `Payment of ₹${addition.toLocaleString('en-IN')} recorded for invoice ${invoice.invoiceNumber}. Balance: ₹${newBalance.toLocaleString('en-IN')}`,
      });
    }

    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to record payment' });
  }
}

export async function deleteInvoice(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    if (invoice.status === 'PAID') {
      return res.status(400).json({ error: 'Cannot delete a settled and paid invoice' });
    }

    await prisma.invoice.delete({ where: { id } });

    if (req.user) {
      await createAuditLog({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'INVOICE_DELETED',
        entityType: 'INVOICE',
        entityId: invoice.id,
        details: `Deleted invoice ${invoice.invoiceNumber}`,
      });
    }

    res.json({ message: 'Invoice deleted successfully' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete invoice' });
  }
}
