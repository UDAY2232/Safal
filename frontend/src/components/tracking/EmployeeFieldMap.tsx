import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import { Crosshair, Layers, Maximize2 } from 'lucide-react';

const DEFAULT_MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';
const DEFAULT_MAPBOX_STYLE =
  import.meta.env.VITE_MAPBOX_STYLE_URL &&
  !import.meta.env.VITE_MAPBOX_STYLE_URL.includes('cmx2vqm6r001101s86wzj82r0')
    ? import.meta.env.VITE_MAPBOX_STYLE_URL
    : 'mapbox://styles/mapbox/navigation-day-v1';

export interface EmployeeFieldSessionMapItem {
  id: string;
  sessionNumber: string;
  employeeId: string;
  employee?: {
    id: string;
    employeeId: string;
    fullName: string;
    phone?: string | null;
    designation?: string | null;
  };
  areaName: string;
  areaLat?: number | null;
  areaLng?: number | null;
  areaRadiusMeters: number;
  assignedAreas?: Array<{
    id: string;
    name: string;
    centerLat?: number | null;
    centerLng?: number | null;
    radiusMeters: number;
  }>;
  status: string;
  currentLat?: number | null;
  currentLng?: number | null;
  currentSpeed?: number | null;
  currentAccuracy?: number | null;
  distanceFromAreaKm?: number | null;
  isInsideAssignedArea: boolean;
  totalDistanceKm?: number;
  lastPingAt?: string | Date | null;
  isLiveNow?: boolean;
  isDelayedGps?: boolean;
  gpsHistory?: Array<{ lat: number; lng: number; accuracy?: number | null; recordedAt?: string | Date }>;
}

interface EmployeeFieldMapProps {
  sessions: EmployeeFieldSessionMapItem[];
  selectedSessionId?: string | null;
  onSelectSession?: (session: EmployeeFieldSessionMapItem) => void;
  heightClass?: string;
}

function hasValidCoord(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    !isNaN(lat) &&
    !isNaN(lng) &&
    !(lat === 0 && lng === 0) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/** Build a smooth 64-point GeoJSON circle polygon for a geofence center & radius in meters. */
function buildCircleGeoJson(centerLng: number, centerLat: number, radiusMeters: number) {
  const points = 64;
  const coords: [number, number][] = [];
  const earthRadius = 6371000;
  const latRad = (centerLat * Math.PI) / 180;
  const lngRad = (centerLng * Math.PI) / 180;
  const angularDist = Math.max(100, radiusMeters) / earthRadius;

  for (let i = 0; i <= points; i++) {
    const bearing = (2 * Math.PI * i) / points;
    const pLat = Math.asin(
      Math.sin(latRad) * Math.cos(angularDist) +
        Math.cos(latRad) * Math.sin(angularDist) * Math.cos(bearing)
    );
    const pLng =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDist) * Math.cos(latRad),
        Math.cos(angularDist) - Math.sin(latRad) * Math.sin(pLat)
      );
    coords.push([(pLng * 180) / Math.PI, (pLat * 180) / Math.PI]);
  }

  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [coords],
    },
  };
}

