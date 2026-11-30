import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import {
  RefreshCw,
  Layers,
  Maximize2,
  Crosshair,
  Compass,
} from 'lucide-react';

const DEFAULT_MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';

const DEFAULT_MAPBOX_STYLE =
  import.meta.env.VITE_MAPBOX_STYLE_URL ||
  'mapbox://styles/mapbox/streets-v12';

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
  lastPingAt?: string | Date | null; // Real GPS timestamp — null means no driver GPS yet
  status: string;
  condition: string;
  plannedDistanceKm?: number | null;
  remainingKm?: number | null;
  remainingMin?: number | null;
  cargoSummary?: string | null;
  routeGeometry?: any; // GeoJSON LineString
}

interface MapboxTruckMapProps {
  trips: TripMapItem[];
  selectedTripId?: string | null;
  onSelectTrip?: (tripId: string) => void;
  className?: string;
  height?: string;
  showAllFleet?: boolean;
  animated?: boolean;
}

/**
 * Great-circle distance between two GPS coordinates in kilometers.
 */
function calculateHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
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

  let brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

/**
 * Smooth angular interpolation to prevent sudden truck snapping around sharp highway nodes.
 */
function lerpAngle(current: number, target: number, t: number): number {
  let diff = (target - current) % 360;
  if (diff < -180) diff += 360;
  if (diff > 180) diff -= 360;
  return current + diff * t;
}

/**
 * Generates the precision Top-Down 360° commercial SAFAL Reefer truck SVG HTML string.
 * Aligns perfectly along road bearing with forward headlights, reefer trailer, and upright HUD registration pill.
 */
