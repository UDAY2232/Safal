import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';
import {
  getInventoryOverview,
  getWarehouses,
  createWarehouseAdmin,
  getInventoryReferences,
  getStockAvailability,
  submitStockInward,
  submitStockOutward,
  submitStockVerification,
  submitQualityControl,
  submitStockTransfer,
  confirmTransferDispatch,
  confirmTransferReceive,
  submitDamageReport,
  getMyStockHistory,
  getAdminInventoryTransactions,
  approveInventoryTransactionAdmin,
  rejectInventoryTransactionAdmin,
} from '../controllers/inventoryController.js';

const router = Router();

router.use(authenticateToken);
router.use(requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'SALES_EMPLOYEE'));

// Shared Employee + Admin Overview & Lookups
router.get('/overview', getInventoryOverview);
router.get('/warehouses', getWarehouses);
router.post('/warehouses', requireRole('ADMIN'), createWarehouseAdmin);
router.get('/references', getInventoryReferences);
router.get('/availability', getStockAvailability);
router.get('/my-history', getMyStockHistory);

// Admin-only Load / Stock Inward; Employees enter Sales / Outward, Verification, QC, Transfer & Damage
router.post('/inward', requireRole('ADMIN'), upload.any(), submitStockInward);
router.post('/outward', submitStockOutward);
router.post('/verification', upload.any(), submitStockVerification);
router.post('/qc', upload.any(), submitQualityControl);
router.post('/transfer', submitStockTransfer);
router.post('/transfer/:id/dispatch', confirmTransferDispatch);
router.post('/transfer/:id/receive', confirmTransferReceive);
router.post('/damage', upload.any(), submitDamageReport);

// Centralized Admin Supervision & Approvals
router.get('/admin/transactions', requireRole('ADMIN', 'ACCOUNTANT'), getAdminInventoryTransactions);
router.post('/admin/transactions/:id/approve', requireRole('ADMIN'), approveInventoryTransactionAdmin);
router.post('/admin/transactions/:id/reject', requireRole('ADMIN'), rejectInventoryTransactionAdmin);

export default router;
