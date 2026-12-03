// Using Node 18+ native global fetch

const MAPBOX_ACCESS_TOKEN = process.env.MAPBOX_ACCESS_TOKEN || '';

export interface GeocodingResult {
  id: string;
  name: string;
  placeName: string;
  lat: number;
  lng: number;
  context?: string;
}

export interface DirectionsResult {
  distanceKm: number;
  durationMin: number;
  geometry: any; // GeoJSON LineString
  waypoints: Array<{ name: string; location: [number, number] }>;
}

/**
 * Searches places in India using Mapbox Geocoding API.
 */
export async function geocodeLocation(query: string): Promise<GeocodingResult[]> {
  if (!query || query.trim().length < 2) return [];

  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
    query.trim()
  )}.json?access_token=${MAPBOX_ACCESS_TOKEN}&country=IN&limit=6&types=place,locality,neighborhood,address,poi,postcode`;

  try {
    const res = await (fetch as any)(url);
    if (!res.ok) {
      console.warn(`[Mapbox Geocoding] HTTP error ${res.status}: ${res.statusText}`);
      return [];
    }
    const data: any = await res.json();
    if (!data.features || !Array.isArray(data.features)) return [];

    return data.features.map((feat: any) => ({
      id: feat.id,
      name: feat.text || feat.place_name,
      placeName: feat.place_name,
      lat: feat.center[1],
      lng: feat.center[0],
      context: feat.properties?.category || feat.place_type?.[0] || '',
    }));
  } catch (error) {
    console.error('[Mapbox Geocoding] Fetch failed:', error);
    return [];
  }
}

/**
 * Fetches actual highway road route between origin and destination using Mapbox Directions API.
 * Uses driving profile with full GeoJSON line geometry.
 */
export async function getRoadRoute(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number }
): Promise<DirectionsResult> {
  const coordinates = `${origin.lng},${origin.lat};${dest.lng},${dest.lat}`;
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?alternatives=true&geometries=geojson&overview=full&steps=true&access_token=${MAPBOX_ACCESS_TOKEN}`;

  try {
    const res = await (fetch as any)(url);
    if (!res.ok) {
      throw new Error(`Mapbox Directions API responded with status ${res.status}`);
    }
    const data: any = await res.json();
    const routes: any[] = Array.isArray(data.routes) ? data.routes : [];
    const route = routes.length > 0
      ? routes.reduce((shortest, cur) => (Number(cur.distance) < Number(shortest.distance) ? cur : shortest), routes[0])
      : null;

    if (!route) {
      throw new Error('No driving route found between specified coordinates');
    }

    return {
      distanceKm: Math.round((route.distance / 1000) * 10) / 10,
      durationMin: Math.round(route.duration / 60),
      geometry: route.geometry,
      waypoints: data.waypoints?.map((w: any) => ({
        name: w.name,
        location: w.location,
      })) || [],
    };
  } catch (error: any) {
    console.error('[Mapbox Directions] Error calculating route:', error.message);
    // Fallback: straight LineString if network issue
    const dist = calculateHaversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
    return {
      distanceKm: Math.round(dist * 1.25 * 10) / 10, // approximate road winding factor
      durationMin: Math.round((dist * 1.25) / 45 * 60), // assume 45 km/h truck speed
      geometry: {
        type: 'LineString',
        coordinates: [
          [origin.lng, origin.lat],
          [dest.lng, dest.lat],
        ],
      },
      waypoints: [],
    };
  }
}

/**
 * Computes great-circle distance in kilometers between two GPS coordinates.
 */
export function calculateHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Computes bearing (heading in degrees 0-360) between two coordinates.
 */
