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

type AllowanceCategory = {
  duration?: number | null;
  maxOccurrences?: number | null;
  isActive?: boolean | null;
  includeInTotalAllowance?: boolean | null;
};

export type BreakUsageByType = {
  categoryId: number | null;
  name: string;
  icon: string | null;
  minutes: number;
  countsTowardAllowance: boolean;
};

type ActiveShiftRecord = NonNullable<
  Awaited<ReturnType<typeof storage.getActiveShift>>
> & {
  breakAllowanceMinutes: number;
};

export type AttendanceStatus = {
  user: {
    id: number;
    employeeCode: string | null;
    fullName: string | null;
    departmentId: number | null;
    department: string | null;
    telegramId: string | null;
    isActive: boolean | null;
  };
  state: "OFF_SHIFT" | "ON_BREAK" | "WORKING";
  shift: ActiveShiftRecord | undefined;
  activeBreak: Awaited<ReturnType<typeof storage.getActiveBreak>>;
  categories: Awaited<
    ReturnType<typeof storage.getEffectiveBreakCategoriesForUser>
  >;
  breakAllowanceMinutes: number;
  breakUsageByType: BreakUsageByType[];
  totalActualBreakMinutes: number;
  usedBreakMinutes: number;
  remainingBreakMinutes: number;
  exceededBreakMinutes: number;
};

function elapsedMinutes(start: Date, end = new Date()): number {
  return Math.max(0, Math.ceil((end.getTime() - start.getTime()) / 60_000));
}

/**
 * Normalize a trusted action timestamp captured at the edge of the system.
 * Telegram messages provide Telegram's server timestamp; Mini App routes use
 * the HTTP request arrival time captured before session/database work.
 *
 * The timestamp is clamped only when it is invalid, implausibly in the future,
 * or earlier than the state it is closing. This lets a delayed update keep the
 * employee's real action time instead of the later processing time.
 */
