import React from 'react';
import { Calendar } from 'lucide-react';

interface AttendanceRecordLite {
  id: string;
  date: string;
  status: string;
  clockInTime?: string;
  clockOutTime?: string;
  shiftEndTime?: string;
  lateMinutes?: number;
  earlyDepartureMinutes?: number;
  earlyDeparturePenalty?: number | string;
  earlyDeparturePercentage?: number;
  penaltyAmount?: number | string;
}

interface HolidayLite {
  id: string;
  date: string;
  name: string;
}

interface EmployeeAttendanceCalendarProps {
  monthYear: string; // "YYYY-MM"
  records: AttendanceRecordLite[];
  holidays?: HolidayLite[];
  onMonthChange?: (nextMonth: string) => void;
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export const EmployeeAttendanceCalendar: React.FC<EmployeeAttendanceCalendarProps> = ({
  monthYear,
  records = [],
  holidays = [],
  onMonthChange,
}) => {
  const [yStr, mStr] = (monthYear || new Date().toISOString().slice(0, 7)).split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const firstWeekday = new Date(year, monthIdx, 1).getDay();

  const todayIstStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  const recordByDate = new Map<string, AttendanceRecordLite>();
  for (const r of records) {
    const key = new Date(r.date).toISOString().slice(0, 10);
    recordByDate.set(key, r);
  }

  const holidayByDate = new Map<string, HolidayLite>();
  for (const h of holidays) {
    const key = new Date(h.date).toISOString().slice(0, 10);
    holidayByDate.set(key, h);
  }

  const cells: Array<{ day: number | null; dateStr?: string }> = [];
  for (let i = 0; i < firstWeekday; i++) cells.push({ day: null });

  const absentDates: string[] = [];
  const earlyLeaveEntries: Array<{ label: string; mins: number; pct: number; penalty: number }> = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({ day: d, dateStr });
    const rec = recordByDate.get(dateStr);
    const shortDate = new Date(`${dateStr}T00:00:00.000Z`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
    });
    if (rec && Number(rec.earlyDepartureMinutes || 0) > 0) {
      earlyLeaveEntries.push({
        label: shortDate,
        mins: Number(rec.earlyDepartureMinutes || 0),
        pct: Number(rec.earlyDeparturePercentage || 0),
        penalty: Number(rec.earlyDeparturePenalty || 0),
      });
    } else if (!rec && dateStr < todayIstStr && !holidayByDate.has(dateStr)) {
      absentDates.push(shortDate);
    }
  }

  const monthTitle = new Date(year, monthIdx, 1).toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-xs p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Calendar size={15} className="text-[#087A3E]" />
          <h3 className="text-xs font-extrabold text-gray-900 uppercase tracking-wide">
            Attendance Calendar · {monthTitle} ({daysInMonth} Days)
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          {onMonthChange && (
            <input
              type="month"
              value={monthYear}
              onChange={(e) => onMonthChange(e.target.value)}
              className="px-2 py-0.5 border border-gray-300 rounded text-[11px] font-semibold bg-white"
            />
          )}
          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold">Present (SAFAL)</span>
          <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-bold">Early Out (-% Red)</span>
          <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">Absent</span>
          <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-bold">Holiday</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
        {/* Compact Mini Calendar Grid */}
        <div className="md:col-span-7 max-w-md">
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-gray-400 mb-1">
            {WEEKDAYS.map((wd, i) => (
              <div key={i}>{wd}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell, idx) => {
              if (!cell.day || !cell.dateStr) {
                return <div key={`empty-${idx}`} className="h-10" />;
              }
              const rec = recordByDate.get(cell.dateStr);
              const hol = holidayByDate.get(cell.dateStr);
              const isToday = cell.dateStr === todayIstStr;
              const isPast = cell.dateStr < todayIstStr;

              if (rec) {
                const earlyMins = Number(rec.earlyDepartureMinutes || 0);
                const earlyPct = Number(rec.earlyDeparturePercentage || 0);
                const earlyPen = Number(rec.earlyDeparturePenalty || 0);

                if (earlyMins > 0 || earlyPct > 0) {
                  const displayPct = Math.max(1, earlyPct);
                  const fillPct = Math.max(28, Math.min(100, displayPct));
                  return (
                    <div
                      key={cell.dateStr}
                      title={`${cell.dateStr}: Left ${earlyMins}m early (${displayPct}% early before ${rec.shiftEndTime || 'shift end'}) · Deduction ₹${earlyPen}`}
                      style={{
                        background: `linear-gradient(to top, #dc2626 ${fillPct}%, #087A3E ${fillPct}%)`,
                      }}
                      className="h-10 rounded-lg border-2 border-rose-600 text-white flex flex-col items-center justify-center leading-none shadow-xs"
                    >
                      <span className="text-[11px] font-extrabold drop-shadow-xs">{cell.day}</span>
                      <span className="text-[8px] font-black tracking-tight uppercase bg-rose-700/90 px-1 rounded mt-0.5">
                        -{displayPct}%
                      </span>
                    </div>
                  );
                }

                return (
                  <div
                    key={cell.dateStr}
                    title={`${cell.dateStr}: SAFAL Present (${rec.status})`}
                    className="h-10 rounded-lg bg-[#087A3E] text-white flex flex-col items-center justify-center leading-none"
                  >
                    <span className="text-[11px] font-extrabold">{cell.day}</span>
                    <span className="text-[7px] font-bold tracking-tight uppercase opacity-90">SAFAL</span>
                  </div>
                );
              }
              if (hol) {
                return (
                  <div
                    key={cell.dateStr}
                    title={`${cell.dateStr}: Holiday (${hol.name})`}
                    className="h-10 rounded-lg bg-sky-100 border border-sky-300 text-sky-900 flex flex-col items-center justify-center leading-none"
                  >
                    <span className="text-[11px] font-bold">{cell.day}</span>
                    <span className="text-[7px] font-bold uppercase">HOL</span>
                  </div>
                );
              }
              if (isPast) {
                return (
                  <div
                    key={cell.dateStr}
                    title={`${cell.dateStr}: Absent`}
                    className="h-10 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 flex flex-col items-center justify-center leading-none"
                  >
                    <span className="text-[11px] font-bold">{cell.day}</span>
                    <span className="text-[7px] font-bold uppercase">ABS</span>
                  </div>
                );
              }
              return (
                <div
                  key={cell.dateStr}
                  className={`h-10 rounded-lg border flex items-center justify-center text-[11px] font-semibold ${
                    isToday ? 'border-amber-400 bg-amber-50 text-amber-900 font-bold' : 'border-gray-200 text-gray-500'
                  }`}
                >
                  {cell.day}
                </div>
              );
            })}
          </div>
        </div>

        {/* Direct Absent / Early-Out Days Summary */}
        <div className="md:col-span-5 bg-gray-50 rounded-xl border border-gray-200 p-3 text-xs space-y-3">
          <div className="space-y-1.5">
            <div className="font-bold text-gray-800">
              Early Leave Deductions ({earlyLeaveEntries.length})
            </div>
            {earlyLeaveEntries.length === 0 ? (
              <p className="text-[11px] text-emerald-700 font-semibold">
                No early departures recorded this month.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {earlyLeaveEntries.map((e) => (
                  <span
                    key={e.label}
                    className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold"
                  >
                    {e.label}: -{e.pct}% ({e.mins}m · -₹{e.penalty})
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5 pt-2 border-t border-gray-200">
            <div className="font-bold text-gray-800">
              Absent Days This Month ({absentDates.length})
            </div>
            {absentDates.length === 0 ? (
              <p className="text-[11px] text-emerald-700 font-semibold">
                No absent days recorded so far this month.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {absentDates.map((d) => (
                  <span
                    key={d}
                    className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold"
                  >
                    {d} (Absent)
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
