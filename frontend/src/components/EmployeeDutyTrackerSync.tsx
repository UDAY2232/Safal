import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  MapPin,
  Navigation,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';

export interface LiveDutyState {
  loaded: boolean;
  isClockedIn: boolean;
  isClockedOut: boolean;
  shiftEndTimeFormatted: string;
  hubName: string;
  distanceMeters: number | null;
  allowedHubRadiusMeters: number;
  isInsideHub150m: boolean;
  alertType: 'INSIDE_HUB' | 'PERMISSION_APPROVED' | 'WARNING_5MIN' | 'PENALTY_ACTIVE' | 'NOT_STARTED' | 'SHIFT_ENDED';
  warningRemainingSec: number;
  unauthorizedOutMinutes: number;
  unauthorizedOutPenalty: number;
  outOfHubPermissionApproved: boolean;
  gpsSource: string | null;
  lastLocationAt: string | null;
}

const DEFAULT_DUTY_STATE: LiveDutyState = {
  loaded: false,
  isClockedIn: false,
  isClockedOut: false,
  shiftEndTimeFormatted: '07:00 PM',
  hubName: 'SAFAL Head Office',
  distanceMeters: null,
  allowedHubRadiusMeters: 150,
  isInsideHub150m: true,
  alertType: 'NOT_STARTED',
  warningRemainingSec: 0,
  unauthorizedOutMinutes: 0,
  unauthorizedOutPenalty: 0,
  outOfHubPermissionApproved: false,
  gpsSource: null,
  lastLocationAt: null,
};

function resolveApiBase(): string {
  const configured = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
  if (!configured) return `${window.location.origin}/api`;
  return configured.endsWith('/api') ? configured : `${configured}/api`;
}

