import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isAfter,
  isSameDay,
  isSameMonth,
  isWeekend,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  UserRound,
  X,
} from "lucide-react";

import { Layout } from "@/components/Layout";
import { useUsers } from "@/hooks/use-users";
import { api } from "@shared/routes";

const TIMEZONE = "Asia/Colombo";
const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type ShiftRecord = {
  id: number;
  userId: number;
  date: string;
  startTime: string | Date;
  endTime: string | Date | null;
  totalBreakMinutes: number | null;
  breakAllowanceMinutes: number | null;
  status?: string | null;
};

type BreakRecord = {
  id: number;
  userId: number;
  shiftId: number | null;
  categoryId: number | null;
  type: string;
  date: string;
  startTime: string | Date;
  endTime: string | Date | null;
  duration: number | null;
  // Snapshot written when the break starts. false means the actual time is
  // tracked for reporting but does not reduce Used / Remaining.
  countsTowardAllowance?: boolean | null;
};

type BreakCategoryRecord = {
  id: number;
  name: string;
  // Company-level switch: "Add configured time to total allowance".
  includeInTotalAllowance?: boolean | null;
  countsTowardAllowance?: boolean | null;
};

type UserRecord = {
  id: number;
  fullName?: string | null;
  username?: string | null;
  employeeCode?: string | null;
  telegramId?: string | null;
  department?: string | null;
  photoFileId?: string | null;
  isActive?: boolean;
};

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(
      payload?.message || `Request failed with status ${response.status}`,
    );
  }

  return response.json() as Promise<T>;
}

function formatMinutes(minutes: number | null | undefined): string {
  const safeMinutes = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(safeMinutes / 60);
  const remainingMinutes = safeMinutes % 60;

  return hours > 0
    ? `${hours}h ${remainingMinutes}m`
    : `${remainingMinutes}m`;
}

function breakDurationMinutes(record: BreakRecord, now = Date.now()): number {
  if (record.duration !== null && record.duration !== undefined) {
    return Math.max(0, Number(record.duration));
  }

  const start = new Date(record.startTime).getTime();
  const end = record.endTime ? new Date(record.endTime).getTime() : now;
  return Math.max(0, Math.ceil((end - start) / 60_000));
}

/**
 * A tracked-only break remains visible in the report but is excluded from
 * "Total breaks".
 *
 * We prefer the per-break countsTowardAllowance snapshot, then also respect
 * the current category's includeInTotalAllowance switch requested for this
 * report. Older rows without a snapshot fall back to the category default.
 */
function isTrackedOnlyBreak(
  record: BreakRecord,
  categoryById: Map<number, BreakCategoryRecord>,
): boolean {
  const category =
    record.categoryId !== null && record.categoryId !== undefined
      ? categoryById.get(record.categoryId)
      : undefined;

  const countsTowardAllowance =
    record.countsTowardAllowance ??
    category?.countsTowardAllowance ??
    true;

  const includedInConfiguredAllowance =
    category?.includeInTotalAllowance ?? true;

  return (
    countsTowardAllowance === false ||
    includedInConfiguredAllowance === false
  );
}

function userName(user: UserRecord): string {
  return (
    user.fullName?.trim() ||
    user.username?.trim() ||
    user.employeeCode?.trim() ||
    `Employee ${user.id}`
  );
}

function userInitial(user: UserRecord): string {
  return (
    userName(user)
      .replace(/[^A-Za-z0-9]/g, "")
      .charAt(0)
      .toUpperCase() || "?"
  );
}

function identityText(user: UserRecord): string {
  if (user.telegramId) return `Telegram ${user.telegramId}`;
  if (user.username) return `@${user.username}`;
  return "No secondary identity";
}

