import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import {
  Layers,
  Maximize2,
  Crosshair,
} from 'lucide-react';

const DEFAULT_MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';

// Bright Swiggy / Instamart style daylight navigation map
const DEFAULT_MAPBOX_STYLE =
  import.meta.env.VITE_MAPBOX_STYLE_URL &&
  !import.meta.env.VITE_MAPBOX_STYLE_URL.includes('cmx2vqm6r001101s86wzj82r0')
    ? import.meta.env.VITE_MAPBOX_STYLE_URL
    : 'mapbox://styles/mapbox/navigation-day-v1';

export interface TripMapItem {
  id: string;
  tripNumber: string;
  vehicleNumber: string;
  driverName: string;
  driverPhone: string;
  originName: string;
  originLat: number;
  originLng: number;
  destName: string;
  destLat: number;
  destLng: number;
  currentLat?: number | null;
  currentLng?: number | null;
  currentBearing?: number | null;
  currentSpeed?: number | null;
  currentAccuracy?: number | null;
  lastPingAt?: string | Date | null; // Real GPS timestamp — null means driver has not started GPS yet
  status: string;
  condition: string;
  plannedDistanceKm?: number | null;
  remainingKm?: number | null;
  remainingMin?: number | null;
  cargoSummary?: string | null;
  routeGeometry?: any; // GeoJSON LineString
  gpsHistory?: Array<{ lat: number; lng: number; accuracy?: number | null; recordedAt?: string | Date }>;
}

interface MapboxTruckMapProps {
  trips: TripMapItem[];
  selectedTripId?: string | null;
  onSelectTrip?: (tripId: string) => void;
  className?: string;
  height?: string;
  showAllFleet?: boolean;
  animated?: boolean;
  compactMobile?: boolean;
}

/**
 * Bearing in degrees (0-360) from start coordinate to destination coordinate.
 */
