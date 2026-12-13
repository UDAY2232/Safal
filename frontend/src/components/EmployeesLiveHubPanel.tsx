import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { EmployeeFieldMap, EmployeeFieldSessionMapItem } from './tracking/EmployeeFieldMap';

interface EmployeesLiveHubPanelProps {
  onNotify: (msg: string) => void;
  onOpenEmployee: (employeeId: string) => void;
}

const fmtAge = (sec?: number | null) => {
  if (sec === null || sec === undefined) return 'No Ping';
  if (sec < 60) return 'Just now';
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
};

export const EmployeesLiveHubPanel: React.FC<EmployeesLiveHubPanelProps> = ({
  onNotify,
  onOpenEmployee,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedEmpId, setSelectedEmpId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'ALL' | 'ACTIVE' | 'ALERTS'>('ALL');
  const [passModalEmp, setPassModalEmp] = useState<any | null>(null);
  const [passNote, setPassNote] = useState('');
  const [waivePenalty, setWaivePenalty] = useState(true);
  const [savingPass, setSavingPass] = useState(false);

  const loadLiveHub = useCallback(async () => {
    try {
      const res = await api.getAdminLiveEmployeeLocations();
      setData(res);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load live employee locations');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadLiveHub();
    const timer = setInterval(loadLiveHub, 20_000);
    return () => clearInterval(timer);
  }, [loadLiveHub]);

  const hub = data?.hub || {
    name: 'SAFAL Head Office',
    latitude: 18.0094182,
    longitude: 79.579384,
    radiusMeters: 150,
  };
  const summary = data?.summary || {
    totalActiveEmployees: 0,
    clockedInActive: 0,
    insideHub: 0,
    warningCount: 0,
    penaltyCount: 0,
    totalUnauthorizedPenalty: 0,
  };
  const employees: any[] = data?.employees || [];

  const filteredEmployees = useMemo(() => {
    if (filterMode === 'ACTIVE') {
      return employees.filter((e) => e.clockInTime && !e.clockOutTime);
    }
    if (filterMode === 'ALERTS') {
      return employees.filter(
        (e) => e.liveStatus === 'WARNING_5MIN' || e.liveStatus === 'PENALTY_ACTIVE'
      );
    }
    return employees;
  }, [employees, filterMode]);

  // Map live employees into EmployeeFieldSessionMapItem so EmployeeFieldMap draws Hub 150m geofence + live pins + trail
  const mapSessions: EmployeeFieldSessionMapItem[] = useMemo(() => {
    return employees
      .filter((e) => e.lastLat && e.lastLng && e.clockInTime && !e.clockOutTime)
      .map((e) => ({
        id: e.employeeId,
        sessionNumber: e.employeeCode,
        employeeId: e.employeeId,
        employee: {
          id: e.employeeId,
          employeeId: e.employeeCode,
          fullName: e.fullName,
          phone: e.phone,
          designation: e.designation,
        },
        areaName: `${hub.name} (150m Geofence)`,
        areaLat: hub.latitude,
        areaLng: hub.longitude,
        areaRadiusMeters: 150,
        status: e.liveStatus,
        currentLat: e.lastLat,
        currentLng: e.lastLng,
        currentAccuracy: e.lastAccuracyMeters,
        distanceFromAreaKm:
          e.distanceFromHubMeters !== null ? Math.round((e.distanceFromHubMeters / 1000) * 100) / 100 : null,
        isInsideAssignedArea: e.isInsideHub150m || e.outOfHubPermissionApproved,
        lastPingAt: e.lastLocationAt,
        isLiveNow: e.pingAgeSec !== null && e.pingAgeSec <= 180,
        isDelayedGps: e.isSignalStale,
        gpsHistory: e.trail || [],
      }));
  }, [employees, hub]);

  const handleSavePass = async (approved: boolean) => {
    if (!passModalEmp?.attendanceRecordId) return;
    try {
      setSavingPass(true);
      const res = await api.setEmployeeOutOfHubPermission(passModalEmp.attendanceRecordId, {
        approved,
        note: passNote.trim() || undefined,
        waiveUnauthorizedPenalty: approved && waivePenalty,
      });
      onNotify(res?.message || 'Permission updated');
      setPassModalEmp(null);
      setPassNote('');
      await loadLiveHub();
    } catch (err: any) {
      onNotify(err.message || 'Failed to update permission');
    } finally {
      setSavingPass(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Live Hub KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-[#D5E3D8] p-3.5 shadow-2xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500 flex items-center justify-between">
            <span>Clocked-In On Duty</span>
            <Users size={14} className="text-[#064D2B]" />
          </div>
          <div className="text-2xl font-black text-gray-900 mt-1 tabular-nums">
            {summary.clockedInActive}{' '}
            <span className="text-xs font-semibold text-gray-400">/ {summary.totalActiveEmployees}</span>
          </div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
            Active 1-min GPS until shift end
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200 p-3.5 shadow-2xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 flex items-center justify-between">
            <span>Inside SAFAL Hub (≤150m)</span>
            <CheckCircle2 size={14} className="text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-emerald-800 mt-1 tabular-nums">{summary.insideHub}</div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
            Verified within 150m perimeter
          </div>
        </div>

        <div className="bg-amber-50/70 rounded-2xl border border-amber-200 p-3.5 shadow-2xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800 flex items-center justify-between">
            <span>5-Min Exit Warnings</span>
            <AlertTriangle size={14} className="text-amber-600" />
          </div>
          <div className="text-2xl font-black text-amber-900 mt-1 tabular-nums">{summary.warningCount}</div>
          <div className="text-[11px] text-amber-800 font-semibold mt-0.5">
            Alert sent to employee &amp; admin
          </div>
        </div>

        <div className="bg-rose-50/70 rounded-2xl border border-rose-200 p-3.5 shadow-2xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-800 flex items-center justify-between">
            <span>Without Permission Cuts</span>
            <ShieldAlert size={14} className="text-rose-600" />
          </div>
          <div className="text-2xl font-black text-rose-900 mt-1 tabular-nums">
            ₹{Number(summary.totalUnauthorizedPenalty || 0).toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-rose-800 font-semibold mt-0.5">
            {summary.penaltyCount} employee(s) @ ₹100/hr
          </div>
        </div>
      </div>

      {/* Live Map of Employees Around 150m SAFAL Hub */}
      <div className="bg-white rounded-2xl border border-[#D5E3D8] overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 bg-emerald-50/40">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-[#087A3E] block">
              LIVE SAFAL HUB GEOFENCE (150M)
            </span>
            <h3 className="text-sm font-black text-gray-900">
              {hub.name} — Live Employee Tracker (1-Min Updates)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/downloads/safal-field.apk"
              download="safal-field.apk"
              className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#064D2B] text-xs font-bold inline-flex items-center gap-1"
            >
              <Smartphone size={13} /> Staff APK
            </a>
            <button
              type="button"
              onClick={loadLiveHub}
              className="px-3 py-1.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        </div>

        <div className="h-[310px] w-full relative">
          {mapSessions.length > 0 ? (
            <EmployeeFieldMap
              sessions={mapSessions}
              selectedSessionId={selectedEmpId}
              onSelectSession={(s) => setSelectedEmpId(s.employeeId)}
              heightClass="h-[310px]"
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center bg-[#F6FAF7] text-center p-6 text-gray-500">
              <Navigation size={28} className="text-[#087A3E] mb-2 opacity-60" />
              <p className="text-xs font-bold text-gray-800">
                No active live GPS pings received yet for today&apos;s clocked-in shifts.
              </p>
              <p className="text-[11px] text-gray-500 mt-1 max-w-md">
                As soon as employees punch morning attendance in SAFAL Staff App with &ldquo;Allow all the time&rdquo; location, their live 1-minute pin and 150m Hub distance appear here.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Filter Bar + Employee Table */}
      <div className="bg-white rounded-2xl border border-[#D5E3D8] shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['ALL', `All Employees (${employees.length})`],
                ['ACTIVE', `On Duty (${summary.clockedInActive})`],
                ['ALERTS', `>150m Alerts (${summary.warningCount + summary.penaltyCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterMode(key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                  filterMode === key
                    ? 'bg-[#064D2B] text-white shadow-2xs'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-[11px] font-semibold text-gray-500">
            Policy: 150m Hub Perimeter · 5m Grace Alert · ₹100/hr Without-Permission Cut
          </span>
        </div>

        <div className="table-wrap table-scroll-wrap">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Shift &amp; Clock-In</th>
                <th>GPS Mode</th>
                <th>Hub Distance</th>
                <th>Live Status</th>
                <th>Without-Permission Cut</th>
                <th className="text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-gray-400">
                    No employees in this filter.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => {
                  const statusBadge = (() => {
                    switch (emp.liveStatus) {
                      case 'PENALTY_ACTIVE':
                        return {
                          label: `Outside >150m · Cut Active`,
                          cls: 'bg-rose-100 text-rose-900 border-rose-300',
                        };
                      case 'WARNING_5MIN':
                        return {
                          label: `5m Warning (${Math.ceil((emp.warningRemainingSec || 0) / 60)}m left)`,
                          cls: 'bg-amber-100 text-amber-900 border-amber-300',
                        };
                      case 'PERMISSION_APPROVED':
                        return {
                          label: 'Approved Out Pass',
                          cls: 'bg-sky-100 text-sky-900 border-sky-300',
                        };
                      case 'INSIDE_HUB':
                        return {
                          label: 'Inside Hub (≤150m)',
                          cls: 'bg-emerald-100 text-emerald-900 border-emerald-300',
                        };
                      case 'AWAITING_GPS':
                        return {
                          label: 'Awaiting 1m Ping',
                          cls: 'bg-amber-50 text-amber-800 border-amber-200',
                        };
                      case 'SHIFT_ENDED':
                        return {
                          label: 'Shift Ended',
                          cls: 'bg-slate-100 text-slate-700 border-slate-200',
                        };
                      default:
                        return {
                          label: 'Not Clocked In',
                          cls: 'bg-gray-100 text-gray-600 border-gray-200',
                        };
                    }
                  })();

                  return (
                    <tr
                      key={emp.employeeId}
                      onClick={() => setSelectedEmpId(emp.employeeId)}
                      className={`hover:bg-emerald-50/25 transition cursor-pointer ${
                        selectedEmpId === emp.employeeId ? 'bg-emerald-50/40' : ''
                      }`}
                    >
                      <td>
                        <div className="font-bold text-gray-900">{emp.fullName}</div>
                        <div className="text-[10.5px] font-mono text-emerald-800 font-semibold">
                          {emp.employeeCode} · {emp.designation}
                        </div>
                      </td>
                      <td>
                        <div className="text-xs font-bold text-gray-800 whitespace-nowrap">
                          {emp.shiftConfig?.displayTiming}
                        </div>
                        <div className="text-[10.5px] text-gray-500 flex items-center gap-1 mt-0.5">
                          <Clock size={10} />
                          {emp.clockInTime
                            ? `In: ${new Date(emp.clockInTime).toLocaleTimeString('en-IN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}`
                            : 'No punch today'}
                          {emp.clockOutTime
                            ? ` · Out: ${new Date(emp.clockOutTime).toLocaleTimeString('en-IN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}`
                            : ''}
                        </div>
                      </td>
                      <td>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 inline-block">
                          {emp.gpsSource === 'ANDROID_APK' ? 'Staff APK (All-Time)' : emp.gpsSource || '—'}
                        </span>
                        <div className={`text-[10px] mt-0.5 ${emp.isSignalStale ? 'text-rose-600 font-bold' : 'text-gray-500'}`}>
                          {fmtAge(emp.pingAgeSec)}
                        </div>
                      </td>
                      <td>
                        {emp.distanceFromHubMeters !== null ? (
                          <div>
                            <strong
                              className={`font-mono text-xs font-black ${
                                emp.distanceFromHubMeters > 150 ? 'text-rose-700' : 'text-emerald-800'
                              }`}
                            >
                              {emp.distanceFromHubMeters}m
                            </strong>
                            <span className="block text-[10px] text-gray-400">from Hub (150m limit)</span>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold border inline-flex items-center gap-1 whitespace-nowrap ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                      </td>
                      <td>
                        {emp.unauthorizedOutPenalty > 0 || emp.unauthorizedOutMinutes > 0 ? (
                          <div>
                            <strong className="text-xs font-black text-rose-700 font-mono">
                              -₹{emp.unauthorizedOutPenalty.toLocaleString('en-IN')}
                            </strong>
                            <span className="block text-[10px] text-rose-600 font-semibold">
                              {emp.unauthorizedOutMinutes}m outside (@ ₹100/hr)
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">₹0</span>
                        )}
                      </td>
                      <td className="text-center" onClick={(ev) => ev.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          {emp.attendanceRecordId && !emp.clockOutTime && (
                            <button
                              type="button"
                              onClick={() => {
                                setPassModalEmp(emp);
                                setPassNote(emp.outOfHubPermissionNote || '');
                                setWaivePenalty(true);
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 cursor-pointer ${
                                emp.outOfHubPermissionApproved
                                  ? 'bg-sky-50 text-sky-900 border-sky-300'
                                  : 'bg-emerald-50 text-[#064D2B] border-emerald-200 hover:bg-emerald-100'
                              }`}
                            >
                              <ShieldCheck size={12} />
                              <span>{emp.outOfHubPermissionApproved ? 'Pass On' : 'Approve Pass'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenEmployee(emp.employeeId)}
                            className="view-button text-[11px]"
                          >
                            Ops
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Out-of-Hub Official Permission Modal */}
      {passModalEmp && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setPassModalEmp(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
              <div>
                <span className="text-[10px] font-black uppercase text-[#087A3E]">SAFAL Hub Geofence Pass</span>
                <h3 className="text-base font-black text-gray-900">{passModalEmp.fullName}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPassModalEmp(null)}
                className="p-1 rounded-full hover:bg-gray-100 text-gray-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-gray-600">
              Approve an official Out-of-Hub Duty Pass when this employee leaves the 150m SAFAL Hub boundary on authorized company work.
            </p>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">Reason / Duty Note</label>
              <input
                type="text"
                value={passNote}
                onChange={(e) => setPassNote(e.target.value)}
                placeholder="e.g. Sent to bank / transport office / market buyer visit"
                className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs"
              />
            </div>

            {passModalEmp.unauthorizedOutPenalty > 0 && (
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={waivePenalty}
                  onChange={(e) => setWaivePenalty(e.target.checked)}
                />
                <span>Also waive today&apos;s ₹{passModalEmp.unauthorizedOutPenalty} deduction</span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {passModalEmp.outOfHubPermissionApproved && (
                <button
                  type="button"
                  disabled={savingPass}
                  onClick={() => handleSavePass(false)}
                  className="px-3.5 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                >
                  Revoke Pass
                </button>
              )}
              <button
                type="button"
                disabled={savingPass}
                onClick={() => handleSavePass(true)}
                className="px-4 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold cursor-pointer"
              >
                {savingPass ? 'Saving...' : 'Approve Official Pass'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
