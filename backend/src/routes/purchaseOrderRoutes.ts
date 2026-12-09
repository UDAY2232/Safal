import { Router } from 'express';
import {
  getPurchaseOrders,
  getPurchaseOrderById,
  createPurchaseOrder,
  submitPurchaseOrder,
  approvePurchaseOrder,
  rejectPurchaseOrder,
  closePurchaseOrder,
  editClosedPurchaseOrder,
  verifyDuePaymentProof,
  updateFinancialRecords,
  downloadPurchaseOrderPDF,
  recordDuePayment,
  createDuePurchaseOrder,
  deletePurchaseOrder,
  updatePurchaseOrder,
  transferCDResponsibility,
  getCDTransferHistory,
  deletePurchaseOrderProof,
} from '../controllers/purchaseOrderController.js';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';

const router = Router();

router.use(authenticateToken);

router.get('/', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE', 'VENDOR'), getPurchaseOrders);
router.get('/cd-transfer-history', requireRole('ADMIN', 'ACCOUNTANT'), getCDTransferHistory);
router.post('/transfer-cd', requireRole('ADMIN'), transferCDResponsibility);
router.get('/:id/pdf', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE', 'VENDOR'), downloadPurchaseOrderPDF);
router.get('/:id(*)/pdf', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE', 'VENDOR'), downloadPurchaseOrderPDF);
router.get('/:id(*)', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE', 'VENDOR'), getPurchaseOrderById);
router.put('/:id/closed-edit', requireRole('ADMIN'), editClosedPurchaseOrder);
router.post('/:id/closed-edit', requireRole('ADMIN'), editClosedPurchaseOrder);
router.delete('/:id/proofs', requireRole('ADMIN'), deletePurchaseOrderProof);
router.put('/:id(*)', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), updatePurchaseOrder);
router.delete('/:id(*)', requireRole('ADMIN'), deletePurchaseOrder);

// Creating & submitting POs (supports paymentProof upload for upfront CD payments)
router.post('/', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'VENDOR'), upload.single('paymentProof'), createPurchaseOrder);
router.post('/due-orders', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), upload.single('paymentProof'), createDuePurchaseOrder);
router.post('/legacy-due', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), upload.single('paymentProof'), createDuePurchaseOrder);
router.post('/:id/submit', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), submitPurchaseOrder);

// Admin workflow
router.post('/:id/approve', requireRole('ADMIN'), approvePurchaseOrder);
router.post('/:id/reject', requireRole('ADMIN'), rejectPurchaseOrder);
router.post('/:id/close', requireRole('ADMIN'), closePurchaseOrder);
router.post('/:id/verify-proof', requireRole('ADMIN', 'ACCOUNTANT'), verifyDuePaymentProof);

// Due Settlement & Payment Recording (with optional payment proof upload)
router.post('/:id/payments', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'), upload.single('proof'), recordDuePayment);
router.post('/:id/due-payment', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'), upload.single('proof'), recordDuePayment);

// Financial Profit & Loss Tracking
router.post('/:id/financials', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), updateFinancialRecords);

export default router;

