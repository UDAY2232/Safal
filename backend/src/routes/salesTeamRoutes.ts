import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import {
  getSalesEmployeeDashboard,
  getMySalesBuyersAndLeads,
  registerSalesLead,
  updateMySalesLeadStatus,
  getAssignedBuyerDetailForEmployee,
  getMySalesFollowUps,
  createMySalesFollowUp,
  updateMySalesFollowUp,
  getMyOrderRequests,
  createMyOrderRequest,
  getMySalesPerformance,
  getMySalesNotifications,
  markMySalesNotificationsRead,
  getAdminSalesOverviewAndAnalytics,
  createSalesEmployeeAdmin,
  updateSalesEmployeePermissionsAdmin,
  getBuyerAssignmentsAdmin,
  assignBuyerToEmployeeAdmin,
  transferCustomersAdmin,
  getCustomerTransferHistoryAdmin,
  previewExistingCustomerMappingAdmin,
  confirmExistingCustomerMappingAdmin,
  convertLeadToBuyerAdmin,
  reviewSalesOrderRequestAdmin,
  updateSalesScoringConfigAdmin,
  adjustSalesPerformancePointsAdmin,
  approvePerformanceIncentiveAdmin,
} from '../controllers/salesTeamController.js';

const router = Router();

router.use(authenticateToken);

// ======================================================
// SALES EMPLOYEE PORTAL (Strict employee isolation; Admin can pass ?employeeId=...)
// ======================================================
router.use('/me', requireRole('SALES_EMPLOYEE', 'EMPLOYEE', 'ADMIN', 'ACCOUNTANT'));
router.get('/me/dashboard', getSalesEmployeeDashboard);
router.get('/me/buyers', getMySalesBuyersAndLeads);
router.post('/me/leads', registerSalesLead);
router.patch('/me/leads/:id/status', updateMySalesLeadStatus);
router.get('/me/buyers/:id', getAssignedBuyerDetailForEmployee);
router.get('/me/followups', getMySalesFollowUps);
router.post('/me/followups', createMySalesFollowUp);
router.put('/me/followups/:id', updateMySalesFollowUp);
router.get('/me/order-requests', getMyOrderRequests);
router.post('/me/order-requests', createMyOrderRequest);
router.get('/me/performance', getMySalesPerformance);
router.get('/me/notifications', getMySalesNotifications);
router.patch('/me/notifications/read', markMySalesNotificationsRead);

// ======================================================
// ADMIN SALES TEAM MANAGEMENT (Admin & Accountant view; Admin writes)
// ======================================================
router.use('/admin', requireRole('ADMIN', 'ACCOUNTANT'));
router.get('/admin/overview', getAdminSalesOverviewAndAnalytics);
router.post('/admin/employees', requireRole('ADMIN'), createSalesEmployeeAdmin);
router.patch('/admin/employees/:id/permissions', requireRole('ADMIN'), updateSalesEmployeePermissionsAdmin);
router.get('/admin/assignments', getBuyerAssignmentsAdmin);
router.post('/admin/assignments', requireRole('ADMIN'), assignBuyerToEmployeeAdmin);
router.post('/admin/transfers', requireRole('ADMIN'), transferCustomersAdmin);
router.get('/admin/transfers/history', getCustomerTransferHistoryAdmin);
router.get('/admin/map-existing/preview', previewExistingCustomerMappingAdmin);
router.post('/admin/map-existing/preview', previewExistingCustomerMappingAdmin);
router.post('/admin/map-existing/confirm', requireRole('ADMIN'), confirmExistingCustomerMappingAdmin);
router.post('/admin/leads/:id/convert-to-buyer', requireRole('ADMIN', 'ACCOUNTANT'), convertLeadToBuyerAdmin);
router.post('/admin/order-requests/:id/review', requireRole('ADMIN'), reviewSalesOrderRequestAdmin);
router.put('/admin/scoring-config', requireRole('ADMIN'), updateSalesScoringConfigAdmin);
router.post('/admin/performance/adjust', requireRole('ADMIN'), adjustSalesPerformancePointsAdmin);
router.post('/admin/performance/:id/approve-incentive', requireRole('ADMIN'), approvePerformanceIncentiveAdmin);

export default router;