export const EmployeeFieldMap: React.FC<EmployeeFieldMapProps> = ({
  sessions,
  selectedSessionId,
  onSelectSession,
  heightClass = 'h-[470px] sm:h-[540px]',
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const areaMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const lastCenteredIdRef = useRef<string | null>(null);
  const [styleMode, setStyleMode] = useState<'street' | 'satellite'>('street');
  const [mapLoaded, setMapLoaded] = useState(false);

  const selectedSession =
    (selectedSessionId ? sessions.find((s) => s.id === selectedSessionId) : sessions[0]) || null;

  // Initialize Mapbox once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    if (!DEFAULT_MAPBOX_TOKEN) return;

    mapboxgl.accessToken = DEFAULT_MAPBOX_TOKEN;
    const initialCenter: [number, number] =
      selectedSession && hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)
        ? [selectedSession.currentLng!, selectedSession.currentLat!]
        : selectedSession && hasValidCoord(selectedSession.areaLat, selectedSession.areaLng)
        ? [selectedSession.areaLng!, selectedSession.areaLat!]
        : [79.5941, 17.9689]; // Warangal default

    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: DEFAULT_MAPBOX_STYLE,
      center: initialCenter,
      zoom: 12.5,
      attributionControl: false,
    });

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.on('load', () => setMapLoaded(true));
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      areaMarkersRef.current.forEach((m) => m.remove());
      areaMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Draw allotted territory circle + employee's travelled breadcrumb path
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const layers = ['emp-geofence-fill', 'emp-geofence-outline', 'emp-trail-casing', 'emp-trail-line'];
    layers.forEach((id) => {
      if (map.getLayer(id)) map.removeLayer(id);
    });
    const sources = ['emp-geofence-source', 'emp-trail-source'];
    sources.forEach((id) => {
      if (map.getSource(id)) map.removeSource(id);
    });

    areaMarkersRef.current.forEach((m) => m.remove());
    areaMarkersRef.current = [];

    if (!selectedSession) return;

    // 1. Allotted territory geofence circles (draw ALL areas assigned to this employee)
    const zonesToDraw: Array<{ name: string; lat: number; lng: number; radiusMeters: number }> = [];
    if (Array.isArray(selectedSession.assignedAreas) && selectedSession.assignedAreas.length > 0) {
      for (const a of selectedSession.assignedAreas) {
        if (hasValidCoord(a.centerLat, a.centerLng)) {
          zonesToDraw.push({
            name: a.name,
            lat: a.centerLat!,
            lng: a.centerLng!,
            radiusMeters: a.radiusMeters || 3000,
          });
        }
      }
    }
    if (zonesToDraw.length === 0 && hasValidCoord(selectedSession.areaLat, selectedSession.areaLng)) {
      zonesToDraw.push({
        name: selectedSession.areaName,
        lat: selectedSession.areaLat!,
        lng: selectedSession.areaLng!,
        radiusMeters: selectedSession.areaRadiusMeters || 3000,
      });
    }

    if (zonesToDraw.length > 0) {
      const isOutside = !selectedSession.isInsideAssignedArea;
      const features = zonesToDraw.map((z) => buildCircleGeoJson(z.lng, z.lat, z.radiusMeters));

      map.addSource('emp-geofence-source', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features,
        },
      });

      map.addLayer({
        id: 'emp-geofence-fill',
        type: 'fill',
        source: 'emp-geofence-source',
        paint: {
          'fill-color': isOutside ? '#F59E0B' : '#0C831F',
          'fill-opacity': 0.12,
        },
      });

      map.addLayer({
        id: 'emp-geofence-outline',
        type: 'line',
        source: 'emp-geofence-source',
        paint: {
          'line-color': isOutside ? '#D97706' : '#0C831F',
          'line-width': 2.5,
          'line-dasharray': [3, 2],
          'line-opacity': 0.85,
        },
      });

      zonesToDraw.forEach((z) => {
        const zoneEl = document.createElement('div');
        zoneEl.innerHTML = `
          <div style="background:rgba(255,255,255,0.95);border:2px solid ${isOutside ? '#D97706' : '#0C831F'};border-radius:999px;padding:3px 9px;font-size:10px;font-weight:800;color:#0F172A;box-shadow:0 4px 12px rgba(0,0,0,0.14);white-space:nowrap;">
            📍 Allotted: ${z.name} (${(z.radiusMeters / 1000).toFixed(1)} km)
          </div>
        `;
        const zMarker = new mapboxgl.Marker({ element: zoneEl, anchor: 'bottom' })
          .setLngLat([z.lng, z.lat])
          .addTo(map);
        areaMarkersRef.current.push(zMarker);
      });
    }

    // 2. Travelled route line (cleaned GPS breadcrumbs -> current position)
    let rawHistory = Array.isArray(selectedSession.gpsHistory)
      ? selectedSession.gpsHistory.filter((p) => hasValidCoord(p.lat, p.lng))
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

    const trailCoords: [number, number][] = [];
    for (const p of rawHistory) {
      const last = trailCoords[trailCoords.length - 1];
      if (!last || Math.abs(p.lng - last[0]) + Math.abs(p.lat - last[1]) > 0.0004) {
        trailCoords.push([p.lng, p.lat]);
      }
    }
    if (hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)) {
      trailCoords.push([selectedSession.currentLng!, selectedSession.currentLat!]);
    }

    if (trailCoords.length >= 2) {
      map.addSource('emp-trail-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: trailCoords },
        },
      });

      map.addLayer({
        id: 'emp-trail-casing',
        type: 'line',
        source: 'emp-trail-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 8, 'line-opacity': 0.9 },
      });

      map.addLayer({
        id: 'emp-trail-line',
        type: 'line',
        source: 'emp-trail-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#0C831F', 'line-width': 4.5, 'line-opacity': 0.95 },
      });
    }
  }, [sessions, selectedSession?.id, mapLoaded, styleMode]);

  // Live Employee Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const activeIds = new Set(sessions.map((s) => s.id));
    for (const [id, marker] of markersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    }

    for (const s of sessions) {
      const lat = hasValidCoord(s.currentLat, s.currentLng) ? s.currentLat! : s.areaLat;
      const lng = hasValidCoord(s.currentLat, s.currentLng) ? s.currentLng! : s.areaLng;
      if (!hasValidCoord(lat, lng)) continue;

      const isSelected = selectedSession?.id === s.id;
      const fullName = s.employee?.fullName || 'Field Staff';
      const initials = fullName
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'FE';
      const speed = Math.round(Number(s.currentSpeed || 0));
      const badgeColor = s.isInsideAssignedArea ? '#0C831F' : '#DC2626';

      const existing = markersRef.current.get(s.id);
      if (existing) {
        existing.setLngLat([lng!, lat!]);
        const label = existing.getElement().querySelector('.emp-pill-label');
        if (label) {
          label.textContent = `${fullName.split(' ')[0]} • ${speed > 2 ? `${speed} km/h` : s.isInsideAssignedArea ? 'Inside Area' : 'Outside Area'}`;
        }
        continue;
      }

      const el = document.createElement('div');
      el.style.cursor = 'pointer';
      el.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;gap:3px;">
          <div class="emp-pill-label" style="background:${isSelected ? '#064D2B' : '#FFFFFF'};color:${isSelected ? '#FFFFFF' : '#0F172A'};border:2px solid ${badgeColor};border-radius:999px;padding:2px 8px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,0.18);">
            ${fullName.split(' ')[0]} • ${speed > 2 ? `${speed} km/h` : s.isInsideAssignedArea ? 'Inside Area' : 'Outside Area'}
          </div>
          <div style="width:34px;height:34px;border-radius:999px;background:${badgeColor};color:#FFFFFF;border:3px solid #FFFFFF;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;box-shadow:0 4px 12px rgba(0,0,0,0.28);">
            ${initials}
          </div>
        </div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectSession?.(s);
      });

      const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([lng!, lat!])
        .addTo(map);
      markersRef.current.set(s.id, marker);
    }

    if (selectedSession && lastCenteredIdRef.current !== selectedSession.id) {
      lastCenteredIdRef.current = selectedSession.id;
      const lat = hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)
        ? selectedSession.currentLat!
        : selectedSession.areaLat;
      const lng = hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)
        ? selectedSession.currentLng!
        : selectedSession.areaLng;
      if (hasValidCoord(lat, lng)) {
        map.flyTo({ center: [lng!, lat!], zoom: 13, duration: 850 });
      }
    }
  }, [sessions, selectedSession?.id, mapLoaded]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map || !selectedSession) return;
    const lat = hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)
      ? selectedSession.currentLat!
      : selectedSession.areaLat;
    const lng = hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)
      ? selectedSession.currentLng!
      : selectedSession.areaLng;
    if (hasValidCoord(lat, lng)) {
      map.flyTo({ center: [lng!, lat!], zoom: 13.5, duration: 750 });
    }
  };

  const handleFitAreaAndEmployee = () => {
    const map = mapRef.current;
    if (!map || !selectedSession) return;
    const bounds = new mapboxgl.LngLatBounds();
    let count = 0;
    if (hasValidCoord(selectedSession.currentLat, selectedSession.currentLng)) {
      bounds.extend([selectedSession.currentLng!, selectedSession.currentLat!]);
      count++;
    }
    if (Array.isArray(selectedSession.assignedAreas) && selectedSession.assignedAreas.length > 0) {
      for (const a of selectedSession.assignedAreas) {
        if (hasValidCoord(a.centerLat, a.centerLng)) {
          bounds.extend([a.centerLng!, a.centerLat!]);
          count++;
        }
      }
    } else if (hasValidCoord(selectedSession.areaLat, selectedSession.areaLng)) {
      bounds.extend([selectedSession.areaLng!, selectedSession.areaLat!]);
      count++;
    }
    if (count > 0) {
      map.fitBounds(bounds, { padding: 80, maxZoom: 13.5, duration: 750 });
    }
  };

  const handleToggleStyle = () => {
    const map = mapRef.current;
    if (!map) return;
    const next = styleMode === 'street' ? 'satellite' : 'street';
    setStyleMode(next);
    setMapLoaded(false);
    map.setStyle(next === 'satellite' ? 'mapbox://styles/mapbox/satellite-streets-v12' : DEFAULT_MAPBOX_STYLE);
    map.once('styledata', () => setMapLoaded(true));
  };

  return (
    <div className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-emerald-200 shadow-inner bg-emerald-50/40`}>
      {!DEFAULT_MAPBOX_TOKEN ? (
        <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center text-gray-600 text-xs">
          <strong>Mapbox Token Missing</strong>
          <span>Configure VITE_MAPBOX_ACCESS_TOKEN to view live employee territory map.</span>
        </div>
      ) : (
        <div ref={mapContainerRef} className="w-full h-full" />
      )}

      {/* Top Left Controls */}
      <div className="absolute top-3 left-3 z-10 flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={handleRecenter}
          className="px-3 py-1.5 rounded-full bg-white/95 hover:bg-white text-gray-800 border border-gray-200 shadow-md text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Crosshair size={13} className="text-[#0C831F]" /> Recenter
        </button>
        <button
          type="button"
          onClick={handleFitAreaAndEmployee}
          className="px-3 py-1.5 rounded-full bg-white/95 hover:bg-white text-gray-800 border border-gray-200 shadow-md text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Maximize2 size={13} className="text-[#0C831F]" /> View Area + Staff
        </button>
        <button
          type="button"
          onClick={handleToggleStyle}
          className="px-3 py-1.5 rounded-full bg-white/95 hover:bg-white text-gray-800 border border-gray-200 shadow-md text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Layers size={13} className="text-[#0C831F]" /> {styleMode === 'street' ? 'Satellite' : 'Map'}
        </button>
      </div>

      {/* Bottom Left Legend */}
      <div className="absolute bottom-3 left-3 z-10 bg-white/95 border border-gray-200 rounded-full px-3 py-1.5 shadow-md flex items-center gap-3 text-[11px] font-bold text-gray-700">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#0C831F]" /> Inside Area
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" /> Outside Area
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-[#0C831F]" /> Walk/Ride Trail
        </span>
      </div>
    </div>
  );
};