export function normalizeActionTime(
  when: Date | undefined,
  earliest?: Date | null,
  processedAt = new Date(),
): Date {
  const candidate = when instanceof Date ? new Date(when.getTime()) : new Date(processedAt.getTime());

  if (!Number.isFinite(candidate.getTime())) {
    return earliest && earliest > processedAt ? new Date(earliest) : new Date(processedAt);
  }

  // Trusted clocks can differ by a few seconds, but an attendance event should
  // never be materially in the future relative to the server processing it.
  const latestAllowed = processedAt.getTime() + 30_000;
  if (candidate.getTime() > latestAllowed) {
    candidate.setTime(processedAt.getTime());
  }

  if (earliest && candidate.getTime() < earliest.getTime()) {
    candidate.setTime(earliest.getTime());
  }

  return candidate;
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

/**
 * Calculate the finite shift allowance represented by the break menu.
 *
 * Each shown break with includeInTotalAllowance enabled contributes:
 *   recommended duration Ã— maximum uses per shift
 *
 * A null maximum means "Unlimited". Because an infinite allowance cannot be
 * displayed, one recommended allocation is included for that category.
 *
 * Sales example:
 *   Meal Break 30 Ã— 1 + Tea Break 15 Ã— 1 = 45 minutes.
 */
export function calculateBreakAllowanceMinutes(
  categories: AllowanceCategory[],
): number {
  return categories.reduce((total, category) => {
    if (
      category.isActive === false ||
      category.includeInTotalAllowance === false
    ) {
      return total;
    }

    const duration = Math.max(
      0,
      Math.floor(Number(category.duration ?? 0)),
    );

    if (!duration) return total;

    const maxOccurrences =
      category.maxOccurrences === null ||
      category.maxOccurrences === undefined
        ? 1
        : Math.max(
            0,
            Math.floor(Number(category.maxOccurrences)),
          );

    return total + duration * maxOccurrences;
  }, 0);
}

async function resolveBreakAllowanceMinutes(
  userId: number,
  settings: Awaited<ReturnType<typeof getSettings>>,
): Promise<number> {
  const user = await storage.getUser(userId);

  if (!user) {
    throw new AttendanceError(
      "Employee not found",
      404,
      "EMPLOYEE_NOT_FOUND",
    );
  }

  // Employees without a department continue using the company allowance.
  if (!user.departmentId) {
    return Math.max(
      0,
      Math.floor(
        Number(settings.defaultBreakAllowanceMinutes ?? 60),
      ),
    );
  }

  const categories =
    await storage.getEffectiveBreakCategoriesForUser(userId);

  // Effective categories already exclude break types hidden for the department.
  // Therefore, a department that hides every break correctly receives 0 minutes.
  return calculateBreakAllowanceMinutes(categories);
}

/**
 * Keep the active shift row synchronized with the current department policy.
 * This makes Telegram, Mini App, reports and shift completion use one value.
 */
async function applyDepartmentAllowanceToShift<T extends {
  id: number;
  breakAllowanceMinutes?: number | null;
}>(
  userId: number,
  shift: T,
  settings?: Awaited<ReturnType<typeof getSettings>>,
): Promise<T & { breakAllowanceMinutes: number }> {
  const resolvedSettings = settings ?? (await getSettings());
  const breakAllowanceMinutes =
    await resolveBreakAllowanceMinutes(userId, resolvedSettings);

  if (
    Number(shift.breakAllowanceMinutes ?? 0) !==
    breakAllowanceMinutes
  ) {
    await storage.updateShiftBreakAllowance(
      shift.id,
      breakAllowanceMinutes,
    );
  }

  return {
    ...shift,
    breakAllowanceMinutes,
  };
}

function buildBreakUsageByType(
  records: Awaited<ReturnType<typeof storage.getBreaks>>,
  categories: Awaited<
    ReturnType<typeof storage.getEffectiveBreakCategoriesForUser>
  >,
  now = new Date(),
): BreakUsageByType[] {
  const categoryMap = new Map(
    categories.map((category) => [category.id, category]),
  );
  const totals = new Map<string, BreakUsageByType>();

  for (const record of records) {
    const category = record.categoryId
      ? categoryMap.get(record.categoryId)
      : undefined;
    const categoryId = record.categoryId ?? null;
    const name = category?.name || record.type || "Break";
    const key = categoryId ? `category:${categoryId}` : `type:${name}`;
    const minutes = record.endTime
      ? Math.max(0, Number(record.duration || 0))
      : elapsedMinutes(record.startTime, now);

    if (minutes <= 0) continue;

    const existing = totals.get(key);
    if (existing) {
      existing.minutes += minutes;
      continue;
    }

    totals.set(key, {
      categoryId,
      name,
      icon: category?.icon || null,
      minutes,
      // Use the break type's current calculation setting for this shift.
      // Fall back to the break-row snapshot only when the category no longer
      // exists in the effective category list.
      countsTowardAllowance:
        category
          ? category.countsTowardAllowance !== false
          : record.countsTowardAllowance !== false,
    });
  }

  return Array.from(totals.values()).sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}

async function calculateShiftBreakUsage(
  userId: number,
  shiftId: number,
  now = new Date(),
) {
  const [categories, shiftBreaks] = await Promise.all([
    storage.getEffectiveBreakCategoriesForUser(userId),
    storage.getBreaks({ shiftId }),
  ]);

  const breakUsageByType = buildBreakUsageByType(
    shiftBreaks,
    categories,
    now,
  );

  const totalActualBreakMinutes = breakUsageByType.reduce(
    (total, item) => total + item.minutes,
    0,
  );

  // Only break types with "Count actual time in Used / Remaining" enabled
  // reduce the allowance. Tracked-only breaks remain visible but are excluded.
  const usedBreakMinutes = breakUsageByType.reduce(
    (total, item) =>
      item.countsTowardAllowance
        ? total + item.minutes
        : total,
    0,
  );

  await storage.updateShiftBreakTotal(
    shiftId,
    usedBreakMinutes,
  );

  return {
    categories,
    breakUsageByType,
    totalActualBreakMinutes,
    usedBreakMinutes,
  };
}

export async function getAttendanceStatus(
  userId: number,
  when = new Date(),
): Promise<AttendanceStatus> {
  const user = await storage.getUser(userId);

  if (!user) {
    throw new AttendanceError(
      "Employee not found",
      404,
      "EMPLOYEE_NOT_FOUND",
    );
  }

  const settings = await getSettings();
  const storedShift = await storage.getActiveShift(userId);

  const shift: ActiveShiftRecord | undefined = storedShift
    ? await applyDepartmentAllowanceToShift(
        userId,
        storedShift,
        settings,
      )
    : undefined;

  const activeBreak = await storage.getActiveBreak(userId);
  const statusAt = normalizeActionTime(when);

  const usage = shift
    ? await calculateShiftBreakUsage(userId, shift.id, statusAt)
    : {
        categories:
          await storage.getEffectiveBreakCategoriesForUser(userId),
        breakUsageByType: [] as BreakUsageByType[],
        totalActualBreakMinutes: 0,
        usedBreakMinutes: 0,
      };

  const {
    categories,
    breakUsageByType,
    totalActualBreakMinutes,
    usedBreakMinutes: usedMinutes,
  } = usage;

  const allowance = Number(
    shift?.breakAllowanceMinutes ?? 0,
  );

  return {
    user: {
      id: user.id,
      employeeCode: user.employeeCode,
      fullName: user.fullName,
      departmentId: user.departmentId,
      department: user.department,
      telegramId: user.telegramId,
      isActive: user.isActive,
    },
    state: !shift
      ? "OFF_SHIFT"
      : activeBreak
        ? "ON_BREAK"
        : "WORKING",
    shift,
    activeBreak,
    categories: categories.filter(
      (category) => category.isActive !== false,
    ),
    breakAllowanceMinutes: allowance,
    breakUsageByType,
    totalActualBreakMinutes,
    usedBreakMinutes: usedMinutes,
    remainingBreakMinutes: Math.max(
      0,
      allowance - usedMinutes,
    ),
    exceededBreakMinutes: Math.max(
      0,
      usedMinutes - allowance,
    ),
  };
}

export async function startShift(
  userId: number,
  context: AttendanceContext = {},
  when = new Date(),
) {
  const user = await storage.getUser(userId);

  if (!user || !user.isActive) {
    throw new AttendanceError(
      "Your employee account is not active",
      403,
      "EMPLOYEE_INACTIVE",
    );
  }

  if (await storage.getActiveShift(userId)) {
    throw new AttendanceError(
      "You already have an active shift",
      409,
      "SHIFT_ALREADY_ACTIVE",
    );
  }

  const settings = await getSettings();

  if (
    settings.requireNetworkVerification &&
    !context.networkVerified
  ) {
    throw new AttendanceError(
      "Start Shift is only allowed from an approved office network",
      403,
      "NETWORK_REQUIRED",
    );
  }

  if (context.workstationId) {
    const workstationShift =
      await storage.getActiveShiftByWorkstation(
        context.workstationId,
      );

    if (workstationShift) {
      throw new AttendanceError(
        "This workstation already has an active employee shift",
        409,
        "WORKSTATION_OCCUPIED",
      );
    }
  }

  const now = normalizeActionTime(when);
  const timezone =
    settings.officeTimezone ||
    user.timezone ||
    "Asia/Colombo";

  const breakAllowanceMinutes =
    await resolveBreakAllowanceMinutes(userId, settings);

  let workstationBound = false;

  if (context.workstationId) {
    await storage.bindWorkstation(
      context.workstationId,
      userId,
    );
    workstationBound = true;
  }

  let shift;

  try {
    shift = await storage.createShift({
      userId,
      workstationId: context.workstationId || null,
      startTime: now,
      date: formatInTimeZone(
        now,
        timezone,
        "yyyy-MM-dd",
      ),
      breakAllowanceMinutes,
      startIp: context.ipAddress || null,
      startNetworkVerified: Boolean(
        context.networkVerified,
      ),
      status: "active",
    });
  } catch (error) {
    if (workstationBound && context.workstationId) {
      await storage
        .releaseWorkstation(context.workstationId)
        .catch(() => undefined);
    }
    throw error;
  }

  await storage.addAuditLog({
    userId,
    action: "SHIFT_STARTED",
    details: JSON.stringify({
      shiftId: shift.id,
      workstationId: context.workstationId || null,
      breakAllowanceMinutes,
      actionAt: now.toISOString(),
      processedAt: new Date().toISOString(),
      processingDelayMs: Math.max(0, Date.now() - now.getTime()),
    }),
    ipAddress: context.ipAddress || null,
  });

  return shift;
}

export async function endShift(
  userId: number,
  context: AttendanceContext = {},
  when = new Date(),
) {
  const storedShift =
    await storage.getActiveShift(userId);

  if (!storedShift) {
    throw new AttendanceError(
      "No active shift was found",
      409,
      "NO_ACTIVE_SHIFT",
    );
  }

  const settings = await getSettings();

  if (
    settings.requireNetworkVerification &&
    !context.networkVerified
  ) {
    throw new AttendanceError(
      "End Shift is only allowed from an approved office network",
      403,
      "NETWORK_REQUIRED",
    );
  }

  const shift = await applyDepartmentAllowanceToShift(
    userId,
    storedShift,
    settings,
  );

  const actionAt = normalizeActionTime(when, shift.startTime);
  const activeBreak = await storage.getActiveBreak(userId);
  if (activeBreak) await endBreak(userId, actionAt);

  const { usedBreakMinutes: totalBreakMinutes } =
    await calculateShiftBreakUsage(
      userId,
      shift.id,
      actionAt,
    );
  const now = actionAt;

  const completed = await storage.endShift(shift.id, {
    endTime: now,
    totalBreakMinutes,
    breakAllowanceMinutes: shift.breakAllowanceMinutes,
    endIp: context.ipAddress || null,
    endNetworkVerified: Boolean(
      context.networkVerified,
    ),
    status: "completed",
  });

  if (shift.workstationId) {
    await storage.releaseWorkstation(shift.workstationId);
  }

  await storage.addAuditLog({
    userId,
    action: "SHIFT_ENDED",
    details: JSON.stringify({
      shiftId: shift.id,
      totalBreakMinutes,
      breakAllowanceMinutes: shift.breakAllowanceMinutes,
      actionAt: now.toISOString(),
      processedAt: new Date().toISOString(),
      processingDelayMs: Math.max(0, Date.now() - now.getTime()),
    }),
    ipAddress: context.ipAddress || null,
  });

  return completed;
}

export async function startBreak(
  userId: number,
  categoryId: number,
  when = new Date(),
) {
  const storedShift =
    await storage.getActiveShift(userId);

  if (!storedShift) {
    throw new AttendanceError(
      "Start your shift before taking a break",
      409,
      "SHIFT_REQUIRED",
    );
  }

  const settings = await getSettings();
  const shift = await applyDepartmentAllowanceToShift(
    userId,
    storedShift,
    settings,
  );
  const actionAt = normalizeActionTime(when, shift.startTime);

  if (await storage.getActiveBreak(userId)) {
    throw new AttendanceError(
      "You already have an active break",
      409,
      "BREAK_ALREADY_ACTIVE",
    );
  }

  const category =
    await storage.getEffectiveBreakCategoryForUser(
      userId,
      categoryId,
    );

  if (!category || category.isActive === false) {
    throw new AttendanceError(
      "This break type is not available for your department",
      404,
      "BREAK_TYPE_NOT_FOUND",
    );
  }

  if (category.maxOccurrences) {
    const usedOccurrences =
      await storage.countBreaksByCategoryForShift(
        shift.id,
        category.id,
      );

    if (usedOccurrences >= category.maxOccurrences) {
      throw new AttendanceError(
        `You have already used the maximum ${category.maxOccurrences} ${category.name} break(s) for this shift`,
        409,
        "BREAK_LIMIT_REACHED",
      );
    }
  }

  const { usedBreakMinutes: totalUsed } =
    await calculateShiftBreakUsage(
      userId,
      shift.id,
      actionAt,
    );

  if (
    category.countsTowardAllowance !== false &&
    totalUsed >= shift.breakAllowanceMinutes &&
    !settings.allowBreakOverage
  ) {
    throw new AttendanceError(
      "Your break allowance has been fully used",
      409,
      "ALLOWANCE_EXHAUSTED",
    );
  }

  const record = await storage.createBreak({
    userId,
    shiftId: shift.id,
    categoryId: category.id,
    type: category.name,
    startTime: actionAt,
    date: shift.date,
    countsTowardAllowance:
      category.countsTowardAllowance !== false,
  });

  await storage.addAuditLog({
    userId,
    action: "BREAK_STARTED",
    details: JSON.stringify({
      breakId: record.id,
      shiftId: shift.id,
      categoryId: category.id,
      breakAllowanceMinutes: shift.breakAllowanceMinutes,
      actionAt: actionAt.toISOString(),
      processedAt: new Date().toISOString(),
      processingDelayMs: Math.max(0, Date.now() - actionAt.getTime()),
    }),
  });

  return record;
}

export async function endBreak(
  userId: number,
  when = new Date(),
) {
  const activeBreak = await storage.getActiveBreak(userId);

  if (!activeBreak) {
    throw new AttendanceError(
      "No active break was found",
      409,
      "NO_ACTIVE_BREAK",
    );
  }

  const storedShift = activeBreak.shiftId
    ? await storage.getShift(activeBreak.shiftId)
    : undefined;

  const shift = storedShift
    ? await applyDepartmentAllowanceToShift(
        userId,
        storedShift,
      )
    : undefined;

  const actionAt = normalizeActionTime(when, activeBreak.startTime);

  const duration = elapsedMinutes(
    activeBreak.startTime,
    actionAt,
  );

  const usageAtEnd = shift
    ? await calculateShiftBreakUsage(
        userId,
        shift.id,
        actionAt,
      )
    : null;

  const activeCategory = shift
    ? (
        await storage.getEffectiveBreakCategoriesForUser(
          userId,
        )
      ).find(
        (category) =>
          category.id === activeBreak.categoryId,
      )
    : undefined;

  const activeCountsTowardAllowance = activeCategory
    ? activeCategory.countsTowardAllowance !== false
    : activeBreak.countsTowardAllowance !== false;

  const exceeded = Boolean(
    shift &&
      activeCountsTowardAllowance &&
      (usageAtEnd?.usedBreakMinutes ?? 0) >
        shift.breakAllowanceMinutes,
  );

  const completed = await storage.endBreak(
    activeBreak.id,
    actionAt,
    duration,
    exceeded,
  );

  if (shift) {
    await calculateShiftBreakUsage(
      userId,
      shift.id,
      actionAt,
    );
  }

  // calculateShiftBreakUsage() above already recalculates and persists
  // totalBreakMinutes. Do not immediately query/update PostgreSQL again.
  await storage.addAuditLog({
    userId,
    action: "BREAK_ENDED",
    details: JSON.stringify({
      breakId: activeBreak.id,
      duration,
      exceeded,
      breakAllowanceMinutes:
        shift?.breakAllowanceMinutes ?? null,
      actionAt: actionAt.toISOString(),
      processedAt: new Date().toISOString(),
      processingDelayMs: Math.max(0, Date.now() - actionAt.getTime()),
    }),
  });

  return completed;
}
