import { formatInTimeZone } from "date-fns-tz";
import { storage } from "./storage";

export class AttendanceError extends Error {
  constructor(
    message: string,
    public statusCode = 400,
    public code = "ATTENDANCE_ERROR",
  ) {
    super(message);
  }
}

export type AttendanceContext = {
  ipAddress?: string;
  networkVerified?: boolean;
  workstationId?: number | null;
};

function elapsedMinutes(start: Date, end = new Date()): number {
  return Math.max(0, Math.ceil((end.getTime() - start.getTime()) / 60_000));
}

async function getSettings() {
  return (
    (await storage.getBotSettings()) || {
      officeTimezone: "Asia/Colombo",
      defaultBreakAllowanceMinutes: 60,
      requireNetworkVerification: false,
      allowBreakOverage: true,
    }
  );
}

export async function getAttendanceStatus(userId: number) {
  const user = await storage.getUser(userId);
  if (!user) throw new AttendanceError("Employee not found", 404, "EMPLOYEE_NOT_FOUND");

  const shift = await storage.getActiveShift(userId);
  const activeBreak = await storage.getActiveBreak(userId);
  const categories = (await storage.getBreakCategories()).filter((category) => category.isActive);
  const completedUsed = shift ? await storage.refreshShiftBreakTotal(shift.id) : 0;
  const activeUsed =
    activeBreak && activeBreak.countsTowardAllowance !== false
      ? elapsedMinutes(activeBreak.startTime)
      : 0;
  const allowance = shift?.breakAllowanceMinutes || 0;
  const usedMinutes = completedUsed + activeUsed;

  return {
    user: {
      id: user.id,
      employeeCode: user.employeeCode,
      fullName: user.fullName,
      department: user.department,
      telegramId: user.telegramId,
      isActive: user.isActive,
    },
    state: !shift ? "OFF_SHIFT" : activeBreak ? "ON_BREAK" : "WORKING",
    shift,
    activeBreak,
    categories,
    breakAllowanceMinutes: allowance,
    usedBreakMinutes: usedMinutes,
    remainingBreakMinutes: Math.max(0, allowance - usedMinutes),
    exceededBreakMinutes: Math.max(0, usedMinutes - allowance),
  };
}

export async function startShift(userId: number, context: AttendanceContext = {}) {
  const user = await storage.getUser(userId);
  if (!user || !user.isActive) {
    throw new AttendanceError("Your employee account is not active", 403, "EMPLOYEE_INACTIVE");
  }
  if (await storage.getActiveShift(userId)) {
    throw new AttendanceError("You already have an active shift", 409, "SHIFT_ALREADY_ACTIVE");
  }

  const settings = await getSettings();
  if (settings.requireNetworkVerification && !context.networkVerified) {
    throw new AttendanceError(
      "Start Shift is only allowed from an approved office network",
      403,
      "NETWORK_REQUIRED",
    );
  }
  if (context.workstationId) {
    const workstationShift = await storage.getActiveShiftByWorkstation(context.workstationId);
    if (workstationShift) {
      throw new AttendanceError(
        "This workstation already has an active employee shift",
        409,
        "WORKSTATION_OCCUPIED",
      );
    }
  }

  const now = new Date();
  const timezone = settings.officeTimezone || user.timezone || "Asia/Colombo";
  let workstationBound = false;
  if (context.workstationId) {
    await storage.bindWorkstation(context.workstationId, userId);
    workstationBound = true;
  }

  let shift;
  try {
    shift = await storage.createShift({
      userId,
      workstationId: context.workstationId || null,
      startTime: now,
      date: formatInTimeZone(now, timezone, "yyyy-MM-dd"),
      breakAllowanceMinutes: settings.defaultBreakAllowanceMinutes ?? 60,
      startIp: context.ipAddress || null,
      startNetworkVerified: Boolean(context.networkVerified),
      status: "active",
    });
  } catch (error) {
    if (workstationBound && context.workstationId) {
      await storage.releaseWorkstation(context.workstationId).catch(() => undefined);
    }
    throw error;
  }

  await storage.addAuditLog({
    userId,
    action: "SHIFT_STARTED",
    details: JSON.stringify({ shiftId: shift.id, workstationId: context.workstationId || null }),
    ipAddress: context.ipAddress || null,
  });
  return shift;
}

