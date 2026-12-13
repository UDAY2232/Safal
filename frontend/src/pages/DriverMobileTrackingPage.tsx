import React, { useState, useEffect, useRef } from 'react';
import {
  Truck,
  MapPin,
  Navigation,
  CheckCircle2,
  AlertTriangle,
  Play,
  Clock,
  ShieldCheck,
  Phone,
  Battery,
  Gauge,
  FileText,
  AlertCircle,
  Check,
  Milestone,
} from 'lucide-react';
import { api } from '../services/api';
import { MapboxTruckMap, TripMapItem } from '../components/tracking/MapboxTruckMap';

declare global {
  interface Window {
    SafalNativeAndroid?: {
      isNativeApp?: () => boolean;
      hasLocationPermission?: () => boolean;
      hasAllTimeLocation?: () => boolean;
      isDeviceLocationEnabled?: () => boolean;
      openLocationSettings?: () => void;
      requestAllTimeLocation?: () => void;
      startForegroundTracking?: (token: string, apiBase: string) => void;
      stopForegroundTracking?: () => void;
      clearSavedToken?: () => void;
    };
    onSafalNativePermissionResult?: (fgGranted: boolean, bgGranted: boolean, locationEnabled?: boolean) => void;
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

  // Live GPS tracking telemetry state
  const [isTracking, setIsTracking] = useState(false);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [speed, setSpeed] = useState<number | null>(null);
  const [bearing, setBearing] = useState<number | null>(null);
  const [lastPingTime, setLastPingTime] = useState<Date | null>(null);
  const [lastServerSyncAt, setLastServerSyncAt] = useState<Date | null>(null);
  const [pingSyncStatus, setPingSyncStatus] = useState<'IDLE' | 'SYNCING' | 'SYNCED' | 'ERROR'>('IDLE');
  const [pingErrorMsg, setPingErrorMsg] = useState<string | null>(null);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);

  // GPS Verification & Permission Flow States
  const [permissionState, setPermissionState] = useState<'IDLE' | 'REQUESTING' | 'GRANTED' | 'DENIED' | 'UNAVAILABLE' | 'POOR_ACCURACY'>('IDLE');
  const [permissionErrorMsg, setPermissionErrorMsg] = useState<string>('');
  const [submittingAction, setSubmittingAction] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [showConfirmAction, setShowConfirmAction] = useState<{ action: string; label: string } | null>(null);
  const [hasAllTimeLocation, setHasAllTimeLocation] = useState<boolean>(() =>
    Boolean(window.SafalNativeAndroid?.hasAllTimeLocation?.())
  );
  const [deviceLocationOff, setDeviceLocationOff] = useState<boolean>(() => {
    const isNative = Boolean(window.SafalNativeAndroid?.isNativeApp?.());
    if (isNative && typeof window.SafalNativeAndroid?.isDeviceLocationEnabled === 'function') {
      return !window.SafalNativeAndroid.isDeviceLocationEnabled();
    }
    return false;
  });

  const watchIdRef = useRef<number | null>(null);
  const pingIntervalRef = useRef<any>(null);
  const wakeLockRef = useRef<any>(null);
  const autoActivatedRef = useRef<boolean>(false);
  const prevPingRef = useRef<{ lat: number; lng: number; time: number; speedMs: number } | null>(null);
  const isNativeDriverApp = Boolean(window.SafalNativeAndroid?.isNativeApp?.());

  const resolveTrackingApiBase = () => {
    const configured = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
    if (!configured) return `${window.location.origin}/api`;
    return configured.endsWith('/api') ? configured : `${configured}/api`;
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
        if (res.trip.lastPingAt) {
          const srvTime = new Date(res.trip.lastPingAt);
          if (!isNaN(srvTime.getTime())) {
            setLastServerSyncAt((prev) => (prev && prev.getTime() > srvTime.getTime() ? prev : srvTime));
          }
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
    if (isNativeDriverApp && token) {
      api.driverReportApkStatus(token, 'APK_ACTIVE').catch(() => {});
    }
    const syncTimer = setInterval(loadTripData, 30000);
    return () => clearInterval(syncTimer);
  }, [token]);

  // Listen for native Android "Allow all the time" & Location toggle changes and auto-start GPS
  useEffect(() => {
    window.onSafalNativePermissionResult = (fgGranted: boolean, bgGranted: boolean, locationEnabled?: boolean) => {
      setHasAllTimeLocation(bgGranted);
      if (typeof locationEnabled === 'boolean') {
        setDeviceLocationOff(!locationEnabled);
      }
      if (fgGranted && locationEnabled !== false && trip && trip.status !== 'COMPLETED' && trip.status !== 'CANCELLED') {
        handleOneTapStartTrip();
      }
    };
    return () => {
      window.onSafalNativePermissionResult = undefined;
    };
  }, [trip?.id, trip?.status]);

  // Auto-start immediately inside SAFAL Driver APK when location & permission are already ON
  useEffect(() => {
    if (!trip || trip.status === 'COMPLETED' || trip.status === 'CANCELLED') return;
    if (autoActivatedRef.current) return;
    const isLocEnabled =
      typeof window.SafalNativeAndroid?.isDeviceLocationEnabled === 'function'
        ? window.SafalNativeAndroid.isDeviceLocationEnabled()
        : true;
    setDeviceLocationOff(!isLocEnabled);
    const needsStart = !['IN_TRANSIT', 'DELAYED', 'ARRIVED', 'DELIVERED', 'COMPLETED'].includes(trip.status) || !consentGiven;
    if (needsStart && isNativeDriverApp && isLocEnabled && window.SafalNativeAndroid?.hasLocationPermission?.()) {
      autoActivatedRef.current = true;
      handleOneTapStartTrip();
    }
  }, [trip?.id, trip?.status, consentGiven]);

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

      // Update local GPS sensor preview; never mark "Synced" until server returns 2xx
      setLastCoords({ lat, lng });
      setAccuracy(acc);
      setSpeed(effectiveSpeedMs > 0 ? Math.round(effectiveSpeedMs * 3.6) : 0);
      setBearing(brg);
      setPingSyncStatus((prev) => (prev === 'ERROR' ? 'ERROR' : 'SYNCING'));

      const pingRes = await api.driverPingGPS(token, {
        lat,
        lng,
        accuracy: acc,
        speed: spdMs >= 0 ? spdMs : null,
        bearing: brg,
        batteryLevel,
        source: isNativeDriverApp ? 'ANDROID_APK' : 'BROWSER',
      });
      const syncedNow = new Date();
      prevPingRef.current = { lat, lng, time: nowMs, speedMs: effectiveSpeedMs };
      setLastPingTime(syncedNow);
      setLastServerSyncAt(syncedNow);
      setPingSyncStatus('SYNCED');
      setPingErrorMsg(null);
      if (pingRes && pingRes.speed !== undefined) {
        setSpeed(Math.round(Number(pingRes.speed) || 0));
      }
    } catch (err: any) {
      console.warn('[Driver GPS Ping] Transmission failed:', err);
      setPingSyncStatus('ERROR');
      setPingErrorMsg(err?.message || 'Unable to sync GPS with SAFAL server — check internet & retry.');
    }
  };

  const handleManualSyncGps = () => {
    try {
      window.SafalNativeAndroid?.startForegroundTracking?.(token, resolveTrackingApiBase());
    } catch {}
    if (!navigator.geolocation) {
      showToast('Phone GPS is not available on this browser.');
      return;
    }
    setPingSyncStatus('SYNCING');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await transmitGPSPing(pos.coords);
        showToast('Fresh GPS reading transmitted to SAFAL Live Map!');
      },
      (err) => {
        setPingSyncStatus('ERROR');
        setPingErrorMsg(err?.message || 'Turn ON Location in phone quick settings and tap Retry.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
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
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 3000 }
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

  const acquireScreenWakeLock = () => {
    try {
      if ((navigator as any).wakeLock?.request && !wakeLockRef.current) {
        (navigator as any).wakeLock.request('screen').then((sentinel: any) => {
          wakeLockRef.current = sentinel;
          sentinel?.addEventListener?.('release', () => {
            wakeLockRef.current = null;
          });
        }).catch(() => {});
      }
    } catch {}
  };

  // Auto-start live GPS tracking + Android Native Foreground Service & Screen Wake Lock + Visibility Recovery
  useEffect(() => {
    const activeStatuses = ['ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING', 'IN_TRANSIT', 'DELAYED'];
    const isActiveTrip = Boolean(trip && activeStatuses.includes(trip.status) && consentGiven);

    if (isActiveTrip) {
      if (!isTracking) {
        startGPSWatcher();
      }
      // Keep native Android foreground GPS alive even when screen locks or driver opens other apps
      try {
        window.SafalNativeAndroid?.startForegroundTracking?.(token, resolveTrackingApiBase());
      } catch {}
      acquireScreenWakeLock();
    } else if (trip && ['COMPLETED', 'CANCELLED'].includes(trip.status)) {
      try {
        window.SafalNativeAndroid?.stopForegroundTracking?.();
      } catch {}
    }

    const handleResumeOrOnline = () => {
      if (!isActiveTrip) return;
      if (isNativeDriverApp && typeof window.SafalNativeAndroid?.isDeviceLocationEnabled === 'function') {
        setDeviceLocationOff(!window.SafalNativeAndroid.isDeviceLocationEnabled());
      }
      if (document.visibilityState === 'visible') {
        acquireScreenWakeLock();
      }
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setDeviceLocationOff(false);
            transmitGPSPing(pos.coords);
          },
          (err) => {
            if (err.code === 2) setDeviceLocationOff(true);
          },
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
        );
      }
    };

    document.addEventListener('visibilitychange', handleResumeOrOnline);
    window.addEventListener('focus', handleResumeOrOnline);
    window.addEventListener('pageshow', handleResumeOrOnline);
    window.addEventListener('online', handleResumeOrOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleResumeOrOnline);
      window.removeEventListener('focus', handleResumeOrOnline);
      window.removeEventListener('pageshow', handleResumeOrOnline);
      window.removeEventListener('online', handleResumeOrOnline);
      stopGPSWatcher();
    };
  }, [trip?.status, consentGiven]);

  // ONE-TAP START: Check Location ON -> capture GPS -> consent -> start IN_TRANSIT + Screen-Off service in 1 click
  const handleOneTapStartTrip = async () => {
    if (isNativeDriverApp && typeof window.SafalNativeAndroid?.isDeviceLocationEnabled === 'function') {
      const locOn = window.SafalNativeAndroid.isDeviceLocationEnabled();
      setDeviceLocationOff(!locOn);
      if (!locOn) {
        setPermissionState('UNAVAILABLE');
        setPermissionErrorMsg('Phone Location is OFF! Turn ON Location so live tracking can stay active.');
        window.SafalNativeAndroid.openLocationSettings?.();
        return;
      }
    }

    if (isNativeDriverApp && !window.SafalNativeAndroid?.hasLocationPermission?.()) {
      try {
        window.SafalNativeAndroid?.requestAllTimeLocation?.();
      } catch {}
    }

    if (!navigator.geolocation) {
      setPermissionState('UNAVAILABLE');
      setPermissionErrorMsg('Your mobile device does not support GPS Geolocation.');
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

          if (acc > 1500) {
            setPermissionState('POOR_ACCURACY');
            setPermissionErrorMsg(`GPS signal is weak (±${Math.round(acc)}m). Step outdoors and tap Start again.`);
            return;
          }

          setDeviceLocationOff(false);
          setLastCoords({ lat, lng });
          setAccuracy(acc);
          setSpeed(spd > 0 ? Math.round(spd * 3.6) : 0);
          setBearing(brg);
          setPingSyncStatus('SYNCING');

          await api.driverPingGPS(token, {
            lat,
            lng,
            accuracy: acc,
            speed: spd,
            bearing: brg,
            batteryLevel,
            source: isNativeDriverApp ? 'ANDROID_APK' : 'BROWSER',
          });
          const syncedNow = new Date();
          prevPingRef.current = { lat, lng, time: Date.now(), speedMs: spd > 0 ? spd : 0 };
          setLastPingTime(syncedNow);
          setLastServerSyncAt(syncedNow);
          setPingSyncStatus('SYNCED');
          setPingErrorMsg(null);

          await api.driverRecordConsent(token);
          setConsentGiven(true);

          try {
            window.SafalNativeAndroid?.startForegroundTracking?.(token, resolveTrackingApiBase());
          } catch {}

          // Immediately transition directly to IN_TRANSIT in 1 tap (no separate Accept / Step 2 needed)
          if (!['IN_TRANSIT', 'DELAYED', 'ARRIVED', 'DELIVERED', 'COMPLETED'].includes(trip?.status || '')) {
            const res = await api.driverPostAction(token, {
              action: 'START_TRIP',
              lat,
              lng,
            });
            if (res && res.trip) {
              setTrip(res.trip);
            }
          }

          startGPSWatcher();
          acquireScreenWakeLock();
          setPermissionState('GRANTED');
          showToast('Live Tracking Started — Keep phone Location ON!');
        } catch (err: any) {
          setPermissionState('UNAVAILABLE');
          setPermissionErrorMsg('Could not connect to SAFAL server: ' + err.message);
        }
      },
      (err) => {
        if (err.code === 1) {
          setPermissionState('DENIED');
          setPermissionErrorMsg('Location permission denied. Tap Start Live Tracking and select Allow.');
        } else if (err.code === 2) {
          setDeviceLocationOff(true);
          setPermissionState('UNAVAILABLE');
          setPermissionErrorMsg('Phone Location is OFF! Turn ON Location in quick settings and tap Retry.');
        } else {
          setPermissionState('UNAVAILABLE');
          setPermissionErrorMsg('GPS timed out. Keep Location ON and tap Retry.');
        }
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  };

  // Handle Step 2 (START_TRIP) & Step 3 (COMPLETE_TRIP)
  const handleDriverAction = async (action: string) => {
    try {
      setSubmittingAction(true);
      let actionLat = lastCoords?.lat;
      let actionLng = lastCoords?.lng;

      if (action === 'START_TRIP' && (!actionLat || !actionLng) && navigator.geolocation) {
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

      const res = await api.driverPostAction(token, {
        action,
        lat: actionLat,
        lng: actionLng,
      });
      if (res && res.trip) {
        setTrip(res.trip);
        setShowConfirmAction(null);

        if (action === 'START_TRIP') {
          startGPSWatcher();
          showToast('Trip Started — Live route & speed tracking active!');
        } else if (action === 'COMPLETE_TRIP') {
          stopGPSWatcher();
          try {
            window.SafalNativeAndroid?.stopForegroundTracking?.();
          } catch {}
          showToast('Trip Completed — Tracking closed cleanly.');
        }
      }
    } catch (err: any) {
      alert('Error updating trip status: ' + err.message);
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
        {isNativeDriverApp && (
          <button
            type="button"
            onClick={() => window.SafalNativeAndroid?.clearSavedToken?.()}
            className="mt-4 px-5 py-2.5 rounded-xl bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-xs shadow-sm cursor-pointer"
          >
            Enter Mobile Number / Find New Trip
          </button>
        )}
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
            {pingSyncStatus === 'ERROR' ? (
              <button
                type="button"
                onClick={handleManualSyncGps}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 text-[10px] font-black border border-rose-300 cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping" />
                <span>SYNC ERROR · RETRY</span>
              </button>
            ) : isTracking ? (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-[#0C831F] text-[10px] font-black border border-emerald-200">
                <span className="w-2 h-2 rounded-full bg-[#0C831F] animate-pulse" />
                <span>{pingSyncStatus === 'SYNCING' ? 'SYNCING GPS...' : 'GPS LIVE'}</span>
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
        {pingSyncStatus === 'ERROR' && pingErrorMsg && (
          <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-xl p-3 flex items-center justify-between gap-2.5 text-xs shadow-xs">
            <div className="min-w-0 flex items-start gap-2">
              <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
              <div>
                <strong className="block font-bold">Location Not Synced to SAFAL Server</strong>
                <span className="text-[11px] text-rose-800 block">{pingErrorMsg}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleManualSyncGps}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] shrink-0 cursor-pointer"
            >
              Sync Now
            </button>
          </div>
        )}
        {deviceLocationOff && trip.status !== 'COMPLETED' && (
          <div className="bg-amber-50 border-2 border-amber-400 text-amber-950 rounded-xl p-3 flex items-center justify-between gap-2.5 text-xs shadow-sm">
            <div className="min-w-0 flex items-start gap-2">
              <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong className="block font-black">Phone Location is OFF!</strong>
                <span className="text-[11px] text-amber-900 block">
                  Keep phone Location ON so SAFAL tracks your truck even when screen is off.
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (isNativeDriverApp && window.SafalNativeAndroid?.openLocationSettings) {
                  window.SafalNativeAndroid.openLocationSettings();
                } else {
                  handleOneTapStartTrip();
                }
              }}
              className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] shrink-0 cursor-pointer"
            >
              Turn ON Location
            </button>
          </div>
        )}
        {!isNativeDriverApp && trip.status !== 'COMPLETED' && (
          <div className="bg-emerald-950 text-white rounded-2xl p-4 flex flex-col gap-3 text-xs shadow-md border border-emerald-700/60">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-black uppercase tracking-wider text-emerald-300 mb-1">
                  Zero Login • Instant Trip Dashboard
                </span>
                <strong className="block font-bold text-sm text-white">
                  Install SAFAL Driver App (Always-On GPS)
                </strong>
                <span className="text-[11px] text-emerald-100/90 block mt-0.5 leading-snug">
                  Tap Install below → open Driver App → tap <strong>&ldquo;Allow all the time&rdquo;</strong> Location ONCE. Your trip opens automatically with zero login and tracks smoothly even when app is closed.
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <a
                href={`/api/tracking/driver/${encodeURIComponent(token)}/download-apk`}
                download="safal-driver.apk"
                onClick={() => {
                  try {
                    navigator.clipboard?.writeText?.(window.location.href).catch(() => {});
                  } catch {}
                  api.driverReportApkStatus(token, 'DOWNLOAD_CLICKED').catch(() => {});
                }}
                className="py-2.5 px-3 rounded-xl bg-[#FC8019] hover:bg-[#ea700c] text-white font-black text-xs text-center shadow-xs"
              >
                1. Install Driver App
              </a>
              <a
                href={`intent://safalexports.com/track/${encodeURIComponent(token)}#Intent;scheme=https;package=com.safalexports.driver;S.browser_fallback_url=${encodeURIComponent(`${window.location.origin}/api/tracking/driver/${encodeURIComponent(token)}/download-apk`)};end`}
                className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs text-center shadow-xs"
              >
                2. Open Driver App
              </a>
            </div>
          </div>
        )}

        {/* =========================================================================
            1.5 ONE-TAP DRIVER TRACKING CONTROL
           ========================================================================= */}
        {(() => {
          const isStarted = ['IN_TRANSIT', 'DELAYED', 'ARRIVED', 'DELIVERED', 'COMPLETED'].includes(trip.status);
          const isCompleted = trip.status === 'COMPLETED';
          return (
            <section className="bg-white rounded-xl border border-[#CFD8DC] p-4 shadow-xs flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-[#E0E6E4] pb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#263238] flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-[#075B3B]" /> One-Tap Live Tracking
                </h3>
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                  isCompleted
                    ? 'bg-emerald-100 text-[#075B3B]'
                    : isStarted
                    ? 'bg-emerald-100 text-[#0C831F]'
                    : 'bg-orange-100 text-[#EA580C]'
                }`}>
                  {isCompleted ? 'Completed' : isStarted ? 'Live Tracking Active' : 'Tap Start to Begin'}
                </span>
              </div>

              {permissionErrorMsg && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-900 text-xs flex items-start gap-2">
                  <AlertCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
                  <p className="text-[11px]">{permissionErrorMsg}</p>
                </div>
              )}

              {!isStarted && !isCompleted && (
                <button
                  type="button"
                  onClick={handleOneTapStartTrip}
                  disabled={permissionState === 'REQUESTING' || submittingAction}
                  className="w-full py-4 px-4 rounded-xl bg-[#075B3B] hover:bg-[#064e32] text-white font-black text-base shadow-md flex items-center justify-center gap-2.5 cursor-pointer transition active:scale-98 disabled:opacity-50"
                >
                  <Play size={20} fill="currentColor" className={permissionState === 'REQUESTING' ? 'animate-pulse' : ''} />
                  {permissionState === 'REQUESTING'
                    ? 'ACTIVATING GPS & STARTING...'
                    : 'START LIVE TRACKING'}
                </button>
              )}

              {isStarted && !isCompleted && (
                <div className="space-y-2.5">
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#075B3B] font-bold">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#0C831F] animate-pulse shrink-0" />
                      <span>
                        {isNativeDriverApp
                          ? 'Screen-Off Background GPS Active — Keep Location ON'
                          : 'Live GPS Active — Keep Location ON'}
                      </span>
                    </div>
                  </div>

                  {isNativeDriverApp && !hasAllTimeLocation && (
                    <button
                      type="button"
                      onClick={() => window.SafalNativeAndroid?.requestAllTimeLocation?.()}
                      className="w-full py-2.5 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Navigation size={14} className="text-amber-700" />
                      Allow Background GPS (&quot;Allow all the time&quot;)
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setShowConfirmAction({
                        action: 'COMPLETE_TRIP',
                        label: `Complete Trip & Close Tracking at ${trip.destName}`,
                      })
                    }
                    disabled={submittingAction}
                    className="w-full py-3.5 px-4 rounded-xl bg-[#142B3D] hover:bg-[#0e1e2b] disabled:opacity-40 text-white font-black text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer transition active:scale-98"
                  >
                    <CheckCircle2 size={17} />
                    COMPLETE TRIP (REACHED HUB)
                  </button>
                </div>
              )}

              {isCompleted && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-center flex flex-col items-center gap-1">
                  <div className="w-9 h-9 rounded-full bg-emerald-100 text-[#075B3B] flex items-center justify-center">
                    <CheckCircle2 size={20} />
                  </div>
                  <h4 className="text-sm font-bold text-[#075B3B]">Trip Completed Successfully</h4>
                  <p className="text-xs text-[#546E7A]">
                    Delivered at {trip.destName} Hub. GPS tracking is closed. Thank you!
                  </p>
                  {isNativeDriverApp && (
                    <button
                      type="button"
                      onClick={() => window.SafalNativeAndroid?.clearSavedToken?.()}
                      className="mt-2 px-4 py-2 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-xs cursor-pointer"
                    >
                      Find Next Trip / Enter Mobile No.
                    </button>
                  )}
                </div>
              )}
            </section>
          );
        })()}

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
            <div className={`text-[9px] mt-0.5 font-semibold ${pingSyncStatus === 'ERROR' ? 'text-rose-600' : 'text-[#546E7A]'}`}>
              {pingSyncStatus === 'ERROR'
                ? 'Sync failed · Retrying'
                : lastServerSyncAt
                ? `Synced: ${lastServerSyncAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : lastPingTime
                ? `Synced: ${lastPingTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'Awaiting GPS'}
            </div>
            {trip.status !== 'COMPLETED' && trip.status !== 'CANCELLED' && (
              <button
                type="button"
                onClick={handleManualSyncGps}
                className="mt-1 px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-[#075B3B] border border-emerald-200 text-[9px] font-bold cursor-pointer"
              >
                Force Sync GPS
              </button>
            )}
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
            <h3 className="text-sm font-bold text-[#263238]">Confirm Complete Trip</h3>
            <p className="text-xs text-[#546E7A] leading-relaxed">
              <strong className="text-[#075B3B]">{showConfirmAction.label}</strong>?
            </p>
            <div className="flex items-center gap-2 pt-2 border-t border-[#E0E6E4]">
              <button
                type="button"
                onClick={() => handleDriverAction(showConfirmAction.action)}
                disabled={submittingAction}
                className="flex-1 py-2.5 rounded-lg bg-[#075B3B] hover:bg-[#064e32] text-white font-bold text-xs cursor-pointer"
              >
                {submittingAction ? 'Completing...' : 'Yes, Complete Trip'}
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
    </div>
  );
};
