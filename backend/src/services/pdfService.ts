import PDFDocument from 'pdfkit';
import { Response } from 'express';

interface POItem {
  fruitName: string;
  category: string;
  varietyGrade: string;
  quantity: number | string;
  unit: string;
  ratePerUnit: number | string;
  discountPercent: number | string;
  taxPercent: number | string;
  lineTotal: number | string;
}

interface POPDFData {
  poNumber: string;
  poDate: string;
  expectedDeliveryDate?: string | null;
  supplierName: string;
  supplierAddress?: string | null;
  supplierContact?: string | null;
  createdByName: string;
  deliveryAddress?: string | null;
  paymentTerms?: string | null;
  advanceAmount?: number | string | null;
  pendingAmount?: number | string | null;
  notes?: string | null;
  subtotal: number | string;
  discountTotal: number | string;
  taxTotal: number | string;
  grandTotal: number | string;
  status: string;
  items: POItem[];
}

export function generatePurchaseOrderPDF(data: POPDFData, res: Response) {
  const isCD = String(data.poNumber || '').startsWith('CD/');
  const doc = new PDFDocument({ margin: 40, size: 'A4' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${isCD ? 'CustomerDue' : 'PurchaseOrder'}-${data.poNumber.replace(/\//g, '_')}.pdf"`
  );

  doc.pipe(res);

  // Header Banner
  doc.rect(40, 40, 515, 65).fill('#064D2B');
  doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold').text('SAFAL APP', 55, 52);
  doc.fontSize(11).font('Helvetica').text('SAFAL EXPORT AND IMPORT PVT LTD', 55, 76);
  doc.fontSize(9).text('Premium Fruits Import & Export Management', 55, 90);

  doc.fontSize(15).font('Helvetica-Bold').text(isCD ? 'CUSTOMER DUE (CD)' : 'PURCHASE ORDER', 340, 54, { align: 'right', width: 205 });
  doc.fontSize(10).font('Helvetica').text(`Status: ${data.status}`, 340, 78, { align: 'right', width: 205 });

  doc.fillColor('#1B2B21');

  // Metadata block
  const topY = 120;
  doc.fontSize(10).font('Helvetica-Bold').text(isCD ? 'Customer Due Details:' : 'PO Details:', 40, topY);
  doc.font('Helvetica').fontSize(9);
  doc.text(`${isCD ? 'CD Number' : 'PO Number'}: ${data.poNumber}`, 40, topY + 16, { width: 240 });
  doc.text(`${isCD ? 'Order Date' : 'PO Date'}: ${data.poDate}`, 40, topY + 30, { width: 240 });
  if (!isCD) {
    doc.text(`Expected Delivery: ${data.expectedDeliveryDate || 'N/A'}`, 40, topY + 44, { width: 240 });
    doc.text(`Created By: ${data.createdByName}`, 40, topY + 58, { width: 240 });
  } else {
    doc.text(`Created By: ${data.createdByName}`, 40, topY + 44, { width: 240 });
  }

  doc.font('Helvetica-Bold').fontSize(10).text(isCD ? 'Customer & Payment Details:' : 'Financial & Payment Details:', 300, topY);
  doc.font('Helvetica').fontSize(9);
  doc.text(`${isCD ? 'Customer / Shop' : 'Supplier'}: ${data.supplierName}`, 300, topY + 16, { width: 250 });
  doc.text(`${isCD ? 'Payed Amount' : 'Advance Paid'}: Rs. ${Number(data.advanceAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 300, topY + 30, { width: 250 });
  doc.text(`${isCD ? 'Pending CD Balance' : 'Pending Due'}: Rs. ${Number(data.pendingAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 300, topY + 44, { width: 250 });
  if (data.supplierContact) doc.text(`Contact: ${data.supplierContact}`, 300, topY + 58, { width: 250 });

  // Table header
  const tableY = 205;
  doc.rect(40, tableY, 515, 22).fill('#E7F5E9');
  doc.fillColor('#064D2B').font('Helvetica-Bold').fontSize(8);
  doc.text('Item / Fruit', 45, tableY + 6, { width: 120 });
  doc.text('Variety / Grade', 170, tableY + 6, { width: 95 });
  doc.text('Qty & Unit', 270, tableY + 6, { width: 65 });
  doc.text('Rate (Rs.)', 340, tableY + 6, { width: 60, align: 'right' });
  doc.text('Disc/Tax', 405, tableY + 6, { width: 60, align: 'center' });
  doc.text('Line Total (Rs.)', 470, tableY + 6, { width: 80, align: 'right' });

  // Items
  let currentY = tableY + 24;
  doc.font('Helvetica').fontSize(8).fillColor('#1B2B21');

  data.items.forEach((item, index) => {
    const isEven = index % 2 === 0;
    if (isEven) {
      doc.rect(40, currentY - 2, 515, 18).fill('#F9FCF9');
      doc.fillColor('#1B2B21');
    }

    doc.text(String(item.fruitName || ''), 45, currentY + 3, { width: 120, ellipsis: true });
    doc.text(`${item.varietyGrade || ''} (${item.category || ''})`, 170, currentY + 3, { width: 95, ellipsis: true });
    doc.text(`${item.quantity} ${item.unit}`, 270, currentY + 3, { width: 65, ellipsis: true });
    doc.text(`Rs. ${Number(item.ratePerUnit).toLocaleString('en-IN')}`, 340, currentY + 3, { width: 60, align: 'right' });
    doc.text(`-${item.discountPercent}% / +${item.taxPercent}%`, 405, currentY + 3, { width: 60, align: 'center' });
    doc.text(`Rs. ${Number(item.lineTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 470, currentY + 3, { width: 80, align: 'right' });

    currentY += 20;
  });

  // Totals Box
  currentY += 15;
  doc.rect(330, currentY, 225, 110).stroke('#CBD9CE');
  doc.font('Helvetica').fontSize(9);
  doc.text('Subtotal:', 340, currentY + 8, { width: 100 });
  doc.text(`Rs. ${Number(data.subtotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 8, { align: 'right', width: 105 });

  doc.text('Discount Total:', 340, currentY + 24, { width: 100 });
  doc.text(`- Rs. ${Number(data.discountTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 24, { align: 'right', width: 105 });

  doc.text('Tax Total:', 340, currentY + 40, { width: 100 });
  doc.text(`+ Rs. ${Number(data.taxTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 40, { align: 'right', width: 105 });

  doc.font('Helvetica-Bold').fontSize(10).fillColor('#064D2B');
  doc.text(isCD ? 'Total CD Value:' : 'Grand Total:', 340, currentY + 56, { width: 110 });
  doc.text(`Rs. ${Number(data.grandTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 56, { align: 'right', width: 105 });

  doc.font('Helvetica').fontSize(9).fillColor('#0369A1');
  doc.text(isCD ? 'Payed Amount:' : 'Advance Paid:', 340, currentY + 74, { width: 110 });
  doc.text(`Rs. ${Number(data.advanceAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 74, { align: 'right', width: 105 });

  doc.font('Helvetica-Bold').fontSize(9).fillColor('#B91C1C');
  doc.text(isCD ? 'Pending CD Balance:' : 'Pending Balance:', 340, currentY + 90, { width: 110 });
  doc.text(`Rs. ${Number(data.pendingAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 90, { align: 'right', width: 105 });

  // Notes & Address
  doc.fillColor('#1B2B21').font('Helvetica').fontSize(9);
  doc.text(isCD ? 'Shop Address:' : 'Delivery Address:', 40, currentY);
  doc.text(data.deliveryAddress || (isCD ? 'Shop address on record' : 'Standard Warehouse Receiving, SAFAL Cold Storage Facility'), 40, currentY + 14, { width: 270 });

  if (data.notes) {
    doc.text(`${isCD ? 'Customer Due Notes' : 'Notes'}: ${data.notes}`, 40, currentY + 44, { width: 270 });
  }

  // Footer
  const footerY = 720;
  doc.strokeColor('#CBD9CE').moveTo(40, footerY).lineTo(555, footerY).stroke();
  doc.fontSize(8).fillColor('#64746A');
  doc.text('Authorized Signatory - SAFAL EXPORT AND IMPORT PVT LTD', 40, footerY + 12);
  doc.text(`Generated via SAFAL APP Enterprise Management System (${isCD ? 'CD Dossier' : 'PO Dossier'})`, 260, footerY + 12, { align: 'right', width: 295 });

  doc.end();
}

export interface InvoicePDFData {
  invoiceNumber: string;
  invoiceType: string;
  invoiceDate: string;
  dueDate: string;
  partyName: string;
  partyGst?: string | null;
  partyAddress?: string | null;
  partyPhone?: string | null;
  partyEmail?: string | null;
  buyerCode?: string | null;
  linkedPoNumber?: string | null;
  paymentTerms?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
  subtotal: number | string;
  taxRate: number | string;
  taxAmount: number | string;
  freightShipping: number | string;
  grandTotal: number | string;
  amountPaid: number | string;
  balanceDue: number | string;
  status: string;
  items: Array<{
    description: string;
    fruitName?: string | null;
    variety?: string | null;
    hsnCode?: string | null;
    quantity: number | string;
    unit: string;
    weightKg?: number | string | null;
    rate: number | string;
    amount: number | string;
  }>;
}

export function generateInvoicePDF(data: InvoicePDFData, res: Response) {
  const doc = new PDFDocument({ margin: 40, size: 'A4' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="Invoice-${data.invoiceNumber.replace(/\//g, '_')}.pdf"`
  );

  doc.pipe(res);

  // Header Banner
  doc.rect(40, 40, 515, 65).fill('#064D2B');
  doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold').text('SAFAL EXPORT & IMPORT', 55, 52);
  doc.fontSize(10).font('Helvetica').text('SAFAL EXPORT AND IMPORT PVT LTD · Wholesale Fruit Supply', 55, 76);
  doc.fontSize(8.5).text('GSTIN: 27AABCS1429M1Z5 · Enterprise Billing Desk', 55, 90);

  doc.fontSize(15).font('Helvetica-Bold').text('TAX INVOICE', 350, 52, { align: 'right', width: 195 });
  doc.fontSize(9.5).font('Helvetica').text(`#${data.invoiceNumber}`, 350, 72, { align: 'right', width: 195 });
  doc.fontSize(9).text(`Status: ${data.status}`, 350, 86, { align: 'right', width: 195 });

  doc.fillColor('#1B2B21');

  // Bill To & Invoice Metadata
  const topY = 120;
  doc.fontSize(10).font('Helvetica-Bold').text('Bill To (Buyer):', 40, topY);
  doc.font('Helvetica').fontSize(9);
  doc.text(data.partyName || 'Valued Buyer', 40, topY + 15, { width: 250 });
  let leftY = topY + 29;
  if (data.buyerCode) {
    doc.text(`Buyer Code: ${data.buyerCode}`, 40, leftY, { width: 250 });
    leftY += 13;
  }
  if (data.partyGst) {
    doc.text(`GSTIN: ${data.partyGst}`, 40, leftY, { width: 250 });
    leftY += 13;
  }
  if (data.partyPhone) {
    doc.text(`Phone: ${data.partyPhone}`, 40, leftY, { width: 250 });
    leftY += 13;
  }
  if (data.partyAddress) {
    doc.text(`Address: ${data.partyAddress}`, 40, leftY, { width: 250 });
    leftY += 24;
  }

  doc.font('Helvetica-Bold').fontSize(10).text('Invoice Summary:', 310, topY);
  doc.font('Helvetica').fontSize(9);
  doc.text(`Invoice Number: ${data.invoiceNumber}`, 310, topY + 15, { width: 245 });
  doc.text(`Invoice Date: ${data.invoiceDate}`, 310, topY + 29, { width: 245 });
  doc.text(`Due Date: ${data.dueDate}`, 310, topY + 43, { width: 245 });
  doc.text(`Terms: ${data.paymentTerms || 'Net 15 Days'}`, 310, topY + 57, { width: 245 });
  if (data.linkedPoNumber) {
    doc.text(`Reference: ${data.linkedPoNumber}`, 310, topY + 71, { width: 245 });
  }

  // Table Header
  const tableY = Math.max(212, leftY + 10);
  doc.rect(40, tableY, 515, 22).fill('#E7F5E9');
  doc.fillColor('#064D2B').font('Helvetica-Bold').fontSize(8);
  doc.text('#', 45, tableY + 6, { width: 20 });
  doc.text('Fruit / Description', 68, tableY + 6, { width: 175 });
  doc.text('HSN', 248, tableY + 6, { width: 52 });
  doc.text('Qty & Unit', 305, tableY + 6, { width: 70, align: 'right' });
  doc.text('Rate (Rs.)', 382, tableY + 6, { width: 75, align: 'right' });
  doc.text('Amount (Rs.)', 462, tableY + 6, { width: 88, align: 'right' });

  let currentY = tableY + 26;
  doc.font('Helvetica').fontSize(8.5).fillColor('#1B2B21');

  data.items.forEach((item, index) => {
    if (currentY > 650) {
      doc.addPage();
      currentY = 50;
    }
    if (index % 2 === 0) {
      doc.rect(40, currentY - 3, 515, 20).fill('#F9FCF9');
      doc.fillColor('#1B2B21');
    }
    const label = item.fruitName
      ? `${item.fruitName}${item.variety ? ` (${item.variety})` : ''}`
      : item.description;
    const qtyLabel = `${Number(item.quantity)} ${item.unit}${item.weightKg ? ` (${Number(item.weightKg)} kg)` : ''}`;

    doc.text(String(index + 1), 45, currentY + 2, { width: 20 });
    doc.text(String(label || item.description || ''), 68, currentY + 2, { width: 175, ellipsis: true });
    doc.text(String(item.hsnCode || '08081000'), 248, currentY + 2, { width: 52 });
    doc.text(qtyLabel, 305, currentY + 2, { width: 70, align: 'right' });
    doc.text(`Rs. ${Number(item.rate || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 382, currentY + 2, { width: 75, align: 'right' });
    doc.text(`Rs. ${Number(item.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 462, currentY + 2, { width: 88, align: 'right' });
    currentY += 22;
  });

  currentY += 14;
  if (currentY > 610) {
    doc.addPage();
    currentY = 50;
  }

  // Totals Box
  doc.rect(325, currentY, 230, 122).stroke('#CBD9CE');
  doc.font('Helvetica').fontSize(9).fillColor('#1B2B21');
  doc.text('Subtotal:', 335, currentY + 10, { width: 105 });
  doc.text(`Rs. ${Number(data.subtotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 10, { align: 'right', width: 105 });

  doc.text(`GST (${Number(data.taxRate || 0)}%):`, 335, currentY + 26, { width: 105 });
  doc.text(`Rs. ${Number(data.taxAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 26, { align: 'right', width: 105 });

  doc.text('Freight / Handling:', 335, currentY + 42, { width: 105 });
  doc.text(`Rs. ${Number(data.freightShipping || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 42, { align: 'right', width: 105 });

  doc.font('Helvetica-Bold').fontSize(10).fillColor('#064D2B');
  doc.text('Grand Total:', 335, currentY + 62, { width: 105 });
  doc.text(`Rs. ${Number(data.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 62, { align: 'right', width: 105 });

  doc.font('Helvetica').fontSize(9).fillColor('#047857');
  doc.text('Amount Paid:', 335, currentY + 82, { width: 105 });
  doc.text(`Rs. ${Number(data.amountPaid || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 82, { align: 'right', width: 105 });

  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(Number(data.balanceDue || 0) > 0 ? '#B91C1C' : '#047857');
  doc.text('Balance Due:', 335, currentY + 100, { width: 105 });
  doc.text(`Rs. ${Number(data.balanceDue || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 440, currentY + 100, { align: 'right', width: 105 });

  // Bank & Notes
  doc.fillColor('#1B2B21').font('Helvetica-Bold').fontSize(9).text('Bank Remittance Details:', 40, currentY + 6);
  doc.font('Helvetica').fontSize(8.5);
  doc.text('Bank: HDFC Bank Ltd (Corporate Branch)', 40, currentY + 22, { width: 265 });
  doc.text('A/C: 50200088991234 · IFSC: HDFC0001234', 40, currentY + 35, { width: 265 });
  doc.text('Beneficiary: SAFAL EXPORT AND IMPORT PVT LTD', 40, currentY + 48, { width: 265 });
  if (data.notes) {
    doc.text(`Notes: ${data.notes}`, 40, currentY + 68, { width: 265 });
  }

  // Footer
  const footerY = 740;
  doc.strokeColor('#CBD9CE').moveTo(40, footerY).lineTo(555, footerY).stroke();
  doc.fontSize(8).fillColor('#64746A');
  doc.text('Authorized Signatory - SAFAL EXPORT AND IMPORT PVT LTD', 40, footerY + 10);
  doc.text('System Generated Tax Invoice · Buyer Portal Copy', 310, footerY + 10, { align: 'right', width: 245 });

  doc.end();
}
