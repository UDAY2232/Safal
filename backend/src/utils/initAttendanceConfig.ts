import { prisma } from '../config/db.js';

export const OFFICIAL_OFFICE_LOCATION = {
  name: 'SAFAL Head Office (Sri Sri Sri Ford Service)',
  address: 'Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011',
  latitude: 18.0094182,
  longitude: 79.5793840,
  allowedRadiusMeters: 100,
  googleMapsUrl: 'https://www.google.com/maps?q=18.0094182,79.5793840',
};

export async function ensureAttendancePolicyAndWorkplaces() {
  try {
    // 1. Ensure Attendance Policy Configuration
    const existingPolicy = await prisma.attendancePolicyConfig.findFirst();
    if (!existingPolicy) {
      await prisma.attendancePolicyConfig.create({
        data: {
          gracePeriodMinutes: 59, // Under 1 hour is ₹0
          penaltyPerHourAmount: 100, // ₹100 per hour
          requireGps: true,
          maxAllowedAccuracyMeters: 100, // Maximum allowed GPS accuracy radius in meters
        },
      });
      console.log('[Attendance Policy] Seeded default late arrival penalty policy (₹100/hr, <60m grace).');
    } else if (existingPolicy.maxAllowedAccuracyMeters > 100) {
      await prisma.attendancePolicyConfig.update({
        where: { id: existingPolicy.id },
        data: { maxAllowedAccuracyMeters: 100 },
      });
    }

    // 2. Ensure Official Authorized Attendance Geofence
    // Location: Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011
    // Latitude: 18.0094182, Longitude: 79.5793840, Radius: 100m
    const officialWp = await prisma.workplaceLocation.findFirst({
      where: {
        OR: [
          { name: OFFICIAL_OFFICE_LOCATION.name },
          { name: 'SAFAL Head Office & Operations Facility' },
          { address: { contains: 'Kakatiya colony', mode: 'insensitive' } },
        ],
      },
    });

    if (officialWp) {
      await prisma.workplaceLocation.update({
        where: { id: officialWp.id },
        data: {
          name: OFFICIAL_OFFICE_LOCATION.name,
          address: OFFICIAL_OFFICE_LOCATION.address,
          latitude: OFFICIAL_OFFICE_LOCATION.latitude,
          longitude: OFFICIAL_OFFICE_LOCATION.longitude,
          allowedRadiusMeters: 100,
          isActive: true,
        },
      });
      console.log(`[Workplace Geofence] Updated official workplace location to Sri Sri Sri Ford Service: ${OFFICIAL_OFFICE_LOCATION.latitude}, ${OFFICIAL_OFFICE_LOCATION.longitude}`);
    } else {
      await prisma.workplaceLocation.create({
        data: {
          name: OFFICIAL_OFFICE_LOCATION.name,
          address: OFFICIAL_OFFICE_LOCATION.address,
          latitude: OFFICIAL_OFFICE_LOCATION.latitude,
          longitude: OFFICIAL_OFFICE_LOCATION.longitude,
          allowedRadiusMeters: 100,
          isActive: true,
        },
      });
      console.log(`[Workplace Geofence] Created official workplace location: ${OFFICIAL_OFFICE_LOCATION.name}`);
    }
  } catch (e) {
    console.warn('[Attendance Policy] Error initializing attendance config:', e);
  }
}
