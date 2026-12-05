import React, { useEffect, useState } from 'react';
import {
  MapPin,
  Navigation,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Phone,
  Gauge,
  Users,
  Radio,
  ShieldCheck,
  Store,
  X,
  Target,
  Plus,
  Trash2,
  Edit2,
  Calendar,
  Download,
  Copy,
} from 'lucide-react';
import { api } from '../../services/api';
import { EmployeeFieldMap, EmployeeFieldSessionMapItem } from './EmployeeFieldMap';

interface EmployeeFieldTrackingPanelProps {
  onNotify: (msg: string) => void;
}

const getTodayIstDate = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export const EmployeeFieldTrackingPanel: React.FC<EmployeeFieldTrackingPanelProps> = ({ onNotify }) => {
  const [sessions, setSessions] = useState<EmployeeFieldSessionMapItem[]>([]);
  const [awaitingStart, setAwaitingStart] = useState<any[]>([]);
  const [selectedSession, setSelectedSession] = useState<EmployeeFieldSessionMapItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [endingSession, setEndingSession] = useState(false);

  // Manual Area Work Targets state
  const [targets, setTargets] = useState<any[]>([]);
  const [targetDate, setTargetDate] = useState<string>(getTodayIstDate);
  const [employeesList, setEmployeesList] = useState<any[]>([]);
  const [areasList, setAreasList] = useState<any[]>([]);
  const [showTargetModal, setShowTargetModal] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [manualAreaMode, setManualAreaMode] = useState(false);
  const [customAreaName, setCustomAreaName] = useState('');
  const [customAreaRadiusKm, setCustomAreaRadiusKm] = useState(3);
  const [targetForm, setTargetForm] = useState({
    id: '',
    employeeId: '',
    areaId: '',
    areaIds: [] as string[],
    title: '',
    targetDate: getTodayIstDate(),
    targetShops: 5,
    targetAmount: 0,
    notes: '',
  });

  const refreshEmployeesAndAreas = async (
    currentSessions: any[] = sessions,
    currentAwaiting: any[] = awaitingStart
  ) => {
    const [dashRes, areasRes] = await Promise.all([
      Promise.resolve().then(() => api.getFieldAdminDashboard()).catch(() => null),
      Promise.resolve().then(() => api.getFieldAreas()).catch(() => []),
    ]);

    const empMap = new Map<string, any>();
    if (Array.isArray(dashRes?.employeeTable)) {
      for (const e of dashRes.employeeTable) {
        if (e?.id) {
          empMap.set(e.id, {
            id: e.id,
            fullName: e.fullName || e.employeeName,
            employeeCode: e.employeeCode || e.employeeId,
          });
        }
      }
    }
    for (const s of currentSessions) {
      if (s?.employee?.id && !empMap.has(s.employee.id)) {
        empMap.set(s.employee.id, {
          id: s.employee.id,
          fullName: s.employee.fullName,
          employeeCode: s.employee.employeeId,
        });
      }
    }
    for (const a of currentAwaiting) {
      if (a?.employee?.id && !empMap.has(a.employee.id)) {
        empMap.set(a.employee.id, {
          id: a.employee.id,
          fullName: a.employee.fullName,
          employeeCode: a.employee.employeeId,
        });
      }
    }
    const mergedEmps = Array.from(empMap.values()).sort((a, b) =>
      String(a.fullName || '').localeCompare(String(b.fullName || ''))
    );
    setEmployeesList(mergedEmps);

    const areaMap = new Map<string, any>();
    if (Array.isArray(areasRes)) {
      for (const ar of areasRes) {
        if (ar?.id) areaMap.set(ar.id, ar);
      }
    }
    for (const a of currentAwaiting) {
      if (a?.assignedArea?.id && !areaMap.has(a.assignedArea.id)) {
        areaMap.set(a.assignedArea.id, a.assignedArea);
      }
    }
    for (const s of currentSessions) {
      if (s?.area?.id && !areaMap.has(s.area.id)) {
        areaMap.set(s.area.id, s.area);
      }
    }
    const mergedAreas = Array.from(areaMap.values()).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
    setAreasList(mergedAreas);
    return { mergedEmps, mergedAreas };
  };

  const loadData = async (silent = false, customDate?: string) => {
    try {
      if (!silent) setLoading(true);
      const dateToUse = customDate ?? targetDate;
      const [activeRes, targetsRes] = await Promise.all([
        api.getActiveEmployeeFieldSessions(),
        api.getFieldWorkTargets({ date: dateToUse }),
      ]);
      const list: EmployeeFieldSessionMapItem[] = Array.isArray(activeRes?.sessions) ? activeRes.sessions : [];
      const awaitingList: any[] = Array.isArray(activeRes?.awaitingStart) ? activeRes.awaitingStart : [];
      setSessions(list);
      setAwaitingStart(awaitingList);
      setTargets(Array.isArray(targetsRes?.targets) ? targetsRes.targets : []);
      if (list.length > 0) {
        setSelectedSession((prev) => (prev ? list.find((x) => x.id === prev.id) || list[0] : list[0]));
      } else {
        setSelectedSession(null);
      }

      if (!silent || employeesList.length === 0 || areasList.length === 0) {
        await refreshEmployeesAndAreas(list, awaitingList);
      }
    } catch (err: any) {
      if (!silent) onNotify(err.message || 'Failed to load live field employees');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(() => loadData(true), 12000);
    const onLiveSync = (e: any) => {
      const type = e?.detail?.type;
      if (type === 'EMPLOYEE_FIELD_PING' || type === 'FIELD_AREA_UPDATED' || type === 'FIELD_TARGET_UPDATED') {
        loadData(true);
      }
    };
    window.addEventListener('safal_live_sync', onLiveSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('safal_live_sync', onLiveSync);
    };
  }, [targetDate]);

  const openTargetModal = async (prefill?: {
    id?: string;
    employeeId?: string;
    areaId?: string;
    title?: string;
    targetDate?: string;
    targetShops?: number;
    targetAmount?: number;
    notes?: string;
  }) => {
    setManualAreaMode(false);
    setCustomAreaName('');
    setCustomAreaRadiusKm(3);

    let emps = employeesList;
    let areas = areasList;
    if (emps.length === 0 || areas.length === 0) {
      const fresh = await refreshEmployeesAndAreas();
      emps = fresh.mergedEmps;
      areas = fresh.mergedAreas;
    }

    const chosenEmpId = prefill?.employeeId || emps[0]?.id || '';
    const empAwaitingAreas: string[] =
      awaitingStart
        .find((a) => a.employee?.id === chosenEmpId)
        ?.assignedAreas?.map((ar: any) => ar.id)
        .filter(Boolean) || [];
    const empSessionAreas: string[] =
      sessions
        .find((s) => s.employeeId === chosenEmpId)
        ?.assignedAreas?.map((ar: any) => ar.id)
        .filter(Boolean) || [];
    const empDefaultAreas = empAwaitingAreas.length > 0 ? empAwaitingAreas : empSessionAreas;
    const defaultSingleArea =
      prefill?.areaId ||
      empDefaultAreas[0] ||
      sessions.find((s) => s.employeeId === chosenEmpId)?.areaId ||
      areas[0]?.id ||
      '';
    const initialAreaIds = prefill?.id
      ? defaultSingleArea
        ? [defaultSingleArea]
        : []
      : prefill?.areaId
      ? [prefill.areaId]
      : empDefaultAreas.length > 0
      ? empDefaultAreas
      : defaultSingleArea
      ? [defaultSingleArea]
      : [];

    setTargetForm({
      id: prefill?.id || '',
      employeeId: chosenEmpId,
      areaId: defaultSingleArea,
      areaIds: initialAreaIds,
      title: prefill?.title || '',
      targetDate: prefill?.targetDate || targetDate || getTodayIstDate(),
      targetShops: prefill?.targetShops ?? 5,
      targetAmount: prefill?.targetAmount ?? 0,
      notes: prefill?.notes || '',
    });
    setShowTargetModal(true);
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetForm.employeeId) {
      onNotify('Please select a Field Employee.');
      return;
    }
    if (!targetForm.title.trim()) {
      onNotify('Please enter Work / Target Goal.');
      return;
    }

    try {
      setSavingTarget(true);
      let areaIdsToSave: string[] = [];

      if (manualAreaMode) {
        const cleanAreaName = customAreaName.trim();
        if (!cleanAreaName) {
          onNotify('Please type the new Area / Zone name.');
          setSavingTarget(false);
          return;
        }
        const existingMatch = areasList.find(
          (a) => String(a.name || '').trim().toLowerCase() === cleanAreaName.toLowerCase()
        );
        if (existingMatch) {
          areaIdsToSave = [existingMatch.id];
        } else {
          const createdArea = await api.createFieldArea({
            name: cleanAreaName,
            radiusMeters: Math.round((Number(customAreaRadiusKm) || 3) * 1000),
          });
          areaIdsToSave = [createdArea.id];
        }
      } else if (targetForm.id) {
        areaIdsToSave = targetForm.areaId ? [targetForm.areaId] : [];
      } else {
        areaIdsToSave = Array.from(new Set(targetForm.areaIds.filter(Boolean)));
        if (areaIdsToSave.length === 0 && targetForm.areaId) {
          areaIdsToSave = [targetForm.areaId];
        }
      }

      if (areaIdsToSave.length === 0) {
        onNotify('Please select at least one Allotted Area / Zone.');
        setSavingTarget(false);
        return;
      }

      for (const aId of areaIdsToSave) {
        await api.upsertFieldWorkTarget({
          id: targetForm.id || undefined,
          employeeId: targetForm.employeeId,
          areaId: aId,
          title: targetForm.title.trim(),
          targetDate: targetForm.targetDate,
          targetShops: Number(targetForm.targetShops) || 0,
          targetAmount: Number(targetForm.targetAmount) || 0,
          notes: targetForm.notes.trim() || undefined,
        });
      }

      onNotify(
        areaIdsToSave.length > 1
          ? `Assigned work targets across ${areaIdsToSave.length} areas to employee!`
          : 'Manual Area Work Target assigned to employee!'
      );
      setShowTargetModal(false);
      await loadData(false, targetForm.targetDate);
    } catch (err: any) {
      onNotify(err.message || 'Failed to save work target');
    } finally {
      setSavingTarget(false);
    }
  };

  const handleAdminCompleteTarget = async (t: any) => {
    try {
      await api.completeFieldWorkTarget(t.id, {
        completedShops: Math.max(t.completedShops || 0, t.targetShops || 1),
        completionRemarks: t.completionRemarks || 'Marked completed by Admin',
      });
      onNotify(`Target "${t.title}" marked as completed.`);
      await loadData(true);
    } catch (err: any) {
      onNotify(err.message || 'Failed to mark target completed');
    }
  };

  const handleDeleteTarget = async (t: any) => {
    if (!window.confirm(`Delete work target "${t.title}" for ${t.employee?.fullName}?`)) return;
    try {
      await api.deleteFieldWorkTarget(t.id);
      onNotify('Field work target deleted.');
      await loadData(true);
    } catch (err: any) {
      onNotify(err.message || 'Failed to delete target');
    }
  };

  const activeCount = sessions.filter((s) => s.status === 'ACTIVE').length;
  const insideAreaCount = sessions.filter((s) => s.status === 'ACTIVE' && s.isInsideAssignedArea).length;
  const outsideAreaCount = sessions.filter((s) => s.status === 'ACTIVE' && !s.isInsideAssignedArea).length;

  return (
    <div className="space-y-4">
      {/* Header & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold text-gray-900 flex items-center gap-2 font-['Manrope']">
            <Radio size={18} className="text-[#0C831F]" /> Live Field Employee Territory Tracking
          </h3>
          <p className="text-xs text-gray-500">
            Track assigned field employees live inside their allotted Mapbox territory zone (geofence alerts &amp; travelled route).
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          <a
            href="/downloads/safal-field.apk"
            download="safal-field.apk"
            className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-[#064D2B] border border-emerald-300 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            title="Download standalone Field Staff Android APK (supports Screen-OFF GPS tracking)"
          >
            <Download size={13} /> Field APK
          </a>
          <button
            type="button"
            onClick={async () => {
              const url = `${window.location.origin}/downloads/safal-field.apk`;
              try {
                await navigator.clipboard.writeText(url);
                onNotify('Field Staff APK download link copied! Share on WhatsApp with field employees.');
              } catch {
                onNotify(`APK URL: ${url}`);
              }
            }}
            className="px-3 py-2 bg-white hover:bg-gray-50 text-gray-800 border border-gray-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            title="Copy Field Staff APK download link to send on WhatsApp"
          >
            <Copy size={13} /> Copy APK Link
          </button>
          <button
            type="button"
            onClick={() => openTargetModal()}
            className="px-3.5 py-2 bg-[#064D2B] hover:bg-[#087A3E] text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus size={14} /> Enter Area Work Target
          </button>
          <button
            type="button"
            onClick={() => loadData(false)}
            className="px-3.5 py-2 bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh Live Map
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-white border border-gray-200 shadow-2xs">
          <span className="text-[10px] font-bold text-gray-500 uppercase block">Active On Field</span>
          <strong className="text-2xl font-black text-gray-900 mt-1 block">{activeCount}</strong>
          <span className="text-[10px] text-emerald-700 font-semibold">Currently clocked &amp; sharing GPS</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 shadow-2xs">
          <span className="text-[10px] font-bold text-emerald-800 uppercase block">Inside Allotted Area</span>
          <strong className="text-2xl font-black text-[#064D2B] mt-1 block">{insideAreaCount}</strong>
          <span className="text-[10px] text-emerald-700 font-semibold">Within territory geofence ✓</span>
        </div>
        <div className={`p-3.5 rounded-2xl border shadow-2xs ${outsideAreaCount > 0 ? 'bg-rose-50 border-rose-300' : 'bg-white border-gray-200'}`}>
          <span className={`text-[10px] font-bold uppercase block ${outsideAreaCount > 0 ? 'text-rose-800' : 'text-gray-500'}`}>
            Outside Area Alerts
          </span>
          <strong className={`text-2xl font-black mt-1 block ${outsideAreaCount > 0 ? 'text-rose-700' : 'text-gray-900'}`}>
            {outsideAreaCount}
          </strong>
          <span className="text-[10px] text-gray-600 font-semibold">Employees outside assigned zone</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-amber-50/60 border border-amber-200 shadow-2xs">
          <span className="text-[10px] font-bold text-amber-800 uppercase block">Awaiting Shift Start</span>
          <strong className="text-2xl font-black text-amber-900 mt-1 block">{awaitingStart.length}</strong>
          <span className="text-[10px] text-amber-800 font-semibold">Assigned area, GPS not started today</span>
        </div>
      </div>

      {/* Employee Switcher Pills */}
      {sessions.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap bg-white p-2.5 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-black uppercase text-gray-500 px-2 flex items-center gap-1">
            <Users size={12} /> Track Employee:
          </span>
          {sessions.map((s) => {
            const active = selectedSession?.id === s.id;
            const areaNames =
              Array.isArray(s.assignedAreas) && s.assignedAreas.length > 0
                ? s.assignedAreas.map((a) => a.name).join(', ')
                : s.areaName;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedSession(s)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#064D2B] text-white border-[#064D2B] shadow-sm'
                    : 'bg-gray-50 text-gray-800 border-gray-200 hover:bg-emerald-50'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${s.isLiveNow ? 'bg-emerald-400 animate-pulse' : s.status === 'ACTIVE' ? 'bg-amber-400' : 'bg-gray-400'}`} />
                <span>{s.employee?.fullName || s.employeeId}</span>
                <span className={`text-[10px] font-mono ${active ? 'text-emerald-200' : 'text-gray-500'}`}>
                  ({areaNames})
                </span>
                {!s.isInsideAssignedArea && (
                  <span className="px-1.5 py-0.2 rounded bg-rose-500 text-white text-[9px] font-black">OUT</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Split: Live Map + Selected Employee Telemetry Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={selectedSession ? 'lg:col-span-8' : 'lg:col-span-12'}>
          <EmployeeFieldMap
            sessions={sessions}
            selectedSessionId={selectedSession?.id}
            onSelectSession={(s) => setSelectedSession(s)}
          />
        </div>

        {selectedSession && (
          <div className="lg:col-span-4 bg-white rounded-2xl border border-gray-200 shadow-sm p-4 space-y-3.5 h-fit">
            <div className="flex items-start justify-between border-b border-gray-100 pb-3">
              <div>
                <span className="text-[10px] font-black uppercase text-emerald-700 tracking-wider block">
                  {selectedSession.sessionNumber} • {selectedSession.employee?.employeeId}
                </span>
                <h4 className="text-base font-black text-gray-900 mt-0.5">
                  {selectedSession.employee?.fullName}
                </h4>
                <span className="text-xs text-gray-500 font-medium">
                  {selectedSession.employee?.designation || 'Field Sales Executive'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSession(null)}
                className="p-1 text-gray-400 hover:text-gray-700 rounded-lg cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Geofence Compliance Banner */}
            <div
              className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                selectedSession.isInsideAssignedArea
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-rose-50 border-rose-300 text-rose-950'
              }`}
            >
              {selectedSession.isInsideAssignedArea ? (
                <ShieldCheck size={18} className="text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle size={18} className="text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="text-xs">
                <strong className="font-black block">
                  {selectedSession.isInsideAssignedArea
                    ? `Inside Allotted Area (${selectedSession.areaName})`
                    : `Outside Allotted Area (${selectedSession.areaName})`}
                </strong>
                <span className="text-[11px] opacity-90 block mt-0.5">
                  {selectedSession.distanceFromAreaKm !== null && selectedSession.distanceFromAreaKm !== undefined
                    ? `${selectedSession.distanceFromAreaKm.toFixed(2)} km from zone center (Allowed radius: ${((selectedSession.areaRadiusMeters || 3000) / 1000).toFixed(1)} km)`
                    : 'Territory center coordinates pending'}
                </span>
              </div>
            </div>

            {/* All Assigned Areas for This Employee */}
            {Array.isArray(selectedSession.assignedAreas) && selectedSession.assignedAreas.length > 0 && (
              <div className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-1.5">
                <span className="text-[10px] font-black uppercase text-emerald-800 block">
                  Allotted Areas Today ({selectedSession.assignedAreas.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {selectedSession.assignedAreas.map((a: any) => (
                    <span
                      key={a.id}
                      className="px-2 py-0.5 rounded-full bg-white border border-emerald-300 text-emerald-900 text-[10px] font-bold inline-flex items-center gap-1"
                    >
                      <MapPin size={10} className="text-[#0C831F]" /> {a.name} ({((a.radiusMeters || 3000) / 1000).toFixed(1)} km)
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Telemetry Stats */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200">
                <span className="text-[10px] font-bold text-gray-500 flex items-center gap-1">
                  <Gauge size={12} /> Live Speed
                </span>
                <strong className="text-sm font-black text-gray-900 mt-0.5 block">
                  {Math.round(Number(selectedSession.currentSpeed || 0))} km/h
                </strong>
              </div>
              <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200">
                <span className="text-[10px] font-bold text-gray-500 flex items-center gap-1">
                  <Navigation size={12} /> Distance Covered
                </span>
                <strong className="text-sm font-black text-emerald-800 mt-0.5 block">
                  {Number(selectedSession.totalDistanceKm || 0).toFixed(2)} km
                </strong>
              </div>
              <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200">
                <span className="text-[10px] font-bold text-gray-500 flex items-center gap-1">
                  <Store size={12} /> Shops Visited Today
                </span>
                <strong className="text-sm font-black text-gray-900 mt-0.5 block">
                  {(selectedSession as any).todayVisitsCount || 0} visits
                </strong>
              </div>
              <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200">
                <span className="text-[10px] font-bold text-gray-500 flex items-center gap-1">
                  <Clock size={12} /> Last Ping
                </span>
                <strong className="text-xs font-bold text-gray-900 mt-0.5 block">
                  {selectedSession.lastPingAt
                    ? new Date(selectedSession.lastPingAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                    : 'Pending'}
                </strong>
              </div>
            </div>

            {/* Coordinates & Phone */}
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 font-semibold">Accuracy &amp; Battery:</span>
                <span className="font-mono font-bold text-gray-800">
                  ±{Math.round(Number(selectedSession.currentAccuracy || 15))}m
                  {selectedSession.batteryLevel !== null && selectedSession.batteryLevel !== undefined
                    ? ` • 🔋 ${selectedSession.batteryLevel}%`
                    : ''}
                </span>
              </div>
              {selectedSession.employee?.phone && (
                <a
                  href={`tel:${selectedSession.employee.phone}`}
                  className="w-full py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl font-bold flex items-center justify-center gap-1.5 transition"
                >
                  <Phone size={13} /> Call {selectedSession.employee.phone}
                </a>
              )}
              <button
                type="button"
                onClick={() =>
                  openTargetModal({
                    employeeId: selectedSession.employeeId,
                    areaId: selectedSession.areaId || '',
                  })
                }
                className="w-full py-2 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Target size={13} /> + Set Area Work Target
              </button>
              {selectedSession.status === 'ACTIVE' && (
                <button
                  type="button"
                  disabled={endingSession}
                  onClick={async () => {
                    if (!window.confirm(`End field tracking shift for ${selectedSession.employee?.fullName}?`)) return;
                    try {
                      setEndingSession(true);
                      await api.stopFieldTracking({ sessionId: selectedSession.id });
                      onNotify(`Ended live tracking shift for ${selectedSession.employee?.fullName}.`);
                      await loadData(false);
                    } catch (err: any) {
                      onNotify(err.message || 'Failed to stop session');
                    } finally {
                      setEndingSession(false);
                    }
                  }}
                  className="w-full py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-bold text-xs cursor-pointer transition"
                >
                  {endingSession ? 'Ending...' : 'End Field Shift Tracking'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Employees Assigned Area But Awaiting Start Today */}
      {awaitingStart.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-2.5">
          <h4 className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
            <MapPin size={14} className="text-amber-600" /> Assigned Field Staff Not Yet Sharing Live GPS Today ({awaitingStart.length})
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {awaitingStart.map((item: any, idx: number) => {
              const empAreas: any[] =
                Array.isArray(item.assignedAreas) && item.assignedAreas.length > 0
                  ? item.assignedAreas
                  : item.assignedArea
                  ? [item.assignedArea]
                  : [];
              return (
                <div key={idx} className="p-3 rounded-xl bg-amber-50/50 border border-amber-200 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <strong className="text-gray-900 block">{item.employee?.fullName}</strong>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {empAreas.map((ar: any) => (
                          <span
                            key={ar.id}
                            className="px-1.5 py-0.5 rounded-md bg-white border border-amber-300 text-[10px] text-amber-900 font-bold inline-flex items-center gap-1"
                          >
                            📍 {ar.name} ({((ar.radiusMeters || 3000) / 1000).toFixed(1)} km)
                          </span>
                        ))}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-amber-300 text-amber-800 text-[10px] font-bold shrink-0">
                      Awaiting Start
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {empAreas.map((ar: any) => {
                      const areaTarget = targets.find(
                        (t) => t.employeeId === item.employee?.id && t.areaId === ar.id
                      );
                      return areaTarget ? (
                        <div key={ar.id} className="p-2 rounded-lg bg-white border border-amber-200/80 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[11px] font-bold text-gray-900 truncate block">
                              🎯 {ar.name}: {areaTarget.title}
                            </span>
                            <span className="text-[10px] text-emerald-700 font-semibold">
                              Progress: {areaTarget.completedShops}/{areaTarget.targetShops} shops • {areaTarget.status}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openTargetModal({
                                id: areaTarget.id,
                                employeeId: areaTarget.employeeId,
                                areaId: areaTarget.areaId,
                                title: areaTarget.title,
                                targetDate: areaTarget.targetDate,
                                targetShops: areaTarget.targetShops,
                                targetAmount: areaTarget.targetAmount,
                                notes: areaTarget.notes || '',
                              })
                            }
                            className="px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-[10px] shrink-0 cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                      ) : (
                        <button
                          key={ar.id}
                          type="button"
                          onClick={() =>
                            openTargetModal({
                              employeeId: item.employee?.id,
                              areaId: ar.id,
                            })
                          }
                          className="w-full py-1.5 px-2.5 rounded-lg bg-white hover:bg-emerald-50 border border-emerald-300 text-[#064D2B] font-bold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer transition"
                        >
                          <Plus size={12} /> Set Work Target for {ar.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Manual Field Work Targets & Completion Tracker */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div>
            <h4 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
              <Target size={16} className="text-[#0C831F]" /> Assigned Area Work Targets &amp; Completion ({targets.length})
            </h4>
            <p className="text-[11px] text-gray-500">
              Manually allot daily work &amp; area targets to employees. Recording visits inside their allotted zone updates progress automatically, and staff mark completion with live GPS verification.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-gray-50 text-xs">
              <Calendar size={13} className="text-gray-500" />
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="bg-transparent font-bold text-gray-800 outline-none text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => openTargetModal()}
              className="px-3 py-1.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={13} /> Add Target
            </button>
          </div>
        </div>

        {targets.length === 0 ? (
          <div className="p-6 text-center rounded-xl bg-gray-50 border border-dashed border-gray-300 text-xs text-gray-500">
            No manual area targets entered for <strong>{targetDate}</strong> yet. Click <strong>Enter Area Work Target</strong> above (or <strong>Set Work Target</strong> on any employee card) to assign today's work.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {targets.map((t) => {
              const pct = t.targetShops > 0 ? Math.min(100, Math.round((t.completedShops / t.targetShops) * 100)) : 100;
              const isCompleted = t.status === 'COMPLETED';
              return (
                <div
                  key={t.id}
                  className={`p-3.5 rounded-xl border space-y-2.5 ${
                    isCompleted
                      ? 'bg-emerald-50/50 border-emerald-200'
                      : t.status === 'IN_PROGRESS'
                      ? 'bg-sky-50/40 border-sky-200'
                      : 'bg-white border-gray-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-black uppercase text-emerald-800 tracking-wide block">
                        {t.employee?.fullName} • {t.employee?.employeeId}
                      </span>
                      <h5 className="text-sm font-extrabold text-gray-900 leading-snug mt-0.5">{t.title}</h5>
                      <span className="text-[11px] text-gray-600 font-semibold inline-flex items-center gap-1 mt-0.5">
                        <MapPin size={11} className="text-emerald-700" /> {t.area?.name} ({((t.area?.radiusMeters || 3000) / 1000).toFixed(1)} km)
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 inline-flex items-center gap-1 ${
                        isCompleted
                          ? t.completedInsideArea
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-600 text-white'
                          : t.status === 'IN_PROGRESS'
                          ? 'bg-sky-600 text-white'
                          : 'bg-gray-200 text-gray-800'
                      }`}
                    >
                      {isCompleted && <CheckCircle2 size={11} />}
                      {isCompleted
                        ? t.completedInsideArea
                          ? 'DONE IN AREA'
                          : 'COMPLETED'
                        : t.status === 'IN_PROGRESS'
                        ? 'IN PROGRESS'
                        : 'PENDING'}
                    </span>
                  </div>

                  {/* Progress bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-gray-700">
                        Visits: {t.completedShops} / {t.targetShops} shops
                      </span>
                      {t.targetAmount > 0 && (
                        <span className="text-emerald-800">
                          ₹{Number(t.achievedAmount || 0).toLocaleString('en-IN')} / ₹{Number(t.targetAmount).toLocaleString('en-IN')}
                        </span>
                      )}
                    </div>
                    <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${isCompleted ? 'bg-emerald-600' : 'bg-[#0C831F]'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {t.notes && <p className="text-[11px] text-gray-600 line-clamp-2">{t.notes}</p>}
                  {isCompleted && t.completionRemarks && (
                    <p className="text-[11px] text-emerald-900 bg-white/80 p-2 rounded-lg border border-emerald-200">
                      <strong>Employee Note:</strong> {t.completionRemarks}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          openTargetModal({
                            id: t.id,
                            employeeId: t.employeeId,
                            areaId: t.areaId,
                            title: t.title,
                            targetDate: t.targetDate,
                            targetShops: t.targetShops,
                            targetAmount: t.targetAmount,
                            notes: t.notes || '',
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 size={11} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTarget(t)}
                        className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                        title="Delete Target"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    {!isCompleted && (
                      <button
                        type="button"
                        onClick={() => handleAdminCompleteTarget(t)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 size={12} /> Mark Done
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal: Manual Area Work Target Entry */}
      {showTargetModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden border border-emerald-200">
            <div className="p-4 bg-[#064D2B] text-white flex items-center justify-between">
              <h3 className="text-base font-black flex items-center gap-2">
                <Target size={18} /> {targetForm.id ? 'Edit Area Work Target' : 'Enter Manual Area Work Target'}
              </h3>
              <button
                type="button"
                onClick={() => setShowTargetModal(false)}
                className="p-1 rounded-full hover:bg-white/20 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveTarget} className="p-5 space-y-3.5 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Field Employee *</label>
                  <select
                    required
                    value={targetForm.employeeId}
                    onChange={(e) => {
                      const nextEmpId = e.target.value;
                      const empAwaiting =
                        awaitingStart
                          .find((a) => a.employee?.id === nextEmpId)
                          ?.assignedAreas?.map((ar: any) => ar.id)
                          .filter(Boolean) || [];
                      const empSess =
                        sessions
                          .find((s) => s.employeeId === nextEmpId)
                          ?.assignedAreas?.map((ar: any) => ar.id)
                          .filter(Boolean) || [];
                      const matchedList = empAwaiting.length > 0 ? empAwaiting : empSess;
                      const matchedSingle =
                        matchedList[0] || sessions.find((s) => s.employeeId === nextEmpId)?.areaId;
                      setTargetForm((prev) => ({
                        ...prev,
                        employeeId: nextEmpId,
                        areaId: matchedSingle || prev.areaId,
                        areaIds: matchedList.length > 0 ? matchedList : prev.areaIds,
                      }));
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-gray-300 text-xs font-bold text-gray-900 bg-white"
                  >
                    <option value="">-- Select Employee --</option>
                    {employeesList.map((emp: any) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} {emp.employeeCode ? `(${emp.employeeCode})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-gray-700">
                      {targetForm.id ? 'Allotted Area *' : `Allotted Areas (${targetForm.areaIds.length} selected) *`}
                    </label>
                    {!targetForm.id && (
                      <button
                        type="button"
                        onClick={() => setManualAreaMode((v) => !v)}
                        className="text-[11px] font-bold text-[#0C831F] hover:underline cursor-pointer"
                      >
                        {manualAreaMode ? '← Choose from list' : '+ Type New Area'}
                      </button>
                    )}
                  </div>
                  {manualAreaMode ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        required
                        placeholder="e.g., Kazipet Market"
                        value={customAreaName}
                        onChange={(e) => setCustomAreaName(e.target.value)}
                        className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-emerald-400 text-xs font-bold text-gray-900 bg-white"
                      />
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        max="25"
                        title="Allowed radius in km"
                        value={customAreaRadiusKm}
                        onChange={(e) => setCustomAreaRadiusKm(Number(e.target.value))}
                        className="w-16 h-10 px-2 rounded-xl border border-gray-300 text-xs font-bold text-gray-900 text-center"
                      />
                      <span className="text-[10px] font-bold text-gray-500">km</span>
                    </div>
                  ) : targetForm.id ? (
                    <select
                      required
                      value={targetForm.areaId}
                      onChange={(e) => setTargetForm({ ...targetForm, areaId: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-gray-300 text-xs font-bold text-gray-900 bg-white"
                    >
                      <option value="">-- Select Area --</option>
                      {areasList.map((a: any) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({((a.radiusMeters || 3000) / 1000).toFixed(1)} km)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="max-h-28 overflow-y-auto p-2 rounded-xl border border-gray-300 bg-gray-50 grid grid-cols-1 gap-1">
                      {areasList.map((a: any) => {
                        const checked = targetForm.areaIds.includes(a.id);
                        return (
                          <label
                            key={a.id}
                            className={`flex items-center gap-2 px-2 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                              checked ? 'bg-emerald-100 text-[#064D2B]' : 'hover:bg-white text-gray-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...targetForm.areaIds, a.id]
                                  : targetForm.areaIds.filter((id) => id !== a.id);
                                setTargetForm({ ...targetForm, areaIds: next, areaId: next[0] || '' });
                              }}
                              className="rounded border-gray-400 text-[#064D2B]"
                            />
                            <span className="truncate">{a.name}</span>
                            <span className="text-[10px] text-gray-500 ml-auto">
                              {((a.radiusMeters || 3000) / 1000).toFixed(1)} km
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">Work / Target Goal *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Visit Warangal Market fruit buyers & confirm 5 orders"
                  value={targetForm.title}
                  onChange={(e) => setTargetForm({ ...targetForm, title: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-gray-300 text-xs font-semibold text-gray-900"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={targetForm.targetDate}
                    onChange={(e) => setTargetForm({ ...targetForm, targetDate: e.target.value })}
                    className="w-full h-10 px-2.5 rounded-xl border border-gray-300 text-xs font-bold text-gray-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Target Shops</label>
                  <input
                    type="number"
                    min={0}
                    value={targetForm.targetShops}
                    onChange={(e) => setTargetForm({ ...targetForm, targetShops: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl border border-gray-300 text-xs font-bold text-gray-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Target ₹ Value</label>
                  <input
                    type="number"
                    min={0}
                    value={targetForm.targetAmount}
                    onChange={(e) => setTargetForm({ ...targetForm, targetAmount: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl border border-gray-300 text-xs font-bold text-gray-900"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">Instructions / Notes</label>
                <textarea
                  rows={2}
                  placeholder="Specific market streets, wholesale shops, or collection instructions..."
                  value={targetForm.notes}
                  onChange={(e) => setTargetForm({ ...targetForm, notes: e.target.value })}
                  className="w-full p-2.5 rounded-xl border border-gray-300 text-xs text-gray-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowTargetModal(false)}
                  className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTarget}
                  className="px-5 py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {savingTarget ? 'Saving...' : 'Assign Target & Notify Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
