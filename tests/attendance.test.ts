import test, { after } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://unused:unused@127.0.0.1:5432/unused";

const [{ storage }, attendanceModule, { pool }] = await Promise.all([
  import("../server/storage"),
  import("../server/attendance"),
  import("../server/db"),
]);

const { startShift, endShift, startBreak, endBreak, getAttendanceStatus, AttendanceError } = attendanceModule;

after(async () => {
  await pool.end();
});

test("shift, smoke-break limits, allowance accounting, and workstation release follow the attendance state machine", async () => {
  const original = new Map<string, unknown>();
  const store = storage as any;
  const replace = (name: string, value: unknown) => {
    original.set(name, store[name]);
    store[name] = value;
  };

  const user = {
    id: 1,
    employeeCode: "EMP-001",
    fullName: "Test Employee",
    department: "Sales",
    telegramId: "1001",
    timezone: "Asia/Colombo",
    isActive: true,
  };
  const smoke = {
    id: 10,
    name: "Smoke Break",
    duration: 10,
    maxOccurrences: 3,
    countsTowardAllowance: true,
    isActive: true,
  };
  let shift: any;
  let activeBreak: any;
  const completedBreaks: any[] = [];
  let workstationBound = false;
  let workstationReleased = false;
  let nextBreakId = 1;

  replace("getUser", async () => user);
  replace("getBotSettings", async () => ({
    officeTimezone: "Asia/Colombo",
    defaultBreakAllowanceMinutes: 60,
    requireNetworkVerification: false,
    allowBreakOverage: false,
  }));
  replace("getActiveShift", async () => (shift?.endTime ? undefined : shift));
  replace("getActiveShiftByWorkstation", async () => undefined);
  replace("bindWorkstation", async () => {
    workstationBound = true;
    return { id: 1, workstationId: 6, userId: 1 };
  });
  replace("releaseWorkstation", async () => {
    workstationReleased = true;
  });
  replace("createShift", async (values: any) => {
    shift = { id: 20, totalBreakMinutes: 0, endTime: null, ...values };
    return shift;
  });
  replace("endShift", async (_id: number, values: any) => {
    shift = { ...shift, ...values };
    return shift;
  });
  replace("getShift", async () => shift);
  replace("getActiveBreak", async () => activeBreak);
  replace("getBreakCategories", async () => [smoke]);
  replace("getBreakCategory", async () => smoke);
  replace("countBreaksByCategoryForShift", async () => completedBreaks.length + (activeBreak ? 1 : 0));
  replace("refreshShiftBreakTotal", async () => {
    const total = completedBreaks.reduce((sum, item) => sum + (item.duration || 0), 0);
    if (shift) shift.totalBreakMinutes = total;
    return total;
  });
  replace("createBreak", async (values: any) => {
    activeBreak = { id: nextBreakId++, duration: null, endTime: null, exceededAllowance: false, ...values };
    return activeBreak;
  });
  replace("endBreak", async (_id: number, endTime: Date, duration: number, exceededAllowance: boolean) => {
    activeBreak = { ...activeBreak, endTime, duration, exceededAllowance };
    completedBreaks.push(activeBreak);
    const result = activeBreak;
    activeBreak = undefined;
    return result;
  });
  replace("addAuditLog", async () => undefined);

  try {
    const started = await startShift(1, { workstationId: 6, networkVerified: true, ipAddress: "203.0.113.25" });
    assert.equal(started.userId, 1);
    assert.equal(started.breakAllowanceMinutes, 60);
    assert.equal(workstationBound, true);

    for (let index = 0; index < 3; index += 1) {
      const start = new Date(`2026-07-04T0${index + 1}:00:00.000Z`);
      await startBreak(1, smoke.id, start);
      await endBreak(1, new Date(start.getTime() + 8 * 60_000));
    }

    await assert.rejects(
      () => startBreak(1, smoke.id),
      (error: unknown) => error instanceof AttendanceError && error.code === "BREAK_LIMIT_REACHED",
    );

    const status = await getAttendanceStatus(1);
    assert.equal(status.state, "WORKING");
    assert.equal(status.usedBreakMinutes, 24);
    assert.equal(status.remainingBreakMinutes, 36);

    const completed = await endShift(1, { networkVerified: true, ipAddress: "203.0.113.25" });
    assert.equal(completed.status, "completed");
    assert.equal(completed.totalBreakMinutes, 24);
    assert.equal(workstationReleased, true);
  } finally {
    for (const [name, value] of original) store[name] = value;
  }
});

test("network policy rejects an off-network shift start", async () => {
  const store = storage as any;
  const originals = {
    getUser: store.getUser,
    getActiveShift: store.getActiveShift,
    getBotSettings: store.getBotSettings,
  };
  store.getUser = async () => ({ id: 2, isActive: true, timezone: "Asia/Colombo" });
  store.getActiveShift = async () => undefined;
  store.getBotSettings = async () => ({
    officeTimezone: "Asia/Colombo",
    defaultBreakAllowanceMinutes: 60,
    requireNetworkVerification: true,
    allowBreakOverage: true,
  });

  try {
    await assert.rejects(
      () => startShift(2, { networkVerified: false, ipAddress: "198.51.100.12" }),
      (error: unknown) => error instanceof AttendanceError && error.code === "NETWORK_REQUIRED",
    );
  } finally {
    Object.assign(store, originals);
  }
});
