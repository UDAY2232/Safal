import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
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
} from '../controllers/trackingController.js';

const router = Router();

// ==========================================
// PUBLIC DRIVER TOKEN ROUTES (NO LOGIN NEEDED)
// ==========================================
router.get('/driver/:token', driverGetTrip);
router.post('/driver/:token/consent', driverRecordConsent);
router.post('/driver/:token/action', driverPostAction);
router.post('/driver/:token/ping', driverPingGPS);
router.post('/driver/:token/delivery-proof', upload.any(), driverUploadDeliveryProof);

// ==========================================
// PROTECTED ERP ROUTES (ADMIN / VENDOR / STAFF)
// ==========================================
router.get('/active-trips', authenticateToken, getActiveTrips);
router.get('/trips/:id', authenticateToken, getTripById);
router.post('/trips', authenticateToken, createTruckTrip);
router.post('/trips/:id/revoke-token', authenticateToken, revokeDriverToken);
router.post('/trips/:id/regenerate-token', authenticateToken, regenerateDriverToken);
router.post('/trips/:id/verify-delivery', authenticateToken, verifyDeliveryProof);

// Mapbox utilities
router.get('/search-locations', authenticateToken, searchLocations);
router.post('/calculate-route', authenticateToken, calculateRoutePreview);

export default router;
