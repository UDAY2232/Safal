import { Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import {
  geocodeLocation,
  getRoadRoute,
  calculateHaversineKm,
  calculateBearing,
} from '../services/mapboxService.js';

/**
 * Generates the next sequential Trip Number, e.g. TRIP-2026-001
 */
async function generateNextTripNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `TRIP-${year}-`;
  const lastTrip = await prisma.truckTrip.findFirst({
    where: { tripNumber: { startsWith: prefix } },
    orderBy: { createdAt: 'desc' },
  });

  if (!lastTrip || !lastTrip.tripNumber) {
    return `${prefix}001`;
  }

  const parts = lastTrip.tripNumber.split('-');
  const lastSeq = parseInt(parts[parts.length - 1], 10);
  const nextSeq = isNaN(lastSeq) ? 1 : lastSeq + 1;
  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

/**
 * Admin: Search places using Mapbox Geocoding API
 */
export async function searchLocations(req: Request, res: Response) {
  try {
    const q = String(req.query.q || '');
    const results = await geocodeLocation(q);
    return res.json(results);
  } catch (error: any) {
    console.error('searchLocations error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin: Calculate road route preview between coordinates
 */
export async function calculateRoutePreview(req: Request, res: Response) {
  try {
    const { originLat, originLng, destLat, destLng } = req.body;
    if (!originLat || !originLng || !destLat || !destLng) {
      return res.status(400).json({ error: 'Origin and destination coordinates are required' });
    }

    const route = await getRoadRoute(
      { lat: Number(originLat), lng: Number(originLng) },
      { lat: Number(destLat), lng: Number(destLng) }
    );

    return res.json(route);
  } catch (error: any) {
    console.error('calculateRoutePreview error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin / Authorized Staff: Create & Assign a New Truck Trip
 */
export async function createTruckTrip(req: AuthRequest, res: Response) {
  try {
    const {
      purchaseOrderId,
      vendorProfileId,
      vehicleNumber,
      driverName,
      driverPhone,
      originName,
      originAddress,
      originLat,
      originLng,
      destName,
      destAddress,
      destLat,
      destLng,
      cargoSummary,
      totalBoxes,
      targetMinTemp,
      targetMaxTemp,
    } = req.body;

    if (!vehicleNumber || !driverName || !driverPhone || !originName || !destName) {
      return res.status(400).json({
        error: 'Vehicle number, driver name, driver phone, origin, and destination are required',
      });
    }

    // Validate that origin and destination coordinates are explicitly provided and valid
    const oLat = Number(originLat);
    const oLng = Number(originLng);
    const dLat = Number(destLat);
    const dLng = Number(destLng);

    if (!originLat || !originLng || isNaN(oLat) || isNaN(oLng) || oLat < -90 || oLat > 90 || oLng < -180 || oLng > 180) {
      return res.status(400).json({ error: 'Valid origin coordinates (originLat, originLng) are required. Do not leave blank.' });
    }
    if (!destLat || !destLng || isNaN(dLat) || isNaN(dLng) || dLat < -90 || dLat > 90 || dLng < -180 || dLng > 180) {
      return res.status(400).json({ error: 'Valid destination coordinates (destLat, destLng) are required. Do not leave blank.' });
    }

    // Ensure origin and destination are meaningfully different (at least 100m apart)
    const separationKm = calculateHaversineKm(oLat, oLng, dLat, dLng);
    if (separationKm < 0.1) {
      return res.status(400).json({ error: 'Origin and destination are the same location. Please select different coordinates.' });
    }

    // Calculate actual highway road route via Mapbox Directions API
    const route = await getRoadRoute({ lat: oLat, lng: oLng }, { lat: dLat, lng: dLng });

    const tripNumber = await generateNextTripNumber();

    // Create the Trip
    const trip = await prisma.truckTrip.create({
      data: {
        tripNumber,
        purchaseOrderId: purchaseOrderId || null,
        vendorProfileId: vendorProfileId || null,
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        originName: originName.trim(),
        originAddress: originAddress || '',
        originLat: oLat,
        originLng: oLng,
        destName: destName.trim(),
        destAddress: destAddress || '',
        destLat: dLat,
        destLng: dLng,
        plannedDistanceKm: route.distanceKm,
        plannedDurationMin: route.durationMin,
        routeGeometry: JSON.stringify(route.geometry),
        // currentLat/currentLng intentionally NOT set here — no GPS until driver activates
        // The truck marker will only appear after driver sends first valid GPS ping
        currentBearing: 0,
        currentSpeed: 0,
        currentAccuracy: null,
        status: 'ASSIGNED',
        condition: 'NORMAL',
        cargoSummary: cargoSummary || 'Grade A Cold-Chain Fruits',
        totalBoxes: totalBoxes ? Number(totalBoxes) : null,
        createdById: req.user?.id || null,
      },
    });

    // Generate secure temporary driver token (7-day validity)
    const rawToken = crypto.randomBytes(20).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const trackingToken = await prisma.driverTrackingToken.create({
      data: {
        tripId: trip.id,
        token: rawToken,
        driverPhone: driverPhone.trim(),
        expiresAt,
      },
    });

    // Log initial milestone
    await prisma.tripMilestone.create({
      data: {
        tripId: trip.id,
        type: 'TRIP_ASSIGNED',
        title: 'Trip Assigned & Dispatched',
        description: `Trip ${tripNumber} assigned to vehicle ${trip.vehicleNumber} (${trip.driverName}).`,
        lat: oLat,
        lng: oLng,
      },
    });

    // If linked to a PO, update PO dispatch status and vehicle registration
    if (purchaseOrderId) {
      await prisma.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: {
          dispatchVehicleNumber: trip.vehicleNumber,
          driverPhone: trip.driverPhone,
          dispatchStatus: 'LOADED_AND_DISPATCHED',
          dispatchDate: new Date(),
        },
      });
    }

    notifyLiveSync({
      type: 'TRUCK_TRIP_CREATED',
      entityId: trip.id,
      metadata: { tripNumber: trip.tripNumber, vehicleNumber: trip.vehicleNumber },
    });

    return res.status(201).json({
      success: true,
      trip,
      trackingToken: rawToken,
      driverTrackingUrl: `/track/${rawToken}`,
    });
  } catch (error: any) {
    console.error('createTruckTrip error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin / Vendor: List Active Trips with GPS status and Role-based filtering
 */
export async function getActiveTrips(req: AuthRequest, res: Response) {
  try {
    const user = req.user;
    const whereClause: any = {};

    // Vendor can ONLY see trips associated with their vendor profile or their POs
    if (user?.role === 'VENDOR') {
      const vendorProfile = await prisma.vendorProfile.findUnique({
        where: { userId: user.id },
      });
      if (!vendorProfile) {
        return res.json([]);
      }
      whereClause.OR = [
        { vendorProfileId: vendorProfile.id },
        { purchaseOrder: { vendorProfileId: vendorProfile.id } },
      ];
    }

    const trips = await prisma.truckTrip.findMany({
      where: whereClause,
      include: {
        purchaseOrder: {
          select: {
            id: true,
            poNumber: true,
            grandTotal: true,
            supplier: { select: { name: true } },
            vendorProfile: { select: { businessName: true, vendorId: true } },
          },
        },
        trackingTokens: {
          where: { revoked: false },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        milestones: {
          orderBy: { recordedAt: 'desc' },
          take: 3,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Compute dynamic health status (DELAYED_GPS if ping is missing > 5 min during active transit)
    const now = Date.now();
    const enriched = trips.map((t) => {
      let liveCondition = t.condition;
      if (t.status === 'IN_TRANSIT') {
        if (!t.lastPingAt || now - new Date(t.lastPingAt).getTime() > 5 * 60 * 1000) {
          liveCondition = 'DELAYED_GPS';
        }
      }

      // Calculate remaining distance and ETA
      let remainingKm = t.plannedDistanceKm || 0;
      let remainingMin = t.plannedDurationMin || 0;
      if (t.currentLat && t.currentLng && t.destLat && t.destLng) {
        const straightLineKm = calculateHaversineKm(t.currentLat, t.currentLng, t.destLat, t.destLng);
        remainingKm = Math.round(straightLineKm * 1.25 * 10) / 10;
        const currentSpeed = t.currentSpeed && t.currentSpeed > 10 ? t.currentSpeed : 45;
        remainingMin = Math.round((remainingKm / currentSpeed) * 60);
      }

      return {
        ...t,
        condition: liveCondition,
        remainingKm,
        remainingMin,
        activeToken: t.trackingTokens[0]?.token || null,
        routeGeometry: t.routeGeometry ? JSON.parse(t.routeGeometry) : null,
      };
    });

    return res.json(enriched);
  } catch (error: any) {
    console.error('getActiveTrips error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Get Specific Trip Details with Full Route, GPS History & Milestones
 */
export async function getTripById(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const user = req.user;

    const trip = await prisma.truckTrip.findFirst({
      where: {
        OR: [{ id }, { tripNumber: id }],
      },
      include: {
        purchaseOrder: {
          select: {
            id: true,
            poNumber: true,
            poDate: true,
            grandTotal: true,
            orderPersonPlace: true,
            items: true,
            supplier: { select: { name: true, phone: true } },
            vendorProfile: { select: { businessName: true, vendorId: true, contactPerson: true, phone: true } },
          },
        },
        trackingTokens: {
          orderBy: { createdAt: 'desc' },
        },
        milestones: {
          orderBy: { recordedAt: 'asc' },
        },
        deliveryProofs: {
          orderBy: { createdAt: 'desc' },
        },
        gpsHistory: {
          orderBy: { recordedAt: 'asc' },
          take: 200,
        },
      },
    });

    if (!trip) {
      return res.status(404).json({ error: 'Trip not found' });
    }

    // Role check for vendor
    if (user?.role === 'VENDOR') {
      const vendorProfile = await prisma.vendorProfile.findUnique({
        where: { userId: user.id },
      });
      if (
        trip.vendorProfileId !== vendorProfile?.id &&
        trip.purchaseOrder?.vendorProfile?.vendorId !== vendorProfile?.vendorId
      ) {
        return res.status(403).json({ error: 'Access denied to this consignment trip' });
      }
    }

    return res.json({
      ...trip,
      routeGeometry: trip.routeGeometry ? JSON.parse(trip.routeGeometry) : null,
    });
  } catch (error: any) {
    console.error('getTripById error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin: Revoke temporary driver link
 */
export async function revokeDriverToken(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    await prisma.driverTrackingToken.updateMany({
      where: { tripId: id, revoked: false },
      data: { revoked: true, revokedAt: new Date() },
    });

    return res.json({ success: true, message: 'Driver tracking link revoked' });
  } catch (error: any) {
    console.error('revokeDriverToken error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin: Regenerate a new temporary driver link
 */
export async function regenerateDriverToken(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const trip = await prisma.truckTrip.findUnique({ where: { id } });
    if (!trip) return res.status(404).json({ error: 'Trip not found' });

    // Revoke previous tokens
    await prisma.driverTrackingToken.updateMany({
      where: { tripId: id, revoked: false },
      data: { revoked: true, revokedAt: new Date() },
    });

    // Create new token
    const rawToken = crypto.randomBytes(20).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await prisma.driverTrackingToken.create({
      data: {
        tripId: trip.id,
        token: rawToken,
        driverPhone: trip.driverPhone,
        expiresAt,
      },
    });

    return res.json({
      success: true,
      token: rawToken,
      driverTrackingUrl: `/track/${rawToken}`,
    });
  } catch (error: any) {
    console.error('regenerateDriverToken error:', error);
    return res.status(500).json({ error: error.message });
  }
}

// ==========================================
// DRIVER PUBLIC TOKEN-AUTHENTICATED ENDPOINTS
// ==========================================

/**
 * Driver: Load Trip Details from temporary token
 */
export async function driverGetTrip(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
      include: {
        trip: {
          include: {
            milestones: { orderBy: { recordedAt: 'asc' } },
            deliveryProofs: { orderBy: { createdAt: 'desc' } },
          },
        },
      },
    });

    if (!trackingToken) {
      return res.status(404).json({ error: 'Invalid or expired tracking link' });
    }

    if (trackingToken.revoked) {
      return res.status(403).json({ error: 'This tracking link has been revoked by SAFAL logistics' });
    }

    if (new Date() > new Date(trackingToken.expiresAt)) {
      return res.status(403).json({ error: 'This tracking link has expired' });
    }

    const trip = trackingToken.trip;

    return res.json({
      success: true,
      consentGiven: trackingToken.consentGiven,
      trip: {
        id: trip.id,
        tripNumber: trip.tripNumber,
        vehicleNumber: trip.vehicleNumber,
        driverName: trip.driverName,
        driverPhone: trip.driverPhone,
        originName: trip.originName,
        originAddress: trip.originAddress,
        originLat: trip.originLat,
        originLng: trip.originLng,
        destName: trip.destName,
        destAddress: trip.destAddress,
        destLat: trip.destLat,
        destLng: trip.destLng,
        plannedDistanceKm: trip.plannedDistanceKm,
        plannedDurationMin: trip.plannedDurationMin,
        status: trip.status,
        condition: trip.condition,
        temperature: trip.temperature,
        cargoSummary: trip.cargoSummary,
        totalBoxes: trip.totalBoxes,
        routeGeometry: trip.routeGeometry ? JSON.parse(trip.routeGeometry) : null,
        milestones: trip.milestones,
        deliveryProofs: trip.deliveryProofs,
      },
    });
  } catch (error: any) {
    console.error('driverGetTrip error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Driver: Record explicit browser GPS permission consent
 */
export async function driverRecordConsent(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
    });

    if (!trackingToken || trackingToken.revoked) {
      return res.status(404).json({ error: 'Invalid tracking token' });
    }

    await prisma.driverTrackingToken.update({
      where: { id: trackingToken.id },
      data: {
        consentGiven: true,
        consentGivenAt: new Date(),
      },
    });

    return res.json({ success: true, message: 'Driver GPS consent recorded' });
  } catch (error: any) {
    console.error('driverRecordConsent error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Driver: Perform Trip Action / Milestone
 */
export async function driverPostAction(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const { action, reason, notes, photoUrl, lat, lng } = req.body;

    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
      include: { trip: true },
    });

    if (!trackingToken || trackingToken.revoked) {
      return res.status(404).json({ error: 'Invalid tracking token' });
    }

    const trip = trackingToken.trip;
    let nextStatus = trip.status;
    let nextCondition = trip.condition;
    let milestoneTitle = '';
    let milestoneDesc = notes || '';

    switch (action) {
      case 'ACCEPT_TRIP':
        nextStatus = 'ACCEPTED';
        milestoneTitle = 'Trip Accepted by Driver';
        break;

      case 'CONFIRM_VEHICLE':
        nextStatus = 'VEHICLE_CONFIRMED';
        milestoneTitle = 'Vehicle & Number Plate Verified';
        break;

      case 'START_LOADING':
        nextStatus = 'LOADING';
        milestoneTitle = 'Loading Started at Farm/Warehouse';
        break;

      case 'START_TRIP':
        nextStatus = 'IN_TRANSIT';
        nextCondition = 'NORMAL';
        milestoneTitle = 'Highway Transit Started';
        milestoneDesc = `Vehicle departed origin for ${trip.destName}.`;
        break;

      case 'PAUSE_TRIP':
        nextCondition = 'PAUSED';
        milestoneTitle = 'Trip Paused (Rest / Toll Break)';
        milestoneDesc = reason || 'Driver took planned break';
        break;

      case 'RESUME_TRIP':
        nextCondition = 'NORMAL';
        milestoneTitle = 'Trip Resumed';
        milestoneDesc = 'Vehicle back in motion on transit route';
        break;

      case 'REPORT_DELAY':
        nextCondition = 'DELAYED_GPS';
        milestoneTitle = 'Transit Delay Reported';
        milestoneDesc = reason || 'Traffic or road delay encountered';
        break;

      case 'REPORT_BREAKDOWN':
        nextStatus = 'BREAKDOWN';
        milestoneTitle = 'Emergency Breakdown Reported';
        milestoneDesc = reason || notes || 'Vehicle mechanical issue reported';
        break;

      case 'ARRIVED':
        nextStatus = 'ARRIVED';
        milestoneTitle = 'Arrived at Destination Hub';
        milestoneDesc = `Vehicle arrived at ${trip.destName} receiving bay.`;
        break;

      case 'COMPLETE_TRIP':
        nextStatus = 'COMPLETED';
        nextCondition = 'COMPLETED';
        milestoneTitle = 'Consignment Trip Completed';
        break;

      default:
        return res.status(400).json({ error: `Unknown driver action: ${action}` });
    }

    const updatedTrip = await prisma.truckTrip.update({
      where: { id: trip.id },
      data: {
        status: nextStatus,
        condition: nextCondition,
        pauseReason: action === 'PAUSE_TRIP' ? reason : trip.pauseReason,
        delayReason: action === 'REPORT_DELAY' ? reason : trip.delayReason,
        breakdownNotes: action === 'REPORT_BREAKDOWN' ? notes || reason : trip.breakdownNotes,
        startedAt: action === 'START_TRIP' && !trip.startedAt ? new Date() : trip.startedAt,
        completedAt: action === 'COMPLETE_TRIP' ? new Date() : trip.completedAt,
      },
    });

    // Record milestone
    const milestone = await prisma.tripMilestone.create({
      data: {
        tripId: trip.id,
        type: action,
        title: milestoneTitle,
        description: milestoneDesc,
        lat: lat ? Number(lat) : trip.currentLat,
        lng: lng ? Number(lng) : trip.currentLng,
        photoUrl: photoUrl || null,
      },
    });

    // If trip completed and linked to PO, sync PO status
    if (action === 'ARRIVED' && trip.purchaseOrderId) {
      await prisma.purchaseOrder.update({
        where: { id: trip.purchaseOrderId },
        data: { dispatchStatus: 'DELIVERED_AT_HUB' },
      });
    }

    notifyLiveSync({
      type: 'TRUCK_STATUS_UPDATE',
      entityId: trip.id,
      metadata: { status: nextStatus, condition: nextCondition, milestone: milestone.title },
    });

    return res.json({ success: true, trip: updatedTrip, milestone });
  } catch (error: any) {
    console.error('driverPostAction error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Driver: Send GPS Ping (Lat, Lng, Accuracy, Speed, Bearing)
 */
export async function driverPingGPS(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const { lat, lng, accuracy, speed, bearing, batteryLevel, temperature } = req.body;

    const nLat = Number(lat);
    const nLng = Number(lng);

    // Coordinate integrity validation
    if (isNaN(nLat) || isNaN(nLng) || nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
      return res.status(400).json({ error: 'Invalid GPS coordinates' });
    }

    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
      include: { trip: true },
    });

    if (!trackingToken || trackingToken.revoked) {
      return res.status(403).json({ error: 'Tracking token invalid or revoked' });
    }

    const trip = trackingToken.trip;

    // Filter impossible GPS jumps (> 150 km distance in single 15-second ping)
    if (trip.currentLat && trip.currentLng) {
      const jumpKm = calculateHaversineKm(trip.currentLat, trip.currentLng, nLat, nLng);
      if (jumpKm > 150) {
        console.warn(`[GPS Filter] Rejected jump of ${jumpKm}km for trip ${trip.tripNumber}`);
        return res.status(400).json({ error: 'GPS reading rejected due to abnormal teleportation' });
      }
    }

    // Compute bearing if not supplied by device
    let calcBearing = Number(bearing);
    if ((isNaN(calcBearing) || calcBearing === 0) && trip.currentLat && trip.currentLng) {
      const distMoved = calculateHaversineKm(trip.currentLat, trip.currentLng, nLat, nLng);
      if (distMoved > 0.02) {
        // moved > 20 meters
        calcBearing = calculateBearing(trip.currentLat, trip.currentLng, nLat, nLng);
      } else {
        calcBearing = trip.currentBearing || 0;
      }
    }

    const nSpeed = Number(speed) >= 0 ? Math.round(Number(speed) * 3.6 * 10) / 10 : (trip.currentSpeed || 0); // Convert m/s to km/h if needed
    const nAccuracy = Number(accuracy) || 10;
    const nTemp = temperature !== undefined ? Number(temperature) : (trip.temperature || 4.0);

    // Save GPS record to history
    await prisma.tripGPSHistory.create({
      data: {
        tripId: trip.id,
        lat: nLat,
        lng: nLng,
        speed: nSpeed,
        bearing: calcBearing,
        accuracy: nAccuracy,
        batteryLevel: batteryLevel ? Number(batteryLevel) : null,
        isMoving: nSpeed > 3,
      },
    });

    // Update current location on Trip
    const updatedTrip = await prisma.truckTrip.update({
      where: { id: trip.id },
      data: {
        currentLat: nLat,
        currentLng: nLng,
        currentBearing: calcBearing,
        currentSpeed: nSpeed,
        currentAccuracy: nAccuracy,
        lastPingAt: new Date(),
        temperature: nTemp,
        condition: trip.condition === 'DELAYED_GPS' ? 'NORMAL' : trip.condition,
      },
    });

    // Real-time broadcast to Admin and Vendor map views
    notifyLiveSync({
      type: 'TRUCK_GPS_UPDATE',
      entityId: trip.id,
      metadata: {
        tripId: trip.id,
        tripNumber: trip.tripNumber,
        lat: nLat,
        lng: nLng,
        bearing: calcBearing,
        speed: nSpeed,
        accuracy: nAccuracy,
        temperature: nTemp,
        status: updatedTrip.status,
        condition: updatedTrip.condition,
        timestamp: Date.now(),
      },
    });

    return res.json({
      success: true,
      lastPingAt: updatedTrip.lastPingAt,
    });
  } catch (error: any) {
    console.error('driverPingGPS error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Driver: Upload Delivery Proof (photos, weighment slip, remarks)
 */
export async function driverUploadDeliveryProof(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const { receivedGrossKg, receivedTareKg, receivedNetKg, remarks } = req.body;

    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
      include: { trip: true },
    });

    if (!trackingToken || trackingToken.revoked) {
      return res.status(403).json({ error: 'Invalid tracking token' });
    }

    const trip = trackingToken.trip;
    const files = req.files as Express.Multer.File[];
    const photoUrls: string[] = [];
    let weighmentSlipUrl: string | undefined = undefined;

    if (files && Array.isArray(files)) {
      files.forEach((f) => {
        const fileUrl = `/uploads/${f.filename}`;
        if (f.fieldname === 'weighmentSlip') {
          weighmentSlipUrl = fileUrl;
        } else {
          photoUrls.push(fileUrl);
        }
      });
    }

    const deliveryProof = await prisma.tripDeliveryProof.create({
      data: {
        tripId: trip.id,
        photoUrls,
        weighmentSlipUrl: weighmentSlipUrl || null,
        receivedGrossKg: receivedGrossKg ? Number(receivedGrossKg) : null,
        receivedTareKg: receivedTareKg ? Number(receivedTareKg) : null,
        receivedNetKg: receivedNetKg ? Number(receivedNetKg) : null,
        remarks: remarks || '',
        verified: false,
      },
    });

    await prisma.tripMilestone.create({
      data: {
        tripId: trip.id,
        type: 'DELIVERY_PROOF_UPLOADED',
        title: 'Delivery Proof & Weighment Slip Uploaded',
        description: `Uploaded ${photoUrls.length} vehicle inspection photos ${
          weighmentSlipUrl ? 'and weighment slip' : ''
        }.`,
        lat: trip.currentLat,
        lng: trip.currentLng,
        photoUrl: photoUrls[0] || weighmentSlipUrl || null,
      },
    });

    notifyLiveSync({
      type: 'DELIVERY_PROOF_SUBMITTED',
      entityId: trip.id,
      metadata: { proofId: deliveryProof.id, tripNumber: trip.tripNumber },
    });

    return res.status(201).json({ success: true, deliveryProof });
  } catch (error: any) {
    console.error('driverUploadDeliveryProof error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin: Verify delivery proof and complete trip
 */
export async function verifyDeliveryProof(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const { proofId } = req.body;

    if (proofId) {
      await prisma.tripDeliveryProof.update({
        where: { id: proofId },
        data: {
          verified: true,
          verifiedAt: new Date(),
          verifiedById: req.user?.id || null,
        },
      });
    }

    const updatedTrip = await prisma.truckTrip.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        condition: 'COMPLETED',
        completedAt: new Date(),
      },
    });

    await prisma.tripMilestone.create({
      data: {
        tripId: id,
        type: 'COMPLETED',
        title: 'Delivery Proof Verified by SAFAL Admin',
        description: `Consignment officially marked complete. Verified by ${req.user?.name || 'Admin'}.`,
        lat: updatedTrip.destLat,
        lng: updatedTrip.destLng,
      },
    });

    notifyLiveSync({
      type: 'TRUCK_STATUS_UPDATE',
      entityId: id,
      metadata: { status: 'COMPLETED', condition: 'COMPLETED' },
    });

    return res.json({ success: true, trip: updatedTrip });
  } catch (error: any) {
    console.error('verifyDeliveryProof error:', error);
    return res.status(500).json({ error: error.message });
  }
}
