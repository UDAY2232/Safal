import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';
import {
  // Buyer self-service read-only routes
  getMyBuyerProfile,
  getMyBuyerDashboard,
  getMyBuyerPurchases,
  getMyBuyerPurchaseDetail,
  getMyBuyerFruitBreakdown,
  getMyBuyerBills,
  getMyBuyerBillById,
  downloadMyBuyerBillPDF,
  getMyBuyerPayments,
  getMyBuyerDues,
  // Admin / Staff management routes
  getBuyersDirectory,
  getAllBuyersAdmin,
  getBuyerDetailAdmin,
  createBuyerAdmin,
  updateBuyerAdmin,
  toggleBuyerStatusAdmin,
  resetBuyerPasswordAdmin,
  recordBuyerSaleAdmin,
  recordBuyerPaymentAdmin,
  getAllBuyerTransactionsAdmin,
  getAllBuyerBillsAdmin,
  downloadBuyerBillAdminPDF,
  getAllBuyerPaymentsAdmin,
  getAllOutstandingDuesAdmin,
  getBuyerAnalyticsAdmin,
  deleteBuyerOrderAdmin,
} from '../controllers/buyerController.js';

const router = Router();

router.use(authenticateToken);

// ==========================================
// BUYER SELF PORTAL (STRICT BUYER READ-ONLY)
// ==========================================
router.get('/me/profile', requireRole('BUYER'), getMyBuyerProfile);
router.get('/me/dashboard', requireRole('BUYER'), getMyBuyerDashboard);
router.get('/me/purchases', requireRole('BUYER'), getMyBuyerPurchases);
router.get('/me/purchases/:id', requireRole('BUYER'), getMyBuyerPurchaseDetail);
router.get('/me/fruit-breakdown', requireRole('BUYER'), getMyBuyerFruitBreakdown);
router.get('/me/bills', requireRole('BUYER'), getMyBuyerBills);
router.get('/me/bills/:id', requireRole('BUYER'), getMyBuyerBillById);
router.get('/me/bills/:id/pdf', requireRole('BUYER'), downloadMyBuyerBillPDF);
router.get('/me/payments', requireRole('BUYER'), getMyBuyerPayments);
router.get('/me/dues', requireRole('BUYER'), getMyBuyerDues);

// ==========================================
// ADMIN / STAFF BUYER MANAGEMENT ROUTES
// ==========================================
router.get('/admin/directory', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), getBuyersDirectory);
router.post(
  '/admin/sales',
  requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'),
  upload.fields([
    { name: 'billProof', maxCount: 1 },
    { name: 'paymentProof', maxCount: 1 },
  ]),
  recordBuyerSaleAdmin
);
router.post('/admin/payments', requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), upload.single('proof'), recordBuyerPaymentAdmin);

const buyerKycUpload = upload.fields([
  { name: 'aadharDoc', maxCount: 1 },
  { name: 'panDoc', maxCount: 1 },
  { name: 'marketCertDoc', maxCount: 1 },
]);

router.get('/admin/buyers', requireRole('ADMIN', 'ACCOUNTANT'), getAllBuyersAdmin);
router.get('/admin/buyers/:id', requireRole('ADMIN', 'ACCOUNTANT'), getBuyerDetailAdmin);
router.post('/admin/buyers', requireRole('ADMIN', 'ACCOUNTANT'), buyerKycUpload, createBuyerAdmin);
router.put('/admin/buyers/:id', requireRole('ADMIN'), buyerKycUpload, updateBuyerAdmin);
router.patch('/admin/buyers/:id/status', requireRole('ADMIN'), toggleBuyerStatusAdmin);
router.post('/admin/buyers/:id/reset-password', requireRole('ADMIN'), resetBuyerPasswordAdmin);

router.get('/admin/transactions', requireRole('ADMIN', 'ACCOUNTANT'), getAllBuyerTransactionsAdmin);
router.get('/admin/bills', requireRole('ADMIN', 'ACCOUNTANT'), getAllBuyerBillsAdmin);
router.get('/admin/bills/:id/pdf', requireRole('ADMIN', 'ACCOUNTANT'), downloadBuyerBillAdminPDF);
router.get('/admin/payments', requireRole('ADMIN', 'ACCOUNTANT'), getAllBuyerPaymentsAdmin);
router.get('/admin/dues', requireRole('ADMIN', 'ACCOUNTANT'), getAllOutstandingDuesAdmin);
router.get('/admin/analytics', requireRole('ADMIN', 'ACCOUNTANT'), getBuyerAnalyticsAdmin);
router.delete('/admin/orders/:id', requireRole('ADMIN'), deleteBuyerOrderAdmin);

export default router;
