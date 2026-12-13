import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { getEmployeeShiftConfig } from '../../utils/shiftConfig';
import { AttendancePhotoModal } from '../AttendancePhotoModal';
import { PhotoLightboxModal } from '../PhotoLightboxModal';
import { EmployeeAttendanceCalendar } from '../EmployeeAttendanceCalendar';
import { resolvePhotoUrl } from '../../utils/imageUtils';

interface MobileAttendanceWorkspaceProps {
  onNotify: (msg: string) => void;
  onOpenFullHRDesk: () => void;
}

const fmtNum = (n?: number | string | null) =>
  Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export const MobileAttendanceWorkspace: React.FC<MobileAttendanceWorkspaceProps> = ({
  onNotify,
  onOpenFullHRDesk,
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const defaultDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  const [todayData, setTodayData] = useState<any>(null);
  const [todayLoading, setTodayLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [activeSubTab, setActiveSubTab] = useState<'calendar' | 'logs' | 'roster'>(isAdmin ? 'roster' : 'calendar');
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [employeeSummary, setEmployeeSummary] = useState<any>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [selectedDate, setSelectedDate] = useState(defaultDate);
  const [selectedDept, setSelectedDept] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [rosterData, setRosterData] = useState<any>(null);
  const [rosterLoading, setRosterLoading] = useState(false);

  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [photoModalType, setPhotoModalType] = useState<'in' | 'out'>('in');
  const [lightboxData, setLightboxData] = useState<{
    photoUrl: string;
    title: string;
    time?: string;
    location?: string;
    staffName?: string;
  } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadTodayStatus = useCallback(async () => {
    try {
      setTodayLoading(true);
      const res = await api.getTodayAttendance();
      setTodayData(res);
    } catch {
      // silent fallback
    } finally {
      setTodayLoading(false);
    }
  }, []);

  const loadEmployeeSummary = useCallback(async () => {
    try {
      setSummaryLoading(true);
      const res = await api.getEmployeeAttendanceSummary(selectedMonth);
      setEmployeeSummary(res);
    } catch {
      // silent
    } finally {
      setSummaryLoading(false);
    }
  }, [selectedMonth]);

  const loadAdminRoster = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setRosterLoading(true);
      const res = await api.getAllAttendance(`?date=${selectedDate}&department=${selectedDept}`);
      setRosterData(res);
    } catch {
      // silent
    } finally {
      setRosterLoading(false);
    }
  }, [isAdmin, selectedDate, selectedDept]);

  useEffect(() => {
    loadTodayStatus();
  }, [loadTodayStatus]);

  useEffect(() => {
    loadEmployeeSummary();
  }, [loadEmployeeSummary]);

  useEffect(() => {
    if (isAdmin) loadAdminRoster();
  }, [isAdmin, loadAdminRoster]);

  const handlePhotoSubmit = async (photoBase64: string, location: string, gpsData?: any) => {
    try {
      setActionLoading(true);
      setFeedback(null);
      if (photoModalType === 'in') {
        const res = await api.clockInAttendance({
          photo: photoBase64,
          location,
          latitude: gpsData?.latitude,
          longitude: gpsData?.longitude,
          gpsAccuracyMeters: gpsData?.accuracy,
          workplaceLocationId: gpsData?.workplaceLocationId,
        });
        setFeedback({ type: 'success', message: res.message || 'Arrival selfie verified & clocked in!' });
        onNotify('Arrival attendance recorded');
      } else {
        const res = await api.clockOutAttendance({
          photo: photoBase64,
          location,
          latitude: gpsData?.latitude,
          longitude: gpsData?.longitude,
          gpsAccuracyMeters: gpsData?.accuracy,
          workplaceLocationId: gpsData?.workplaceLocationId,
        });
        setFeedback({ type: 'success', message: res.message || 'Departure verified & shift completed!' });
        onNotify('Departure attendance recorded');
      }
      await Promise.all([loadTodayStatus(), loadEmployeeSummary(), isAdmin ? loadAdminRoster() : Promise.resolve()]);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to record attendance' });
    } finally {
      setActionLoading(false);
    }
  };

  const record = todayData?.record;
  const isPresent = Boolean(record);
  const isClockedOut = Boolean(record?.clockOutTime);
  const shiftConfig = todayData?.shiftConfig || getEmployeeShiftConfig(user || undefined);
  const TARGET_MINS = shiftConfig.totalMinutes || 480;

  let elapsedMinutes = 0;
  let elapsedText = '--:--';
  if (isPresent && record?.clockInTime) {
    const start = new Date(record.clockInTime).getTime();
    const end = record?.clockOutTime ? new Date(record.clockOutTime).getTime() : currentTime.getTime();
    elapsedMinutes = Math.max(0, Math.floor((end - start) / 60000));
    elapsedText = `${Math.floor(elapsedMinutes / 60)}h ${elapsedMinutes % 60}m`;
  }
  const progressPercent = Math.min(100, Math.round((elapsedMinutes / TARGET_MINS) * 100));
  const remainingMins = Math.max(0, TARGET_MINS - elapsedMinutes);
  const remainingText = `${Math.floor(remainingMins / 60)}h ${remainingMins % 60}m`;

  const istParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(currentTime);
  const nowIstTotal =
    parseInt(istParts.find((p) => p.type === 'hour')?.value || '0', 10) * 60 +
    parseInt(istParts.find((p) => p.type === 'minute')?.value || '0', 10);
  const shiftEndTotal = (shiftConfig.endHour ?? 14) * 60 + (shiftConfig.endMinute ?? 0);
  const earlyNowMinutes = Math.max(0, shiftEndTotal - nowIstTotal);
  const earlyNowPenalty = earlyNowMinutes > 0 ? Math.ceil(earlyNowMinutes / 30) * 100 : 0;

  const clockParts = currentTime
    .toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
    .split(' ');
  const clockMain = clockParts[0] || '';
  const clockMeridiem = (clockParts[1] || '').toUpperCase();
  const dateLabel = currentTime.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const formatTime = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }) : '--:--';

  const filteredRoster = useMemo(() => {
    const rows = rosterData?.roster || [];
    if (!searchQuery.trim()) return rows;
    const q = searchQuery.toLowerCase();
    return rows.filter(
      (r: any) =>
        r.fullName?.toLowerCase().includes(q) ||
        r.employeeCode?.toLowerCase().includes(q) ||
        r.department?.toLowerCase().includes(q)
    );
  }, [rosterData, searchQuery]);

  const exportAttendanceCSV = () => {
    const rows = employeeSummary?.records || [];
    const header = ['Date', 'In Time', 'Out Time', 'Shift', 'Location', 'Late (m)', 'Early (%)', 'Penalty'];
    const lines = [
      header.join(','),
      ...rows.map((r: any) =>
        [
          `"${new Date(r.date).toLocaleDateString('en-IN')}"`,
          `"${formatTime(r.clockInTime)}"`,
          `"${r.clockOutTime ? formatTime(r.clockOutTime) : 'Active'}"`,
          `"${r.assignedShiftName || shiftConfig.shiftName}"`,
          `"${r.workplaceName || 'Office'}"`,
          r.lateMinutes || 0,
          r.earlyDeparturePercentage || 0,
          r.penaltyAmount || 0,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SAFAL_Attendance_${selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Attendance CSV exported');
  };

  return (
    <div className="space-y-3.5 pb-6">
      {/* 1. Executive Biometric Clock & GPS Check-In White Glass Hero */}
      <section className="safal-glass-hero rounded-[26px] p-4 space-y-3.5 text-[#12472D]">
        {/* Header Bar */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-ping" />
              <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                SAFAL · GPS GeoClock
              </span>
            </div>
            <h1 className="font-editorial text-[22px] font-bold leading-tight text-[#12472D] mt-0.5">
              Workforce Attendance
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={exportAttendanceCSV}
              className="w-9 h-9 rounded-[13px] bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center shadow-2xs cursor-pointer active:scale-95 transition"
              title="Export Attendance CSV"
            >
              <Download size={15} />
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenFullHRDesk}
                className="px-2.5 h-9 rounded-[13px] bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-['Manrope'] font-extrabold flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition"
              >
                <SlidersHorizontal size={13} />
                <span>HR Desk</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Animated Radar + Crisp Digital Clock Stage */}
        <div className="safal-glass-subtile rounded-[22px] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {/* Animated Pulsing Biometric Radar Badge */}
              <div className="relative w-12 h-12 rounded-2xl bg-gradient-to-br from-[#087A3E] to-[#054022] flex items-center justify-center text-white shadow-[0_8px_20px_rgba(6,77,43,0.28)] shrink-0">
                <span className="anim-radar-ring" />
                <Clock size={21} className="relative z-10" strokeWidth={2.2} />
              </div>

              <div className="min-w-0">
                <div className="text-[10px] font-['Manrope'] font-bold uppercase tracking-wider text-[#5A7566] truncate">
                  {dateLabel}
                </div>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="font-['Manrope'] text-[28px] font-extrabold tracking-tight text-[#064D2B] tabular-nums leading-none">
                    {clockMain}
                  </span>
                  <span className="px-1.5 py-0.5 rounded-md bg-[#EDF5EF] text-[#064D2B] text-[9.5px] font-['Manrope'] font-extrabold">
                    {clockMeridiem}
                  </span>
                </div>
              </div>
            </div>

            {todayLoading ? (
              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold animate-pulse shrink-0">
                Syncing...
              </span>
            ) : !isPresent ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-['Manrope'] font-extrabold shrink-0">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                Pending
              </span>
            ) : (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-['Manrope'] font-extrabold border shrink-0 ${
                  record?.status === 'LATE'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-emerald-50 text-[#064D2B] border-[#CBE0D1]'
                }`}
              >
                <CheckCircle2 size={12} />
                {record?.status === 'LATE' ? 'Late In' : 'Present'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#557061] border-t border-[#E6F0EA] pt-2">
            <span className="inline-flex items-center gap-1 truncate font-medium">
              <MapPin size={12} className="text-[#087A3E] shrink-0" />
              <span className="truncate">{record?.workplaceName || 'Raipura, Hanamkonda Hub'}</span>
            </span>
            <span className="font-['Manrope'] font-bold text-[#064D2B] shrink-0">
              {shiftConfig.displayTiming}
            </span>
          </div>

          {isPresent && !isClockedOut && (
            <div className="pt-1 space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-['Manrope'] font-bold text-[#064D2B]">
                <span>Shift Progress ({progressPercent}%)</span>
                <span className="tabular-nums">
                  {elapsedText} / {shiftConfig.totalHoursText}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#DCECE1] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#064D2B] to-[#10B981] transition-all duration-500"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="text-[10px] font-medium text-[#5A7566] flex items-center justify-between">
                <span>{remainingMins > 0 ? `${remainingText} remaining` : 'Shift Target Completed'}</span>
                {earlyNowMinutes > 0 && (
                  <span className="text-rose-700 font-bold">Early Exit Cut: ₹{earlyNowPenalty}</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Feedback Toast inside Card */}
        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2 border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 text-[#064D2B] border-[#CBE0D1]'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {feedback.type === 'success' ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertTriangle size={15} className="shrink-0" />}
              <span className="leading-snug">{feedback.message}</span>
            </div>
            <button type="button" onClick={() => setFeedback(null)} className="text-xs font-bold bg-transparent border-0 cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* Signature Animated Biometric Action CTA */}
        {!isPresent ? (
          <button
            type="button"
            disabled={actionLoading || todayLoading}
            onClick={() => {
              setPhotoModalType('in');
              setShowPhotoModal(true);
            }}
            className="relative overflow-hidden w-full py-3.5 px-4 rounded-[18px] bg-gradient-to-r from-[#053D21] via-[#087A3E] to-[#0B944C] text-white font-['Manrope'] font-extrabold text-[13.5px] shadow-[0_12px_28px_rgba(6,77,43,0.3)] flex items-center justify-center gap-2.5 cursor-pointer border-0 active:scale-[0.97] transition-all duration-200 disabled:opacity-60 anim-shine group"
          >
            <span className="w-8 h-8 rounded-xl bg-white/18 flex items-center justify-center group-hover:scale-110 transition">
              <Camera size={17} />
            </span>
            <span>{actionLoading ? 'Recording Arrival...' : `Office In · Selfie Check-In (${shiftConfig.startTimeFormatted})`}</span>
          </button>
        ) : !isClockedOut ? (
          <button
            type="button"
            disabled={actionLoading || todayLoading}
            onClick={() => {
              setPhotoModalType('out');
              setShowPhotoModal(true);
            }}
            className="relative overflow-hidden w-full py-3.5 px-4 rounded-[18px] bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 text-white font-['Manrope'] font-extrabold text-[13.5px] shadow-[0_12px_28px_rgba(29,78,216,0.28)] flex items-center justify-center gap-2.5 cursor-pointer border-0 active:scale-[0.97] transition-all duration-200 disabled:opacity-60 anim-shine group"
          >
            <span className="w-8 h-8 rounded-xl bg-white/18 flex items-center justify-center group-hover:scale-110 transition">
              <LogOut size={17} />
            </span>
            <span>{actionLoading ? 'Recording Exit...' : `Office Out · Take Departure Photo (${shiftConfig.endTimeFormatted})`}</span>
          </button>
        ) : (
          <div className="w-full py-3 px-4 rounded-[18px] bg-emerald-50 border border-[#CBE0D1] text-[#064D2B] font-['Manrope'] font-extrabold text-xs flex items-center justify-center gap-2">
            <ShieldCheck size={16} />
            <span>Shift Completed Today ({elapsedText})</span>
          </div>
        )}

        {/* Photo Proofs Row (When Available) */}
        {(record?.photoUrl || record?.clockOutPhotoUrl) && (
          <div className="grid grid-cols-2 gap-2">
            {record?.photoUrl && (
              <button
                type="button"
                onClick={() =>
                  setLightboxData({
                    photoUrl: record.photoUrl,
                    title: 'Arrival Verification Photo',
                    time: formatTime(record.clockInTime),
                    location: record.location || record.workplaceName,
                    staffName: user?.name,
                  })
                }
                className="py-2 px-3 rounded-xl bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] text-[11px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition"
              >
                <Camera size={13} /> Arrival Photo
              </button>
            )}
            {record?.clockOutPhotoUrl && (
              <button
                type="button"
                onClick={() =>
                  setLightboxData({
                    photoUrl: record.clockOutPhotoUrl,
                    title: 'Departure Verification Photo',
                    time: formatTime(record.clockOutTime),
                    location: record.location || record.workplaceName,
                    staffName: user?.name,
                  })
                }
                className="py-2 px-3 rounded-xl bg-white/85 hover:bg-white border border-blue-200 text-blue-800 text-[11px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition"
              >
                <Camera size={13} /> Exit Photo
              </button>
            )}
          </div>
        )}

        {/* Clean 2x2 Frosted Stat Tiles */}
        <div className="grid grid-cols-2 gap-2">
          <div className="safal-glass-subtile rounded-2xl px-3 py-2">
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B8275]">Shift Type</div>
            <div className="font-['Manrope'] text-[11.5px] font-extrabold text-[#12472D] truncate mt-0.5">
              {shiftConfig.shiftName}
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-3 py-2">
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B8275]">Target Hours</div>
            <div className="font-['Manrope'] text-[11.5px] font-extrabold text-[#064D2B] mt-0.5">
              {shiftConfig.totalHoursText} Daily
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-3 py-2">
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B8275]">Arrival (In)</div>
            <div className="font-['Manrope'] text-[12px] font-extrabold text-[#12472D] tabular-nums mt-0.5">
              {formatTime(record?.clockInTime)}
            </div>
          </div>
          <div className="safal-glass-subtile rounded-2xl px-3 py-2">
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B8275]">
              {record?.clockOutTime ? 'Departure (Out)' : 'Worked Today'}
            </div>
            <div className="font-['Manrope'] text-[12px] font-extrabold text-[#087A3E] tabular-nums mt-0.5">
              {record?.clockOutTime ? formatTime(record.clockOutTime) : elapsedText}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Sleek Segmented App Pill Switcher */}
      <div className="safal-glass-card rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveSubTab('roster')}
            className={`py-2 px-3 rounded-xl text-[11.5px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition active:scale-95 ${
              activeSubTab === 'roster' ? 'bg-[#064D2B] text-white shadow-xs' : 'bg-transparent text-[#4D6B58] hover:bg-white/60'
            }`}
          >
            <Users size={13} /> Staff Roster
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveSubTab('calendar')}
          className={`py-2 px-3 rounded-xl text-[11.5px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition active:scale-95 ${
            activeSubTab === 'calendar' ? 'bg-[#064D2B] text-white shadow-xs' : 'bg-transparent text-[#4D6B58] hover:bg-white/60'
          }`}
        >
          <Calendar size={13} /> Calendar
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('logs')}
          className={`py-2 px-3 rounded-xl text-[11.5px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition active:scale-95 ${
            activeSubTab === 'logs' ? 'bg-[#064D2B] text-white shadow-xs' : 'bg-transparent text-[#4D6B58] hover:bg-white/60'
          }`}
        >
          <DollarSign size={13} /> Salary &amp; Logs
        </button>
      </div>

      {/* 3. Tab Content */}
      {activeSubTab === 'roster' && isAdmin ? (
        <div className="space-y-3">
          {/* Date, Department & Search */}
          <div className="safal-glass-card rounded-[22px] p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-white/85 border border-[#DCE8DF] text-xs font-['Manrope'] font-bold text-[#12472D]"
              />
              <select
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-white/85 border border-[#DCE8DF] text-xs font-['Manrope'] font-bold text-[#12472D]"
              >
                <option value="All">All Departments</option>
                <option value="Logistics">Logistics</option>
                <option value="Sales">Sales</option>
                <option value="Operations">Operations</option>
                <option value="Procurement">Procurement</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-9 px-3 rounded-xl bg-white/85 border border-[#DCE8DF] flex items-center gap-2">
                <Search size={14} className="text-[#6B8275]" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search staff name or EMP code..."
                  className="flex-1 bg-transparent border-0 outline-none text-xs font-medium text-[#12472D]"
                />
              </div>
              <button
                type="button"
                onClick={loadAdminRoster}
                className="w-9 h-9 rounded-xl bg-[#EDF5EF] text-[#064D2B] flex items-center justify-center border border-[#CBE0D1] cursor-pointer active:scale-95 transition"
                title="Refresh Roster"
              >
                <RefreshCw size={14} className={rosterLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {/* 2x2 Roster KPI Tiles */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">Total Personnel</div>
              <div className="font-['Manrope'] text-xl font-extrabold text-[#12472D] mt-0.5 tabular-nums">
                {rosterData?.summary?.totalStaff ?? 0}
              </div>
            </div>
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#087A3E]">Present Today</div>
              <div className="font-['Manrope'] text-xl font-extrabold text-[#064D2B] mt-0.5 tabular-nums">
                {rosterData?.summary?.presentCount ?? 0}
              </div>
            </div>
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B8275]">On-Time Arrivals</div>
              <div className="font-['Manrope'] text-xl font-extrabold text-[#087A3E] mt-0.5 tabular-nums">
                {rosterData?.summary?.onTimeCount ?? 0}
              </div>
            </div>
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700">Penalties Today</div>
              <div className="font-['Manrope'] text-xl font-extrabold text-rose-700 mt-0.5 tabular-nums">
                ₹{fmtNum(rosterData?.summary?.totalPenaltiesToday || 0)}
              </div>
            </div>
          </div>

          {/* Staff Cards */}
          {rosterLoading ? (
            <div className="safal-glass-card rounded-2xl p-7 text-center">
              <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-[#087A3E] mx-auto mb-2" />
              <p className="text-xs font-semibold text-[#6B8275]">Loading live roster...</p>
            </div>
          ) : filteredRoster.length === 0 ? (
            <div className="safal-glass-card rounded-2xl p-6 text-center text-xs font-semibold text-[#6B8275]">
              No matching staff records.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRoster.map((r: any) => {
                const att = r.attendance;
                const penalty = Number(att?.penaltyAmount || 0);
                return (
                  <article key={r.userId} className="safal-glass-card rounded-[20px] p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-mono font-extrabold text-[#064D2B] bg-[#EDF5EF] px-2 py-0.5 rounded-md">
                            {r.employeeCode}
                          </span>
                          <span className="text-[10px] font-semibold text-[#6B8275]">{r.department}</span>
                        </div>
                        <h3 className="font-editorial text-[16px] font-bold text-[#12472D] truncate mt-1">
                          {r.fullName}
                        </h3>
                        <div className="text-[10.5px] text-[#6B8275]">{r.shiftDisplayTiming || '09:00 AM – 06:00 PM'}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-['Manrope'] font-extrabold shrink-0 ${
                          !att
                            ? 'bg-slate-100 text-slate-600'
                            : att.status === 'LATE'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-emerald-50 text-[#064D2B] border border-[#CBE0D1]'
                        }`}
                      >
                        {!att ? 'Not Arrived' : att.status === 'LATE' ? 'Late' : 'Present'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 safal-glass-subtile rounded-xl px-2.5 py-2 text-[10.5px] tabular-nums">
                      <div>
                        <span className="block text-[9px] text-[#6B8275]">Arrival</span>
                        <strong className="text-[#064D2B]">{formatTime(att?.clockInTime)}</strong>
                      </div>
                      <div>
                        <span className="block text-[9px] text-[#6B8275]">Departure</span>
                        <strong className="text-[#12472D]">
                          {att?.clockOutTime ? formatTime(att.clockOutTime) : att ? 'Active' : '--:--'}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="block text-[9px] text-[#6B8275]">Penalty</span>
                        <strong className={penalty > 0 ? 'text-rose-700' : 'text-[#087A3E]'}>₹{fmtNum(penalty)}</strong>
                      </div>
                    </div>

                    {(att?.photoUrl || att?.clockOutPhotoUrl) && (
                      <div className="flex items-center gap-2">
                        {att.photoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxData({
                                photoUrl: att.photoUrl,
                                title: `Arrival · ${r.fullName}`,
                                time: formatTime(att.clockInTime),
                                location: att.workplaceName || att.location,
                                staffName: r.fullName,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#EDF5EF] text-[#064D2B] text-[10.5px] font-bold border border-[#CBE0D1] cursor-pointer"
                          >
                            <img src={resolvePhotoUrl(att.photoUrl)} alt="" className="w-4 h-4 rounded object-cover" />
                            <span>In Selfie</span>
                          </button>
                        )}
                        {att.clockOutPhotoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxData({
                                photoUrl: att.clockOutPhotoUrl,
                                title: `Departure · ${r.fullName}`,
                                time: formatTime(att.clockOutTime),
                                location: att.workplaceName || att.location,
                                staffName: r.fullName,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-blue-50 text-blue-800 text-[10.5px] font-bold border border-blue-200 cursor-pointer"
                          >
                            <img src={resolvePhotoUrl(att.clockOutPhotoUrl)} alt="" className="w-4 h-4 rounded object-cover" />
                            <span>Out Selfie</span>
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : activeSubTab === 'calendar' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase text-[#6B8275]">Days Present</div>
              <div className="font-['Manrope'] text-xl font-extrabold text-[#064D2B] mt-0.5 tabular-nums">
                {employeeSummary?.attendanceSummary?.presentDays ?? 0}
              </div>
              <div className="text-[10px] text-[#6B8275]">
                of {employeeSummary?.attendanceSummary?.totalWorkingDaysInMonth ?? '--'} days
              </div>
            </div>
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase text-[#6B8275]">On-Time / Late</div>
              <div className="font-['Manrope'] text-xl font-extrabold text-[#12472D] mt-0.5 tabular-nums">
                {employeeSummary?.attendanceSummary?.onTimeArrivals ?? 0}{' '}
                <span className="text-xs font-bold text-amber-700">
                  / {employeeSummary?.attendanceSummary?.lateArrivals ?? 0} late
                </span>
              </div>
            </div>
          </div>

          <div className="mobile-app-stage">
            <EmployeeAttendanceCalendar
              monthYear={selectedMonth}
              records={employeeSummary?.records || []}
              holidays={employeeSummary?.holidays || []}
              onMonthChange={setSelectedMonth}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Salary & Penalty Summary Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase text-[#6B8275]">Base Monthly Wage</div>
              <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] mt-0.5 tabular-nums">
                ₹{fmtNum(employeeSummary?.deductionSummary?.baseWageRate || 0)}
              </div>
            </div>
            <div className="safal-glass-card rounded-2xl p-3">
              <div className="text-[10px] font-bold uppercase text-rose-700">Accrued Penalties</div>
              <div className="font-['Manrope'] text-lg font-extrabold text-rose-700 mt-0.5 tabular-nums">
                ₹{fmtNum(employeeSummary?.deductionSummary?.totalPenaltyAccrued || 0)}
              </div>
            </div>
          </div>

          {/* Monthly Attendance History Cards */}
          {summaryLoading ? (
            <div className="safal-glass-card rounded-2xl p-7 text-center text-xs font-semibold text-[#6B8275]">
              Loading attendance logs...
            </div>
          ) : (employeeSummary?.records || []).length === 0 ? (
            <div className="safal-glass-card rounded-2xl p-6 text-center text-xs font-semibold text-[#6B8275]">
              No attendance logs for {selectedMonth}.
            </div>
          ) : (
            <div className="space-y-2">
              {(employeeSummary?.records || []).map((rec: any, idx: number) => (
                <article key={rec.id || idx} className="safal-glass-card rounded-2xl p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D]">
                      {new Date(rec.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </div>
                    <div className="text-[10.5px] text-[#6B8275] tabular-nums mt-0.5">
                      In: <strong>{formatTime(rec.clockInTime)}</strong> · Out:{' '}
                      <strong>{rec.clockOutTime ? formatTime(rec.clockOutTime) : 'Active'}</strong>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[9.5px] font-extrabold ${
                        Number(rec.earlyDepartureMinutes || 0) > 0
                          ? 'bg-rose-600 text-white'
                          : rec.status === 'LATE'
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-emerald-50 text-[#064D2B] border border-[#CBE0D1]'
                      }`}
                    >
                      {Number(rec.earlyDepartureMinutes || 0) > 0
                        ? `-${rec.earlyDeparturePercentage}% Early`
                        : rec.status || 'PRESENT'}
                    </span>
                    {Number(rec.penaltyAmount || 0) > 0 && (
                      <div className="text-[10.5px] font-mono font-bold text-rose-700 mt-0.5">
                        -₹{fmtNum(rec.penaltyAmount)}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Live Selfie Camera Verification Modal */}
      <AttendancePhotoModal
        isOpen={showPhotoModal}
        onClose={() => setShowPhotoModal(false)}
        onSubmit={handlePhotoSubmit}
        isSubmitting={actionLoading}
        type={photoModalType}
      />

      {/* Verified Attendance Photo Preview */}
      <PhotoLightboxModal
        photoUrl={lightboxData?.photoUrl || null}
        title={lightboxData?.title || 'Verified Attendance Photo'}
        time={lightboxData?.time}
        onClose={() => setLightboxData(null)}
        location={lightboxData?.location || 'Raipura, Hanamkonda, Telangana'}
        staffName={lightboxData?.staffName}
      />
    </div>
  );
};