function calculateBearing(startLat: number, startLng: number, destLat: number, destLng: number): number {
  const startLatRad = (startLat * Math.PI) / 180;
  const startLngRad = (startLng * Math.PI) / 180;
  const destLatRad = (destLat * Math.PI) / 180;
  const destLngRad = (destLng * Math.PI) / 180;

  const y = Math.sin(destLngRad - startLngRad) * Math.cos(destLatRad);
  const x =
    Math.cos(startLatRad) * Math.sin(destLatRad) -
    Math.sin(startLatRad) * Math.cos(destLatRad) * Math.cos(destLngRad - startLngRad);

  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

/**
 * Smooth angular interpolation to prevent abrupt rotation snaps between GPS pings.
 */
function lerpAngle(current: number, target: number, t: number): number {
  let diff = (target - current) % 360;
  if (diff < -180) diff += 360;
  if (diff > 180) diff -= 360;
  return current + diff * t;
}

function hasValidCoord(lat?: number | null, lng?: number | null): boolean {
  return (
    lat !== undefined &&
    lat !== null &&
    lng !== undefined &&
    lng !== null &&
    !isNaN(Number(lat)) &&
    !isNaN(Number(lng)) &&
    !(Number(lat) === 0 && Number(lng) === 0)
  );
}

/**
 * Swiggy / Instamart inspired bright delivery truck marker with live white HUD pill and orange/emerald radar halo.
 */
function buildSwiggyTruckMarkerHtml(vehicleNumber: string, speedKmH: number = 0): string {
  return `
    <div class="safal-truck-marker-root select-none" style="display: flex; flex-direction: column; align-items: center; justify-content: center; position: relative; width: 64px; height: 92px; cursor: pointer;">
      <!-- Soft Emerald/Orange Live Pulse Halo -->
      <div class="gps-pulse-beacon" style="position: absolute; left: 50%; top: 50%; width: 54px; height: 54px; transform: translate(-50%, -50%); border-radius: 50%; background: radial-gradient(circle, rgba(252, 128, 25, 0.38) 0%, rgba(12, 131, 31, 0.14) 55%, transparent 75%); border: 1.5px solid rgba(252, 128, 25, 0.7); pointer-events: none; animation: truckGpsPing 2s cubic-bezier(0, 0.2, 0.8, 1) infinite; z-index: 2;"></div>

      <!-- Crisp White Swiggy/Instamart Floating HUD Badge -->
      <div class="truck-hud-badge" style="position: absolute; bottom: calc(100% - 6px); left: 50%; transform: translateX(-50%); white-space: nowrap; z-index: 30; pointer-events: none;">
        <div style="background-color: #FFFFFF; color: #1E293B; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 10px; font-weight: 800; padding: 3px 10px; border-radius: 9999px; border: 1.5px solid #FC8019; box-shadow: 0 4px 14px rgba(15,23,42,0.16); display: flex; align-items: center; gap: 5px;">
          <span style="width: 6px; height: 6px; border-radius: 50%; background-color: #0C831F; box-shadow: 0 0 6px #0C831F;"></span>
          <span style="font-family: ui-monospace, monospace; letter-spacing: 0.02em;">${vehicleNumber}</span>
          <span style="color: #CBD5E1;">•</span>
          <span style="color: #FC8019; font-weight: 900;">${speedKmH} km/h</span>
        </div>
      </div>

      <!-- Rotating Vehicle Body aligned to road bearing -->
      <div class="truck-rotating-body" style="width: 32px; height: 78px; display: flex; align-items: center; justify-content: center; transform-origin: 50% 50%; will-change: transform; transition: transform 0.25s ease-out; z-index: 10;">
        <svg width="32" height="78" viewBox="0 0 32 82" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="trailerRoof" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#F1F5F9" />
              <stop offset="20%" stop-color="#FFFFFF" />
              <stop offset="80%" stop-color="#FFFFFF" />
              <stop offset="100%" stop-color="#E2E8F0" />
            </linearGradient>
            <linearGradient id="cabRoof" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#EA580C" />
              <stop offset="30%" stop-color="#FC8019" />
              <stop offset="70%" stop-color="#FC8019" />
              <stop offset="100%" stop-color="#EA580C" />
            </linearGradient>
          </defs>
          <ellipse cx="16" cy="48" rx="13" ry="30" fill="#0F172A" fill-opacity="0.18" />
          <!-- Wheels -->
          <rect x="1.5" y="24" width="3" height="7" rx="1.5" fill="#1E293B" />
          <rect x="27.5" y="24" width="3" height="7" rx="1.5" fill="#1E293B" />
          <rect x="1.5" y="58" width="3" height="8" rx="1.5" fill="#1E293B" />
          <rect x="1.5" y="68" width="3" height="8" rx="1.5" fill="#1E293B" />
          <rect x="27.5" y="58" width="3" height="8" rx="1.5" fill="#1E293B" />
          <rect x="27.5" y="68" width="3" height="8" rx="1.5" fill="#1E293B" />
          <!-- White Trailer Body -->
          <rect x="3.5" y="32" width="25" height="47" rx="3" fill="url(#trailerRoof)" stroke="#CBD5E1" stroke-width="1" />
          <!-- Cooling Unit -->
          <rect x="7" y="31" width="18" height="3.5" rx="1" fill="#0C831F" />
          <!-- SAFAL Brand Badge -->
          <circle cx="16" cy="54" r="7" fill="#ECFDF5" stroke="#0C831F" stroke-width="1" />
          <text x="16" y="56.5" fill="#0C831F" font-size="5.5" font-weight="900" font-family="sans-serif" text-anchor="middle">SAFAL</text>
          <!-- Rear Taillights -->
          <rect x="5.5" y="78" width="4" height="1.5" rx="0.5" fill="#EF4444" />
          <rect x="22.5" y="78" width="4" height="1.5" rx="0.5" fill="#EF4444" />
          <!-- Swiggy Orange Aerodynamic Cab -->
          <path d="M 6.5 30 L 6.5 22.5 C 6.5 19.5, 8.5 17.5, 11.5 16.5 L 13.5 15.5 C 14.5 15, 17.5 15, 18.5 15.5 L 20.5 16.5 C 23.5 17.5, 25.5 19.5, 25.5 22.5 L 25.5 30 Z" fill="url(#cabRoof)" stroke="#C2410C" stroke-width="0.8" />
          <!-- Windshield -->
          <path d="M 8.5 22.5 C 8.5 20.5, 10.5 18.5, 12.5 18 C 14.5 17.5, 17.5 17.5, 19.5 18 C 21.5 18.5, 23.5 20.5, 23.5 22.5 L 22.5 24.5 C 22.5 24.5, 19.5 23.5, 16 23.5 C 12.5 23.5, 9.5 24.5, 9.5 24.5 Z" fill="#1E293B" />
          <!-- Headlight Lenses -->
          <rect x="7.5" y="16.5" width="3" height="1.5" rx="0.5" fill="#FEF08A" />
          <rect x="21.5" y="16.5" width="3" height="1.5" rx="0.5" fill="#FEF08A" />
        </svg>
      </div>
    </div>
  `;
}

export const MapboxTruckMap: React.FC<MapboxTruckMapProps> = ({
  trips,
  selectedTripId,
  onSelectTrip,
  className = '',
  height = '500px',
  compactMobile = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const markerAnimRef = useRef<Map<string, number>>(new Map());
  const originMarkersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const destMarkersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const hasFittedInitialBoundsRef = useRef(false);
  const lastFittedTripIdRef = useRef<string | null>(null);
  const lastFittedHadGpsRef = useRef(false);
  const smoothedBearingRef = useRef<Map<string, number>>(new Map());

  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [styleMode, setStyleMode] = useState<'day' | 'satellite'>('day');

  // Initialize bright 2D Mercator Mapbox map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    mapboxgl.accessToken = DEFAULT_MAPBOX_TOKEN;

    try {
      const activeTrip = selectedTripId
        ? trips.find((t) => t.id === selectedTripId)
        : trips[0];

      const initialCenter: [number, number] =
        activeTrip && hasValidCoord(activeTrip.currentLat, activeTrip.currentLng)
          ? [activeTrip.currentLng!, activeTrip.currentLat!]
          : activeTrip && hasValidCoord(activeTrip.destLat, activeTrip.destLng)
          ? [activeTrip.destLng, activeTrip.destLat]
          : [78.9629, 20.5937]; // Clean India center

      const map = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: DEFAULT_MAPBOX_STYLE,
        projection: { name: 'mercator' } as any,
        center: initialCenter,
        zoom: activeTrip ? 5.8 : 4.5,
        minZoom: 1.5,
        maxZoom: 18.0,
        attributionControl: false,
      });

      map.addControl(new mapboxgl.NavigationControl({ showCompass: true, visualizePitch: false }), 'bottom-right');
      map.addControl(new mapboxgl.FullscreenControl(), 'bottom-right');

      map.on('style.load', () => {
        try {
          map.setProjection({ name: 'mercator' } as any);
          if ((map as any).setFog) {
            (map as any).setFog(null);
          }
        } catch (_) {}
      });

      map.on('load', () => {
        try {
          map.setProjection({ name: 'mercator' } as any);
          if ((map as any).setFog) {
            (map as any).setFog(null);
          }
        } catch (_) {}
        setMapLoaded(true);
      });

      map.on('error', (e) => {
        console.warn('[Mapbox] Style warning:', e);
        if (
          e.error &&
          (String(e.error.message || '').includes('401') || String(e.error.message || '').includes('404')) &&
          DEFAULT_MAPBOX_STYLE !== 'mapbox://styles/mapbox/streets-v12'
        ) {
          map.setStyle('mapbox://styles/mapbox/streets-v12');
        }
      });

      mapRef.current = map;

      return () => {
        for (const rafId of markerAnimRef.current.values()) {
          cancelAnimationFrame(rafId);
        }
        markerAnimRef.current.clear();
        map.remove();
        mapRef.current = null;
      };
    } catch (err: any) {
      console.error('[Mapbox] Failed to initialize map:', err);
      setMapError(err.message || 'Could not load map engine');
    }
  }, []);

  // Draw Real Travelled + Remaining Route Lines ONLY after driver starts trip (IN_TRANSIT / ARRIVED / COMPLETED)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const layersToRemove = [
      'truck-route-travelled-line',
      'truck-route-remaining-line',
      'truck-route-casing',
    ];
    layersToRemove.forEach((layerId) => {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
    });

    const sourcesToRemove = [
      'truck-route-travelled-source',
      'truck-route-remaining-source',
      'truck-route-source',
    ];
    sourcesToRemove.forEach((sourceId) => {
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    });

    const activeTrip = selectedTripId
      ? trips.find((t) => t.id === selectedTripId)
      : trips.length === 1
      ? trips[0]
      : null;

    if (!activeTrip) return;

    // Show route as soon as driver has accepted/shared GPS OR started transit
    const hasLiveOrStartedGps =
      ['ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING', 'IN_TRANSIT', 'DELAYED', 'ARRIVED', 'COMPLETED'].includes(activeTrip.status) ||
      (hasValidCoord(activeTrip.currentLat, activeTrip.currentLng) && Boolean(activeTrip.lastPingAt));
    if (!hasLiveOrStartedGps) return;

    const storedCoords: [number, number][] | undefined = activeTrip.routeGeometry?.coordinates;
    const rawCoords: [number, number][] | null =
      storedCoords && Array.isArray(storedCoords) && storedCoords.length >= 2
        ? storedCoords
        : hasValidCoord(activeTrip.currentLat, activeTrip.currentLng) && hasValidCoord(activeTrip.destLat, activeTrip.destLng)
        ? [
            [Number(activeTrip.currentLng), Number(activeTrip.currentLat)],
            [Number(activeTrip.destLng), Number(activeTrip.destLat)],
          ]
        : null;
    if (!rawCoords) return;

    // Split route at driver's real current GPS position
    let splitIdx = 0;
    let minRouteDistKm = Infinity;
    const hasGPS = hasValidCoord(activeTrip.currentLat, activeTrip.currentLng);
    if (hasGPS) {
      let minDist = Infinity;
      for (let i = 0; i < rawCoords.length; i++) {
        const d =
          (rawCoords[i][0] - activeTrip.currentLng!) ** 2 +
          (rawCoords[i][1] - activeTrip.currentLat!) ** 2;
        if (d < minDist) {
          minDist = d;
          splitIdx = i;
        }
      }
      // Rough conversion (~111km per deg) to check whether truck is near the snapped highway road
      minRouteDistKm = Math.sqrt(minDist) * 111;
    }

    // Filter out coarse/noisy GPS points & bounce zig-zags from breadcrumb trail
    let rawHistory = Array.isArray(activeTrip.gpsHistory)
      ? activeTrip.gpsHistory.filter((p) => hasValidCoord(p.lat, p.lng))
      : [];
    const accurateOnly = rawHistory.filter((p) => p.accuracy == null || p.accuracy <= 80);
    if (accurateOnly.length >= 2) rawHistory = accurateOnly;

    for (let pass = 0; pass < 3; pass++) {
      if (rawHistory.length < 3) break;
      const next: typeof rawHistory = [rawHistory[0]];
      let dropped = false;
      for (let i = 1; i < rawHistory.length - 1; i++) {
        const a = next[next.length - 1];
        const b = rawHistory[i];
        const c = rawHistory[i + 1];
        const ab = Math.hypot(b.lng - a.lng, b.lat - a.lat) * 111;
        const bc = Math.hypot(c.lng - b.lng, c.lat - b.lat) * 111;
        const ac = Math.hypot(c.lng - a.lng, c.lat - a.lat) * 111;
        if (ab > 0.08 && bc > 0.08 && ac < ab * 0.65) {
          dropped = true;
          continue;
        }
        next.push(b);
      }
      next.push(rawHistory[rawHistory.length - 1]);
      rawHistory = next;
      if (!dropped) break;
    }

    const cleanedHistory: [number, number][] = [];
    for (const p of rawHistory) {
      const last = cleanedHistory[cleanedHistory.length - 1];
      if (!last || Math.abs(p.lng - last[0]) + Math.abs(p.lat - last[1]) > 0.0005) {
        cleanedHistory.push([p.lng, p.lat]);
      }
    }
    if (hasGPS && cleanedHistory.length > 0) {
      cleanedHistory.push([activeTrip.currentLng!, activeTrip.currentLat!]);
    }

    // Prefer clean road-snapped route geometry when available & driver is near road (< 1.5 km) so map has zero zig-zag webs
    const hasDetailedRoadGeom = Boolean(storedCoords && Array.isArray(storedCoords) && storedCoords.length >= 15);
    const travelledCoords: [number, number][] =
      hasGPS && hasDetailedRoadGeom && minRouteDistKm <= 1.5
        ? [...rawCoords.slice(0, splitIdx + 1), [activeTrip.currentLng!, activeTrip.currentLat!]]
        : cleanedHistory.length >= 2
        ? cleanedHistory
        : hasGPS
        ? [...rawCoords.slice(0, splitIdx + 1), [activeTrip.currentLng!, activeTrip.currentLat!]]
        : [rawCoords[0], rawCoords[0]];

    const remainingCoords: [number, number][] =
      activeTrip.status === 'ARRIVED' || activeTrip.status === 'COMPLETED'
        ? []
        : hasGPS
        ? [[activeTrip.currentLng!, activeTrip.currentLat!], ...rawCoords.slice(splitIdx)]
        : rawCoords;

    try {
      const routeGeoJson: any =
        activeTrip.routeGeometry && Array.isArray(activeTrip.routeGeometry.coordinates) && activeTrip.routeGeometry.coordinates.length >= 2
          ? activeTrip.routeGeometry
          : { type: 'LineString', coordinates: rawCoords };

      // 1. Clean White Casing Shadow Layer (Swiggy / Instamart map look)
      map.addSource('truck-route-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: routeGeoJson,
        },
      });

      map.addLayer({
        id: 'truck-route-casing',
        type: 'line',
        source: 'truck-route-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': 9.5,
          'line-opacity': 0.92,
        },
      });

      // 2. Remaining Route Layer (Vibrant Swiggy Orange #FC8019)
      if (remainingCoords.length >= 2) {
        map.addSource('truck-route-remaining-source', {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: remainingCoords,
            },
          },
        });

        map.addLayer({
          id: 'truck-route-remaining-line',
          type: 'line',
          source: 'truck-route-remaining-source',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#FC8019',
            'line-width': 5.5,
            'line-opacity': 0.95,
          },
        });
      }

      // 3. Completed / Travelled Route Layer (Crisp Instamart Green #0C831F)
      if (travelledCoords.length >= 2) {
        map.addSource('truck-route-travelled-source', {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: travelledCoords,
            },
          },
        });

        map.addLayer({
          id: 'truck-route-travelled-line',
          type: 'line',
          source: 'truck-route-travelled-source',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#0C831F',
            'line-width': 5.5,
            'line-opacity': 0.98,
          },
        });
      }
    } catch (err) {
      console.warn('[Mapbox] Route layer setup error:', err);
    }
  }, [trips, selectedTripId, mapLoaded, styleMode]);

  // Smooth Real-GPS Truck Marker + Start/Destination Pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const currentTripIds = new Set(trips.map((t) => t.id));

    for (const [id, marker] of markersRef.current.entries()) {
      if (!currentTripIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    }
    for (const [id, marker] of originMarkersRef.current.entries()) {
      if (!currentTripIds.has(id)) {
        marker.remove();
        originMarkersRef.current.delete(id);
      }
    }
    for (const [id, marker] of destMarkersRef.current.entries()) {
      if (!currentTripIds.has(id)) {
        marker.remove();
        destMarkersRef.current.delete(id);
      }
    }

    const bounds = new mapboxgl.LngLatBounds();
    let hasPoints = false;

    trips.forEach((trip) => {
      const hasRealGPS =
        trip.status !== 'COMPLETED' &&
        hasValidCoord(trip.currentLat, trip.currentLng) &&
        Boolean(trip.lastPingAt);
      const hasLiveOrAcceptedGps =
        hasRealGPS ||
        ['ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING', 'IN_TRANSIT', 'DELAYED', 'ARRIVED', 'COMPLETED'].includes(trip.status);
      const isSelected = trip.id === selectedTripId;

      // 1. Live Truck Marker — rendered immediately once driver grants GPS / accepts trip or starts transit
      let truckMarker = markersRef.current.get(trip.id);
      if (hasRealGPS) {
        const targetLng = Number(trip.currentLng);
        const targetLat = Number(trip.currentLat);
        const speed = Math.round(trip.currentSpeed || 0);

        if (!truckMarker) {
          const el = document.createElement('div');
          el.className = 'safal-truck-marker cursor-pointer';
          el.style.width = '64px';
          el.style.height = '92px';
          el.innerHTML = buildSwiggyTruckMarkerHtml(trip.vehicleNumber, speed);
          el.addEventListener('click', () => {
            if (onSelectTrip) onSelectTrip(trip.id);
          });

          const initBearing = Number(trip.currentBearing || 0);
          smoothedBearingRef.current.set(trip.id, initBearing);
          const rotatingBody = el.querySelector('.truck-rotating-body') as HTMLElement | null;
          if (rotatingBody) {
            rotatingBody.style.transform = `rotate(${Math.round(initBearing)}deg)`;
          }

          truckMarker = new mapboxgl.Marker({ element: el, anchor: 'center' })
            .setLngLat([targetLng, targetLat])
            .addTo(map);

          markersRef.current.set(trip.id, truckMarker);
        } else {
          // Smoothly glide from previous real GPS coordinate to latest real GPS coordinate (no fake motion!)
          const prevPos = truckMarker.getLngLat();
          const prevLng = prevPos.lng;
          const prevLat = prevPos.lat;

          const badge = truckMarker.getElement().querySelector('.truck-hud-badge span:last-child') as HTMLElement | null;
          if (badge) badge.textContent = `${speed} km/h`;

          const targetBearing =
            trip.currentBearing && trip.currentBearing > 0
              ? Number(trip.currentBearing)
              : Math.abs(targetLat - prevLat) + Math.abs(targetLng - prevLng) > 0.0001
              ? calculateBearing(prevLat, prevLng, targetLat, targetLng)
              : smoothedBearingRef.current.get(trip.id) || 0;

          const rotatingBody = truckMarker.getElement().querySelector('.truck-rotating-body') as HTMLElement | null;
          if (rotatingBody) {
            const nextBearing = lerpAngle(smoothedBearingRef.current.get(trip.id) || 0, targetBearing, 0.35);
            smoothedBearingRef.current.set(trip.id, nextBearing);
            rotatingBody.style.transform = `rotate(${Math.round(nextBearing)}deg)`;
          }

          if (Math.abs(targetLng - prevLng) > 0.00001 || Math.abs(targetLat - prevLat) > 0.00001) {
            const existingRaf = markerAnimRef.current.get(trip.id);
            if (existingRaf) cancelAnimationFrame(existingRaf);

            if (typeof document !== 'undefined' && document.hidden) {
              truckMarker.setLngLat([targetLng, targetLat]);
            } else {
              const startTime = performance.now();
              const duration = 800;
              const glide = (now: number) => {
                const t = Math.min(1, (now - startTime) / duration);
                const ease = 1 - Math.pow(1 - t, 3);
                truckMarker?.setLngLat([
                  prevLng + (targetLng - prevLng) * ease,
                  prevLat + (targetLat - prevLat) * ease,
                ]);
                if (t < 1) {
                  markerAnimRef.current.set(trip.id, requestAnimationFrame(glide));
                }
              };
              markerAnimRef.current.set(trip.id, requestAnimationFrame(glide));
            }
          }
        }
        bounds.extend([targetLng, targetLat]);
        hasPoints = true;
      } else if (truckMarker) {
        truckMarker.remove();
        markersRef.current.delete(trip.id);
      }

      // 2. Origin (Start / Driver GPS Point) & Destination (Drop Hub) Pins
      if (isSelected || trips.length === 1) {
        const originPinLat = hasValidCoord(trip.originLat, trip.originLng)
          ? trip.originLat
          : hasRealGPS
          ? Number(trip.currentLat)
          : 0;
        const originPinLng = hasValidCoord(trip.originLat, trip.originLng)
          ? trip.originLng
          : hasRealGPS
          ? Number(trip.currentLng)
          : 0;
        const originPinLabel =
          trip.originName && trip.originName !== 'Driver Start Point'
            ? trip.originName
            : 'Driver Location';

        if (hasLiveOrAcceptedGps && hasValidCoord(originPinLat, originPinLng)) {
          bounds.extend([originPinLng, originPinLat]);
          hasPoints = true;
          let oMarker = originMarkersRef.current.get(trip.id);
          if (!oMarker) {
            const oEl = document.createElement('div');
            oEl.className = 'origin-pin flex flex-col items-center pointer-events-none';
            oEl.innerHTML = `
              <div style="background:#FFFFFF; color:#0F172A; font-size:10px; font-weight:800; padding:3px 9px; border-radius:9999px; border:1.5px solid #0C831F; box-shadow:0 3px 10px rgba(0,0,0,0.12); white-space:nowrap; margin-bottom:4px;">
                <span style="color:#0C831F;">● Start:</span> ${originPinLabel}
              </div>
              <div style="width:18px; height:18px; border-radius:50%; background:#0C831F; border:3px solid #FFFFFF; box-shadow:0 2px 6px rgba(0,0,0,0.22);"></div>
            `;
            oMarker = new mapboxgl.Marker({ element: oEl, anchor: 'bottom' })
              .setLngLat([originPinLng, originPinLat])
              .addTo(map);
            originMarkersRef.current.set(trip.id, oMarker);
          } else {
            oMarker.setLngLat([originPinLng, originPinLat]);
          }
        } else {
          const existingOrigin = originMarkersRef.current.get(trip.id);
          if (existingOrigin) {
            existingOrigin.remove();
            originMarkersRef.current.delete(trip.id);
          }
        }

        // Destination Pin
        if (hasValidCoord(trip.destLat, trip.destLng)) {
          bounds.extend([trip.destLng, trip.destLat]);
          hasPoints = true;
          let dMarker = destMarkersRef.current.get(trip.id);
          if (!dMarker) {
            const cleanDestLabel = trip.destName.replace(/\s+Hub$/i, '').trim() + ' Hub';
            const dEl = document.createElement('div');
            dEl.className = 'dest-pin flex flex-col items-center pointer-events-none';
            dEl.innerHTML = `
              <div style="background:#FFFFFF; color:#0F172A; font-size:10px; font-weight:800; padding:3px 9px; border-radius:9999px; border:1.5px solid #FC8019; box-shadow:0 3px 10px rgba(0,0,0,0.12); white-space:nowrap; margin-bottom:4px;">
                <span style="color:#FC8019;">★ Drop:</span> ${cleanDestLabel}
              </div>
              <div style="width:22px; height:22px; border-radius:50%; background:#FC8019; color:#FFFFFF; display:flex; align-items:center; justify-content:center; font-size:11px; font-weight:900; border:3px solid #FFFFFF; box-shadow:0 2px 8px rgba(252,128,25,0.4);">★</div>
            `;
            dMarker = new mapboxgl.Marker({ element: dEl, anchor: 'bottom' })
              .setLngLat([trip.destLng, trip.destLat])
              .addTo(map);
            destMarkersRef.current.set(trip.id, dMarker);
          }
        }

        // Include road geometry in bounds as soon as route exists
        if (hasLiveOrAcceptedGps && trip.routeGeometry?.coordinates && Array.isArray(trip.routeGeometry.coordinates)) {
          trip.routeGeometry.coordinates.forEach(([rLng, rLat]: [number, number]) => {
            bounds.extend([rLng, rLat]);
          });
        }
      }
    });

    const selectedTripObj = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips.length === 1 ? trips[0] : null;
    const selectedHasGpsNow = Boolean(
      selectedTripObj &&
        hasValidCoord(selectedTripObj.currentLat, selectedTripObj.currentLng) &&
        Boolean(selectedTripObj.lastPingAt)
    );

    const shouldRefit =
      hasPoints &&
      (!hasFittedInitialBoundsRef.current ||
        (selectedTripId && lastFittedTripIdRef.current !== selectedTripId) ||
        (selectedHasGpsNow && !lastFittedHadGpsRef.current));
    if (shouldRefit) {
      hasFittedInitialBoundsRef.current = true;
      lastFittedTripIdRef.current = selectedTripId || null;
      lastFittedHadGpsRef.current = selectedHasGpsNow;
      map.fitBounds(bounds, {
        padding: { top: 55, bottom: 55, left: 55, right: 55 },
        maxZoom: 12,
        duration: lastFittedTripIdRef.current ? 600 : 0,
      });
    }
  }, [trips, selectedTripId, mapLoaded]);

  const handleRecenterTruck = () => {
    const map = mapRef.current;
    if (!map || trips.length === 0) return;

    const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips[0];
    if (activeTrip) {
      const marker = markersRef.current.get(activeTrip.id);
      const pos: [number, number] | null = marker
        ? [marker.getLngLat().lng, marker.getLngLat().lat]
        : hasValidCoord(activeTrip.currentLat, activeTrip.currentLng)
        ? [activeTrip.currentLng!, activeTrip.currentLat!]
        : hasValidCoord(activeTrip.destLat, activeTrip.destLng)
        ? [activeTrip.destLng, activeTrip.destLat]
        : null;
      if (pos) {
        map.flyTo({
          center: pos,
          zoom: 12.5,
          essential: true,
          duration: 700,
        });
      }
    }
  };

  const handleViewFullRoute = () => {
    const map = mapRef.current;
    if (!map || trips.length === 0) return;

    const bounds = new mapboxgl.LngLatBounds();
    const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips[0];
    if (!activeTrip) return;

    let added = false;
    if (hasValidCoord(activeTrip.originLat, activeTrip.originLng)) {
      bounds.extend([activeTrip.originLng, activeTrip.originLat]);
      added = true;
    }
    if (hasValidCoord(activeTrip.destLat, activeTrip.destLng)) {
      bounds.extend([activeTrip.destLng, activeTrip.destLat]);
      added = true;
    }
    if (hasValidCoord(activeTrip.currentLat, activeTrip.currentLng)) {
      bounds.extend([activeTrip.currentLng!, activeTrip.currentLat!]);
      added = true;
    }
    if (activeTrip.routeGeometry?.coordinates && Array.isArray(activeTrip.routeGeometry.coordinates)) {
      activeTrip.routeGeometry.coordinates.forEach(([rLng, rLat]: [number, number]) => {
        bounds.extend([rLng, rLat]);
        added = true;
      });
    }

    if (added) {
      map.fitBounds(bounds, {
        padding: { top: 55, bottom: 55, left: 55, right: 55 },
        maxZoom: 12,
        duration: 700,
      });
    }
  };

  const toggleStyle = () => {
    const map = mapRef.current;
    if (!map) return;
    if (styleMode === 'day') {
      map.setStyle('mapbox://styles/mapbox/satellite-streets-v12');
      setStyleMode('satellite');
    } else {
      map.setStyle(DEFAULT_MAPBOX_STYLE);
      setStyleMode('day');
    }
  };

  return (
    <div
      className={`relative w-full rounded-2xl overflow-hidden border border-gray-200 bg-[#F8FAFC] shadow-sm ${className}`}
      style={{ height }}
    >
      <style>{`
        @keyframes truckGpsPing {
          0% { transform: translate(-50%, -50%) scale(0.65); opacity: 0.85; }
          70% { transform: translate(-50%, -50%) scale(1.45); opacity: 0.15; }
          100% { transform: translate(-50%, -50%) scale(1.65); opacity: 0; }
        }
      `}</style>

      {/* Light Map Container */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Top-Left Floating White Swiggy/Instamart Pills */}
      <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={handleRecenterTruck}
          className={`${compactMobile ? 'px-2.5 py-1 text-[10.5px]' : 'px-3 py-1.5 text-xs'} rounded-full bg-white/95 hover:bg-white text-gray-800 border border-gray-200/90 shadow-md font-bold inline-flex items-center gap-1 transition cursor-pointer active:scale-95`}
          title="Center on Truck"
        >
          <Crosshair size={compactMobile ? 12 : 14} className="text-[#FC8019]" />
          <span>Recenter</span>
        </button>

        <button
          type="button"
          onClick={handleViewFullRoute}
          className={`${compactMobile ? 'px-2.5 py-1 text-[10.5px]' : 'px-3 py-1.5 text-xs'} rounded-full bg-white/95 hover:bg-white text-gray-800 border border-gray-200/90 shadow-md font-bold inline-flex items-center gap-1 transition cursor-pointer active:scale-95`}
          title="View Full Route"
        >
          <Maximize2 size={compactMobile ? 11 : 13} className="text-[#0C831F]" />
          <span>{compactMobile ? 'Route' : 'Full Route'}</span>
        </button>

        <button
          type="button"
          onClick={toggleStyle}
          className={`${compactMobile ? 'px-2.5 py-1 text-[10.5px]' : 'px-3 py-1.5 text-xs'} rounded-full bg-white/95 hover:bg-white text-gray-800 border border-gray-200/90 shadow-md font-bold inline-flex items-center gap-1 transition cursor-pointer active:scale-95`}
          title="Toggle Satellite / Daylight Map"
        >
          <Layers size={compactMobile ? 11 : 13} className="text-gray-600" />
          <span>{styleMode === 'day' ? 'Satellite' : 'Map'}</span>
        </button>
      </div>

      {/* Bottom-Left Swiggy/Instamart Legend Pill */}
      <div className="absolute bottom-3 left-3 z-10 px-3 py-1.5 rounded-full bg-white/95 backdrop-blur-xs border border-gray-200 text-[10px] font-bold text-gray-700 flex items-center gap-3 shadow-md pointer-events-none">
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-[#0C831F]"></span>
          <span>Completed</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-[#FC8019]"></span>
          <span>Remaining</span>
        </div>
        <div className="flex items-center gap-1 text-[#0C831F]">
          <span className="w-2 h-2 rounded-full bg-[#0C831F] animate-pulse" />
          <span>Live GPS</span>
        </div>
      </div>

      {/* Loading State */}
      {!mapLoaded && !mapError && (
        <div className="absolute inset-0 bg-[#F8FAFC] flex flex-col items-center justify-center text-gray-700 gap-2 z-20">
          <div className="w-8 h-8 border-2 border-[#FC8019] border-t-transparent rounded-full animate-spin"></div>
          <span className="text-xs font-bold text-gray-700">
            Loading Live Delivery Map...
          </span>
        </div>
      )}

      {/* Top-Right Live Speed & Dynamic ETA HUD Pill (hidden in compactMobile where Telemetry bar sits cleanly below map) */}
      {mapLoaded && !compactMobile && (() => {
        const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips.length === 1 ? trips[0] : null;
        if (!activeTrip) return null;
        const hasGps = hasValidCoord(activeTrip.currentLat, activeTrip.currentLng) && Boolean(activeTrip.lastPingAt);
        if (!hasGps) return null;

        const spd = Math.round(Number(activeTrip.currentSpeed || 0));
        const remKm = activeTrip.remainingKm;
        const remMin = activeTrip.remainingMin;
        const etaStr =
          remMin !== null && remMin !== undefined
            ? remMin === 0
              ? 'Arrived'
              : remMin >= 60
              ? `${Math.floor(remMin / 60)}h ${remMin % 60}m`
              : `${remMin}m`
            : '--';

        return (
          <div className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-2xl bg-white/95 backdrop-blur-xs border border-emerald-200 shadow-md flex items-center gap-3 text-[11px] pointer-events-none">
            <div className="flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${spd >= 5 ? 'bg-[#0C831F] animate-ping' : 'bg-[#FC8019]'}`} />
              <span className="font-black text-gray-900 font-mono">{spd} km/h</span>
            </div>
            {remKm !== null && remKm !== undefined && (
              <>
                <span className="text-gray-300">|</span>
                <span className="font-extrabold text-[#0C831F] font-mono">{remKm} km</span>
              </>
            )}
            <span className="text-gray-300">|</span>
            <span className="font-extrabold text-[#EA580C]">
              ETA: {etaStr}{spd >= 5 ? '' : ' (Est.)'}
            </span>
          </div>
        );
      })()}

      {/* Live / Waiting Status Banner */}
      {mapLoaded && (() => {
        const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips.length === 1 ? trips[0] : null;
        if (!activeTrip) return null;
        const hasGps = hasValidCoord(activeTrip.currentLat, activeTrip.currentLng) && Boolean(activeTrip.lastPingAt);
        const isPreTransit = !['IN_TRANSIT', 'DELAYED', 'ARRIVED', 'COMPLETED'].includes(activeTrip.status);
        if (!isPreTransit) return null;

        if (hasGps) {
          return (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
              <div className="px-3.5 py-2 rounded-full bg-white/95 border border-emerald-300 text-gray-900 text-[11px] font-extrabold shadow-lg flex items-center gap-2 whitespace-nowrap">
                <span className="w-2 h-2 rounded-full bg-[#0C831F] animate-pulse" />
                Live Driver Location &amp; Route Active ({activeTrip.status.replace(/_/g, ' ')})
              </div>
            </div>
          );
        }

        return (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <div className="px-3.5 py-2 rounded-full bg-white/95 border border-orange-300 text-gray-900 text-[11px] font-extrabold shadow-lg flex items-center gap-2 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-[#FC8019] animate-pulse" />
              {activeTrip.status === 'ASSIGNED'
                ? 'Vehicle Allotted — Waiting for Driver Location & Accept'
                : activeTrip.status === 'ACCEPTED'
                ? 'Driver Accepted — Waiting for GPS Signal'
                : 'Vehicle Loading — Waiting for GPS Signal'}
            </div>
          </div>
        );
      })()}

      {mapError && (
        <div className="absolute inset-0 bg-[#F8FAFC] flex flex-col items-center justify-center text-gray-800 gap-2 z-20 p-4 text-center">
          <p className="text-xs font-bold text-rose-600">Map error: {mapError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3.5 py-1.5 bg-[#0C831F] hover:bg-[#096b19] text-white rounded-full text-xs font-bold cursor-pointer"
          >
            Retry Map
          </button>
        </div>
      )}
    </div>
  );
};