function buildSafalTruckSvgHtml(vehicleNumber: string, speedKmH: number = 54): string {
  return `
    <div class="safal-truck-marker-root select-none" style="display: flex; flex-direction: column; align-items: center; justify-content: center; position: relative; width: 64px; height: 96px; cursor: pointer;">
      <!-- Pulsing Emerald GPS Radar Halo -->
      <div class="gps-pulse-beacon" style="position: absolute; left: 50%; top: 50%; width: 56px; height: 56px; transform: translate(-50%, -50%); border-radius: 50%; background: radial-gradient(circle, rgba(16, 185, 129, 0.45) 0%, rgba(16, 185, 129, 0.12) 55%, transparent 75%); border: 1.5px solid rgba(16, 185, 129, 0.65); pointer-events: none; animation: truckGpsPing 2.2s cubic-bezier(0, 0.2, 0.8, 1) infinite; z-index: 2;"></div>

      <!-- Non-rotating Professional Live Telemetry Badge (always upright & readable) -->
      <div class="truck-hud-badge" style="position: absolute; bottom: calc(100% - 6px); left: 50%; transform: translateX(-50%); white-space: nowrap; z-index: 30; pointer-events: none;">
        <div style="background-color: #04331C; color: #FFFFFF; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; font-weight: 900; padding: 2px 9px; border-radius: 9999px; border: 1.5px solid #10B981; box-shadow: 0 4px 12px rgba(0,0,0,0.55); display: flex; align-items: center; gap: 5px;">
          <span style="width: 5px; height: 5px; border-radius: 50%; background-color: #10B981; box-shadow: 0 0 6px #10B981;"></span>
          <span>${vehicleNumber}</span>
          <span style="color: rgba(255,255,255,0.4); font-weight: 400;">•</span>
          <span style="color: #6EE7B7; font-weight: 800;">${speedKmH} KM/H</span>
        </div>
      </div>

      <!-- Rotating Vehicle Body (aligns 100% with road bearing) -->
      <div class="truck-rotating-body" style="width: 32px; height: 82px; display: flex; align-items: center; justify-content: center; transform-origin: 50% 50%; will-change: transform; transition: transform 0.08s linear; z-index: 10;">
        <svg width="32" height="82" viewBox="0 0 32 82" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <!-- Headlight Beam -->
            <linearGradient id="headlightCone" x1="50%" y1="100%" x2="50%" y2="0%">
              <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.6" />
              <stop offset="60%" stopColor="#FEF08A" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#FEF08A" stopOpacity="0" />
            </linearGradient>
            <!-- Trailer Roof -->
            <linearGradient id="trailerRoof" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#E2E8F0" />
              <stop offset="15%" stopColor="#FFFFFF" />
              <stop offset="85%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#CBD5E1" />
            </linearGradient>
            <!-- Emerald Cab -->
            <linearGradient id="cabRoof" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#044D25" />
              <stop offset="25%" stopColor="#0B8746" />
              <stop offset="75%" stopColor="#0B8746" />
              <stop offset="100%" stopColor="#044D25" />
            </linearGradient>
          </defs>

          <!-- Headlight Beams shining forward -->
          <polygon points="8,18 1,0 12,0 11,18" fill="url(#headlightCone)" />
          <polygon points="24,18 31,0 20,0 21,18" fill="url(#headlightCone)" />

          <!-- Soft Ground Drop Shadow -->
          <ellipse cx="16" cy="48" rx="14" ry="32" fill="#000000" fill-opacity="0.38" />

          <!-- Wheels (Top-down view) -->
          <rect x="1.5" y="24" width="3" height="7" rx="1.5" fill="#0F172A" />
          <rect x="27.5" y="24" width="3" height="7" rx="1.5" fill="#0F172A" />
          <rect x="1.5" y="58" width="3" height="8" rx="1.5" fill="#0F172A" />
          <rect x="1.5" y="68" width="3" height="8" rx="1.5" fill="#0F172A" />
          <rect x="27.5" y="58" width="3" height="8" rx="1.5" fill="#0F172A" />
          <rect x="27.5" y="68" width="3" height="8" rx="1.5" fill="#0F172A" />

          <!-- Trailer Chassis & White Reefer Body -->
          <rect x="3.5" y="32" width="25" height="47" rx="2" fill="url(#trailerRoof)" stroke="#94A3B8" stroke-width="0.8" />

          <!-- Trailer Longitudinal Corrugation Ribs -->
          <line x1="7.5" y1="34" x2="7.5" y2="77" stroke="#E2E8F0" stroke-width="0.9" />
          <line x1="11.5" y1="34" x2="11.5" y2="77" stroke="#CBD5E1" stroke-width="0.7" />
          <line x1="20.5" y1="34" x2="20.5" y2="77" stroke="#CBD5E1" stroke-width="0.7" />
          <line x1="24.5" y1="34" x2="24.5" y2="77" stroke="#E2E8F0" stroke-width="0.9" />

          <!-- Front Bulkhead Cooling Unit (Carrier/ThermoKing) -->
          <rect x="6.5" y="31" width="19" height="3.5" rx="1" fill="#475569" stroke="#334155" stroke-width="0.5" />
          <circle cx="16" cy="32.8" r="1.1" fill="#06B6D4" />

          <!-- SAFAL Corporate Brand Mark on Trailer Roof -->
          <g transform="translate(16, 55) scale(0.72)">
            <path d="M 0 -8 C 4 -8, 6 -4, 6 0 C 6 4, 3 8, 0 8 C -3 8, -6 4, -6 0 C -6 -4, -4 -8, 0 -8 Z" fill="#10B981" />
            <path d="M 0 -7 L 0 7" stroke="#047857" stroke-width="0.8" />
            <text x="0" y="14" fill="#064D2B" font-size="7" font-weight="900" font-family="sans-serif" text-anchor="middle" letter-spacing="0.5">SAFAL</text>
          </g>

          <!-- Rear Chrome Bumper & Red Taillights -->
          <rect x="4.5" y="78.5" width="23" height="1.8" rx="0.5" fill="#475569" />
          <rect x="5.5" y="78.8" width="3.5" height="1.2" fill="#EF4444" />
          <rect x="23" y="78.8" width="3.5" height="1.2" fill="#EF4444" />

          <!-- Fifth-Wheel Connection & Side Fuel Tanks -->
          <rect x="12" y="28" width="8" height="4.5" fill="#0F172A" />
          <rect x="4.5" y="28.5" width="2.5" height="3" rx="0.5" fill="#64748B" />
          <rect x="25" y="28.5" width="2.5" height="3" rx="0.5" fill="#64748B" />

          <!-- Emerald Green Aerodynamic Truck Cab -->
          <path d="M 6.5 30 L 6.5 22.5 C 6.5 19.5, 8.5 17.5, 11.5 16.5 L 13.5 15.5 C 14.5 15, 17.5 15, 18.5 15.5 L 20.5 16.5 C 23.5 17.5, 25.5 19.5, 25.5 22.5 L 25.5 30 Z" fill="url(#cabRoof)" stroke="#044D25" stroke-width="0.8" />

          <!-- Curved Tinted Windshield with Glare -->
          <path d="M 8.5 22.5 C 8.5 20.5, 10.5 18.5, 12.5 18 C 14.5 17.5, 17.5 17.5, 19.5 18 C 21.5 18.5, 23.5 20.5, 23.5 22.5 L 22.5 24.5 C 22.5 24.5, 19.5 23.5, 16 23.5 C 12.5 23.5, 9.5 24.5, 9.5 24.5 Z" fill="#0F172A" stroke="#1E293B" stroke-width="0.5" />
          <path d="M 10.5 21.5 C 11.5 20, 13.5 19.2, 15 19 L 14 22.5 Z" fill="#FFFFFF" fill-opacity="0.4" />

          <!-- Cab Roof Fairing Deflector -->
          <path d="M 10.5 25.5 L 12.5 23.5 L 19.5 23.5 L 21.5 25.5 L 20.5 29.5 L 11.5 29.5 Z" fill="#04331C" fill-opacity="0.75" />

          <!-- Side Mirrors -->
          <rect x="3.5" y="20.5" width="2" height="3.5" rx="0.5" fill="#0F172A" />
          <rect x="26.5" y="20.5" width="2" height="3.5" rx="0.5" fill="#0F172A" />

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
  showAllFleet = false,
  animated = true,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const originMarkersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const destMarkersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const hasFittedInitialBoundsRef = useRef(false);
  const lastFittedTripIdRef = useRef<string | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const progressKmRef = useRef<number>(0);
  const smoothedBearingRef = useRef<number>(180);

  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [styleMode, setStyleMode] = useState<'custom' | 'satellite' | 'streets'>('custom');

  // Initialize Mapbox (2D MERCATOR, ZOOM OUT ALLOWED FREELY)
  useEffect(() => {
    if (!mapContainerRef.current) return;

    mapboxgl.accessToken = DEFAULT_MAPBOX_TOKEN;

    try {
      const activeTrip = selectedTripId
        ? trips.find((t) => t.id === selectedTripId)
        : trips[0];

      const initialCenter: [number, number] = activeTrip
        ? [
            (activeTrip.originLng + activeTrip.destLng) / 2,
            (activeTrip.originLat + activeTrip.destLat) / 2,
          ]
        : [77.5, 25.5];

      const map = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: DEFAULT_MAPBOX_STYLE,
        projection: { name: 'mercator' } as any, // 2D FLAT MERCATOR PROJECTION
        center: initialCenter,
        zoom: 5.6,
        minZoom: 1.0, // ALLOWS ZOOM OUT FREELY ("zoon out koda undanivu")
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
          String(e.error.message || '').includes('401') &&
          DEFAULT_MAPBOX_STYLE !== 'mapbox://styles/mapbox/streets-v12'
        ) {
          map.setStyle('mapbox://styles/mapbox/streets-v12');
        }
      });

      mapRef.current = map;

      return () => {
        if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
        map.remove();
        mapRef.current = null;
      };
    } catch (err: any) {
      console.error('[Mapbox] Failed to initialize map:', err);
      setMapError(err.message || 'Could not load map engine');
    }
  }, []);

  // Update Road Polyline Layers (Casing + Initial Route Split)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const layersToRemove = [
      'truck-route-travelled-line',
      'truck-route-remaining-line',
      'truck-route-casing',
      'truck-route-line',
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

    if (!activeTrip || !activeTrip.routeGeometry) return;

    const rawCoords = activeTrip.routeGeometry.coordinates;
    if (!rawCoords || !Array.isArray(rawCoords) || rawCoords.length < 2) return;

    try {
      // 1. Road Underlay Casing Layer
      map.addSource('truck-route-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: activeTrip.routeGeometry,
        },
      });

      map.addLayer({
        id: 'truck-route-casing',
        type: 'line',
        source: 'truck-route-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#142B3D',
          'line-width': 8,
          'line-opacity': 0.35,
        },
      });

      // 2. Remaining Route Layer (High-contrast Yellow/Amber #E6A23C)
      map.addSource('truck-route-remaining-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: rawCoords,
          },
        },
      });

      map.addLayer({
        id: 'truck-route-remaining-line',
        type: 'line',
        source: 'truck-route-remaining-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#E6A23C',
          'line-width': 5,
          'line-opacity': 0.95,
        },
      });

      // 3. Travelled Route Layer (Corporate SAFAL Dark Green #075B3B)
      map.addSource('truck-route-travelled-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [rawCoords[0]],
          },
        },
      });

      map.addLayer({
        id: 'truck-route-travelled-line',
        type: 'line',
        source: 'truck-route-travelled-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#075B3B',
          'line-width': 5.5,
          'line-opacity': 0.98,
        },
      });
    } catch (err) {
      console.warn('[Mapbox] Route layer setup error:', err);
    }
  }, [trips, selectedTripId, mapLoaded]);

  // LIVE TRUCK ANIMATION ENGINE — only animates for IN_TRANSIT trips with real GPS
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !animated) return;

    const activeTrip = selectedTripId
      ? trips.find((t) => t.id === selectedTripId)
      : trips[0];

    // CRITICAL: Only animate if the driver is IN_TRANSIT and has sent real GPS pings
    // Do NOT animate for ASSIGNED/ACCEPTED/LOADING status (no driver GPS yet)
    if (!activeTrip) return;
    if (activeTrip.status !== 'IN_TRANSIT') return;
    if (!activeTrip.lastPingAt) return; // No GPS ping received yet — do not fake movement
    if (!activeTrip.routeGeometry) return;
    const coords: [number, number][] = activeTrip.routeGeometry.coordinates;
    if (!coords || coords.length < 2) return;

    // Use actual GPS position as starting point, NOT fake route progress
    const targetLat = activeTrip.currentLat;
    const targetLng = activeTrip.currentLng;
    if (!targetLat || !targetLng) return; // No real GPS coordinates — no animation
    let closestIdx = 0;
    let minDiff = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const diff = (coords[i][0] - targetLng) ** 2 + (coords[i][1] - targetLat) ** 2;
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = i;
      }
    }

    // Reset progress to the closest point of actual GPS on current trip
    progressKmRef.current = cumDists[closestIdx] || 0;

    let lastTime = performance.now();
    // Visual cruising speed: smoothly advances forward along the highway (~280 km/h visual cruising)
    const cruisingSpeedKmPerSec = 0.08;

    const animateLoop = (time: number) => {
      const dt = (time - lastTime) / 1000;
      lastTime = time;

      if (dt > 0 && dt < 1) {
        progressKmRef.current += cruisingSpeedKmPerSec * dt;
        if (progressKmRef.current >= totalDistKm - 0.5) {
          progressKmRef.current = 0.25 * totalDistKm; // loop gracefully along transit corridor
        }
      }

      const pKm = progressKmRef.current;
      let segIdx = 0;
      while (segIdx < cumDists.length - 2 && cumDists[segIdx + 1] < pKm) {
        segIdx++;
      }

      const segStart = cumDists[segIdx];
      const segEnd = cumDists[segIdx + 1] || segStart + 0.001;
      const ratio = Math.max(0, Math.min(1, (pKm - segStart) / (segEnd - segStart)));

      const curLng = coords[segIdx][0] + (coords[segIdx + 1][0] - coords[segIdx][0]) * ratio;
      const curLat = coords[segIdx][1] + (coords[segIdx + 1][1] - coords[segIdx][1]) * ratio;
      const nextLng = coords[segIdx + 1][0];
      const nextLat = coords[segIdx + 1][1];
      const curBearing = calculateBearing(curLat, curLng, nextLat, nextLng);

      // 1. Update Truck Marker location & realistic top-down 360° road alignment
      const truckMarker = markersRef.current.get(activeTrip.id);
      if (truckMarker) {
        truckMarker.setLngLat([curLng, curLat]);
        const rotatingBody = truckMarker.getElement().querySelector('.truck-rotating-body') as HTMLElement | null;
        if (rotatingBody) {
          smoothedBearingRef.current = lerpAngle(smoothedBearingRef.current, curBearing, 0.12);
          rotatingBody.style.transform = `rotate(${Math.round(smoothedBearingRef.current)}deg)`;
        }
      }

      // 2. Dynamically expand Travelled Green Line behind truck
      const travelledSource = map.getSource('truck-route-travelled-source') as mapboxgl.GeoJSONSource | undefined;
      if (travelledSource) {
        travelledSource.setData({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [...coords.slice(0, segIdx + 1), [curLng, curLat]],
          },
        });
      }

      // 3. Dynamically shrink Remaining Yellow Line in front of truck
      const remainingSource = map.getSource('truck-route-remaining-source') as mapboxgl.GeoJSONSource | undefined;
      if (remainingSource) {
        remainingSource.setData({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [[curLng, curLat], ...coords.slice(segIdx + 1)],
          },
        });
      }

      animFrameRef.current = requestAnimationFrame(animateLoop);
    };

    animFrameRef.current = requestAnimationFrame(animateLoop);

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [trips, selectedTripId, mapLoaded, animated]);

  // Update Static Pins & Initial 2D Bounds Fitting
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const currentTripIds = new Set(trips.map((t) => t.id));

    // Remove obsolete markers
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
      // For bounds calculation: use origin as anchor when no GPS yet
      const hasRealGPS = trip.status === 'IN_TRANSIT' && trip.currentLat && trip.currentLng && trip.lastPingAt;
      const lat = hasRealGPS ? trip.currentLat! : trip.originLat;
      const lng = hasRealGPS ? trip.currentLng! : trip.originLng;
      const isSelected = trip.id === selectedTripId;

      if (!trip.originLat || !trip.originLng) return; // Need at least origin to show

      bounds.extend([trip.originLng, trip.originLat]);
      hasPoints = true;

      // 1. Truck Marker — ONLY show when trip has real GPS pings (not for ASSIGNED status)
      let truckMarker = markersRef.current.get(trip.id);
      if (hasRealGPS && lat && lng) {
        // Create or update truck marker at real GPS position
        if (!truckMarker) {
          const el = document.createElement('div');
          el.className = 'safal-truck-marker cursor-pointer';
          el.style.width = '64px';
          el.style.height = '96px';
          el.style.display = 'flex';
          el.style.flexDirection = 'column';
          el.style.alignItems = 'center';
          el.style.justifyContent = 'center';
          el.style.position = 'relative';

          const speed = Math.round(trip.currentSpeed || 0);
          el.innerHTML = buildSafalTruckSvgHtml(trip.vehicleNumber, speed);

          el.addEventListener('click', () => {
            if (onSelectTrip) onSelectTrip(trip.id);
          });

          truckMarker = new mapboxgl.Marker({ element: el, anchor: 'center' })
            .setLngLat([lng, lat])
            .addTo(map);

          markersRef.current.set(trip.id, truckMarker);
        } else {
          // Update existing marker to real GPS position
          truckMarker.setLngLat([lng, lat]);
          // Update speed display
          const badge = truckMarker.getElement().querySelector('.truck-hud-badge span:last-child') as HTMLElement | null;
          if (badge) badge.textContent = `${Math.round(trip.currentSpeed || 0)} KM/H`;
        }
        bounds.extend([lng, lat]);
      } else if (truckMarker) {
        // No real GPS — remove truck marker so we don't show stale position
        truckMarker.remove();
        markersRef.current.delete(trip.id);
      }

      // 2. Origin & Destination Markers
      if (isSelected || trips.length === 1) {
        // Clean Origin Pin
        if (trip.originLat && trip.originLng) {
          bounds.extend([trip.originLng, trip.originLat]);
          let oMarker = originMarkersRef.current.get(trip.id);
          if (!oMarker) {
            const oEl = document.createElement('div');
            oEl.className = 'origin-pin flex flex-col items-center pointer-events-none';
            oEl.innerHTML = `
              <div class="px-2 py-0.5 rounded bg-white text-[#263238] text-[10px] font-bold shadow-sm border border-[#CFD8DC] whitespace-nowrap mb-1">
                ${trip.originName}
              </div>
              <div class="w-5 h-5 rounded-full bg-[#075B3B] text-white flex items-center justify-center shadow border-2 border-white">
                <div class="w-1.5 h-1.5 rounded-full bg-white"></div>
              </div>
            `;
            oMarker = new mapboxgl.Marker({ element: oEl, anchor: 'bottom' })
              .setLngLat([trip.originLng, trip.originLat])
              .addTo(map);
            originMarkersRef.current.set(trip.id, oMarker);
          }
        }

        // Clean Destination Pin (Single "Hub" label)
        if (trip.destLat && trip.destLng) {
          bounds.extend([trip.destLng, trip.destLat]);
          let dMarker = destMarkersRef.current.get(trip.id);
          if (!dMarker) {
            const cleanDestLabel = trip.destName.replace(/\s+Hub$/i, '').trim() + ' Hub';
            const dEl = document.createElement('div');
            dEl.className = 'dest-pin flex flex-col items-center pointer-events-none';
            dEl.innerHTML = `
              <div class="px-2 py-0.5 rounded bg-[#142B3D] text-white text-[10px] font-bold shadow-sm border border-slate-700 whitespace-nowrap mb-1">
                ${cleanDestLabel}
              </div>
              <div class="w-6 h-6 rounded-full bg-[#142B3D] text-[#E6A23C] flex items-center justify-center shadow-md border-2 border-white font-bold text-xs">
                ★
              </div>
            `;
            dMarker = new mapboxgl.Marker({ element: dEl, anchor: 'bottom' })
              .setLngLat([trip.destLng, trip.destLat])
              .addTo(map);
            destMarkersRef.current.set(trip.id, dMarker);
          }
        }

        // Include road geometry in bounds
        if (trip.routeGeometry?.coordinates && Array.isArray(trip.routeGeometry.coordinates)) {
          trip.routeGeometry.coordinates.forEach(([rLng, rLat]: [number, number]) => {
            bounds.extend([rLng, rLat]);
          });
        }
      }
    });

    // Auto-fit 2D bounds to corridor on initial load OR whenever selected trip changes
    const shouldRefit = hasPoints && (!hasFittedInitialBoundsRef.current || (selectedTripId && lastFittedTripIdRef.current !== selectedTripId));
    if (shouldRefit) {
      hasFittedInitialBoundsRef.current = true;
      lastFittedTripIdRef.current = selectedTripId || null;
      map.fitBounds(bounds, {
        padding: { top: 45, bottom: 45, left: 45, right: 45 },
        maxZoom: 11.5,
        duration: lastFittedTripIdRef.current ? 600 : 0,
      });
    }
  }, [trips, selectedTripId, mapLoaded]);

  // Recenter on Truck
  const handleRecenterTruck = () => {
    const map = mapRef.current;
    if (!map || trips.length === 0) return;

    const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips[0];
    if (activeTrip) {
      const marker = markersRef.current.get(activeTrip.id);
      const pos = marker ? marker.getLngLat() : [activeTrip.currentLng || activeTrip.originLng, activeTrip.currentLat || activeTrip.originLat];
      map.flyTo({
        center: pos as [number, number],
        zoom: 12.5,
        essential: true,
        duration: 700,
      });
    }
  };

  // View Full Route (Fit Origin to Destination)
  const handleViewFullRoute = () => {
    const map = mapRef.current;
    if (!map || trips.length === 0) return;

    const bounds = new mapboxgl.LngLatBounds();
    const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips[0];

    if (activeTrip) {
      if (activeTrip.originLat && activeTrip.originLng) bounds.extend([activeTrip.originLng, activeTrip.originLat]);
      if (activeTrip.destLat && activeTrip.destLng) bounds.extend([activeTrip.destLng, activeTrip.destLat]);
      if (activeTrip.currentLat && activeTrip.currentLng) bounds.extend([activeTrip.currentLng, activeTrip.currentLat]);

      if (activeTrip.routeGeometry?.coordinates && Array.isArray(activeTrip.routeGeometry.coordinates)) {
        activeTrip.routeGeometry.coordinates.forEach(([rLng, rLat]: [number, number]) => {
          bounds.extend([rLng, rLat]);
        });
      }

      map.fitBounds(bounds, {
        padding: { top: 45, bottom: 45, left: 45, right: 45 },
        maxZoom: 11.5,
        duration: 700,
      });
    }
  };

  // Toggle Map Style
  const toggleStyle = () => {
    const map = mapRef.current;
    if (!map) return;
    if (styleMode === 'custom') {
      map.setStyle('mapbox://styles/mapbox/satellite-streets-v12');
      setStyleMode('satellite');
    } else {
      map.setStyle(DEFAULT_MAPBOX_STYLE);
      setStyleMode('custom');
    }
  };

  return (
    <div
      className={`relative w-full rounded-xl overflow-hidden border border-[#CFD8DC] bg-[#F5F7F6] ${className}`}
      style={{ height }}
    >
      {/* Dynamic Keyframes for GPS Radar Halo */}
      <style>{`
        @keyframes truckGpsPing {
          0% { transform: translate(-50%, -50%) scale(0.65); opacity: 0.85; }
          70% { transform: translate(-50%, -50%) scale(1.4); opacity: 0.15; }
          100% { transform: translate(-50%, -50%) scale(1.6); opacity: 0; }
        }
      `}</style>

      {/* 2D Map Container */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* 2D Map Controls (Top-Left) */}
      <div className="absolute top-3 left-3 z-10 flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={handleRecenterTruck}
          className="px-3 py-1.5 rounded-lg bg-white/95 hover:bg-white text-[#263238] border border-[#CFD8DC] shadow-xs text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer active:scale-95"
          title="Center on Truck"
        >
          <Crosshair size={14} className="text-[#075B3B]" />
          <span>Recenter Truck</span>
        </button>

        <button
          type="button"
          onClick={handleViewFullRoute}
          className="px-3 py-1.5 rounded-lg bg-white/95 hover:bg-white text-[#263238] border border-[#CFD8DC] shadow-xs text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer active:scale-95"
          title="View Full Origin-to-Destination Route"
        >
          <Maximize2 size={13} className="text-[#075B3B]" />
          <span>View Full Route</span>
        </button>

        <button
          type="button"
          onClick={toggleStyle}
          className="px-2.5 py-1.5 rounded-lg bg-white/95 hover:bg-white text-[#263238] border border-[#CFD8DC] shadow-xs text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer active:scale-95"
          title="Toggle Satellite / Road"
        >
          <Layers size={13} className="text-[#075B3B]" />
          <span className="capitalize">{styleMode === 'custom' ? 'Satellite' : 'Road'}</span>
        </button>
      </div>

      {/* Legend Badge (Bottom-Left) */}
      <div className="absolute bottom-3 left-3 z-10 px-2.5 py-1 rounded-md bg-white/90 backdrop-blur-xs border border-[#CFD8DC] text-[10px] font-semibold text-[#263238] flex items-center gap-3 shadow-xs pointer-events-none">
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-[#075B3B]"></span>
          <span>Travelled</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-[#E6A23C]"></span>
          <span>Remaining</span>
        </div>
        <div className="flex items-center gap-1 text-[#075B3B] font-mono">
          <span className="w-1.5 h-1.5 rounded-full bg-[#075B3B] animate-ping" />
          <span>Moving</span>
        </div>
      </div>

      {/* Loading & Error States */}
      {!mapLoaded && !mapError && (
        <div className="absolute inset-0 bg-[#F5F7F6] flex flex-col items-center justify-center text-[#263238] gap-2 z-20">
          <div className="w-8 h-8 border-2 border-[#075B3B] border-t-transparent rounded-full animate-spin"></div>
          <span className="text-xs font-semibold text-[#075B3B]">
            Loading SAFAL Road Corridor...
          </span>
        </div>
      )}

      {/* GPS Status Overlay — shown when trip is ASSIGNED but no driver GPS yet */}
      {mapLoaded && (() => {
        const activeTrip = selectedTripId ? trips.find((t) => t.id === selectedTripId) : trips.length === 1 ? trips[0] : null;
        const isAwaitingGPS = activeTrip && activeTrip.status !== 'IN_TRANSIT' && activeTrip.status !== 'COMPLETED' && activeTrip.status !== 'ARRIVED';
        if (!isAwaitingGPS) return null;
        return (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <div className="px-3 py-1.5 rounded-lg bg-amber-50/95 border border-amber-400 text-amber-900 text-[11px] font-bold shadow-md flex items-center gap-2 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              {activeTrip.status === 'ASSIGNED' ? 'Waiting for driver GPS activation' :
               activeTrip.status === 'ACCEPTED' ? 'Driver accepted — awaiting GPS start' :
               activeTrip.status === 'LOADING' ? 'Vehicle loading at origin' :
               `Status: ${activeTrip.status.replace(/_/g, ' ')}`}
            </div>
          </div>
        );
      })()}

      {mapError && (
        <div className="absolute inset-0 bg-[#F5F7F6] flex flex-col items-center justify-center text-[#263238] gap-2 z-20 p-4 text-center">
          <p className="text-xs font-bold text-[#D64545]">Map error: {mapError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1.5 bg-[#075B3B] hover:bg-[#13845B] text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            Retry Map
          </button>
        </div>
      )}
    </div>
  );
};
