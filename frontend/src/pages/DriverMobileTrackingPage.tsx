import React, { useState, useEffect, useRef } from 'react';
import {
  Truck,
  MapPin,
  Navigation,
  CheckCircle2,
  AlertTriangle,
  Play,
  Pause,
  Clock,
  ShieldCheck,
  Camera,
  Upload,
  Phone,
  Battery,
  Gauge,
  ArrowRight,
  Info,
  RefreshCw,
  FileText,
  AlertCircle,
  Check,
  X,
  ExternalLink,
  Milestone,
} from 'lucide-react';
import { api } from '../services/api';
import { MapboxTruckMap, TripMapItem } from '../components/tracking/MapboxTruckMap';

declare global {
  interface Window {
    SafalNativeAndroid?: {
      isNativeApp?: () => boolean;
      startForegroundTracking?: (token: string, apiBase: string) => void;
      stopForegroundTracking?: () => void;
    };
  }
}

interface DriverMobileTrackingPageProps {
  token: string;
}

export const DriverMobileTrackingPage: React.FC<DriverMobileTrackingPageProps> = ({ token }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trip, setTrip] = useState<any>(null);
  const [consentGiven, setConsentGiven] = useState(false);
  const [showConsentModal, setShowConsentModal] = useState(false);

  // Live GPS tracking telemetry state
  const [isTracking, setIsTracking] = useState(false);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [speed, setSpeed] = useState<number | null>(null);
  const [bearing, setBearing] = useState<number | null>(null);
  const [lastPingTime, setLastPingTime] = useState<Date | null>(null);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);

  // GPS Verification & Permission Flow States
  const [permissionState, setPermissionState] = useState<'IDLE' | 'REQUESTING' | 'GRANTED' | 'DENIED' | 'UNAVAILABLE' | 'POOR_ACCURACY'>('IDLE');
  const [permissionErrorMsg, setPermissionErrorMsg] = useState<string>('');
  const [testLocationAccepted, setTestLocationAccepted] = useState(false);

  // Modals & Action Dialogs
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [modalInput, setModalInput] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [showConfirmAction, setShowConfirmAction] = useState<{ action: string; label: string } | null>(null);

  // Delivery Proof state
  const [proofPhotos, setProofPhotos] = useState<File[]>([]);
  const [weighmentSlip, setWeighmentSlip] = useState<File | null>(null);
  const [receivedGrossKg, setReceivedGrossKg] = useState('');
  const [receivedTareKg, setReceivedTareKg] = useState('');
  const [proofRemarks, setProofRemarks] = useState('');

  const watchIdRef = useRef<number | null>(null);
  const pingIntervalRef = useRef<any>(null);
  const wakeLockRef = useRef<any>(null);
  const prevPingRef = useRef<{ lat: number; lng: number; time: number; speedMs: number } | null>(null);
  const isNativeDriverApp = Boolean(window.SafalNativeAndroid?.isNativeApp?.());

  const resolveTrackingApiBase = () => {
    const configured = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
    return configured || `${window.location.origin}/api`;
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3500);
  };

  // 1. Load Trip from token
  const loadTripData = async () => {
    try {
      const res = await api.driverGetTrip(token);
      if (res && res.trip) {
        setTrip(res.trip);
        setConsentGiven(Boolean(res.consentGiven));
        if (res.trip.currentLat && res.trip.currentLng) {
          setLastCoords({ lat: res.trip.currentLat, lng: res.trip.currentLng });
        }
        if (!res.consentGiven && res.trip.status !== 'COMPLETED') {
          setShowConsentModal(true);
        }
      }
    } catch (err: any) {
      console.error('Failed to load driver trip:', err);
      setError(err.message || 'Tracking link is invalid or expired.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTripData();
  }, [token]);

  // Read Battery API status if supported
  useEffect(() => {
    if (typeof navigator !== 'undefined' && (navigator as any).getBattery) {
      (navigator as any).getBattery().then((battery: any) => {
        setBatteryLevel(Math.round(battery.level * 100));
        battery.addEventListener('levelchange', () => {
          setBatteryLevel(Math.round(battery.level * 100));
        });
      }).catch(() => {});
    }
  }, []);

  // 2. Transmit GPS Ping to Backend (with Haversine fallback speed when browser speed is null)
  const transmitGPSPing = async (coords: GeolocationCoordinates) => {
    try {
      const lat = coords.latitude;
      const lng = coords.longitude;
      const acc = coords.accuracy;
      const nowMs = Date.now();

      let spdMs = coords.speed !== null && coords.speed !== undefined && coords.speed > 0.2 ? coords.speed : -1;
      if (spdMs < 0 && prevPingRef.current) {
        const dtSec = (nowMs - prevPingRef.current.time) / 1000;
        if (dtSec >= 2) {
          const R = 6371000;
          const dLat = ((lat - prevPingRef.current.lat) * Math.PI) / 180;
          const dLon = ((lng - prevPingRef.current.lng) * Math.PI) / 180;
          const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos((prevPingRef.current.lat * Math.PI) / 180) *
              Math.cos((lat * Math.PI) / 180) *
              Math.sin(dLon / 2) *
              Math.sin(dLon / 2);
          const distM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          if (distM >= 15) {
            spdMs = Math.min(36, distM / dtSec); // cap ~130 km/h
          } else if (dtSec < 90 && prevPingRef.current.speedMs > 1) {
            spdMs = prevPingRef.current.speedMs * 0.7;
          } else {
            spdMs = 0;
          }
        }
      }
      const effectiveSpeedMs = spdMs >= 0 ? spdMs : 0;
      const brg = coords.heading !== null && coords.heading !== undefined && !isNaN(coords.heading) ? coords.heading : 0;

      prevPingRef.current = { lat, lng, time: nowMs, speedMs: effectiveSpeedMs };
      setLastCoords({ lat, lng });
      setAccuracy(acc);
      setSpeed(effectiveSpeedMs > 0 ? Math.round(effectiveSpeedMs * 3.6) : 0);
      setBearing(brg);
      setLastPingTime(new Date());

      const pingRes = await api.driverPingGPS(token, {
        lat,
        lng,
        accuracy: acc,
        speed: spdMs >= 0 ? spdMs : null,
        bearing: brg,
        batteryLevel,
      });
      if (pingRes && pingRes.speed !== undefined) {
        setSpeed(Math.round(Number(pingRes.speed) || 0));
      }
    } catch (err) {
      console.warn('[Driver GPS Ping] Transmission notice:', err);
    }
  };

  // 3. Start Geolocation Watcher
  const startGPSWatcher = () => {
    if (!navigator.geolocation) {
      alert('Your mobile device does not support GPS Geolocation.');
      return;
    }

    setIsTracking(true);

    // Initial immediate reading
    navigator.geolocation.getCurrentPosition(
      (pos) => transmitGPSPing(pos.coords),
      (err) => console.warn('GPS initial reading notice:', err),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );

    // Continuous watch position
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        transmitGPSPing(pos.coords);
      },
      (err) => {
        console.warn('GPS watch warning:', err);
      },
      {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 10000,
      }
    );

    // Periodic heartbeat ping every 12 seconds
    if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
    pingIntervalRef.current = setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        (pos) => transmitGPSPing(pos.coords),
        () => {},
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
      );
    }, 12000);
  };

  const stopGPSWatcher = () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    try {
      wakeLockRef.current?.release?.();
      wakeLockRef.current = null;
    } catch {}
    setIsTracking(false);
  };

  // Auto-start live GPS tracking + Android Native Foreground Service & Screen Wake Lock
  useEffect(() => {
    const activeStatuses = ['ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING', 'IN_TRANSIT', 'DELAYED'];
    if (trip && activeStatuses.includes(trip.status) && consentGiven) {
      if (!isTracking) {
        startGPSWatcher();
      }
      // Keep native Android foreground GPS alive even when screen locks or driver opens other apps
      try {
        window.SafalNativeAndroid?.startForegroundTracking?.(token, resolveTrackingApiBase());
      } catch {}
      // Request web Screen Wake Lock if supported
      try {
        if ((navigator as any).wakeLock?.request && !wakeLockRef.current) {
          (navigator as any).wakeLock.request('screen').then((sentinel: any) => {
            wakeLockRef.current = sentinel;
          }).catch(() => {});
        }
      } catch {}
    } else if (trip && ['COMPLETED', 'CANCELLED'].includes(trip.status)) {
      try {
        window.SafalNativeAndroid?.stopForegroundTracking?.();
      } catch {}
    }
    return () => {
      stopGPSWatcher();
    };
  }, [trip?.status, consentGiven]);

  // Handle Enable Location & Accept Trip Workflow (Section 5 requirement)
  const handleEnableLocationAndAcceptTrip = async () => {
    if (!navigator.geolocation) {
      setPermissionState('UNAVAILABLE');
      setPermissionErrorMsg('Your browser or mobile device does not support GPS Geolocation.');
      return;
    }

    setPermissionState('REQUESTING');
    setPermissionErrorMsg('');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const acc = pos.coords.accuracy;
          const spd = pos.coords.speed || 0;
          const brg = pos.coords.heading || 0;

          // Check GPS accuracy
          if (acc > 1500) {
            setPermissionState('POOR_ACCURACY');
            setPermissionErrorMsg(`GPS signal is weak (accuracy ±${Math.round(acc)}m). Please step outdoors away from tall obstacles and retry.`);
            return;
          }

          setLastCoords({ lat, lng });
          setAccuracy(acc);
          setSpeed(spd > 0 ? Math.round(spd * 3.6) : 0);
          setBearing(brg);
          setLastPingTime(new Date());

          // 1. Send test location ping to backend
          await api.driverPingGPS(token, {
            lat,
            lng,
            accuracy: acc,
            speed: spd,
            bearing: brg,
            batteryLevel,
          });

          // 2. Record consent
          await api.driverRecordConsent(token);
          setConsentGiven(true);
          try {
            window.SafalNativeAndroid?.startForegroundTracking?.(token, resolveTrackingApiBase());
          } catch {}

          // 3. Accept trip if still in ASSIGNED status
          if (trip.status === 'ASSIGNED') {
            const res = await api.driverPostAction(token, {
              action: 'ACCEPT_TRIP',
              lat,
              lng,
            });
            if (res && res.trip) {
              setTrip(res.trip);
            }
          }

          setTestLocationAccepted(true);
          setPermissionState('GRANTED');
          showToast('✓ GPS Location Activated & Trip Accepted!');
        } catch (err: any) {
          setPermissionState('UNAVAILABLE');
          setPermissionErrorMsg('Could not register test location with SAFAL server: ' + err.message);
        }
      },
      (err) => {
        if (err.code === 1) { // PERMISSION_DENIED
          setPermissionState('DENIED');
          setPermissionErrorMsg('Location permission was denied. Tap the lock/tune icon in your browser address bar, set Location to "Allow", and tap Retry below.');
        } else if (err.code === 2) { // POSITION_UNAVAILABLE
          setPermissionState('UNAVAILABLE');
          setPermissionErrorMsg('Phone location is disabled. Please turn ON device location / GPS in your Android/iPhone settings, then tap Retry.');
        } else { // TIMEOUT
          setPermissionState('UNAVAILABLE');
          setPermissionErrorMsg('GPS location request timed out. Please ensure phone location is enabled and tap Retry.');
        }
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  };

  // Handle Driver Action
  const handleDriverAction = async (action: string, reason?: string) => {
    try {
      setSubmittingAction(true);
      let actionLat = lastCoords?.lat;
      let actionLng = lastCoords?.lng;

      // For START_TRIP, ensure we always capture exact current phone GPS coordinates
      if (action === 'START_TRIP' && (!actionLat || !actionLng)) {
        if (navigator.geolocation) {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 15000,
              maximumAge: 0,
            })
          );
          actionLat = pos.coords.latitude;
          actionLng = pos.coords.longitude;
          setLastCoords({ lat: actionLat, lng: actionLng });
          setAccuracy(pos.coords.accuracy);
          setLastPingTime(new Date());
        }
      }

      const res = await api.driverPostAction(token, {
        action,
        reason,
        lat: actionLat,
        lng: actionLng,
      });
      if (res && res.trip) {
        setTrip(res.trip);
        showToast(`Trip status updated: ${action.replace(/_/g, ' ')}`);
        setActiveModal(null);
        setModalInput('');
        setShowConfirmAction(null);

        if (action === 'START_TRIP') {
          startGPSWatcher();
        } else if (action === 'COMPLETE_TRIP') {
          stopGPSWatcher();
        }
      }
    } catch (err: any) {
      alert('Error updating trip status: ' + err.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  // Submit Delivery Proof
  const handleSubmitDeliveryProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (proofPhotos.length === 0 && !weighmentSlip) {
      alert('Please upload at least one photo of unloaded vehicle or weighment slip.');
      return;
    }

    try {
      setSubmittingAction(true);
      const formData = new FormData();
      proofPhotos.forEach((file) => formData.append('photos', file));
      if (weighmentSlip) formData.append('weighmentSlip', weighmentSlip);
      if (receivedGrossKg) formData.append('receivedGrossKg', receivedGrossKg);
      if (receivedTareKg) formData.append('receivedTareKg', receivedTareKg);
      if (proofRemarks) formData.append('remarks', proofRemarks);

      await api.driverUploadProof(token, formData);
      showToast('Delivery proof and weighment records uploaded successfully.');
      setActiveModal(null);
      await loadTripData();
    } catch (err: any) {
      alert('Upload failed: ' + err.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F7F6] flex flex-col items-center justify-center p-6 text-[#263238]">
        <div className="w-10 h-10 border-3 border-[#075B3B] border-t-transparent rounded-full animate-spin mb-3" />
        <h2 className="text-sm font-bold text-[#075B3B]">Connecting to SAFAL Logistics...</h2>
        <p className="text-xs text-[#546E7A] mt-1">Verifying secure driver tracking authorization</p>
      </div>
    );
  }

  if (error || !trip) {
    return (
      <div className="min-h-screen bg-[#F5F7F6] flex flex-col items-center justify-center p-6 text-center text-[#263238]">
        <div className="w-14 h-14 rounded-full bg-red-50 border border-[#D64545]/30 text-[#D64545] flex items-center justify-center mb-4">
          <AlertTriangle size={28} />
        </div>
        <h2 className="text-lg font-bold text-[#263238]">Tracking Link Unavailable</h2>
        <p className="text-xs text-[#546E7A] max-w-sm mt-1.5">{error || 'Consignment trip record was not found or link has expired.'}</p>
        <div className="mt-5 p-3.5 rounded-lg bg-white border border-[#CFD8DC] text-xs text-[#546E7A] max-w-sm w-full text-left">
          <div className="font-semibold text-[#263238] mb-1">Assistance Required?</div>
          <div>Contact SAFAL Dispatch Control Desk:</div>
          <a href="tel:+919346790251" className="text-[#075B3B] font-bold text-sm mt-0.5 inline-block hover:underline">
            +91 93467 90251
          </a>
        </div>
      </div>
    );
  }

  // Calculate live remaining distance and estimated arrival time
  const calcRemainingKm = (): number => {
    if (trip.status === 'COMPLETED' || trip.status === 'ARRIVED') return 0;
    const destLat = trip.destLat;
    const destLng = trip.destLng;
    const currentLat = lastCoords?.lat || trip.currentLat || trip.originLat;
    const currentLng = lastCoords?.lng || trip.currentLng || trip.originLng;

    if (!destLat || !destLng || !currentLat || !currentLng) {
      return trip.plannedDistanceKm || 0;
    }

    const R = 6371; // Earth's radius in km
    const dLat = ((destLat - currentLat) * Math.PI) / 180;
    const dLon = ((destLng - currentLng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((currentLat * Math.PI) / 180) *
        Math.cos((destLat * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const straightDist = R * c;
    return Math.round(straightDist * 1.25 * 10) / 10; // Road winding factor 1.25
  };

  const remainingDistanceKm = calcRemainingKm();
  const effectiveSpeed = speed && speed > 10 ? speed : 45;
  const remainingHours = remainingDistanceKm ? remainingDistanceKm / effectiveSpeed : 0;
  const etaHours = Math.floor(remainingHours);
  const etaMins = Math.round((remainingHours - etaHours) * 60);
  const estimatedETA =
    remainingDistanceKm === 0
      ? 'Reached Hub'
      : etaHours > 0
      ? `~${etaHours}h ${etaMins}m`
      : `~${etaMins}m`;

  // Build map item — strictly real GPS only, never fake originLat as live truck position
  const mapItem: TripMapItem = {
    id: trip.id,
    tripNumber: trip.tripNumber,
    vehicleNumber: trip.vehicleNumber,
    driverName: trip.driverName,
    driverPhone: trip.driverPhone,
    originName: trip.originName,
    originLat: trip.originLat,
    originLng: trip.originLng,
    destName: trip.destName,
    destLat: trip.destLat,
    destLng: trip.destLng,
    currentLat: lastCoords?.lat ?? trip.currentLat ?? null,
    currentLng: lastCoords?.lng ?? trip.currentLng ?? null,
    currentBearing: bearing ?? trip.currentBearing ?? 0,
    currentSpeed: speed !== null && speed !== undefined ? speed : trip.currentSpeed || 0,
    currentAccuracy: accuracy ?? trip.currentAccuracy ?? 10,
    lastPingAt: lastPingTime || trip.lastPingAt || null,
    status: trip.status,
    condition: trip.condition,
    plannedDistanceKm: trip.plannedDistanceKm,
    remainingKm: remainingDistanceKm,
    cargoSummary: trip.cargoSummary,
    routeGeometry: trip.routeGeometry,
    gpsHistory: trip.gpsHistory || [],
  };

  // Status badge config
  const getStatusBadge = (status: string, condition?: string) => {
    if (condition === 'PAUSED') {
      return { label: 'PAUSED', bg: 'bg-amber-50', text: 'text-[#E6A23C]', border: 'border-[#E6A23C]/40' };
    }
    if (condition === 'BREAKDOWN') {
      return { label: 'BREAKDOWN', bg: 'bg-red-50', text: 'text-[#D64545]', border: 'border-[#D64545]/40' };
    }
    switch (status) {
      case 'ASSIGNED':
        return { label: 'ASSIGNED', bg: 'bg-blue-50', text: 'text-[#142B3D]', border: 'border-blue-200' };
      case 'ACCEPTED':
        return { label: 'TRIP ACCEPTED', bg: 'bg-emerald-50', text: 'text-[#075B3B]', border: 'border-emerald-200' };
      case 'VEHICLE_CONFIRMED':
        return { label: 'VEHICLE CONFIRMED', bg: 'bg-emerald-50', text: 'text-[#075B3B]', border: 'border-emerald-200' };
      case 'LOADING':
        return { label: 'LOADING AT FARM', bg: 'bg-amber-50', text: 'text-[#E6A23C]', border: 'border-amber-200' };
      case 'IN_TRANSIT':
        return { label: 'IN TRANSIT', bg: 'bg-emerald-50', text: 'text-[#075B3B]', border: 'border-emerald-300' };
      case 'DELAYED':
        return { label: 'DELAYED', bg: 'bg-amber-50', text: 'text-[#E6A23C]', border: 'border-amber-300' };
      case 'ARRIVED':
      case 'DELIVERED':
        return { label: 'ARRIVED AT HUB', bg: 'bg-blue-50', text: 'text-[#142B3D]', border: 'border-blue-300' };
      case 'COMPLETED':
        return { label: 'COMPLETED', bg: 'bg-gray-100', text: 'text-[#546E7A]', border: 'border-gray-300' };
      default:
        return { label: status.replace(/_/g, ' '), bg: 'bg-gray-100', text: 'text-[#263238]', border: 'border-gray-300' };
    }
  };

  const statusBadge = getStatusBadge(trip.status, trip.condition);

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#263238] flex flex-col font-sans select-none antialiased">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-3 left-4 right-4 z-50 p-3 rounded-lg bg-[#075B3B] text-white shadow-lg border border-[#13845B] text-center text-xs font-semibold">
          {toastMessage}
        </div>
      )}

      {/* =========================================================================
          1. BRIGHT SWIGGY/INSTAMART STYLE HEADER AND GPS STATUS
         ========================================================================= */}
      <header className="bg-white text-gray-900 px-4 py-3 shadow-xs border-b border-gray-200 sticky top-0 z-30">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          {/* Company Branding & Trip Ref */}
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#FC8019] shrink-0">
              <Truck size={18} />
            </div>
            <div>
              <div className="text-[10px] font-black tracking-wider text-[#0C831F] uppercase leading-none">
                SAFAL LIVE TRIP TRACKER
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-xs font-black text-gray-900 font-mono tracking-tight">
                  {trip.vehicleNumber}
                </span>
                <span className="text-[9px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 font-mono font-bold">
                  {trip.tripNumber}
                </span>
              </div>
            </div>
          </div>

          {/* GPS Connection Status */}
          <div className="flex items-center gap-2">
            {isTracking ? (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-[#0C831F] text-[10px] font-black border border-emerald-200">
                <span className="w-2 h-2 rounded-full bg-[#0C831F] animate-pulse" />
                <span>GPS LIVE</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-50 text-[#FC8019] text-[10px] font-black border border-orange-200">
                <span className="w-2 h-2 rounded-full bg-[#FC8019]" />
                <span>GPS STANDBY</span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-4xl mx-auto w-full p-3 sm:p-5 flex flex-col gap-3.5 flex-1">
        {!isNativeDriverApp && trip.status !== 'COMPLETED' && (
          <div className="bg-emerald-950 text-white rounded-xl p-3 flex items-center justify-between gap-2.5 text-xs shadow-sm">
            <div className="min-w-0">
              <strong className="block font-bold text-emerald-300">Background GPS Tracking Mode</strong>
              <span className="text-[11px] text-emerald-100 block">
                Install SAFAL Driver Android App so GPS keeps running even when your screen locks or you switch apps.
              </span>
            </div>
            <a
              href="/downloads/safal-driver.apk"
              download="safal-driver.apk"
              className="px-3 py-1.5 rounded-lg bg-[#FC8019] hover:bg-[#ea700c] text-white font-black text-[11px] shrink-0 whitespace-nowrap shadow-xs"
            >
              Install APK
            </a>
          </div>
        )}

        {/* =========================================================================
            2. DRIVER AND VEHICLE INFORMATION
           ========================================================================= */}
        <section className="bg-white rounded-xl border border-[#CFD8DC] p-3.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[#546E7A] font-medium">Assigned Driver:</span>
              <strong className="text-[#263238] font-bold">{trip.driverName}</strong>
              <span className="text-[#546E7A] text-[11px]">({trip.driverPhone})</span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#546E7A]">
              <span>Vehicle: <strong className="text-[#075B3B] font-mono font-bold">{trip.vehicleNumber}</strong></span>
              <span>PO / Consignment: <strong className="text-[#263238] font-mono">{trip.consignmentNumber || trip.tripNumber}</strong></span>
            </div>
          </div>
        </section>

        {/* =========================================================================
            3. ORIGIN AND DESTINATION SUMMARY
           ========================================================================= */}
        <section className="bg-white rounded-xl border border-[#CFD8DC] p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            {/* Origin */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#075B3B] uppercase tracking-wide">
                <span className="w-2 h-2 rounded-full bg-[#075B3B]" />
                Origin Point
              </div>
              <div className="text-sm font-bold text-[#263238] truncate mt-0.5">{trip.originName}</div>
              <div className="text-[11px] text-[#546E7A] truncate">{trip.originAddress || 'Farm Loading Bay'}</div>
            </div>

            {/* Road Corridor Indicator with Distance & ETA */}
            <div className="flex flex-col items-center px-2 shrink-0">
              <div className="text-[11px] font-bold text-[#075B3B] font-mono">
                {trip.plannedDistanceKm || '--'} km
              </div>
              <div className="w-16 h-[2px] bg-[#CFD8DC] my-1 relative flex items-center justify-end">
                <div className="w-1.5 h-1.5 border-t-2 border-r-2 border-[#075B3B] rotate-45 mr-0.5" />
              </div>
              <div className="text-[10px] text-[#546E7A]">
                {Math.round((trip.plannedDurationMin || 0) / 60)}h {(trip.plannedDurationMin || 0) % 60}m
              </div>
            </div>

            {/* Destination */}
            <div className="flex-1 min-w-0 text-right">
              <div className="flex items-center justify-end gap-1.5 text-[10px] font-bold text-[#142B3D] uppercase tracking-wide">
                <span className="w-2 h-2 rounded-full bg-[#142B3D]" />
                Destination Hub
              </div>
              <div className="text-sm font-bold text-[#263238] truncate mt-0.5">{trip.destName} Hub</div>
              <div className="text-[11px] text-[#546E7A] truncate">{trip.destAddress || 'SAFAL Receiving Bay'}</div>
            </div>
          </div>

          {/* Commodity Details */}
          <div className="mt-3 pt-2.5 border-t border-[#E0E6E4] flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 text-[#546E7A]">
              <FileText size={13} className="text-[#075B3B]" />
              <span>{trip.cargoSummary || 'Fresh Wholesale Fruits'}</span>
            </div>
            <div className="text-[#075B3B] font-semibold text-xs">
              {trip.totalBoxes ? `${trip.totalBoxes} Boxes Loaded` : 'Consignment Freight'}
            </div>
          </div>
        </section>

        {/* =========================================================================
            4. LARGE 2D MAPBOX ROAD ROUTE (Mercator 2D Projection, No Globe)
           ========================================================================= */}
        <section className="bg-white rounded-xl border border-[#CFD8DC] p-2.5 shadow-xs">
          <div className="flex items-center justify-between px-1 pb-2">
            <span className="text-[11px] font-bold text-[#546E7A] uppercase tracking-wider flex items-center gap-1.5">
              <Navigation size={12} className="text-[#075B3B]" /> 2D Highway Corridor Map
            </span>
            <span className="text-[10px] text-[#546E7A]">
              {trip.originName} ➔ {trip.destName} Hub
            </span>
          </div>

          <div className="rounded-lg overflow-hidden border border-[#CFD8DC]">
            <MapboxTruckMap
              trips={[mapItem]}
              selectedTripId={trip.id}
              height="350px"
            />
          </div>
        </section>

        {/* =========================================================================
            5. VEHICLE TRACKING INFORMATION (Zero Reefer Temperature references)
           ========================================================================= */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {/* Current Speed */}
          <div className="bg-white rounded-xl border border-[#CFD8DC] p-3 text-center shadow-xs">
            <div className="text-[10px] font-semibold uppercase text-[#546E7A] flex items-center justify-center gap-1">
              <Gauge size={12} className="text-[#075B3B]" /> Speed
            </div>
            <div className="text-lg font-bold text-[#263238] font-mono mt-0.5">
              {speed || 0} <span className="text-xs font-normal text-[#546E7A]">km/h</span>
            </div>
          </div>

          {/* GPS Accuracy */}
          <div className="bg-white rounded-xl border border-[#CFD8DC] p-3 text-center shadow-xs">
            <div className="text-[10px] font-semibold uppercase text-[#546E7A] flex items-center justify-center gap-1">
              <Navigation size={12} className="text-[#546E7A]" /> Precision
            </div>
            <div className="text-lg font-bold text-[#263238] font-mono mt-0.5">
              ±{accuracy ? Math.round(accuracy) : 10} <span className="text-xs font-normal text-[#546E7A]">m</span>
            </div>
          </div>

          {/* Distance Remaining */}
          <div className="bg-white rounded-xl border border-[#CFD8DC] p-3 text-center shadow-xs">
            <div className="text-[10px] font-semibold uppercase text-[#546E7A] flex items-center justify-center gap-1">
              <MapPin size={12} className="text-[#E6A23C]" /> Remaining
            </div>
            <div className="text-lg font-bold text-[#263238] font-mono mt-0.5">
              {remainingDistanceKm} <span className="text-xs font-normal text-[#546E7A]">km</span>
            </div>
          </div>

          {/* Estimated Travel Time / Last Update */}
          <div className="bg-white rounded-xl border border-[#CFD8DC] p-3 text-center shadow-xs">
            <div className="text-[10px] font-semibold uppercase text-[#546E7A] flex items-center justify-center gap-1">
              <Clock size={12} className="text-[#075B3B]" /> Est. Time to Hub
            </div>
            <div className="text-xs font-bold text-[#263238] font-mono mt-1">
              {estimatedETA}
            </div>
            <div className="text-[9px] text-[#546E7A] mt-0.5">
              {lastPingTime ? `Synced: ${lastPingTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Awaiting GPS'}
            </div>
          </div>
        </section>

        {/* =========================================================================
            6. CURRENT TRIP STATUS
           ========================================================================= */}
        <section className="bg-white rounded-xl border border-[#CFD8DC] p-3.5 flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] flex items-center justify-center text-[#075B3B] shrink-0">
              <Clock size={16} />
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-[#546E7A]">Current Trip Status</div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${statusBadge.bg} ${statusBadge.text} ${statusBadge.border}`}>
                  {statusBadge.label}
                </span>
                {trip.condition === 'PAUSED' && trip.pauseReason && (
                  <span className="text-[11px] text-[#546E7A]">({trip.pauseReason})</span>
                )}
                {trip.condition === 'DELAYED_GPS' && trip.delayReason && (
                  <span className="text-[11px] text-[#E6A23C]">({trip.delayReason})</span>
                )}
              </div>
            </div>
          </div>

          {batteryLevel !== null && (
            <div className="text-right text-[11px] text-[#546E7A] flex items-center gap-1">
              <Battery size={13} className="text-[#075B3B]" />
              <span>{batteryLevel}% Battery</span>
            </div>
          )}
        </section>

        {/* =========================================================================
            7. DRIVER TRIP MILESTONES (Chronological Audit Timeline)
           ========================================================================= */}
        <section className="bg-white rounded-xl border border-[#CFD8DC] p-4 shadow-xs">
          <div className="flex items-center justify-between pb-2 border-b border-[#E0E6E4]">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#263238] flex items-center gap-1.5">
              <Milestone size={14} className="text-[#075B3B]" /> Trip Milestones &amp; Audit Log
            </h4>
            <span className="text-[10px] text-[#546E7A]">
              {Array.isArray(trip.milestones) ? `${trip.milestones.length} Recorded` : 'Active Log'}
            </span>
          </div>

          <div className="mt-3 flex flex-col gap-2.5">
            {Array.isArray(trip.milestones) && trip.milestones.length > 0 ? (
              trip.milestones.map((m: any, idx: number) => (
                <div key={m.id || idx} className="flex items-start gap-2.5 text-xs">
                  <div className="w-5 h-5 rounded-full bg-emerald-50 border border-emerald-300 text-[#075B3B] flex items-center justify-center shrink-0 mt-0.5">
                    <Check size={11} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <strong className="text-[#263238] font-bold truncate">{m.title}</strong>
                      <span className="text-[10px] text-[#546E7A] font-mono shrink-0">
                        {m.recordedAt ? new Date(m.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    {m.description && <p className="text-[11px] text-[#546E7A] mt-0.5">{m.description}</p>}
                  </div>
                </div>
              ))
            ) : (
              <div className="text-[11px] text-[#546E7A] py-1 text-center">
                Initial trip setup recorded. Milestones update automatically as you progress.
              </div>
            )}
          </div>
        </section>

        {/* =========================================================================
            8. DRIVER ACTION BUTTONS
           ========================================================================= */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#263238] flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-[#075B3B]" /> Driver Operations &amp; Actions
            </h3>
            <span className="text-[10px] text-[#546E7A]">Step-by-step verified action</span>
          </div>

          {/* Phase 1: GPS Permission & Trip Acceptance (Section 5 requirement) */}
          {(trip.status === 'ASSIGNED' || !consentGiven || !lastCoords) && (
            <div className="bg-white rounded-xl border border-emerald-300 p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2 pb-2 border-b border-gray-100">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-[#075B3B] flex items-center justify-center shrink-0">
                  <Navigation size={18} />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-gray-900">Step 1: Enable Location &amp; Accept Trip</h4>
                  <p className="text-[11px] text-gray-500">Live GPS tracking required for authorized highway transit</p>
                </div>
              </div>

              {/* Instructions */}
              <div className="text-[11px] text-gray-600 space-y-1 bg-gray-50 p-2.5 rounded-lg border border-gray-200">
                <p className="font-semibold text-gray-800">Please follow these steps on your phone:</p>
                <ol className="list-decimal ml-4 space-y-0.5 text-gray-700">
                  <li>Turn ON device location / GPS in phone quick settings</li>
                  <li>Tap the button below and tap <strong>Allow</strong> when prompted</li>
                  <li>Keep this browser page open during your trip</li>
                </ol>
              </div>

              {/* Error / Denial Feedback Banner */}
              {permissionErrorMsg && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-900 text-xs flex items-start gap-2">
                  <AlertCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      {permissionState === 'DENIED' ? 'Location Permission Denied' : 'Location Not Available'}
                    </div>
                    <p className="text-[11px] text-red-800">{permissionErrorMsg}</p>
                  </div>
                </div>
              )}

              {/* Verification Success Banner */}
              {testLocationAccepted && lastCoords && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 text-[#075B3B] text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 size={16} />
                  <span>GPS ACTIVATED — Location registered at ±{Math.round(accuracy || 10)}m accuracy</span>
                </div>
              )}

              {/* Primary Action Button */}
              {(!consentGiven || !lastCoords || trip.status === 'ASSIGNED') && (
                <button
                  type="button"
                  onClick={handleEnableLocationAndAcceptTrip}
                  disabled={permissionState === 'REQUESTING'}
                  className="w-full py-3.5 px-4 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer transition active:scale-98 disabled:opacity-50"
                >
                  <Navigation size={16} className={permissionState === 'REQUESTING' ? 'animate-spin' : ''} />
                  {permissionState === 'REQUESTING'
                    ? 'Acquiring & Verifying GPS Position...'
                    : permissionState === 'DENIED' || permissionState === 'UNAVAILABLE' || permissionState === 'POOR_ACCURACY'
                    ? 'Retry Location Permission'
                    : 'ENABLE LOCATION & ACCEPT TRIP'}
                </button>
              )}
            </div>
          )}

          {/* Phase 2: ACCEPTED / LOADING -> START TRIP Condition Check */}
          {(trip.status === 'ACCEPTED' || trip.status === 'VEHICLE_CONFIRMED' || trip.status === 'LOADING') && (
            <div className="flex flex-col gap-2">
              {/* Check condition for START TRIP */}
              {!lastCoords || !consentGiven ? (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center gap-2">
                  <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                  <span>GPS coordinates not registered yet. Tap <strong>Enable Location</strong> above first.</span>
                </div>
              ) : null}

              {trip.status === 'ACCEPTED' && (
                <button
                  type="button"
                  onClick={() => handleDriverAction('CONFIRM_VEHICLE')}
                  disabled={submittingAction}
                  className="w-full py-3 px-4 rounded-lg bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Truck size={15} /> Confirm Vehicle Plate: {trip.vehicleNumber}
                </button>
              )}

              {trip.status === 'VEHICLE_CONFIRMED' && (
                <button
                  type="button"
                  onClick={() => handleDriverAction('START_LOADING')}
                  disabled={submittingAction}
                  className="w-full py-3 px-4 rounded-lg bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Upload size={15} /> Confirm Loading at Farm
                </button>
              )}

              {/* START HIGHWAY TRANSIT — Only enabled when all conditions pass (Section 6) */}
              <button
                type="button"
                onClick={() => handleDriverAction('START_TRIP')}
                disabled={submittingAction || !lastCoords || !consentGiven}
                className="w-full py-3.5 px-4 rounded-lg bg-[#075B3B] hover:bg-[#064e32] disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer transition active:scale-98"
              >
                <Play size={16} fill="currentColor" /> START TRIP (Start Highway Transit)
              </button>
            </div>
          )}

          {/* Active Highway Transit Controls */}
          {(trip.status === 'IN_TRANSIT' || trip.status === 'DELAYED') && (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                {trip.condition === 'PAUSED' ? (
                  <button
                    type="button"
                    onClick={() => handleDriverAction('RESUME_TRIP')}
                    disabled={submittingAction}
                    className="py-3 px-3 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Play size={13} fill="currentColor" /> Resume Transit
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveModal('PAUSE')}
                    disabled={submittingAction}
                    className="py-3 px-3 rounded-lg bg-white border border-[#CFD8DC] hover:bg-gray-50 text-[#263238] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Pause size={13} /> Pause (Rest / Fuel)
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setActiveModal('DELAY')}
                  disabled={submittingAction}
                  className="py-3 px-3 rounded-lg bg-white border border-[#CFD8DC] hover:bg-gray-50 text-[#263238] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Clock size={13} className="text-[#E6A23C]" /> Report Delay
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setActiveModal('BREAKDOWN')}
                  disabled={submittingAction}
                  className="py-3 px-3 rounded-lg bg-red-50 border border-[#D64545]/40 hover:bg-red-100 text-[#D64545] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <AlertTriangle size={13} /> Report Breakdown
                </button>

                <button
                  type="button"
                  onClick={() => setShowConfirmAction({ action: 'ARRIVED', label: 'Confirm Arrival at Hub' })}
                  disabled={submittingAction}
                  className="py-3 px-3 rounded-lg bg-[#142B3D] hover:bg-[#0e1e2b] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <MapPin size={13} /> Arrived at Hub
                </button>
              </div>
            </div>
          )}
        </section>

        {/* =========================================================================
            9. DELIVERY PROOF AND COMPLETION CONTROLS
           ========================================================================= */}
        <section className="flex flex-col gap-2.5">
          {(trip.status === 'ARRIVED' || trip.status === 'DELIVERED') && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setActiveModal('PROOF')}
                disabled={submittingAction}
                className="w-full py-3.5 px-4 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-sm shadow-xs flex items-center justify-center gap-2 cursor-pointer transition active:scale-98"
              >
                <Camera size={16} /> Upload Delivery Proof &amp; Weighment Slip
              </button>

              <button
                type="button"
                onClick={() => setShowConfirmAction({ action: 'COMPLETE_TRIP', label: 'Complete Consignment Trip' })}
                disabled={submittingAction}
                className="w-full py-3.5 px-4 rounded-lg bg-[#142B3D] hover:bg-[#0e1e2b] text-white font-bold text-sm shadow-xs flex items-center justify-center gap-2 cursor-pointer transition active:scale-98"
              >
                <CheckCircle2 size={16} /> Complete Trip &amp; Close Tracking
              </button>
            </div>
          )}

          {trip.status === 'COMPLETED' && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-center flex flex-col items-center gap-1.5 shadow-xs">
              <div className="w-10 h-10 rounded-full bg-emerald-100 text-[#075B3B] flex items-center justify-center">
                <CheckCircle2 size={24} />
              </div>
              <h4 className="text-sm font-bold text-[#075B3B]">Trip Completed Successfully</h4>
              <p className="text-xs text-[#546E7A] max-w-sm">
                Consignment has been delivered at {trip.destName} Hub and GPS tracking is officially closed. Thank you!
              </p>
            </div>
          )}
        </section>

        {/* Emergency Helpline & Footer */}
        <footer className="mt-auto pt-4 pb-2 border-t border-[#CFD8DC] text-center text-xs text-[#546E7A] flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-1.5">
            <Phone size={13} className="text-[#075B3B]" />
            <span>SAFAL 24x7 Logistics Control Desk:</span>
            <a href="tel:+919346790251" className="text-[#075B3B] font-bold hover:underline">
              +91 93467 90251
            </a>
          </div>
          <div className="text-[10px] text-[#546E7A]">
            SAFAL EXPORT AND IMPORT PVT LTD &copy; {new Date().getFullYear()} &bull; Professional Cold-Chain Fleet Telemetry
          </div>
        </footer>
      </main>

      {/* Confirmation Dialog Modal */}
      {showConfirmAction && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-white border border-[#CFD8DC] rounded-xl p-5 shadow-xl flex flex-col gap-3">
            <h3 className="text-sm font-bold text-[#263238]">Please Confirm Action</h3>
            <p className="text-xs text-[#546E7A] leading-relaxed">
              Are you sure you want to proceed with: <strong className="text-[#075B3B]">{showConfirmAction.label}</strong>?
            </p>
            <div className="flex items-center gap-2 pt-2 border-t border-[#E0E6E4]">
              <button
                type="button"
                onClick={() => handleDriverAction(showConfirmAction.action)}
                disabled={submittingAction}
                className="flex-1 py-2.5 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-xs cursor-pointer"
              >
                {submittingAction ? 'Processing...' : 'Yes, Confirm'}
              </button>
              <button
                type="button"
                onClick={() => setShowConfirmAction(null)}
                className="px-4 py-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] hover:bg-gray-100 text-[#546E7A] font-semibold text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GPS Consent Modal */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-[#CFD8DC] rounded-xl p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center gap-3 pb-2 border-b border-[#E0E6E4]">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 text-[#075B3B] flex items-center justify-center shrink-0 border border-emerald-100">
                <Navigation size={20} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#263238]">Location Permission Required</h3>
                <p className="text-[11px] text-[#546E7A]">SAFAL Highway Fleet Telemetry</p>
              </div>
            </div>

            <div className="text-xs text-[#546E7A] space-y-2 leading-relaxed">
              <p>
                To provide accurate mandi arrival times and verify highway transit, SAFAL requests GPS coordinates from your device during this consignment trip.
              </p>
              <div className="p-2.5 bg-[#F5F7F6] rounded-lg border border-[#CFD8DC] text-[11px] space-y-1">
                <div className="flex items-start gap-1.5 text-[#263238]">
                  <Check size={12} className="text-[#075B3B] shrink-0 mt-0.5" />
                  <span>Tracking is active ONLY during the consignment trip.</span>
                </div>
                <div className="flex items-start gap-1.5 text-[#263238]">
                  <Check size={12} className="text-[#075B3B] shrink-0 mt-0.5" />
                  <span>Automatically stops once delivery is completed.</span>
                </div>
                <div className="flex items-start gap-1.5 text-[#263238]">
                  <Check size={12} className="text-[#075B3B] shrink-0 mt-0.5" />
                  <span>Enables rapid support during breakdown or delay.</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-[#E0E6E4]">
              <button
                type="button"
                onClick={() => {
                  setShowConsentModal(false);
                  handleEnableLocationAndAcceptTrip();
                }}
                disabled={submittingAction}
                className="w-full py-2.5 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 size={16} /> Allow GPS Access &amp; Proceed
              </button>
              <button
                type="button"
                onClick={() => setShowConsentModal(false)}
                className="w-full py-2 rounded-lg bg-white border border-[#CFD8DC] hover:bg-gray-50 text-[#546E7A] font-semibold text-xs cursor-pointer"
              >
                Decide Later
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Action Dialog Modal (Pause / Delay / Breakdown) */}
      {(activeModal === 'PAUSE' || activeModal === 'DELAY' || activeModal === 'BREAKDOWN') && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-[#CFD8DC] rounded-xl p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#E0E6E4]">
              <h3 className="text-sm font-bold text-[#263238]">
                {activeModal === 'PAUSE' && 'Pause Highway Transit'}
                {activeModal === 'DELAY' && 'Report Transit Delay'}
                {activeModal === 'BREAKDOWN' && 'Emergency Breakdown Alert'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setActiveModal(null);
                  setModalInput('');
                }}
                className="text-[#546E7A] hover:text-[#263238] p-1 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <p className="text-xs text-[#546E7A]">
              {activeModal === 'PAUSE' && 'Enter reason for stopping (e.g. Dinner, Fuel, Driver Rest, Toll Plaza):'}
              {activeModal === 'DELAY' && 'Describe the delay condition (e.g. Traffic Congestion, Checkpoint, Weather):'}
              {activeModal === 'BREAKDOWN' && 'Describe vehicle mechanical issue (e.g. Tyre puncture, Engine overheating, Transmission issue):'}
            </p>

            <input
              type="text"
              value={modalInput}
              onChange={(e) => setModalInput(e.target.value)}
              placeholder="Enter brief description..."
              className="w-full p-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] text-[#263238] text-xs focus:ring-1 focus:ring-[#075B3B] focus:bg-white outline-none"
            />

            <div className="flex items-center gap-2 pt-2 border-t border-[#E0E6E4]">
              <button
                type="button"
                onClick={() =>
                  handleDriverAction(
                    activeModal === 'PAUSE' ? 'PAUSE_TRIP' : activeModal === 'DELAY' ? 'REPORT_DELAY' : 'REPORT_BREAKDOWN',
                    modalInput
                  )
                }
                disabled={submittingAction || !modalInput.trim()}
                className="flex-1 py-2.5 rounded-lg bg-[#075B3B] hover:bg-[#064e32] disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
              >
                Submit Report
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModal(null);
                  setModalInput('');
                }}
                className="px-4 py-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] hover:bg-gray-100 text-[#546E7A] font-semibold text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Upload Delivery Proof Modal */}
      {activeModal === 'PROOF' && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmitDeliveryProof}
            className="max-w-md w-full bg-white border border-[#CFD8DC] rounded-xl p-5 shadow-2xl flex flex-col gap-3 my-auto max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#E0E6E4]">
              <h3 className="text-sm font-bold text-[#263238] flex items-center gap-2">
                <Camera size={16} className="text-[#075B3B]" /> Upload Delivery Proof
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="text-[#546E7A] hover:text-[#263238] p-1 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[#263238] font-bold mb-1">
                  1. Unloaded Truck Photos (Multiple) *
                </label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  capture="environment"
                  onChange={(e) => {
                    if (e.target.files) setProofPhotos(Array.from(e.target.files));
                  }}
                  className="w-full text-xs text-[#546E7A] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#075B3B] file:text-white cursor-pointer"
                />
                {proofPhotos.length > 0 && (
                  <span className="text-[11px] text-[#075B3B] font-medium mt-1 block">
                    {proofPhotos.length} photo(s) selected
                  </span>
                )}
              </div>

              <div>
                <label className="block text-[#263238] font-bold mb-1">
                  2. Mandi Weighment Scale Slip (Optional)
                </label>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  capture="environment"
                  onChange={(e) => {
                    if (e.target.files?.[0]) setWeighmentSlip(e.target.files[0]);
                  }}
                  className="w-full text-xs text-[#546E7A] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#13845B] file:text-white cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[#263238] font-bold mb-1">Gross Weight (kg)</label>
                  <input
                    type="number"
                    value={receivedGrossKg}
                    onChange={(e) => setReceivedGrossKg(e.target.value)}
                    placeholder="e.g. 18500"
                    className="w-full p-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] text-[#263238] text-xs outline-none focus:bg-white focus:ring-1 focus:ring-[#075B3B]"
                  />
                </div>
                <div>
                  <label className="block text-[#263238] font-bold mb-1">Tare Weight (kg)</label>
                  <input
                    type="number"
                    value={receivedTareKg}
                    onChange={(e) => setReceivedTareKg(e.target.value)}
                    placeholder="e.g. 6200"
                    className="w-full p-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] text-[#263238] text-xs outline-none focus:bg-white focus:ring-1 focus:ring-[#075B3B]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[#263238] font-bold mb-1">Remarks / Unloading Note</label>
                <input
                  type="text"
                  value={proofRemarks}
                  onChange={(e) => setProofRemarks(e.target.value)}
                  placeholder="e.g. Boxes unloaded safely in warehouse"
                  className="w-full p-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] text-[#263238] text-xs outline-none focus:bg-white focus:ring-1 focus:ring-[#075B3B]"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-[#E0E6E4]">
              <button
                type="submit"
                disabled={submittingAction}
                className="flex-1 py-2.5 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-xs shadow-xs cursor-pointer"
              >
                {submittingAction ? 'Uploading Proofs...' : 'Submit Delivery Proof'}
              </button>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-4 py-2.5 rounded-lg bg-[#F5F7F6] border border-[#CFD8DC] hover:bg-gray-100 text-[#546E7A] font-semibold text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