export const EmployeeDutyTrackerSync: React.FC = () => {
  const { user, token } = useAuth();
  const role = user?.role;
  const shouldMonitor = role === 'EMPLOYEE' || role === 'SALES_EMPLOYEE';

  const activeWatchRef = useRef<number | null>(null);
  const intervalRef = useRef<any>(null);
  const lastPingSentRef = useRef<number>(0);

  const broadcastState = useCallback((next: Partial<LiveDutyState>) => {
    try {
      (window as any).__safalDutyState = { ...((window as any).__safalDutyState || DEFAULT_DUTY_STATE), ...next };
      window.dispatchEvent(new CustomEvent('safal_duty_gps_update', { detail: (window as any).__safalDutyState }));
    } catch {
      // silent
    }
  }, []);

  const stopWatchers = useCallback(() => {
    if (activeWatchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(activeWatchRef.current);
      activeWatchRef.current = null;
    }
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    try {
      const bridge = (window as any)?.SafalFieldBridge;
      if (bridge?.isDutyTrackingActive?.() && !localStorage.getItem('safal_field_session_active')) {
        bridge.stopFieldTracking?.();
      }
    } catch {
      // silent
    }
  }, []);

  const pushCoords = useCallback(
    async (coords: GeolocationCoordinates) => {
      const now = Date.now();
      if (now - lastPingSentRef.current < 45_000) return;
      lastPingSentRef.current = now;

      const isNative = Boolean((window as any)?.SafalFieldBridge?.isNativeApp?.());
      let batteryLevel: number | null = null;
      try {
        if ((navigator as any).getBattery) {
          const b = await (navigator as any).getBattery();
          batteryLevel = Math.round(b.level * 100);
        }
      } catch {
        // ignore
      }

      try {
        const res = await api.recordEmployeeLiveLocation({
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: coords.accuracy,
          batteryLevel,
          source: isNative ? 'ANDROID_APK' : 'BROWSER',
        });

        if (res?.shouldStopService) {
          stopWatchers();
          broadcastState({
            loaded: true,
            isClockedOut: true,
            alertType: 'SHIFT_ENDED',
            shiftEndTimeFormatted: res.shiftEndTimeFormatted || 'Shift End',
          });
          return;
        }

        if (res?.active) {
          broadcastState({
            loaded: true,
            isClockedIn: true,
            isClockedOut: false,
            distanceMeters: res.distanceMeters ?? null,
            allowedHubRadiusMeters: res.allowedHubRadiusMeters || 150,
            isInsideHub150m: Boolean(res.isInsideHub150m),
            alertType: res.alertType || 'INSIDE_HUB',
            warningRemainingSec: Number(res.warningRemainingSec || 0),
            unauthorizedOutMinutes: Number(res.unauthorizedOutMinutes || 0),
            unauthorizedOutPenalty: Number(res.unauthorizedOutPenalty || 0),
            outOfHubPermissionApproved: Boolean(res.outOfHubPermissionApproved),
            shiftEndTimeFormatted: res.shiftEndTimeFormatted || '',
            hubName: res.hubName || 'SAFAL Head Office',
            lastLocationAt: res.lastLocationAt || new Date().toISOString(),
            gpsSource: isNative ? 'ANDROID_APK' : 'BROWSER',
          });
        }
      } catch {
        // transient network drop; retries next tick
      }
    },
    [broadcastState, stopWatchers]
  );

  const syncAttendanceAndStart = useCallback(async () => {
    if (!shouldMonitor || !token) return;
    try {
      const status = await api.getTodayAttendance();
      const rec = status?.record;
      const shiftEnd = status?.shiftConfig?.endTimeFormatted || '07:00 PM';
      const isClockedIn = Boolean(status?.isClockedIn && rec);
      const isClockedOut = Boolean(status?.isClockedOut || rec?.clockOutTime);

      if (!isClockedIn || isClockedOut) {
        stopWatchers();
        broadcastState({
          loaded: true,
          isClockedIn,
          isClockedOut,
          shiftEndTimeFormatted: shiftEnd,
          hubName: status?.officialOfficeLocation?.name || 'SAFAL Head Office',
          alertType: isClockedOut ? 'SHIFT_ENDED' : 'NOT_STARTED',
          distanceMeters: rec?.lastDistanceFromHubMeters ?? rec?.distanceMeters ?? null,
          unauthorizedOutMinutes: rec?.unauthorizedOutMinutes ?? 0,
          unauthorizedOutPenalty: Number(rec?.unauthorizedOutPenalty || 0),
          outOfHubPermissionApproved: Boolean(rec?.outOfHubPermissionApproved),
          gpsSource: rec?.gpsSource || null,
          lastLocationAt: rec?.lastLocationAt || null,
        });
        return;
      }

      // Compute alert state directly from record while waiting for next ping
      let initAlert: LiveDutyState['alertType'] = 'INSIDE_HUB';
      let warnSec = 0;
      if (rec.outOfHubPermissionApproved) {
        initAlert = 'PERMISSION_APPROVED';
      } else if (!rec.isInsideHub150m && rec.outsideHubSince) {
        const elapsed = Date.now() - new Date(rec.outsideHubSince).getTime();
        if (elapsed >= 5 * 60 * 1000 || Number(rec.unauthorizedOutPenalty || 0) > 0) {
          initAlert = 'PENALTY_ACTIVE';
        } else {
          initAlert = 'WARNING_5MIN';
          warnSec = Math.max(1, Math.ceil((5 * 60 * 1000 - elapsed) / 1000));
        }
      }

      broadcastState({
        loaded: true,
        isClockedIn: true,
        isClockedOut: false,
        shiftEndTimeFormatted: shiftEnd,
        hubName: rec.workplaceName || status?.officialOfficeLocation?.name || 'SAFAL Head Office',
        distanceMeters: rec.lastDistanceFromHubMeters ?? rec.distanceMeters ?? null,
        allowedHubRadiusMeters: status?.hubGeofenceRadiusMeters || 150,
        isInsideHub150m: Boolean(rec.isInsideHub150m),
        alertType: initAlert,
        warningRemainingSec: warnSec,
        unauthorizedOutMinutes: rec.unauthorizedOutMinutes ?? 0,
        unauthorizedOutPenalty: Number(rec.unauthorizedOutPenalty || 0),
        outOfHubPermissionApproved: Boolean(rec.outOfHubPermissionApproved),
        gpsSource: rec.gpsSource || null,
        lastLocationAt: rec.lastLocationAt || null,
      });

      // Start Native Android Always-On Foreground Service automatically
      const bridge = (window as any)?.SafalFieldBridge;
      if (bridge?.isNativeApp?.() && bridge?.startDutyTracking) {
        bridge.startDutyTracking(token, resolveApiBase(), shiftEnd);
      }

      // Browser / WebView foreground watcher + 60s timer backup
      if (navigator.geolocation && activeWatchRef.current === null) {
        navigator.geolocation.getCurrentPosition(
          (pos) => pushCoords(pos.coords),
          () => {},
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 }
        );
        activeWatchRef.current = navigator.geolocation.watchPosition(
          (pos) => pushCoords(pos.coords),
          () => {},
          { enableHighAccuracy: true, maximumAge: 20000, timeout: 20000 }
        );
      }
      if (!intervalRef.current) {
        intervalRef.current = setInterval(() => {
          if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
              (pos) => pushCoords(pos.coords),
              () => {},
              { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 }
            );
          }
        }, 60_000);
      }
    } catch {
      // retry next poll
    }
  }, [shouldMonitor, token, broadcastState, stopWatchers, pushCoords]);

  useEffect(() => {
    if (!shouldMonitor || !token) {
      stopWatchers();
      return;
    }
    syncAttendanceAndStart();
    const poll = setInterval(syncAttendanceAndStart, 60_000);
    window.addEventListener('safal_live_sync', syncAttendanceAndStart);
    return () => {
      clearInterval(poll);
      window.removeEventListener('safal_live_sync', syncAttendanceAndStart);
      stopWatchers();
    };
  }, [shouldMonitor, token, syncAttendanceAndStart, stopWatchers]);

  return null;
};