export async function endShift(userId: number, context: AttendanceContext = {}) {
  const shift = await storage.getActiveShift(userId);
  if (!shift) throw new AttendanceError("No active shift was found", 409, "NO_ACTIVE_SHIFT");

  const settings = await getSettings();
  if (settings.requireNetworkVerification && !context.networkVerified) {
    throw new AttendanceError(
      "End Shift is only allowed from an approved office network",
      403,
      "NETWORK_REQUIRED",
    );
  }

  const activeBreak = await storage.getActiveBreak(userId);
  if (activeBreak) await endBreak(userId, new Date());
  const totalBreakMinutes = await storage.refreshShiftBreakTotal(shift.id);
  const now = new Date();
  const completed = await storage.endShift(shift.id, {
    endTime: now,
    totalBreakMinutes,
    endIp: context.ipAddress || null,
    endNetworkVerified: Boolean(context.networkVerified),
    status: "completed",
  });

  if (shift.workstationId) await storage.releaseWorkstation(shift.workstationId);
  await storage.addAuditLog({
    userId,
    action: "SHIFT_ENDED",
    details: JSON.stringify({ shiftId: shift.id, totalBreakMinutes }),
    ipAddress: context.ipAddress || null,
  });
  return completed;
}

export async function startBreak(userId: number, categoryId: number, when = new Date()) {
  const shift = await storage.getActiveShift(userId);
  if (!shift) {
    throw new AttendanceError("Start your shift before taking a break", 409, "SHIFT_REQUIRED");
  }
  if (await storage.getActiveBreak(userId)) {
    throw new AttendanceError("You already have an active break", 409, "BREAK_ALREADY_ACTIVE");
  }

  const category = await storage.getBreakCategory(categoryId);
  if (!category || !category.isActive) {
    throw new AttendanceError("This break type is not available", 404, "BREAK_TYPE_NOT_FOUND");
  }

  if (category.maxOccurrences) {
    const usedOccurrences = await storage.countBreaksByCategoryForShift(shift.id, category.id);
    if (usedOccurrences >= category.maxOccurrences) {
      throw new AttendanceError(
        `You have already used the maximum ${category.maxOccurrences} ${category.name} break(s) for this shift`,
        409,
        "BREAK_LIMIT_REACHED",
      );
    }
  }

  const totalUsed = await storage.refreshShiftBreakTotal(shift.id);
  const settings = await getSettings();
  if (
    category.countsTowardAllowance !== false &&
    totalUsed >= shift.breakAllowanceMinutes &&
    !settings.allowBreakOverage
  ) {
    throw new AttendanceError("Your break allowance has been fully used", 409, "ALLOWANCE_EXHAUSTED");
  }

  const record = await storage.createBreak({
    userId,
    shiftId: shift.id,
    categoryId: category.id,
    type: category.name,
    startTime: when,
    date: shift.date,
    countsTowardAllowance: category.countsTowardAllowance !== false,
  });
  await storage.addAuditLog({
    userId,
    action: "BREAK_STARTED",
    details: JSON.stringify({ breakId: record.id, shiftId: shift.id, categoryId: category.id }),
  });
  return record;
}

export async function endBreak(userId: number, when = new Date()) {
  const activeBreak = await storage.getActiveBreak(userId);
  if (!activeBreak) throw new AttendanceError("No active break was found", 409, "NO_ACTIVE_BREAK");
  const shift = activeBreak.shiftId ? await storage.getShift(activeBreak.shiftId) : undefined;
  const duration = elapsedMinutes(activeBreak.startTime, when);
  const previousUsed = shift ? await storage.refreshShiftBreakTotal(shift.id) : 0;
  const exceeded = Boolean(
    shift &&
      activeBreak.countsTowardAllowance !== false &&
      previousUsed + duration > shift.breakAllowanceMinutes,
  );
  const completed = await storage.endBreak(activeBreak.id, when, duration, exceeded);
  if (shift) await storage.refreshShiftBreakTotal(shift.id);
  await storage.addAuditLog({
    userId,
    action: "BREAK_ENDED",
    details: JSON.stringify({ breakId: activeBreak.id, duration, exceeded }),
  });
  return completed;
}