export default function ReportsMonthPage() {
  const [selectedMonth, setSelectedMonth] = useState(
    startOfMonth(new Date()),
  );
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [department, setDepartment] = useState("all");
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);

  const monthStart = startOfMonth(selectedMonth);
  const monthEnd = endOfMonth(selectedMonth);

  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });

  const reportStartDate = format(monthStart, "yyyy-MM-dd");
  const reportEndDate = format(monthEnd, "yyyy-MM-dd");
  const queryStartDate = format(calendarStart, "yyyy-MM-dd");
  const queryEndDate = format(calendarEnd, "yyyy-MM-dd");

  const calendarDays = useMemo(
    () =>
      eachDayOfInterval({
        start: calendarStart,
        end: calendarEnd,
      }),
    [calendarStart.getTime(), calendarEnd.getTime()],
  );

  const { data: users, isLoading: usersLoading } = useUsers();

  const {
    data: shifts = [],
    isLoading: shiftsLoading,
    error: shiftsError,
  } = useQuery<ShiftRecord[]>({
    queryKey: ["monthly-shifts", queryStartDate, queryEndDate],
    queryFn: () =>
      fetchJson<ShiftRecord[]>(
        `/api/shifts?startDate=${encodeURIComponent(
          queryStartDate,
        )}&endDate=${encodeURIComponent(queryEndDate)}`,
      ),
  });

  const {
    data: breaks = [],
    isLoading: breaksLoading,
    error: breaksError,
  } = useQuery<BreakRecord[]>({
    queryKey: ["monthly-breaks", queryStartDate, queryEndDate],
    queryFn: () =>
      fetchJson<BreakRecord[]>(
        `/api/breaks?startDate=${encodeURIComponent(
          queryStartDate,
        )}&endDate=${encodeURIComponent(queryEndDate)}`,
      ),
  });

  const {
    data: breakCategories = [],
    isLoading: breakCategoriesLoading,
    error: breakCategoriesError,
  } = useQuery<BreakCategoryRecord[]>({
    queryKey: ["/api/settings/categories", "monthly-report-accounting"],
    queryFn: () =>
      fetchJson<BreakCategoryRecord[]>("/api/settings/categories"),
  });

  const breakCategoryById = useMemo(
    () =>
      new Map<number, BreakCategoryRecord>(
        breakCategories.map((category) => [category.id, category]),
      ),
    [breakCategories],
  );

  const departments = useMemo(() => {
    const values = new Set(
      ((users || []) as UserRecord[])
        .map((user) => user.department?.trim())
        .filter(Boolean) as string[],
    );

    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [users]);

  const departmentEmployees = useMemo(() => {
    return ((users || []) as UserRecord[])
      .filter((user) => {
        if (user.isActive === false) return false;

        return (
          department === "all" ||
          (user.department || "").toLowerCase() === department.toLowerCase()
        );
      })
      .sort((a, b) => userName(a).localeCompare(userName(b)));
  }, [users, department]);

  const selectedEmployee = useMemo(() => {
    return (
      departmentEmployees.find(
        (user) => String(user.id) === selectedEmployeeId,
      ) || null
    );
  }, [departmentEmployees, selectedEmployeeId]);

  const shiftsByUserAndDate = useMemo(() => {
    const map = new Map<string, ShiftRecord[]>();

    for (const shift of shifts) {
      const key = `${shift.userId}:${shift.date}`;
      const existing = map.get(key) || [];
      existing.push(shift);
      existing.sort(
        (a, b) =>
          new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
      );
      map.set(key, existing);
    }

    return map;
  }, [shifts]);

  const breaksByUserAndDate = useMemo(() => {
    const map = new Map<string, BreakRecord[]>();

    for (const record of breaks) {
      const key = `${record.userId}:${record.date}`;
      const existing = map.get(key) || [];
      existing.push(record);
      existing.sort(
        (a, b) =>
          new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
      );
      map.set(key, existing);
    }

    return map;
  }, [breaks]);

  const selectedEmployeeShifts = useMemo(() => {
    if (!selectedEmployee) return [];

    return shifts.filter(
      (shift) =>
        shift.userId === selectedEmployee.id &&
        shift.date >= reportStartDate &&
        shift.date <= reportEndDate,
    );
  }, [shifts, selectedEmployee, reportStartDate, reportEndDate]);

  const selectedEmployeeBreaks = useMemo(() => {
    if (!selectedEmployee) return [];

    return breaks.filter(
      (record) =>
        record.userId === selectedEmployee.id &&
        record.date >= reportStartDate &&
        record.date <= reportEndDate,
    );
  }, [breaks, selectedEmployee, reportStartDate, reportEndDate]);

  const summary = useMemo(() => {
    const presentDays = new Set(
      selectedEmployeeShifts.map((shift) => shift.date),
    ).size;

    const activeShifts = selectedEmployeeShifts.filter(
      (shift) => !shift.endTime,
    ).length;

    const now = Date.now();
    const breakMinutes = selectedEmployeeBreaks.reduce(
      (total, record) =>
        isTrackedOnlyBreak(record, breakCategoryById)
          ? total
          : total + breakDurationMinutes(record, now),
      0,
    );

    return {
      employees: selectedEmployee ? 1 : 0,
      presentDays,
      activeShifts,
      breakMinutes,
    };
  }, [
    selectedEmployee,
    selectedEmployeeShifts,
    selectedEmployeeBreaks,
    breakCategoryById,
  ]);

  const handleExport = () => {
    const url = new URL(api.export.excel.path, window.location.origin);
    url.searchParams.set("startDate", reportStartDate);
    url.searchParams.set("endDate", reportEndDate);
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  };

  const isLoading =
    usersLoading ||
    shiftsLoading ||
    breaksLoading ||
    breakCategoriesLoading;
  const error = shiftsError || breaksError || breakCategoriesError;
  const selectedDayDetails = useMemo(() => {
    if (!selectedDay || !selectedEmployee) return null;

    const dateKey = format(selectedDay, "yyyy-MM-dd");
    const key = `${selectedEmployee.id}:${dateKey}`;
    const dayShifts = shiftsByUserAndDate.get(key) || [];
    const dayBreaks = breaksByUserAndDate.get(key) || [];

    const breaksWithDuration = dayBreaks.map((record) => ({
      ...record,
      calculatedDuration: breakDurationMinutes(record),
      trackedOnly: isTrackedOnlyBreak(record, breakCategoryById),
    }));

    // Counted and tracked-only time are grouped separately.
    const totalsByType = Array.from(
      breaksWithDuration.reduce((map, record) => {
        const key = `${record.type}::${record.trackedOnly ? "tracked" : "counted"}`;
        const existing = map.get(key) || {
          type: record.type,
          minutes: 0,
          trackedOnly: record.trackedOnly,
        };
        existing.minutes += record.calculatedDuration;
        map.set(key, existing);
        return map;
      }, new Map<string, { type: string; minutes: number; trackedOnly: boolean }>()),
    )
      .map(([, value]) => value)
      .sort((a, b) => {
        if (a.trackedOnly !== b.trackedOnly) {
          return Number(a.trackedOnly) - Number(b.trackedOnly);
        }
        return a.type.localeCompare(b.type);
      });

    const totalBreakMinutes = breaksWithDuration.reduce(
      (total, record) =>
        record.trackedOnly ? total : total + record.calculatedDuration,
      0,
    );

    const trackedOnlyBreakMinutes = breaksWithDuration.reduce(
      (total, record) =>
        record.trackedOnly ? total + record.calculatedDuration : total,
      0,
    );

    return {
      dateKey,
      dayShifts,
      dayBreaks: breaksWithDuration,
      totalsByType,
      totalBreakMinutes,
      trackedOnlyBreakMinutes,
    };
  }, [
    selectedDay,
    selectedEmployee,
    shiftsByUserAndDate,
    breaksByUserAndDate,
    breakCategoryById,
  ]);

  useEffect(() => {
    if (!selectedDay) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedDay(null);
    };

    document.addEventListener("keydown", handleKeyDown);
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = originalOverflow;
    };
  }, [selectedDay]);

  return (
    <Layout
      title="Monthly Attendance"
      actions={
        <button
          type="button"
          onClick={handleExport}
          className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-lg shadow-primary/20 transition-all hover:-translate-y-0.5 hover:bg-primary/90"
        >
          <Download className="h-4 w-4" />
          Export Month
        </button>
      }
    >
      <div className="space-y-4">
        

        <section className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
          <div className="flex flex-col gap-4 border-b border-border/60 p-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedMonth((current) => subMonths(current, 1))
                }
                className="rounded-lg border border-border p-2 transition-colors hover:bg-muted"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="min-w-48 text-center">
                <p className="text-lg font-bold">
                  {format(selectedMonth, "MMMM yyyy")}
                </p>
                <p className="text-xs text-muted-foreground">
                  Monthly employee attendance calendar
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  setSelectedMonth((current) => addMonths(current, 1))
                }
                className="rounded-lg border border-border p-2 transition-colors hover:bg-muted"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setSelectedMonth(startOfMonth(new Date()))}
                className="rounded-lg border border-border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted"
              >
                Today
              </button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                value={department}
                onChange={(event) => {
                  setDepartment(event.target.value);
                  setSelectedEmployeeId("");
                }}
                className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none"
              >
                <option value="all">All departments</option>
                {departments.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>

              <select
                value={selectedEmployeeId}
                onChange={(event) =>
                  setSelectedEmployeeId(event.target.value)
                }
                className="min-w-64 rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none"
              >
                <option value="">Select employee</option>
                {departmentEmployees.map((user) => (
                  <option key={user.id} value={String(user.id)}>
                    {userName(user)}
                    {user.employeeCode ? ` — ${user.employeeCode}` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error ? (
            <div className="p-12 text-center">
              <h3 className="font-semibold text-destructive">
                Unable to load monthly report
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {error instanceof Error
                  ? error.message
                  : "An unexpected error occurred."}
              </p>
            </div>
          ) : isLoading ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 6 }).map((_, index) => (
                <div
                  key={index}
                  className="h-20 animate-pulse rounded-xl bg-muted/50"
                />
              ))}
            </div>
          ) : !selectedEmployee ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center p-12 text-center">
              <CalendarDays className="h-12 w-12 text-muted-foreground/40" />
              <h3 className="mt-4 text-lg font-bold">
                Select an employee
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose a department and employee to view their monthly
                attendance.
              </p>
            </div>
          ) : (
            <div className="p-5">
              <div className="mb-5 flex flex-col gap-3 rounded-xl border border-border/60 bg-muted/10 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="relative flex h-11 w-11 items-center justify-center overflow-hidden rounded-full bg-primary/10 font-bold text-primary">
                    <span>{userInitial(selectedEmployee)}</span>
                    <img
                      src={`/api/users/${selectedEmployee.id}/photo`}
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover"
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                      }}
                    />
                  </div>

                  <div>
                    <p className="font-bold">
                      {userName(selectedEmployee)}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {selectedEmployee.employeeCode || "No employee code"}
                      {selectedEmployee.department
                        ? ` · ${selectedEmployee.department}`
                        : ""}
                    </p>
                  </div>
                </div>

                <div className="text-sm text-muted-foreground">
                  <p>{identityText(selectedEmployee)}</p>
                  {selectedEmployee.username && (
                    <p>@{selectedEmployee.username}</p>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <div className="min-w-[920px]">
                  <div className="grid grid-cols-7 border-l border-t border-border">
                    {WEEK_DAYS.map((dayName) => (
                      <div
                        key={dayName}
                        className="border-b border-r border-border bg-muted/30 px-3 py-3 text-center text-xs font-bold uppercase tracking-wide text-muted-foreground"
                      >
                        {dayName}
                      </div>
                    ))}

                    {calendarDays.map((day) => {
                      const dateKey = format(day, "yyyy-MM-dd");
                      const key = `${selectedEmployee.id}:${dateKey}`;
                      const dayShifts = shiftsByUserAndDate.get(key) || [];
                      const dayBreaks = breaksByUserAndDate.get(key) || [];
                      const shift = dayShifts[0];
                      const outsideMonth = !isSameMonth(day, selectedMonth);
                      const futureDay = isAfter(
                        startOfDay(day),
                        startOfDay(new Date()),
                      );

                      const totalBreakMinutes = dayBreaks.reduce(
                        (total, record) =>
                          isTrackedOnlyBreak(record, breakCategoryById)
                            ? total
                            : total + breakDurationMinutes(record),
                        0,
                      );

                      let statusLabel = "Not Present";
                      let statusClass =
                        "bg-rose-100 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300";
                      let statusIcon = "✕";

                      if (outsideMonth && !shift) {
                        statusLabel = "";
                        statusClass = "";
                        statusIcon = "";
                      } else if (isWeekend(day) && !shift) {
                        statusLabel = "Weekend";
                        statusClass =
                          "bg-orange-100 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300";
                        statusIcon = "✓";
                      } else if (futureDay && !shift) {
                        statusLabel = "";
                        statusClass = "";
                        statusIcon = "";
                      } else if (shift && !shift.endTime) {
                        statusLabel = "Working";
                        statusClass =
                          "bg-blue-100 text-blue-700 dark:bg-blue-950/30 dark:text-blue-300";
                        statusIcon = "●";
                      } else if (shift) {
                        statusLabel = "Attend";
                        statusClass =
                          "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300";
                        statusIcon = "✓";
                      }

                      return (
                        <div
                          key={day.toISOString()}
                          role={shift || dayBreaks.length > 0 ? "button" : undefined}
                          tabIndex={shift || dayBreaks.length > 0 ? 0 : undefined}
                          onClick={() => {
                            if (shift || dayBreaks.length > 0) {
                              setSelectedDay(day);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (
                              (event.key === "Enter" || event.key === " ") &&
                              (shift || dayBreaks.length > 0)
                            ) {
                              event.preventDefault();
                              setSelectedDay(day);
                            }
                          }}
                          aria-label={
                            shift || dayBreaks.length > 0
                              ? `View attendance details for ${format(day, "MMMM d, yyyy")}`
                              : undefined
                          }
                          className={`min-h-[150px] border-b border-r border-border p-3 ${
                            outsideMonth
                              ? "bg-muted/10 text-muted-foreground/50"
                              : "bg-background"
                          } ${
                            isSameDay(day, new Date())
                              ? "ring-1 ring-inset ring-primary/40"
                              : ""
                          } ${
                            shift || dayBreaks.length > 0
                              ? "cursor-pointer transition-colors hover:bg-primary/[0.03] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary/40"
                              : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-sm font-semibold ${
                                isSameDay(day, new Date())
                                  ? "flex h-7 w-7 items-center justify-center rounded-full bg-primary text-primary-foreground"
                                  : ""
                              }`}
                            >
                              {format(day, "d")}
                            </span>

                            {statusLabel && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium ${statusClass}`}
                              >
                                <span>{statusIcon}</span>
                                {statusLabel}
                              </span>
                            )}
                          </div>

                          {shift && (
                            <div className="mt-3 space-y-1.5 rounded-lg bg-muted/30 p-2 text-[11px]">
                              <p>
                                Start:{" "}
                                <strong>
                                  {formatInTimeZone(
                                    new Date(shift.startTime),
                                    TIMEZONE,
                                    "h:mm a",
                                  )}
                                </strong>
                              </p>
                              <p>
                                End:{" "}
                                <strong>
                                  {shift.endTime
                                    ? formatInTimeZone(
                                        new Date(shift.endTime),
                                        TIMEZONE,
                                        "h:mm a",
                                      )
                                    : "Active"}
                                </strong>
                              </p>
                              <p>
                                Break:{" "}
                                <strong>
                                  {formatMinutes(
                                    totalBreakMinutes ||
                                      shift.totalBreakMinutes ||
                                      0,
                                  )}
                                </strong>
                              </p>
                            </div>
                          )}

                          {dayBreaks.length > 0 && (
                            <div className="mt-2 space-y-1">
                              {dayBreaks.slice(0, 2).map((record) => (
                                <div
                                  key={record.id}
                                  className="truncate rounded bg-sky-100 px-2 py-1 text-[10px] font-medium text-sky-700 dark:bg-sky-950/30 dark:text-sky-300"
                                >
                                  {record.type} ·{" "}
                                  {formatMinutes(
                                    breakDurationMinutes(record),
                                  )}
                                  {isTrackedOnlyBreak(
                                    record,
                                    breakCategoryById,
                                  )
                                    ? " · tracked only"
                                    : ""}
                                </div>
                              ))}

                              {dayBreaks.length > 2 && (
                                <p className="text-[10px] text-muted-foreground">
                                  +{dayBreaks.length - 2} more
                                </p>
                              )}
                            </div>
                          )}

                          {(shift || dayBreaks.length > 0) && (
                            <p className="mt-2 text-[10px] font-medium text-primary/70">
                              Click to view all details
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {selectedDay && selectedEmployee && selectedDayDetails && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setSelectedDay(null);
              }}
              role="presentation"
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="day-details-title"
                className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
              >
                <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
                  <div>
                    <h2 id="day-details-title" className="text-xl font-bold">
                      {format(selectedDay, "EEEE, MMMM d, yyyy")}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {userName(selectedEmployee)}
                      {selectedEmployee.department
                        ? ` · ${selectedEmployee.department}`
                        : ""}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedDay(null)}
                    className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    aria-label="Close day details"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="overflow-y-auto p-5">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <DetailCard
                      label="Shift start"
                      value={
                        selectedDayDetails.dayShifts[0]
                          ? formatInTimeZone(
                              new Date(selectedDayDetails.dayShifts[0].startTime),
                              TIMEZONE,
                              "h:mm a",
                            )
                          : "—"
                      }
                    />
                    <DetailCard
                      label="Shift end"
                      value={
                        selectedDayDetails.dayShifts[0]?.endTime
                          ? formatInTimeZone(
                              new Date(selectedDayDetails.dayShifts[0].endTime!),
                              TIMEZONE,
                              "h:mm a",
                            )
                          : selectedDayDetails.dayShifts[0]
                            ? "Active"
                            : "—"
                      }
                    />
                    <DetailCard
                      label="Total breaks"
                      value={formatMinutes(selectedDayDetails.totalBreakMinutes)}
                    />
                    <DetailCard
                      label="Break records"
                      value={selectedDayDetails.dayBreaks.length}
                    />
                  </div>
                 

                  {selectedDayDetails.totalsByType.length > 0 && (
                    <div className="mt-5">
                      <h3 className="text-sm font-semibold">
                        Total time by break type
                      </h3>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {selectedDayDetails.totalsByType.map((item) => (
                          <span
                            key={`${item.type}-${item.trackedOnly ? "tracked" : "counted"}`}
                            className={
                              item.trackedOnly
                                ? "rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300"
                                : "rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-300"
                            }
                          >
                            {item.type}: {formatMinutes(item.minutes)}
                            {item.trackedOnly ? " (tracked only)" : ""}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-5 overflow-hidden rounded-xl border border-border">
                    <div className="border-b border-border bg-muted/30 px-4 py-3">
                      <h3 className="font-semibold">All break records</h3>
                      <p className="text-xs text-muted-foreground">
                        Every Meal, Smoke, Tea, Wash Room and other break recorded on this day.
                        Tracked-only breaks stay visible here but are excluded from Total breaks.
                      </p>
                    </div>

                    {selectedDayDetails.dayBreaks.length === 0 ? (
                      <div className="p-8 text-center text-sm text-muted-foreground">
                        No break records were found for this day.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[760px] text-left text-sm">
                          <thead className="bg-muted/20 text-xs uppercase text-muted-foreground">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Break type</th>
                              <th className="px-4 py-3 font-semibold">Start time</th>
                              <th className="px-4 py-3 font-semibold">End time</th>
                              <th className="px-4 py-3 font-semibold">Accounting</th>
                              <th className="px-4 py-3 text-right font-semibold">Duration</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {selectedDayDetails.dayBreaks.map((record) => (
                              <tr key={record.id} className="hover:bg-muted/20">
                                <td className="px-4 py-3 font-medium">{record.type}</td>
                                <td className="px-4 py-3 text-muted-foreground">
                                  {formatInTimeZone(new Date(record.startTime), TIMEZONE, "h:mm:ss a")}
                                </td>
                                <td className="px-4 py-3 text-muted-foreground">
                                  {record.endTime
                                    ? formatInTimeZone(new Date(record.endTime), TIMEZONE, "h:mm:ss a")
                                    : "Active"}
                                </td>
                                <td className="px-4 py-3">
                                  {record.trackedOnly ? (
                                    <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
                                      Tracked only
                                    </span>
                                  ) : (
                                    <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
                                      Counts in total
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right font-semibold">
                                  {formatMinutes(record.calculatedDuration)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {selectedDayDetails.dayShifts.length > 1 && (
                    <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
                      This date contains {selectedDayDetails.dayShifts.length} shift records. Breaks from all shifts are included above.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
            <Legend className="bg-emerald-500" label="Attend" />
            <Legend className="bg-blue-500" label="Working" />
            <Legend className="bg-rose-500" label="Not Present" />
            <Legend className="bg-orange-400" label="Weekend" />
          </div>
        </section>
      </div>
    </Layout>
  );
}

function SummaryCard({
  label,
  value,
  icon,
}: {
  label: string;
  value: string | number;
  icon: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p className="mt-2 text-2xl font-bold">{value}</p>
        </div>

        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          {icon}
        </div>
      </div>
    </div>
  );
}

function DetailCard({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  );
}

function Legend({
  className,
  label,
}: {
  className: string;
  label: string;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-full ${className}`} />
      {label}
    </span>
  );
}