interface EmployeeHubPresenceCardProps {
  compact?: boolean;
  onNavigateAttendance?: () => void;
}

export const EmployeeHubPresenceCard: React.FC<EmployeeHubPresenceCardProps> = ({
  compact = false,
  onNavigateAttendance,
}) => {
  const [duty, setDuty] = useState<LiveDutyState>(
    () => (window as any).__safalDutyState || DEFAULT_DUTY_STATE
  );
  const [nowTick, setNowTick] = useState(() => Date.now());
  const bridge = (window as any)?.SafalFieldBridge;
  const isNativeApk = Boolean(bridge?.isNativeApp?.());
  const hasAllTimeGps = Boolean(bridge?.hasAllTimeLocation?.());

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail) setDuty(detail);
    };
    window.addEventListener('safal_duty_gps_update', handler);
    if (!duty.loaded) {
      api
        .getTodayAttendance()
        .then((status) => {
          const rec = status?.record;
          let initAlert: LiveDutyState['alertType'] = status?.isClockedOut
            ? 'SHIFT_ENDED'
            : status?.isClockedIn
            ? 'INSIDE_HUB'
            : 'NOT_STARTED';
          let warnSec = 0;
          if (rec && !rec.clockOutTime) {
            if (rec.outOfHubPermissionApproved) initAlert = 'PERMISSION_APPROVED';
            else if (!rec.isInsideHub150m && rec.outsideHubSince) {
              const elapsed = Date.now() - new Date(rec.outsideHubSince).getTime();
              if (elapsed >= 5 * 60 * 1000 || Number(rec.unauthorizedOutPenalty || 0) > 0) {
                initAlert = 'PENALTY_ACTIVE';
              } else {
                initAlert = 'WARNING_5MIN';
                warnSec = Math.max(1, Math.ceil((5 * 60 * 1000 - elapsed) / 1000));
              }
            }
          }
          setDuty({
            loaded: true,
            isClockedIn: Boolean(status?.isClockedIn),
            isClockedOut: Boolean(status?.isClockedOut),
            shiftEndTimeFormatted: status?.shiftConfig?.endTimeFormatted || '07:00 PM',
            hubName: rec?.workplaceName || status?.officialOfficeLocation?.name || 'SAFAL Head Office',
            distanceMeters: rec?.lastDistanceFromHubMeters ?? rec?.distanceMeters ?? null,
            allowedHubRadiusMeters: status?.hubGeofenceRadiusMeters || 150,
            isInsideHub150m: rec?.isInsideHub150m ?? true,
            alertType: initAlert,
            warningRemainingSec: warnSec,
            unauthorizedOutMinutes: rec?.unauthorizedOutMinutes ?? 0,
            unauthorizedOutPenalty: Number(rec?.unauthorizedOutPenalty || 0),
            outOfHubPermissionApproved: Boolean(rec?.outOfHubPermissionApproved),
            gpsSource: rec?.gpsSource || null,
            lastLocationAt: rec?.lastLocationAt || null,
          });
        })
        .catch(() => {});
    }
    return () => window.removeEventListener('safal_duty_gps_update', handler);
  }, []);

  useEffect(() => {
    if (duty.alertType !== 'WARNING_5MIN') return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [duty.alertType]);

  const warningCountdownLabel = (() => {
    const baseSec = duty.warningRemainingSec || 0;
    const elapsedSincePing = duty.lastLocationAt ? Math.floor((nowTick - new Date(duty.lastLocationAt).getTime()) / 1000) : 0;
    const rem = Math.max(0, baseSec - Math.max(0, elapsedSincePing));
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  })();

  const isWarning = duty.alertType === 'WARNING_5MIN';
  const isPenalty = duty.alertType === 'PENALTY_ACTIVE';
  const isApprovedPass = duty.alertType === 'PERMISSION_APPROVED';

  const cardTone = isPenalty
    ? 'bg-rose-50 border-rose-300 text-rose-950'
    : isWarning
    ? 'bg-amber-50 border-amber-300 text-amber-950'
    : isApprovedPass
    ? 'bg-sky-50 border-sky-200 text-sky-950'
    : 'safal-glass-card border-[#DCE8DF] text-[#12472D]';

  return (
    <section className={`rounded-[22px] border p-3.5 space-y-2.5 shadow-2xs ${cardTone}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isPenalty
                ? 'bg-rose-600 text-white animate-pulse'
                : isWarning
                ? 'bg-amber-500 text-white animate-bounce'
                : isApprovedPass
                ? 'bg-sky-600 text-white'
                : 'bg-[#EDF5EF] text-[#064D2B]'
            }`}
          >
            {isPenalty ? (
              <ShieldAlert size={18} />
            ) : isWarning ? (
              <AlertTriangle size={18} />
            ) : isApprovedPass ? (
              <ShieldCheck size={18} />
            ) : (
              <Navigation size={17} />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider opacity-80">
              {isPenalty
                ? 'WITHOUT PERMISSION OUT · SALARY DEDUCTION'
                : isWarning
                ? `OUTSIDE 150M HUB · RETURN IN ${warningCountdownLabel}`
                : isApprovedPass
                ? 'APPROVED OUT-OF-HUB PASS'
                : duty.isClockedOut
                ? 'SHIFT COMPLETED'
                : duty.isClockedIn
                ? `LIVE HUB TRACKING · UNTIL ${duty.shiftEndTimeFormatted}`
                : 'MORNING ATTENDANCE & HUB GPS'}
            </div>
            <h3 className="font-editorial text-[15.5px] font-bold leading-snug">
              {isPenalty
                ? `₹${duty.unauthorizedOutPenalty.toLocaleString('en-IN')} Cut (₹100/hr · ${duty.unauthorizedOutMinutes}m outside)`
                : isWarning
                ? `${duty.distanceMeters ?? '>150'}m Outside Hub — 5m Warning Active`
                : duty.isClockedIn && !duty.isClockedOut
                ? duty.distanceMeters !== null
                  ? `Inside SAFAL Hub (${duty.distanceMeters}m / 150m)`
                  : 'Hub Location Active (1m Sync)'
                : duty.isClockedOut
                ? 'Today’s Duty Location Ended'
                : 'Punch Morning Attendance to Start Hub GPS'}
            </h3>
          </div>
        </div>

        {duty.isClockedIn && !duty.isClockedOut && (
          <span
            className={`px-2 py-0.5 rounded-full text-[9.5px] font-['Manrope'] font-extrabold shrink-0 ${
              isPenalty
                ? 'bg-rose-600 text-white'
                : isWarning
                ? 'bg-amber-600 text-white'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {isPenalty ? `-₹${duty.unauthorizedOutPenalty}` : isWarning ? warningCountdownLabel : '1m LIVE'}
          </span>
        )}
      </div>

      {/* Warning / Deduction Explanation or Quick Actions */}
      {isWarning && (
        <p className="text-[11px] font-semibold text-amber-900 leading-snug">
          You stepped outside the <strong>150m SAFAL Hub</strong> boundary. Return within{' '}
          <strong>{warningCountdownLabel}</strong> or unauthorized leave deduction (<strong>₹100/hr</strong>) will apply automatically.
        </p>
      )}
      {isPenalty && (
        <p className="text-[11px] font-semibold text-rose-900 leading-snug">
          Without Permission Out detected ({duty.distanceMeters ?? '>150'}m from {duty.hubName}).{' '}
          <strong>₹{duty.unauthorizedOutPenalty}</strong> deducted from payroll (@ ₹100/hr). Contact Admin for official pass approval.
        </p>
      )}

      {(!isNativeApk || !hasAllTimeGps || !duty.isClockedIn) && !compact && (
        <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
          {!isNativeApk ? (
            <a
              href="/downloads/safal-field.apk"
              download="safal-field.apk"
              className="px-3 py-1.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-[10.5px] font-['Manrope'] font-extrabold inline-flex items-center gap-1.5 shadow-2xs"
            >
              <Download size={12} />
              <span>Install SAFAL Staff App (.apk)</span>
            </a>
          ) : !hasAllTimeGps ? (
            <button
              type="button"
              onClick={() => bridge?.requestAllTimeLocation?.()}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[10.5px] font-['Manrope'] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Smartphone size={12} />
              <span>Tap &ldquo;Allow all the time&rdquo; Location</span>
            </button>
          ) : (
            <span className="text-[10.5px] font-bold text-[#087A3E] inline-flex items-center gap-1">
              <CheckCircle2 size={12} /> Always-On Background GPS Ready
            </span>
          )}

          {!duty.isClockedIn && onNavigateAttendance && (
            <button
              type="button"
              onClick={onNavigateAttendance}
              className="px-3 py-1.5 rounded-xl bg-white border border-[#CFE2D5] text-[#064D2B] text-[10.5px] font-['Manrope'] font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <Clock size={12} />
              <span>Punch Attendance</span>
            </button>
          )}

          {duty.lastLocationAt && (
            <span className="text-[10px] font-medium opacity-75 inline-flex items-center gap-1 ml-auto">
              <MapPin size={10} />
              {new Date(duty.lastLocationAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>
      )}
    </section>
  );
};
