import { Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from '../config/db.js';
import { AuthRequest } from '../middleware/auth.js';
import { notifyLiveSync } from '../services/liveSyncService.js';
import { createAuditLog } from '../services/auditService.js';
import { executeShiftVehicleToPO } from './vendorController.js';
import {
  geocodeLocation,
  getRoadRoute,
  calculateHaversineKm,
  calculateBearing,
  computeMinDistanceToRouteKm,
  computeRouteRemainingKm,
  computeLiveSpeedKmH,
  computeDynamicEtaMinutes,
} from '../services/mapboxService.js';

const lastRerouteAtMap = new Map<string, number>();
import {
  SAFAL_HUB_COORDINATES,
  resolveSafalHubCoordinates,
} from '../constants/vendorConstants.js';

/**
 * Generates the next sequential Trip Number, e.g. TRIP-2026-001
 */
export async function generateNextTripNumber(): Promise<string> {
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

interface TripLoadItem {
  fruitName: string;
  varietyGrade: string;
  quantity: number;
  unit: string;
}

function buildTripLoadDetails(trip: any): {
  loadItems: TripLoadItem[];
  totalBoxes: number | null;
  cargoSummary: string;
} {
  const rawItems: any[] = Array.isArray(trip?.purchaseOrder?.items) ? trip.purchaseOrder.items : [];
  const loadItems: TripLoadItem[] = rawItems.map((it: any) => ({
    fruitName: String(it.fruitName || 'Fresh Produce'),
    varietyGrade: String(it.varietyGrade || ''),
    quantity: Number(it.quantity || 0),
    unit: String(it.unit || 'BOX'),
  }));

  const sumQty = loadItems.reduce((sum, item) => sum + (Number.isFinite(item.quantity) ? item.quantity : 0), 0);
  const totalBoxes = trip?.totalBoxes ? Number(trip.totalBoxes) : sumQty > 0 ? Math.round(sumQty) : null;

  const derivedSummary = loadItems
    .map((item) => (item.varietyGrade ? `${item.fruitName} (${item.varietyGrade})` : item.fruitName))
    .filter(Boolean)
    .join(', ');

  return {
    loadItems,
    totalBoxes,
    cargoSummary: trip?.cargoSummary || derivedSummary || 'Fresh Wholesale Fruits',
  };
}

function sanitizeMilestonesForEmployee(milestones: any[] = []) {
  return milestones.map((m: any) => ({
    ...m,
    description: m?.description
      ? String(m.description).replace(/\ballotted to PO\s+[A-Z0-9\/-]+/gi, 'allotted for consignment delivery')
      : m?.description,
  }));
}

/**
 * Admin: Search places using Mapbox Geocoding API
 */
export async function searchLocations(req: Request, res: Response) {
  try {
    const q = String(req.query.q || '').trim();
    const lowerQ = q.toLowerCase();

    // Prioritize official SAFAL Hubs with exact market coordinates when query matches
    const hubMatches = Object.values(SAFAL_HUB_COORDINATES)
      .filter(
        (h) =>
          !lowerQ ||
          h.key.toLowerCase().includes(lowerQ) ||
          h.label.toLowerCase().includes(lowerQ) ||
          h.marketName.toLowerCase().includes(lowerQ) ||
          h.address.toLowerCase().includes(lowerQ)
      )
      .map((h) => ({
        id: `safal-hub-${h.key.toLowerCase()}`,
        name: h.label,
        placeName: `${h.marketName} • ${h.address}`,
        lat: h.lat,
        lng: h.lng,
        context: 'Official SAFAL Hub',
      }));

    const mapboxResults = q.length >= 2 ? await geocodeLocation(q) : [];
    return res.json([...hubMatches, ...mapboxResults]);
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

    if (!vehicleNumber || !driverName || !driverPhone || !destName) {
      return res.status(400).json({
        error: 'Vehicle number, driver name, driver phone, and destination are required',
      });
    }

    // Destination coordinates are required; origin coordinates are optional until driver starts trip
    const hasValidOrigin =
      originLat !== undefined &&
      originLat !== null &&
      originLat !== '' &&
      originLng !== undefined &&
      originLng !== null &&
      originLng !== '' &&
      !isNaN(Number(originLat)) &&
      !isNaN(Number(originLng)) &&
      !(Number(originLat) === 0 && Number(originLng) === 0);

    const exactHub = resolveSafalHubCoordinates(destName);
    const oLat = hasValidOrigin ? Number(originLat) : 0;
    const oLng = hasValidOrigin ? Number(originLng) : 0;
    const dLat = destLat !== undefined && destLat !== null && destLat !== '' && !isNaN(Number(destLat)) && Number(destLat) !== 0
      ? Number(destLat)
      : exactHub
      ? exactHub.lat
      : NaN;
    const dLng = destLng !== undefined && destLng !== null && destLng !== '' && !isNaN(Number(destLng)) && Number(destLng) !== 0
      ? Number(destLng)
      : exactHub
      ? exactHub.lng
      : NaN;

    if (hasValidOrigin && (oLat < -90 || oLat > 90 || oLng < -180 || oLng > 180)) {
      return res.status(400).json({ error: 'Valid origin coordinates (originLat, originLng) are required.' });
    }
    if (isNaN(dLat) || isNaN(dLng) || dLat < -90 || dLat > 90 || dLng < -180 || dLng > 180 || (dLat === 0 && dLng === 0)) {
      return res.status(400).json({ error: 'Valid destination coordinates (destLat, destLng) are required. Select a SAFAL Hub or search destination.' });
    }

    // Ensure origin and destination are meaningfully different when origin is specified
    if (hasValidOrigin) {
      const separationKm = calculateHaversineKm(oLat, oLng, dLat, dLng);
      if (separationKm < 0.1) {
        return res.status(400).json({ error: 'Origin and destination are the same location. Please select different coordinates.' });
      }
    }

    // Do NOT fabricate route geometry when waiting for driver start GPS
    const route = hasValidOrigin
      ? await getRoadRoute({ lat: oLat, lng: oLng }, { lat: dLat, lng: dLng })
      : null;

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
        originName: originName ? originName.trim() : 'Driver Start Point',
        originAddress: originAddress || '',
        originLat: oLat,
        originLng: oLng,
        destName: destName.trim(),
        destAddress: destAddress || '',
        destLat: dLat,
        destLng: dLng,
        plannedDistanceKm: route ? route.distanceKm : null,
        plannedDurationMin: route ? route.durationMin : null,
        routeGeometry: route ? JSON.stringify(route.geometry) : null,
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

    // Generate secure temporary driver token (30-day validity for long-haul consignments)
    const rawToken = crypto.randomBytes(20).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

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

    const publicBaseUrl = (process.env.PUBLIC_APP_URL || 'https://safalexports.com').replace(/\/+$/, '');
    return res.status(201).json({
      success: true,
      trip,
      trackingToken: rawToken,
      driverTrackingUrl: `${publicBaseUrl}/track/${rawToken}`,
    });
  } catch (error: any) {
    console.error('createTruckTrip error:', error);
    return res.status(500).json({ error: error.message });
  }
}

function cleanGPSBreadcrumbs(
  points: Array<{ lat: number; lng: number; speed?: number | null; bearing?: number | null; accuracy?: number | null; recordedAt?: any }>
) {
  if (!Array.isArray(points) || points.length <= 2) return points || [];
  const highAcc = points.filter((p) => p.accuracy == null || Number(p.accuracy) <= 80);
  let filtered = highAcc.length >= 2 ? [...highAcc] : [...points];

  // Iteratively remove bounce/ping-pong GPS spikes (A -> B -> C where C snaps back near A)
  for (let pass = 0; pass < 3; pass++) {
    if (filtered.length < 3) break;
    const nextList = [filtered[0]];
    let removedAny = false;
    for (let i = 1; i < filtered.length - 1; i++) {
      const a = nextList[nextList.length - 1];
      const b = filtered[i];
      const c = filtered[i + 1];
      const ab = calculateHaversineKm(a.lat, a.lng, b.lat, b.lng);
      const ac = calculateHaversineKm(a.lat, a.lng, c.lat, c.lng);
      const bc = calculateHaversineKm(b.lat, b.lng, c.lat, c.lng);
      if (ab > 0.08 && bc > 0.08 && ac < ab * 0.65) {
        removedAny = true;
        continue;
      }
      nextList.push(b);
    }
    nextList.push(filtered[filtered.length - 1]);
    filtered = nextList;
    if (!removedAny) break;
  }
  return filtered;
}

/**
 * Admin / Vendor: List Active Trips with GPS status and Role-based filtering
 */
export async function getActiveTrips(req: AuthRequest, res: Response) {
  try {
    const user = req.user;
    const isEmployee = user?.role === 'EMPLOYEE';
    const isVendor = user?.role === 'VENDOR';
    const whereClause: any = {
      hiddenFromMap: false,
    };

    // Vendor can ONLY see trips associated with their vendor profile or their POs
    if (isVendor) {
      const vendorProfile = await prisma.vendorProfile.findUnique({
        where: { userId: user.id },
      });
      if (!vendorProfile) {
        return res.json([]);
      }
      whereClause.AND = [
        { purchaseOrderId: { not: null } },
        {
          OR: [
            { vendorProfileId: vendorProfile.id },
            { purchaseOrder: { vendorProfileId: vendorProfile.id } },
            { purchaseOrder: { createdById: user.id } },
          ],
        },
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
            items: {
              select: {
                fruitName: true,
                varietyGrade: true,
                quantity: true,
                unit: true,
              },
            },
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
        gpsHistory: {
          orderBy: { recordedAt: 'desc' },
          take: 350,
          select: { lat: true, lng: true, speed: true, bearing: true, accuracy: true, recordedAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Compute dynamic health status & backfill road route for any trip with live driver GPS (e.g. ACCEPTED)
    const now = Date.now();
    const enriched = await Promise.all(
      trips.map(async (t) => {
        let routeGeomStr = t.routeGeometry;
        let plannedKm = t.plannedDistanceKm ?? null;
        let plannedMin = t.plannedDurationMin ?? null;
        let originLat = t.originLat;
        let originLng = t.originLng;
        let originName = t.originName;

        const hasLivePos =
          t.currentLat !== null &&
          t.currentLat !== undefined &&
          t.currentLng !== null &&
          t.currentLng !== undefined &&
          !(t.currentLat === 0 && t.currentLng === 0);
        const hasDest = t.destLat && t.destLng && !(t.destLat === 0 && t.destLng === 0);

        if (hasLivePos && hasDest && (!routeGeomStr || (originLat === 0 && originLng === 0))) {
          try {
            const startLat = originLat !== 0 || originLng !== 0 ? originLat : t.currentLat!;
            const startLng = originLat !== 0 || originLng !== 0 ? originLng : t.currentLng!;
            const liveRoute = await getRoadRoute(
              { lat: startLat, lng: startLng },
              { lat: t.destLat, lng: t.destLng }
            );
            originLat = startLat;
            originLng = startLng;
            if (!originName || originName === 'Driver Start Point') {
              originName = 'Driver GPS Location';
            }
            routeGeomStr = JSON.stringify(liveRoute.geometry);
            plannedKm = liveRoute.distanceKm;
            plannedMin = liveRoute.durationMin;
            await prisma.truckTrip.update({
              where: { id: t.id },
              data: {
                originLat,
                originLng,
                originName,
                plannedDistanceKm: plannedKm,
                plannedDurationMin: plannedMin,
                routeGeometry: routeGeomStr,
              },
            });
          } catch {}
        }

        let liveCondition = t.condition;
        if (t.status === 'IN_TRANSIT') {
          if (!t.lastPingAt || now - new Date(t.lastPingAt).getTime() > 5 * 60 * 1000) {
            liveCondition = 'DELAYED_GPS';
          }
        }

        // Compute live remaining road distance & speed-based ETA
        const parsedGeom = routeGeomStr ? JSON.parse(routeGeomStr) : null;
        let remainingKm: number | null = plannedKm;
        let remainingMin: number | null = plannedMin;
        if (t.status === 'ARRIVED' || t.status === 'COMPLETED') {
          remainingKm = 0;
          remainingMin = 0;
        } else if (t.currentLat && t.currentLng && t.lastPingAt && t.destLat && t.destLng) {
          remainingKm = computeRouteRemainingKm(
            parsedGeom?.coordinates,
            t.currentLat,
            t.currentLng,
            t.destLat,
            t.destLng,
            plannedKm
          );
          remainingMin = computeDynamicEtaMinutes(remainingKm, t.currentSpeed, plannedKm, plannedMin);
        }

        const loadDetails = buildTripLoadDetails(t);
        const sanitizedMilestones = isEmployee
          ? sanitizeMilestonesForEmployee(t.milestones)
          : t.milestones;

        return {
          ...t,
          gpsHistory: cleanGPSBreadcrumbs([...(t.gpsHistory || [])].reverse()),
          originLat,
          originLng,
          originName,
          plannedDistanceKm: plannedKm,
          plannedDurationMin: plannedMin,
          cargoSummary: loadDetails.cargoSummary,
          totalBoxes: loadDetails.totalBoxes,
          loadItems: loadDetails.loadItems,
          milestones: sanitizedMilestones,
          purchaseOrderId: isEmployee ? null : t.purchaseOrderId,
          vendorProfileId: isEmployee ? null : t.vendorProfileId,
          purchaseOrder: isEmployee ? null : t.purchaseOrder,
          trackingTokens: isVendor || isEmployee ? [] : t.trackingTokens,
          condition: liveCondition,
          remainingKm,
          remainingMin,
          activeToken: isVendor || isEmployee ? null : (t.trackingTokens[0]?.token || null),
          routeGeometry: parsedGeom,
        };
      })
    );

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

    const isEmployee = user?.role === 'EMPLOYEE';
    const isVendor = user?.role === 'VENDOR';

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
            items: {
              select: {
                id: true,
                fruitName: true,
                category: true,
                varietyGrade: true,
                quantity: true,
                unit: true,
              },
            },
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
          orderBy: { recordedAt: 'desc' },
          take: 350,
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

    const parsedRoute = trip.routeGeometry ? JSON.parse(trip.routeGeometry) : null;
    const remainingKm =
      trip.status === 'ARRIVED' || trip.status === 'COMPLETED'
        ? 0
        : computeRouteRemainingKm(
            parsedRoute?.coordinates,
            trip.currentLat,
            trip.currentLng,
            trip.destLat,
            trip.destLng,
            trip.plannedDistanceKm
          );
    const remainingMin =
      trip.status === 'ARRIVED' || trip.status === 'COMPLETED'
        ? 0
        : computeDynamicEtaMinutes(
            remainingKm,
            trip.currentSpeed,
            trip.plannedDistanceKm,
            trip.plannedDurationMin
          );

    const loadDetails = buildTripLoadDetails(trip);
    return res.json({
      ...trip,
      gpsHistory: cleanGPSBreadcrumbs([...(trip.gpsHistory || [])].reverse()),
      cargoSummary: loadDetails.cargoSummary,
      totalBoxes: loadDetails.totalBoxes,
      loadItems: loadDetails.loadItems,
      milestones: isEmployee ? sanitizeMilestonesForEmployee(trip.milestones) : trip.milestones,
      purchaseOrderId: isEmployee ? null : trip.purchaseOrderId,
      vendorProfileId: isEmployee ? null : trip.vendorProfileId,
      purchaseOrder: isEmployee ? null : trip.purchaseOrder,
      remainingKm,
      remainingMin,
      trackingTokens: isVendor || isEmployee ? [] : trip.trackingTokens,
      routeGeometry: parsedRoute,
    });
  } catch (error: any) {
    console.error('getTripById error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin: Remove a trip from Live Maps without deleting underlying PO/Vendor/Financial records.
 */
export async function removeTripFromMap(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;
    const trip = await prisma.truckTrip.findUnique({ where: { id } });
    if (!trip) {
      return res.status(404).json({ error: 'Truck trip not found' });
    }

    await prisma.truckTrip.update({
      where: { id },
      data: { hiddenFromMap: true },
    });

    await prisma.driverTrackingToken.updateMany({
      where: { tripId: id, revoked: false },
      data: { revoked: true, revokedAt: new Date() },
    });

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'Admin',
      userRole: req.user?.role || 'ADMIN',
      action: 'TRIP_REMOVED_FROM_MAP',
      entityType: 'TRUCK_TRIP',
      entityId: id,
      details: `Removed trip ${trip.tripNumber} (${trip.vehicleNumber}) from Live Maps; ERP records preserved.`,
      ipAddress: req.ip,
    });

    notifyLiveSync({
      type: 'TRUCK_TRIP_REMOVED',
      entityId: id,
      metadata: { tripNumber: trip.tripNumber, vehicleNumber: trip.vehicleNumber },
    });

    return res.json({
      success: true,
      message: `${trip.vehicleNumber} (${trip.tripNumber}) removed from Live Maps. ERP records remain preserved.`,
    });
  } catch (error: any) {
    console.error('removeTripFromMap error:', error);
    return res.status(500).json({ error: error.message || 'Failed to remove trip from Live Maps' });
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

    // Create new token (30-day validity)
    const rawToken = crypto.randomBytes(20).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await prisma.driverTrackingToken.create({
      data: {
        tripId: trip.id,
        token: rawToken,
        driverPhone: trip.driverPhone,
        expiresAt,
      },
    });

    const publicBaseUrl = (process.env.PUBLIC_APP_URL || 'https://safalexports.com').replace(/\/+$/, '');
    return res.json({
      success: true,
      token: rawToken,
      driverTrackingUrl: `${publicBaseUrl}/track/${rawToken}`,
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
            gpsHistory: {
              orderBy: { recordedAt: 'desc' },
              take: 350,
              select: { lat: true, lng: true, speed: true, bearing: true, recordedAt: true },
            },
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
      if (['COMPLETED', 'CANCELLED'].includes(trackingToken.trip.status)) {
        return res.status(403).json({ error: 'This tracking link has expired' });
      }
      // Auto-extend active transit tokens so long-haul highway trips never drop mid-transit
      await prisma.driverTrackingToken.update({
        where: { id: trackingToken.id },
        data: { expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) },
      }).catch(() => {});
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
        currentLat: trip.currentLat,
        currentLng: trip.currentLng,
        currentBearing: trip.currentBearing,
        currentSpeed: trip.currentSpeed,
        currentAccuracy: trip.currentAccuracy,
        lastPingAt: trip.lastPingAt,
        plannedDistanceKm: trip.plannedDistanceKm,
        plannedDurationMin: trip.plannedDurationMin,
        status: trip.status,
        condition: trip.condition,
        temperature: trip.temperature,
        cargoSummary: trip.cargoSummary,
        totalBoxes: trip.totalBoxes,
        apkDownloadedAt: trip.apkDownloadedAt,
        apkActiveAt: trip.apkActiveAt,
        gpsSource: trip.gpsSource,
        routeGeometry: trip.routeGeometry ? JSON.parse(trip.routeGeometry) : null,
        milestones: trip.milestones,
        deliveryProofs: trip.deliveryProofs,
        gpsHistory: [...(trip.gpsHistory || [])].reverse(),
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

      case 'START_TRIP': {
        const startLat = lat !== undefined && lat !== null && !isNaN(Number(lat)) ? Number(lat) : trip.currentLat;
        const startLng = lng !== undefined && lng !== null && !isNaN(Number(lng)) ? Number(lng) : trip.currentLng;
        if (
          startLat === null ||
          startLat === undefined ||
          startLng === null ||
          startLng === undefined ||
          isNaN(startLat) ||
          isNaN(startLng) ||
          (startLat === 0 && startLng === 0)
        ) {
          return res.status(400).json({
            error: 'Live GPS coordinates are required to start the trip. Please allow device location access first.',
          });
        }
        nextStatus = 'IN_TRANSIT';
        nextCondition = 'NORMAL';
        milestoneTitle = 'Highway Transit Started';
        milestoneDesc = `Vehicle departed from driver GPS (${startLat.toFixed(4)}, ${startLng.toFixed(4)}) towards ${trip.destName}.`;
        if (!trackingToken.consentGiven) {
          await prisma.driverTrackingToken.update({
            where: { id: trackingToken.id },
            data: { consentGiven: true, consentGivenAt: new Date() },
          });
        }
        break;
      }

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

    let startRouteUpdates: any = {};
    const actionLatNum = lat !== undefined && lat !== null && !isNaN(Number(lat)) ? Number(lat) : trip.currentLat;
    const actionLngNum = lng !== undefined && lng !== null && !isNaN(Number(lng)) ? Number(lng) : trip.currentLng;
    const hasActionCoords =
      actionLatNum !== null &&
      actionLatNum !== undefined &&
      actionLngNum !== null &&
      actionLngNum !== undefined &&
      !isNaN(actionLatNum) &&
      !isNaN(actionLngNum) &&
      !(actionLatNum === 0 && actionLngNum === 0);

    const shouldInitRoute =
      hasActionCoords &&
      (action === 'START_TRIP' ||
        action === 'ACCEPT_TRIP' ||
        !trip.routeGeometry ||
        (trip.originLat === 0 && trip.originLng === 0));

    if (shouldInitRoute && actionLatNum !== null && actionLngNum !== null) {
      // Compute exact road route FROM driver's GPS location TO destination right on Accept / Start
      const liveRoute = await getRoadRoute(
        { lat: actionLatNum, lng: actionLngNum },
        { lat: trip.destLat, lng: trip.destLng }
      );

      startRouteUpdates = {
        originLat: action === 'START_TRIP' || (trip.originLat === 0 && trip.originLng === 0) ? actionLatNum : trip.originLat,
        originLng: action === 'START_TRIP' || (trip.originLat === 0 && trip.originLng === 0) ? actionLngNum : trip.originLng,
        originName: trip.originName && trip.originName !== 'Driver Start Point' ? trip.originName : 'Driver GPS Location',
        currentLat: actionLatNum,
        currentLng: actionLngNum,
        lastPingAt: new Date(),
        plannedDistanceKm: liveRoute.distanceKm,
        plannedDurationMin: liveRoute.durationMin,
        routeGeometry: JSON.stringify(liveRoute.geometry),
      };

      await prisma.tripGPSHistory.create({
        data: {
          tripId: trip.id,
          lat: actionLatNum,
          lng: actionLngNum,
          speed: 0,
          bearing: 0,
          accuracy: trip.currentAccuracy || 15,
          isMoving: false,
        },
      });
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
        ...startRouteUpdates,
      },
      include: {
        milestones: { orderBy: { recordedAt: 'asc' } },
        deliveryProofs: { orderBy: { createdAt: 'desc' } },
        gpsHistory: {
          orderBy: { recordedAt: 'desc' },
          take: 350,
          select: { lat: true, lng: true, speed: true, bearing: true, accuracy: true, recordedAt: true },
        },
      },
    });

    // Record milestone
    const milestone = await prisma.tripMilestone.create({
      data: {
        tripId: trip.id,
        type: action,
        title: milestoneTitle,
        description: milestoneDesc,
        lat: lat ? Number(lat) : updatedTrip.currentLat,
        lng: lng ? Number(lng) : updatedTrip.currentLng,
        photoUrl: photoUrl || null,
      },
    });

    // Sync linked PO status cleanly on START_TRIP or ARRIVED
    if (action === 'START_TRIP' && trip.purchaseOrderId) {
      await prisma.purchaseOrder.update({
        where: { id: trip.purchaseOrderId },
        data: { dispatchStatus: 'IN_TRANSIT', dispatchDate: new Date() },
      });
    } else if (action === 'ARRIVED' && trip.purchaseOrderId) {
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

    return res.json({
      success: true,
      trip: {
        ...updatedTrip,
        gpsHistory: [...(updatedTrip.gpsHistory || [])].reverse(),
        routeGeometry: updatedTrip.routeGeometry ? JSON.parse(updatedTrip.routeGeometry) : null,
      },
      milestone,
    });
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
    const { lat, lng, accuracy, speed, bearing, batteryLevel, temperature, source } = req.body;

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

    const nAccuracy = Number(accuracy) || 10;
    const nowTime = new Date();
    const lastPingAgeMs = trip.lastPingAt ? Math.max(1000, nowTime.getTime() - new Date(trip.lastPingAt).getTime()) : Infinity;
    const elapsedHours = lastPingAgeMs === Infinity ? Infinity : lastPingAgeMs / 3600000;

    // Only reject impossible instantaneous teleportation (>150km inside 30 min OR extreme coarse jump >150km).
    // Real overnight/offline resume gaps (hours elapsed) MUST be accepted so the truck never stays permanently frozen.
    let wasLongOfflineJump = false;
    if (trip.currentLat && trip.currentLng) {
      const jumpKm = calculateHaversineKm(trip.currentLat, trip.currentLng, nLat, nLng);
      const impliedJumpKmH = elapsedHours === Infinity ? 0 : jumpKm / elapsedHours;
      const isImpossibleInstantJump =
        jumpKm > 150 &&
        ((elapsedHours < 0.5 && impliedJumpKmH > 220) || (nAccuracy > 800 && impliedJumpKmH > 180 && elapsedHours < 2));
      if (isImpossibleInstantJump) {
        console.warn(`[GPS Filter] Rejected teleport jump of ${jumpKm.toFixed(1)}km in ${Math.round(lastPingAgeMs / 1000)}s (acc=${nAccuracy}m) for trip ${trip.tripNumber}`);
        return res.status(400).json({ error: 'GPS reading rejected due to abnormal teleportation' });
      }
      if (jumpKm > 15 && elapsedHours >= 0.25) {
        wasLongOfflineJump = true;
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

    const nSpeed = computeLiveSpeedKmH({
      deviceSpeedMs: speed,
      prevLat: trip.currentLat,
      prevLng: trip.currentLng,
      prevTime: trip.lastPingAt,
      nextLat: nLat,
      nextLng: nLng,
      nowTime,
      prevSpeedKmH: trip.currentSpeed,
    });
    const nTemp = temperature !== undefined ? Number(temperature) : (trip.temperature || 4.0);
    const distFromPrevKm =
      trip.currentLat && trip.currentLng
        ? calculateHaversineKm(trip.currentLat, trip.currentLng, nLat, nLng)
        : 1;

    // Guard only brief coarse-tower bounce (>180m acc within 90s while previous fix was <=50m GPS),
    // but still keep lastPingAt alive so the truck never falsely turns stale/DELAYED_GPS.
    const prevAcc = Number(trip.currentAccuracy || 20);
    if (
      trip.currentLat &&
      trip.currentLng &&
      nAccuracy > 180 &&
      distFromPrevKm < 0.25 &&
      prevAcc <= 50 &&
      lastPingAgeMs < 90 * 1000
    ) {
      await prisma.truckTrip.update({
        where: { id: trip.id },
        data: {
          lastPingAt: nowTime,
          condition: trip.condition === 'DELAYED_GPS' ? 'NORMAL' : trip.condition,
        },
      });
      return res.json({
        success: true,
        ignoredCoarseJump: true,
        currentLat: trip.currentLat,
        currentLng: trip.currentLng,
        currentSpeed: trip.currentSpeed || 0,
        status: trip.status,
      });
    }

    // Save high-accuracy, real movement points to trail history (skip noisy indoor/network zig-zags)
    const dtSeconds = trip.lastPingAt ? Math.max(1, (nowTime.getTime() - new Date(trip.lastPingAt).getTime()) / 1000) : 60;
    const impliedKmH = (distFromPrevKm / dtSeconds) * 3600;
    if (nAccuracy <= 100 && distFromPrevKm >= 0.03 && !(dtSeconds < 120 && impliedKmH > 160)) {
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
    }

    // Dynamic road route initialization & automatic off-route re-routing to Final Destination
    let dynamicRouteData: any = {};
    let parsedCurrentRoute: any = null;
    try {
      parsedCurrentRoute = trip.routeGeometry ? JSON.parse(trip.routeGeometry) : null;
    } catch {}

    const existingCoords: Array<[number, number]> = parsedCurrentRoute?.coordinates || [];
    const needsInitialRoute =
      !trip.routeGeometry || existingCoords.length < 2 || (trip.originLat === 0 && trip.originLng === 0);
    const offRouteKm =
      existingCoords.length >= 2 ? computeMinDistanceToRouteKm(existingCoords, nLat, nLng) : 0;
    const isOffRoute = offRouteKm > 0.6;
    const lastRerouteTs = lastRerouteAtMap.get(trip.id) || 0;
    const canRerouteNow = wasLongOfflineJump || Date.now() - lastRerouteTs >= 25000;

    let rerouted = false;
    if ((needsInitialRoute || (isOffRoute && canRerouteNow)) && trip.destLat && trip.destLng) {
      try {
        lastRerouteAtMap.set(trip.id, Date.now());
        const liveRoute = await getRoadRoute(
          { lat: nLat, lng: nLng },
          { lat: trip.destLat, lng: trip.destLng }
        );
        parsedCurrentRoute = liveRoute.geometry;
        rerouted = isOffRoute;
        dynamicRouteData = {
          originLat: trip.originLat === 0 && trip.originLng === 0 ? nLat : trip.originLat,
          originLng: trip.originLat === 0 && trip.originLng === 0 ? nLng : trip.originLng,
          originName:
            trip.originName && trip.originName !== 'Driver Start Point'
              ? trip.originName
              : 'Driver GPS Location',
          plannedDistanceKm: liveRoute.distanceKm,
          plannedDurationMin: liveRoute.durationMin,
          routeGeometry: JSON.stringify(liveRoute.geometry),
          ...(isOffRoute ? { routeDeviationAlert: true } : {}),
        };
      } catch {}
    }

    const isAndroidApk = source === 'ANDROID_APK';
    const apkUpdateFields: Record<string, any> = isAndroidApk
      ? {
          apkDownloadedAt: trip.apkDownloadedAt ?? nowTime,
          apkActiveAt: trip.apkActiveAt ?? nowTime,
          gpsSource: 'ANDROID_APK',
        }
      : {};

    const promoteTransitFields: Record<string, any> =
      trip.status === 'ASSIGNED' && isAndroidApk && (nSpeed >= 8 || distFromPrevKm >= 0.3)
        ? {
            status: 'IN_TRANSIT',
            startedAt: trip.startedAt ?? nowTime,
          }
        : {};

    // Extend active token expiry automatically while the truck is actively pinging
    if (trackingToken.expiresAt && new Date(trackingToken.expiresAt).getTime() < nowTime.getTime() + 48 * 60 * 60 * 1000) {
      prisma.driverTrackingToken
        .update({
          where: { id: trackingToken.id },
          data: { expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) },
        })
        .catch(() => {});
    }

    // Update current location on Trip
    const updatedTrip = await prisma.truckTrip.update({
      where: { id: trip.id },
      data: {
        currentLat: nLat,
        currentLng: nLng,
        currentBearing: calcBearing,
        currentSpeed: nSpeed,
        currentAccuracy: nAccuracy,
        lastPingAt: nowTime,
        temperature: nTemp,
        condition: trip.condition === 'DELAYED_GPS' ? 'NORMAL' : trip.condition,
        ...promoteTransitFields,
        ...apkUpdateFields,
        ...dynamicRouteData,
      },
    });

    if (isAndroidApk && !trip.apkActiveAt) {
      await ensureApkMilestone(
        trip.id,
        'APK_INSTALLED',
        'SAFAL Driver App Active',
        'Driver opened SAFAL Driver Android APK with background GPS enabled.'
      );
    }

    const activeRouteCoords: Array<[number, number]> | null = parsedCurrentRoute?.coordinates || null;
    const remainingKm = computeRouteRemainingKm(
      activeRouteCoords,
      nLat,
      nLng,
      updatedTrip.destLat,
      updatedTrip.destLng,
      updatedTrip.plannedDistanceKm
    );
    const remainingMin = computeDynamicEtaMinutes(
      remainingKm,
      nSpeed,
      updatedTrip.plannedDistanceKm,
      updatedTrip.plannedDurationMin
    );

    // Real-time broadcast to Admin and Vendor map views
    notifyLiveSync({
      type: rerouted ? 'TRUCK_STATUS_UPDATE' : 'TRUCK_GPS_UPDATE',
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
        remainingKm,
        remainingMin,
        rerouted,
        routeGeometry: rerouted ? parsedCurrentRoute : undefined,
        status: updatedTrip.status,
        condition: updatedTrip.condition,
        apkDownloadedAt: updatedTrip.apkDownloadedAt,
        apkActiveAt: updatedTrip.apkActiveAt,
        gpsSource: updatedTrip.gpsSource,
        timestamp: Date.now(),
      },
    });

    return res.json({
      success: true,
      speed: nSpeed,
      remainingKm,
      remainingMin,
      rerouted,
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

async function ensureApkMilestone(tripId: string, type: string, title: string, description: string) {
  const existing = await prisma.tripMilestone.findFirst({
    where: { tripId, type },
    select: { id: true },
  });
  if (!existing) {
    await prisma.tripMilestone.create({
      data: { tripId, type, title, description },
    });
  }
}

async function recordTripApkEvent(trip: any, event: 'DOWNLOAD_CLICKED' | 'APK_ACTIVE') {
  const now = new Date();
  const isActive = event === 'APK_ACTIVE';
  const updated = await prisma.truckTrip.update({
    where: { id: trip.id },
    data: isActive
      ? {
          apkDownloadedAt: trip.apkDownloadedAt ?? now,
          apkActiveAt: trip.apkActiveAt ?? now,
          gpsSource: 'ANDROID_APK',
        }
      : {
          apkDownloadedAt: trip.apkDownloadedAt ?? now,
        },
  });

  if (isActive && !trip.apkActiveAt) {
    await ensureApkMilestone(
      trip.id,
      'APK_INSTALLED',
      'SAFAL Driver App Active',
      'Driver opened SAFAL Driver Android APK with background GPS enabled.'
    );
  } else if (!isActive && !trip.apkDownloadedAt) {
    await ensureApkMilestone(
      trip.id,
      'APK_DOWNLOADED',
      'Driver APK Downloaded',
      'Driver clicked the SAFAL Driver Android APK download link.'
    );
  }

  notifyLiveSync({
    type: 'TRUCK_STATUS_UPDATE',
    entityId: trip.id,
    metadata: {
      tripId: trip.id,
      apkDownloadedAt: updated.apkDownloadedAt,
      apkActiveAt: updated.apkActiveAt,
      gpsSource: updated.gpsSource,
    },
  });

  return updated;
}

function resolveApkFilePath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '../frontend/public/downloads/safal-driver.apk'),
    path.resolve(process.cwd(), '../frontend/dist/downloads/safal-driver.apk'),
    '/var/www/safal/downloads/safal-driver.apk',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

/**
 * Public: Token-tracked SAFAL Driver APK download (logs download on trip, then serves/redirects APK)
 */
export async function driverDownloadApk(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
      include: { trip: true },
    });

    if (trackingToken && !trackingToken.revoked) {
      await recordTripApkEvent(trackingToken.trip, 'DOWNLOAD_CLICKED');
    }
  } catch (error) {
    console.warn('driverDownloadApk tracking log warning:', error);
  }

  const apkPath = resolveApkFilePath();
  if (apkPath) {
    return res.download(apkPath, 'safal-driver.apk');
  }
  return res.redirect('/downloads/safal-driver.apk');
}

/**
 * Public: Record driver APK download click or native APK active status
 */
export async function driverPostApkStatus(req: Request, res: Response) {
  try {
    const { token } = req.params;
    const event = req.body?.event === 'APK_ACTIVE' ? 'APK_ACTIVE' : 'DOWNLOAD_CLICKED';

    const trackingToken = await prisma.driverTrackingToken.findUnique({
      where: { token },
      include: { trip: true },
    });

    if (!trackingToken || trackingToken.revoked) {
      return res.status(404).json({ error: 'Invalid or revoked tracking token' });
    }

    const updated = await recordTripApkEvent(trackingToken.trip, event);
    return res.json({
      success: true,
      apkDownloadedAt: updated.apkDownloadedAt,
      apkActiveAt: updated.apkActiveAt,
      gpsSource: updated.gpsSource,
    });
  } catch (error: any) {
    console.error('driverPostApkStatus error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Public: Lookup active trip token by Driver Mobile Number, Vehicle Number, Trip Number, or Token
 */
export async function driverLookupTrip(req: Request, res: Response) {
  try {
    const rawQuery = String(req.query.q || '').trim();
    if (!rawQuery || rawQuery.length < 4) {
      return res.status(400).json({ error: 'Enter your 10-digit Mobile Number or Truck Number' });
    }

    // 1. Check if direct tracking URL or token was supplied
    const extractedToken = rawQuery.includes('/track/')
      ? rawQuery.split('/track/')[1]?.split(/[?#]/)[0]?.replace(/\/+$/, '') || ''
      : rawQuery;

    const now = new Date();
    const directTokenMatch = await prisma.driverTrackingToken.findFirst({
      where: {
        token: extractedToken,
        revoked: false,
      },
      include: { trip: true },
    });

    if (directTokenMatch?.trip) {
      const tripDone = ['COMPLETED', 'CANCELLED'].includes(directTokenMatch.trip.status);
      if (!tripDone || new Date(directTokenMatch.expiresAt) > now) {
        if (!tripDone && new Date(directTokenMatch.expiresAt) <= now) {
          await prisma.driverTrackingToken.update({
            where: { id: directTokenMatch.id },
            data: { expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) },
          }).catch(() => {});
        }
        return res.json({
          success: true,
          token: directTokenMatch.token,
          tripNumber: directTokenMatch.trip.tripNumber,
          vehicleNumber: directTokenMatch.trip.vehicleNumber,
          destName: directTokenMatch.trip.destName,
        });
      }
    }

    // 2. Normalize digits (phone) & alphanumeric (vehicle/trip)
    const digitsOnly = rawQuery.replace(/\D/g, '');
    const phoneLast10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : digitsOnly;
    const compactAlpha = rawQuery.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

    const activeTrips = await prisma.truckTrip.findMany({
      where: {
        hiddenFromMap: false,
        status: { notIn: ['COMPLETED', 'CANCELLED'] },
      },
      include: {
        trackingTokens: {
          where: {
            revoked: false,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const matchedTrip = activeTrips.find((t) => {
      if (!t.trackingTokens || t.trackingTokens.length === 0) return false;
      const tripPhoneDigits = String(t.driverPhone || '').replace(/\D/g, '');
      const tripPhoneLast10 = tripPhoneDigits.length >= 10 ? tripPhoneDigits.slice(-10) : tripPhoneDigits;
      if (phoneLast10.length >= 8 && tripPhoneLast10 === phoneLast10) {
        return true;
      }
      const tripVehCompact = String(t.vehicleNumber || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      if (compactAlpha.length >= 4 && tripVehCompact === compactAlpha) {
        return true;
      }
      const tripNumCompact = String(t.tripNumber || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      if (compactAlpha.length >= 4 && tripNumCompact === compactAlpha) {
        return true;
      }
      return false;
    });

    if (!matchedTrip || !matchedTrip.trackingTokens[0]) {
      return res.status(404).json({
        error: 'No active trip found for this Mobile Number or Truck Number. Check with SAFAL Dispatch.',
      });
    }

    if (new Date(matchedTrip.trackingTokens[0].expiresAt) <= now) {
      await prisma.driverTrackingToken.update({
        where: { id: matchedTrip.trackingTokens[0].id },
        data: { expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) },
      }).catch(() => {});
    }

    return res.json({
      success: true,
      token: matchedTrip.trackingTokens[0].token,
      tripNumber: matchedTrip.tripNumber,
      vehicleNumber: matchedTrip.vehicleNumber,
      destName: matchedTrip.destName,
    });
  } catch (error: any) {
    console.error('driverLookupTrip error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Admin: Shift an active TruckTrip (+ linked PO vehicle if any) onto a Target PO
 */
export async function shiftTripToPO(req: AuthRequest, res: Response) {
  try {
    if (!req.user || !['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const { id } = req.params;
    const { targetPoId } = req.body || {};

    const result = await executeShiftVehicleToPO({
      tripId: id,
      targetPoId,
      actor: { id: req.user.id, name: req.user.name, role: req.user.role },
      ipAddress: req.ip,
    });
    return res.status(result.status).json(result.body);
  } catch (error: any) {
    console.error('shiftTripToPO error:', error);
    return res.status(500).json({ error: error.message || 'Failed to shift live trip to PO' });
  }
}
