import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  X,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  MapPin,
  Clock,
  Compass,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';

export const OFFICIAL_OFFICE_LOCATION = {
  name: 'SAFAL Head Office (Sri Sri Sri Ford Service)',
  address: 'Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda, Telangana – 506011',
  latitude: 18.0094182,
  longitude: 79.5793840,
  allowedRadiusMeters: 100,
  googleMapsUrl: 'https://www.google.com/maps?q=18.0094182,79.5793840',
};

export interface GpsLocationData {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  workplaceLocationId?: string;
  workplaceName?: string;
  distanceMeters?: number;
}

interface AttendancePhotoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (photoBase64: string, location: string, gpsData?: GpsLocationData) => Promise<void>;
  isSubmitting: boolean;
  type?: 'in' | 'out';
}

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Earth radius in meters
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export const AttendancePhotoModal: React.FC<AttendancePhotoModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting,
  type = 'in',
}) => {
  const { user } = useAuth();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [currentTimeStr, setCurrentTimeStr] = useState('');

  // GPS State
  const [gpsStatus, setGpsStatus] = useState<'locating' | 'ready' | 'error' | 'denied'>('locating');
  const [coords, setCoords] = useState<{ latitude: number; longitude: number; accuracy: number } | null>(null);
  const [distanceToOffice, setDistanceToOffice] = useState<number | null>(null);
  const [isInGeofence, setIsInGeofence] = useState<boolean | null>(null);
  const [isAccuracyPoor, setIsAccuracyPoor] = useState<boolean>(false);
  const [serverOffice, setServerOffice] = useState<any>(OFFICIAL_OFFICE_LOCATION);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Update clock string for live watermark preview
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const time = now.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
      const date = now.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      setCurrentTimeStr(`${date} · ${time} IST`);
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Fetch official workplace geofences from backend
  useEffect(() => {
    if (!isOpen) return;
    api
      .getWorkplaces()
      .then((res) => {
        if (res?.officialOfficeLocation) {
          setServerOffice(res.officialOfficeLocation);
        }
      })
      .catch((err) => console.warn('Could not fetch workplaces:', err));
  }, [isOpen]);

  // Request fresh high-accuracy GPS position
  const requestGpsPosition = () => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      return;
    }

    setGpsStatus('locating');
    setCoords(null);
    setDistanceToOffice(null);
    setIsInGeofence(null);
    setIsAccuracyPoor(false);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        setCoords({ latitude, longitude, accuracy });
        setGpsStatus('ready');

        // Check GPS accuracy (max allowed: 100 meters)
        const accuracyPoor = accuracy > 100;
        setIsAccuracyPoor(accuracyPoor);

        // Always compare employee GPS coordinates against the fixed company location:
        // Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda (18.0094182, 79.5793840)
        const officeLat = Number(serverOffice?.latitude || OFFICIAL_OFFICE_LOCATION.latitude);
        const officeLng = Number(serverOffice?.longitude || OFFICIAL_OFFICE_LOCATION.longitude);
        const radius = Number(serverOffice?.allowedRadiusMeters || OFFICIAL_OFFICE_LOCATION.allowedRadiusMeters || 100);

        const dist = calculateDistance(latitude, longitude, officeLat, officeLng);
        setDistanceToOffice(dist);
        setIsInGeofence(dist <= radius && !accuracyPoor);
      },
      (err) => {
        console.warn('High-accuracy GPS error:', err);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          return;
        }
        // Fallback once to network/low-accuracy indoors inside Android WebView
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const { latitude, longitude, accuracy } = pos.coords;
            setCoords({ latitude, longitude, accuracy });
            setGpsStatus('ready');
            const accuracyPoor = accuracy > 150;
            setIsAccuracyPoor(accuracyPoor);
            const officeLat = Number(serverOffice?.latitude || OFFICIAL_OFFICE_LOCATION.latitude);
            const officeLng = Number(serverOffice?.longitude || OFFICIAL_OFFICE_LOCATION.longitude);
            const radius = Number(serverOffice?.allowedRadiusMeters || OFFICIAL_OFFICE_LOCATION.allowedRadiusMeters || 100);
            const dist = calculateDistance(latitude, longitude, officeLat, officeLng);
            setDistanceToOffice(dist);
            setIsInGeofence(dist <= radius && !accuracyPoor);
          },
          (fallbackErr) => {
            console.warn('Fallback GPS error:', fallbackErr);
            setGpsStatus(fallbackErr.code === fallbackErr.PERMISSION_DENIED ? 'denied' : 'error');
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 15000 }
        );
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  };

  // Start webcam and GPS when modal opens
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setCapturedPhoto(null);
      setCameraError(null);
      setCoords(null);
      return;
    }

    startCamera();
    requestGpsPosition();

    return () => {
      stopCamera();
    };
  }, [isOpen]);

  const startCamera = async () => {
    setCameraError(null);
    try {
      const bridge = (window as any).SafalFieldBridge;
      if (bridge?.requestCameraPermission) {
        bridge.requestCameraPermission();
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera access not supported by your browser');
      }
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      setStream(mediaStream);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
    } catch (err: any) {
      console.warn('Webcam permission error:', err);
      // Requirement 5: Camera permission is required for attendance verification.
      setCameraError('Camera permission is required for attendance verification.');
    }
  };

  const stopCamera = () => {
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      setStream(null);
    }
  };

  /**
   * Stamps real-time timestamp, staff name, GPS coordinates, and workplace geofence info
   * directly onto the fresh captured selfie (strictly live camera).
   */
  const stampPhotoWatermark = (imageElement: HTMLVideoElement): string => {
    const canvas = document.createElement('canvas');
    const width = 640;
    const height = 480;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    // Draw the live camera frame
    ctx.drawImage(imageElement, 0, 0, width, height);

    // Draw dark translucent banner at bottom for tamper-proof watermark
    const bannerHeight = 100;
    ctx.fillStyle = 'rgba(6, 45, 25, 0.92)';
    ctx.fillRect(0, height - bannerHeight, width, bannerHeight);

    // Accent line above banner (Green if verified, Amber if outside)
    ctx.fillStyle = isInGeofence ? '#10B981' : '#EF4444';
    ctx.fillRect(0, height - bannerHeight, width, 4);

    // Header: Brand & Timestamp
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('SAFAL EXPORT AND IMPORT PVT LTD', 16, height - 74);

    ctx.fillStyle = '#6EE7B7';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`📅 ${currentTimeStr}`, 16, height - 56);

    // Staff Info & Punch Type
    const staffId = user?.employee?.employeeId || user?.accountantProfile?.accountantId || 'STAFF';
    ctx.fillStyle = '#F3F4F6';
    ctx.font = '11px sans-serif';
    ctx.fillText(
      `👤 ${user?.name || 'Employee'} (${staffId}) · ${type === 'in' ? 'OFFICE IN (ARRIVAL)' : 'OFFICE OUT (DEPARTURE)'}`,
      16,
      height - 38
    );

    // GPS Details: Coords, Accuracy & Distance to Ford Service Pin
    ctx.fillStyle = coords ? (isInGeofence ? '#A7F3D0' : '#FECACA') : '#D1D5DB';
    ctx.font = '10px monospace';
    const gpsText = coords
      ? `📍 GPS: ${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)} (±${Math.round(coords.accuracy)}m) · ${distanceToOffice ?? 0}m from Sri Sri Sri Ford Service`
      : '📍 GPS: Locating Device Coordinates...';
    ctx.fillText(gpsText, 16, height - 16);

    // Right-hand verification badge
    ctx.textAlign = 'right';
    ctx.fillStyle = isInGeofence ? '#10B981' : '#EF4444';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(isInGeofence ? '✔ GEOFENCE VERIFIED (<=100m)' : '✖ OUTSIDE GEOFENCE (>100m)', width - 16, height - 70);

    ctx.fillStyle = '#A7F3D0';
    ctx.font = '10px sans-serif';
    ctx.fillText('Sri Sri Sri Ford Service, Hanamkonda', width - 16, height - 50);

    return canvas.toDataURL('image/jpeg', 0.92);
  };

  const handleCaptureFromVideo = () => {
    if (!videoRef.current) return;
    const stamped = stampPhotoWatermark(videoRef.current);
    setCapturedPhoto(stamped);
    stopCamera();
  };

  const handleRetake = () => {
    setCapturedPhoto(null);
    startCamera();
  };

  const handleConfirmSubmit = async () => {
    if (!capturedPhoto || !isInGeofence) return;

    const locationName = `${serverOffice?.name || OFFICIAL_OFFICE_LOCATION.name} (GPS Verified ${distanceToOffice}m)`;

    const gpsData: GpsLocationData = {
      latitude: coords?.latitude,
      longitude: coords?.longitude,
      accuracy: coords?.accuracy,
      workplaceLocationId: serverOffice?.id,
      workplaceName: serverOffice?.name || OFFICIAL_OFFICE_LOCATION.name,
      distanceMeters: distanceToOffice ?? undefined,
    };

    await onSubmit(capturedPhoto, locationName, gpsData);
    onClose();
  };

  if (!isOpen) return null;

  // Compute status message in accordance with Section 5 requirements
  let statusMessage = '';
  let statusBadgeTone = 'blue';

  if (gpsStatus === 'denied' || gpsStatus === 'error') {
    statusMessage = 'Please enable device location to continue.';
    statusBadgeTone = 'rose';
  } else if (gpsStatus === 'locating') {
    statusMessage = 'Acquiring high-accuracy GPS coordinates...';
    statusBadgeTone = 'blue';
  } else if (isAccuracyPoor) {
    statusMessage = 'Unable to verify your location accurately. Please retry outdoors.';
    statusBadgeTone = 'amber';
  } else if (isInGeofence) {
    statusMessage = 'Location verified. You can mark attendance.';
    statusBadgeTone = 'green';
  } else {
    statusMessage = 'Attendance denied. You must be physically present at the approved SAFAL office location.';
    statusBadgeTone = 'rose';
  }

  return (
    <div className="modal-backdrop">
      <div className="modal !w-[680px] max-w-[96vw] max-h-[94vh] flex flex-col p-4 sm:p-6 overflow-hidden">
        {/* Header */}
        <div className="modal-header pb-3 border-b border-gray-100 flex-shrink-0">
          <div>
            <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold uppercase tracking-wider mb-1">
              <Camera size={15} />
              <span>{type === 'in' ? 'Exact GPS Geofencing · Office In' : 'Exact GPS Geofencing · Office Out'}</span>
            </div>
            <h2 className="text-xl font-extrabold text-gray-900">
              {type === 'in' ? 'Record Arrival (Office In)' : 'Record Departure (Office Out)'}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Attendance is strictly restricted to <strong>100 metres</strong> within Sri Sri Sri Ford Service, Kakatiya Colony, Hanamkonda.
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 p-1.5 rounded-lg hover:bg-gray-100 transition"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content Body */}
        <div className="overflow-y-auto flex-1 py-3 space-y-3 text-xs">
          {/* Reference Location Info Card */}
          <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-xl flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <MapPin size={16} className="text-emerald-700 shrink-0" />
              <div className="truncate">
                <span className="font-bold text-emerald-950 block truncate">
                  Approved Location: {OFFICIAL_OFFICE_LOCATION.name}
                </span>
                <span className="text-[11px] text-emerald-800">
                  {OFFICIAL_OFFICE_LOCATION.address} (Radius: 100m)
                </span>
              </div>
            </div>
            <a
              href={OFFICIAL_OFFICE_LOCATION.googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100 transition inline-flex items-center gap-1 shrink-0"
              title="Open office pin on Google Maps"
            >
              <span>Map Pin</span>
              <ExternalLink size={11} />
            </a>
          </div>

          {/* Section 5: Exact Attendance Restriction Banner */}
          <div
            className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              statusBadgeTone === 'green'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : statusBadgeTone === 'amber'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : statusBadgeTone === 'rose'
                ? 'bg-rose-50 border-rose-300 text-rose-950'
                : 'bg-blue-50 border-blue-200 text-blue-900'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white shrink-0 mt-0.5 ${
                  statusBadgeTone === 'green'
                    ? 'bg-emerald-600'
                    : statusBadgeTone === 'amber'
                    ? 'bg-amber-500'
                    : statusBadgeTone === 'rose'
                    ? 'bg-rose-600'
                    : 'bg-blue-600'
                }`}
              >
                {gpsStatus === 'locating' ? (
                  <RefreshCw size={16} className="animate-spin" />
                ) : isInGeofence ? (
                  <ShieldCheck size={18} />
                ) : (
                  <ShieldAlert size={18} />
                )}
              </div>
              <div>
                <div className="font-black text-sm flex items-center gap-2 flex-wrap">
                  <span>{statusMessage}</span>
                  {coords && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full font-mono bg-white/80 border border-current">
                      GPS Accuracy: ±{Math.round(coords.accuracy)}m
                    </span>
                  )}
                </div>
                <div className="text-[11px] mt-1 space-y-0.5 opacity-90">
                  {coords ? (
                    <div>
                      <span>Your GPS: <b>{coords.latitude.toFixed(6)}, {coords.longitude.toFixed(6)}</b></span>
                      {distanceToOffice !== null && (
                        <span className="ml-2">
                          · Distance from Office: <b className={isInGeofence ? 'text-emerald-800' : 'text-rose-700'}>{distanceToOffice} metres</b> (Max: 100m)
                        </span>
                      )}
                    </div>
                  ) : (
                    <span>Requesting high-accuracy device GPS coordinates...</span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={requestGpsPosition}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white shadow-xs border border-gray-300 hover:bg-gray-50 flex items-center justify-center gap-1.5 transition shrink-0 self-start sm:self-center"
              title="Refresh GPS Position"
            >
              <Compass size={13} />
              <span>Retry GPS</span>
            </button>
          </div>

          {/* Viewport / Live Selfie Camera Frame (Strictly Live Camera, No File Upload) */}
          <div className="relative w-full aspect-4/3 max-h-[320px] bg-black rounded-2xl overflow-hidden border-2 border-emerald-700/40 shadow-inner flex items-center justify-center">
            {capturedPhoto ? (
              <img
                src={capturedPhoto}
                alt="Captured Live Office Selfie"
                className="w-full h-full object-cover"
              />
            ) : cameraError ? (
              <div className="p-6 text-center text-white space-y-3 max-w-md">
                <AlertTriangle size={36} className="text-amber-400 mx-auto" />
                <p className="text-sm font-bold text-rose-300">{cameraError}</p>
                <p className="text-xs text-gray-300">
                  To prevent unauthorized proxy attendance, old gallery photo uploads are not permitted. Please allow camera access in your browser and click retry.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      (window as any).SafalFieldBridge?.requestCameraPermission?.();
                    } catch {}
                    setTimeout(() => startCamera(), 300);
                  }}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs shadow-md transition inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw size={14} /> Retry Camera Permission
                </button>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover mirror"
                  onLoadedMetadata={() => videoRef.current?.play()}
                />
                {/* Live Target Reticle Overlay */}
                <div className="absolute inset-0 pointer-events-none border-2 border-white/20 m-4 rounded-2xl flex flex-col justify-between p-3">
                  <div className="flex justify-between items-center text-[11px] font-bold text-white bg-black/50 backdrop-blur-xs px-3 py-1 rounded-full w-fit">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse mr-2" />
                    <span>Live Camera Selfie · {currentTimeStr}</span>
                  </div>
                  <div className="text-[11px] text-emerald-200 text-center bg-black/60 backdrop-blur-xs py-1.5 px-3 rounded-lg">
                    {isInGeofence
                      ? '✔ Within 100m geofence! Position your face and capture selfie.'
                      : '⚠ You must be within 100m of Sri Sri Sri Ford Service to mark attendance.'}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Stamped Info Preview Box */}
          <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <Clock size={14} className="text-emerald-700" />
              <span className="text-gray-600 font-medium">Punch Timestamp:</span>
              <span className="font-mono font-bold text-gray-900">{currentTimeStr}</span>
            </div>
            <div className="flex items-center gap-2">
              <Compass size={14} className="text-emerald-700" />
              <span className="text-gray-600 font-medium">Permitted Geofence:</span>
              <span className="font-bold text-gray-900">
                100m Radius Around Ford Service
              </span>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="modal-actions pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
          <div className="text-xs text-gray-500">
            {capturedPhoto && !isInGeofence && (
              <span className="text-rose-600 font-bold">
                Cannot submit: Outside 100m geofence ({distanceToOffice}m away).
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto">
            <button
              type="button"
              className="secondary-button !min-h-[40px]"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>

            {capturedPhoto ? (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  disabled={isSubmitting}
                  className="secondary-button !min-h-[40px] flex items-center gap-1.5"
                >
                  <RotateCcw size={14} /> Retake Selfie
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSubmit}
                  disabled={isSubmitting || !isInGeofence || isAccuracyPoor}
                  className={`primary-button !min-h-[40px] !py-2 !px-5 flex items-center gap-2 shadow-md transition ${
                    !isInGeofence || isAccuracyPoor
                      ? '!bg-gray-400 !border-gray-400 cursor-not-allowed opacity-60'
                      : 'hover:shadow-lg'
                  }`}
                  title={
                    !isInGeofence
                      ? 'Attendance denied. You must be physically present at the approved SAFAL office location.'
                      : isAccuracyPoor
                      ? 'Unable to verify your location accurately. Please retry outdoors.'
                      : 'Submit attendance'
                  }
                >
                  <CheckCircle2 size={16} />
                  <span>
                    {isSubmitting
                      ? 'Submitting...'
                      : type === 'in'
                      ? 'Confirm & Submit Office In'
                      : 'Confirm & Submit Office Out'}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleCaptureFromVideo}
                disabled={!stream || !isInGeofence || isAccuracyPoor}
                className={`primary-button !min-h-[40px] !py-2.5 !px-6 flex items-center gap-2 shadow-md transition ${
                  !stream || !isInGeofence || isAccuracyPoor
                    ? '!bg-gray-400 !border-gray-400 cursor-not-allowed opacity-60'
                    : 'hover:shadow-lg cursor-pointer'
                }`}
                title={
                  !isInGeofence
                    ? 'Attendance denied. You must be physically present at the approved SAFAL office location.'
                    : isAccuracyPoor
                    ? 'Unable to verify your location accurately. Please retry outdoors.'
                    : 'Capture live selfie'
                }
              >
                <Camera size={16} />
                <span>Capture Live Selfie</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
