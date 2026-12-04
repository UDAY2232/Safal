import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';
import {
  searchLocations,
  calculateRoutePreview,
  createTruckTrip,
  getActiveTrips,
  getTripById,
  revokeDriverToken,
  regenerateDriverToken,
  driverGetTrip,
  driverRecordConsent,
  driverPostAction,
  driverPingGPS,
  driverUploadDeliveryProof,
  verifyDeliveryProof,
  removeTripFromMap,
  driverDownloadApk,
  driverPostApkStatus,
  driverLookupTrip,
  shiftTripToPO,
} from '../controllers/trackingController.js';

const router = Router();

// ==========================================
// PUBLIC DRIVER TOKEN ROUTES (NO LOGIN NEEDED)
// ==========================================
router.get('/driver-lookup', driverLookupTrip);
router.get('/driver/:token', driverGetTrip);
router.get('/driver/:token/download-apk', driverDownloadApk);
router.post('/driver/:token/apk-status', driverPostApkStatus);
router.post('/driver/:token/consent', driverRecordConsent);
router.post('/driver/:token/action', driverPostAction);
router.post('/driver/:token/ping', driverPingGPS);
router.post('/driver/:token/delivery-proof', upload.any(), driverUploadDeliveryProof);

// ==========================================
// PROTECTED ERP ROUTES (ADMIN / VENDOR / STAFF)
// ==========================================
router.get('/active-trips', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'VENDOR'), getActiveTrips);
router.get('/trips/:id', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'VENDOR'), getTripById);
router.post('/trips', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), createTruckTrip);
router.post('/trips/:id/revoke-token', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), revokeDriverToken);
router.post('/trips/:id/regenerate-token', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), regenerateDriverToken);
router.post('/trips/:id/verify-delivery', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), verifyDeliveryProof);
router.post('/trips/:id/shift-po', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE'), shiftTripToPO);
router.delete('/trips/:id', authenticateToken, requireRole('ADMIN'), removeTripFromMap);

// Mapbox utilities
router.get('/search-locations', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'VENDOR'), searchLocations);
router.post('/calculate-route', authenticateToken, requireRole('ADMIN', 'ACCOUNTANT', 'EMPLOYEE', 'VENDOR'), calculateRoutePreview);

export default router;