export function calculateBearing(startLat: number, startLng: number, destLat: number, destLng: number): number {
  const startLatRad = (startLat * Math.PI) / 180;
  const startLngRad = (startLng * Math.PI) / 180;
  const destLatRad = (destLat * Math.PI) / 180;
  const destLngRad = (destLng * Math.PI) / 180;

  const y = Math.sin(destLngRad - startLngRad) * Math.cos(destLatRad);
  const x =
    Math.cos(startLatRad) * Math.sin(destLatRad) -
    Math.sin(startLatRad) * Math.cos(destLatRad) * Math.cos(destLngRad - startLngRad);

  let brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

/**
 * Computes minimum distance (in km) from a GPS point to a polyline of [lng, lat] vertices.
 */
export function computeMinDistanceToRouteKm(
  coords: Array<[number, number]>,
  lat: number,
  lng: number
): number {
  if (!Array.isArray(coords) || coords.length === 0) return Infinity;
  let minKm = Infinity;
  const step = coords.length > 400 ? Math.ceil(coords.length / 400) : 1;
  for (let i = 0; i < coords.length; i += step) {
    const d = calculateHaversineKm(lat, lng, coords[i][1], coords[i][0]);
    if (d < minKm) minKm = d;
  }
  const last = coords[coords.length - 1];
  const dLast = calculateHaversineKm(lat, lng, last[1], last[0]);
  return Math.min(minKm, dLast);
}

/**
 * Computes remaining road distance (km) along active route geometry from current GPS to destination.
 */
export function computeRouteRemainingKm(
  coords: Array<[number, number]> | null | undefined,
  curLat?: number | null,
  curLng?: number | null,
  destLat?: number | null,
  destLng?: number | null,
  plannedDistanceKm?: number | null
): number | null {
  if (
    curLat === null ||
    curLat === undefined ||
    curLng === null ||
    curLng === undefined ||
    (curLat === 0 && curLng === 0)
  ) {
    return plannedDistanceKm ?? null;
  }

  if (Array.isArray(coords) && coords.length >= 2) {
    let closestIdx = 0;
    let minKm = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = calculateHaversineKm(curLat, curLng, coords[i][1], coords[i][0]);
      if (d < minKm) {
        minKm = d;
        closestIdx = i;
      }
    }
    let roadLeft = minKm;
    for (let i = closestIdx; i < coords.length - 1; i++) {
      roadLeft += calculateHaversineKm(
        coords[i][1],
        coords[i][0],
        coords[i + 1][1],
        coords[i + 1][0]
      );
    }
    return Math.round(roadLeft * 10) / 10;
  }

  if (destLat && destLng && !(destLat === 0 && destLng === 0)) {
    const straightLineKm = calculateHaversineKm(curLat, curLng, destLat, destLng);
    return Math.round(straightLineKm * 1.25 * 10) / 10;
  }

  return plannedDistanceKm ?? null;
}

/**
 * Derives realistic speed in km/h from device GPS speed (m/s) or movement delta between two GPS pings.
 */
export function computeLiveSpeedKmH(params: {
  deviceSpeedMs?: number | string | null;
  prevLat?: number | null;
  prevLng?: number | null;
  prevTime?: Date | string | null;
  nextLat: number;
  nextLng: number;
  nowTime: Date;
  prevSpeedKmH?: number | null;
}): number {
  const { deviceSpeedMs, prevLat, prevLng, prevTime, nextLat, nextLng, nowTime, prevSpeedKmH } = params;

  const rawSpd = deviceSpeedMs !== null && deviceSpeedMs !== undefined && deviceSpeedMs !== '' ? Number(deviceSpeedMs) : NaN;
  if (!isNaN(rawSpd) && rawSpd > 0.3) {
    return Math.min(130, Math.round(rawSpd * 3.6 * 10) / 10);
  }

  if (prevLat && prevLng && prevTime && !(prevLat === 0 && prevLng === 0)) {
    const prevMs = new Date(prevTime).getTime();
    const elapsedHours = (nowTime.getTime() - prevMs) / 3600000;
    const movedKm = calculateHaversineKm(prevLat, prevLng, nextLat, nextLng);

    if (movedKm >= 0.015 && elapsedHours > 0.0005) {
      return Math.min(130, Math.round((movedKm / elapsedHours) * 10) / 10);
    }
    if (elapsedHours * 60 < 1.5 && prevSpeedKmH && prevSpeedKmH > 3) {
      return Math.round(prevSpeedKmH * 0.7 * 10) / 10;
    }
  }

  return 0;
}

/**
 * Computes live ETA (in minutes) based on live truck speed when moving, or baseline highway speed when stopped.
 */
export function computeDynamicEtaMinutes(
  remainingKm: number | null,
  speedKmH?: number | null,
  plannedDistanceKm?: number | null,
  plannedDurationMin?: number | null
): number | null {
  if (remainingKm === null || remainingKm === undefined) return plannedDurationMin ?? null;
  if (remainingKm <= 0) return 0;

  const spd = Number(speedKmH || 0);
  if (spd >= 5) {
    return Math.max(1, Math.round((remainingKm / spd) * 60));
  }

  if (plannedDistanceKm && plannedDistanceKm > 0 && plannedDurationMin && plannedDurationMin > 0) {
    return Math.max(1, Math.round((remainingKm / plannedDistanceKm) * plannedDurationMin));
  }

  return Math.max(1, Math.round((remainingKm / 45) * 60));
}
