import type { Express, Request, Response, NextFunction } from "express";
import type { Server } from "http";
import { timingSafeEqual } from "crypto";
import { storage } from "./storage";
import { databaseTimeouts, pool } from "./db";
import { api } from "@shared/routes";
import { createXlsxBuffer } from "./xlsx";
import { setupBot, processUpdate, getBotUpdates, getTelegramFileStream, refreshUserPhoto, getBotDiagnostics } from "./bot";
import { sendMail, verifyMailTransport } from "./mail";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import cron from "node-cron";
import { format } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import {
  AttendanceError,
  endBreak,
  endShift,
  getAttendanceStatus,
  startBreak,
  startShift,
} from "./attendance";
import {
  hashPin,
  isIpInCidr,
  isValidCidr,
  normalizeIp,
  validateTelegramInitData,
  verifyPin,
} from "./security";

const PgSessionStore = connectPgSimple(session);

declare module "express-session" {
  interface SessionData {
    user?: { username: string };
    employee?: { userId: number; telegramId: string; workstationId?: number };
  }
}

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const asyncRoute = (handler: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function safeSecretEquals(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}


function publicEmployee(user: any) {
  if (!user) return user;
  const { pinHash: _pinHash, ...safe } = user;
  return { ...safe, hasPin: Boolean(user.pinHash) };
}

function requestIp(req: Request): string {
  return normalizeIp(req.ip || req.socket.remoteAddress || "");
}

function requestArrivalTime(req: Request): Date {
  return req.attendanceReceivedAt instanceof Date
    ? new Date(req.attendanceReceivedAt.getTime())
    : new Date();
}

async function databasePing() {
  const startedAt = Date.now();
  try {
    await pool.query("select 1 as ok");
    return { ok: true, latencyMs: Date.now() - startedAt, error: null as string | null };
  } catch (error: any) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: String(error?.message || "Database query failed").slice(0, 240),
    };
  }
}

async function networkContext(req: Request) {
  const [settings, networkRows] = await Promise.all([
    storage.getBotSettings(),
    storage.getOfficeNetworks(),
  ]);
  const networks = networkRows.filter((network) => network.isActive);
  const ipAddress = requestIp(req);
  const matchedNetwork =
    networks.find((network) => isIpInCidr(ipAddress, network.cidr)) || null;
  const networkVerified = Boolean(matchedNetwork);
  return {
    ipAddress,
    networkVerified: settings?.requireNetworkVerification ? networkVerified : true,
    rawNetworkMatch: networkVerified,
    requireNetworkVerification: Boolean(settings?.requireNetworkVerification),
    matchedNetwork,
  };
}

function parseAuthorizedUsers() {
  const source = process.env.ACCESS_USERS || "";
  const users: Record<string, string> = {};
  for (const match of Array.from(source.matchAll(/\(([^,]+),([^)]+)\)/g))) {
    users[match[1].trim()] = match[2];
  }
  // Compatibility with the repository's previous environment names.
  if (process.env.ADMIN_USER && process.env.ADMIN_PASS) {
    users[process.env.ADMIN_USER] = process.env.ADMIN_PASS;
  }
  return users;
}

const breakCategoryInput = z.object({
  name: z.string().trim().min(2).max(80),
  startCommand: z.string().trim().regex(/^[a-z0-9_]+$/i),
  endCommand: z.string().trim().regex(/^[a-z0-9_]+$/i),
  duration: z.coerce.number().int().min(1).max(480),
  maxOccurrences: z.coerce.number().int().min(1).max(50).optional().nullable(),
  includeInTotalAllowance: z.boolean().optional(),
  countsTowardAllowance: z.boolean().optional(),
  notificationTime: z.string().max(20).optional().nullable(),
  country: z.string().max(80).optional().nullable(),
  icon: z.string().trim().max(10).optional().nullable(),
  isActive: z.boolean().optional(),
}).strict();

const departmentInput = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional(),
});

const departmentPoliciesInput = z.object({
  policies: z.array(z.object({
    categoryId: z.coerce.number().int().positive(),
    duration: z.coerce.number().int().min(1).max(480),
    maxOccurrences: z.coerce.number().int().min(1).max(50).nullable(),
    isActive: z.boolean(),
  })).max(100),
});

const officeNetworkInput = z.object({
  name: z.string().trim().min(2).max(100),
  cidr: z.string().trim().min(3).max(100),
  isActive: z.boolean().optional(),
});

const workstationInput = z.object({
  name: z.string().trim().min(2).max(100),
  telegramId: z.string().trim().regex(/^\d{3,20}$/),
  isActive: z.boolean().optional(),
});

const telegramGroupInput = z.object({
  chatId: z.string().trim().min(2).max(40),
  title: z.string().trim().max(160).optional().nullable(),
  isActive: z.boolean().optional(),
});

async function buildAttendanceWorkbook(startDate?: Date, endDate?: Date) {
  const [shiftRows, breakRows, users, workstations, settings] = await Promise.all([
    storage.getShifts({ startDate, endDate }),
    storage.getBreaks({ startDate, endDate }),
    storage.getAllUsers(),
    storage.getWorkstations(),
    storage.getBotSettings(),
  ]);
  const userMap = new Map(users.map((user) => [user.id, user]));
  const workstationMap = new Map(workstations.map((station) => [station.id, station]));
  const timezone = settings?.officeTimezone || "Asia/Colombo";

  const shiftData = shiftRows.map((shift) => {
    const user = userMap.get(shift.userId);
    const station = shift.workstationId ? workstationMap.get(shift.workstationId) : undefined;
    const workedMinutes = shift.endTime
      ? Math.max(0, Math.round((shift.endTime.getTime() - shift.startTime.getTime()) / 60_000))
      : null;
    return {
      ShiftID: shift.id,
      EmployeeCode: user?.employeeCode || "",
      Employee: user?.fullName || user?.username || `Employee ${shift.userId}`,
      Department: user?.department || "",
      Workstation: station?.name || "Personal Telegram",
      Date: shift.date,
      StartTime: formatInTimeZone(shift.startTime, timezone, "yyyy-MM-dd HH:mm:ss"),
      EndTime: shift.endTime ? formatInTimeZone(shift.endTime, timezone, "yyyy-MM-dd HH:mm:ss") : "Active",
      WorkedMinutes: workedMinutes,
      BreakAllowanceMinutes: shift.breakAllowanceMinutes,
      BreakUsedMinutes: shift.totalBreakMinutes,
      BreakExceededMinutes: Math.max(0, shift.totalBreakMinutes - shift.breakAllowanceMinutes),
      StartNetworkVerified: shift.startNetworkVerified ? "Yes" : "No",
      EndNetworkVerified: shift.endNetworkVerified ? "Yes" : "No",
      Status: shift.status,
    };
  });

  const breakData = breakRows.map((record) => {
    const user = userMap.get(record.userId);
    return {
      BreakID: record.id,
      ShiftID: record.shiftId || "Legacy",
      EmployeeCode: user?.employeeCode || "",
      Employee: user?.fullName || user?.username || `Employee ${record.userId}`,
      Type: record.type,
      Date: record.date,
      StartTime: formatInTimeZone(record.startTime, timezone, "yyyy-MM-dd HH:mm:ss"),
      EndTime: record.endTime ? formatInTimeZone(record.endTime, timezone, "yyyy-MM-dd HH:mm:ss") : "Active",
      DurationMinutes: record.duration,
      CountsTowardAllowance: record.countsTowardAllowance ? "Yes" : "No",
      ExceededAllowance: record.exceededAllowance ? "Yes" : "No",
    };
  });

  const buffer = createXlsxBuffer([
    { name: "Shifts", rows: shiftData, emptyNote: "No shifts in this period" },
    { name: "Breaks", rows: breakData, emptyNote: "No breaks in this period" },
  ]);
  return { buffer, shiftCount: shiftRows.length, breakCount: breakRows.length };
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret && process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET is required in production");
  }

  app.use(
    session({
      name: "attendance.sid",
      secret: sessionSecret || "development-only-change-me",
      store: new PgSessionStore({ pool, createTableIfMissing: false  }),
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 12 * 60 * 60 * 1000,
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      },
    }),
  );

  await storage.ensureDefaults();

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!req.session.user) return res.status(401).json({ message: "Unauthorized" });
    next();
  };

  const requireEmployee = (req: Request, res: Response, next: NextFunction) => {
    if (!req.session.employee) return res.status(401).json({ message: "Employee session required" });
    next();
  };

  // Basic in-process login throttling. Production reverse proxies should also rate-limit this route.
  const loginAttempts = new Map<string, { count: number; blockedUntil: number }>();
  const employeePinAttempts = new Map<string, { count: number; blockedUntil: number }>();
  app.post(api.users.login.path, asyncRoute(async (req, res) => {
    const ip = requestIp(req);
    const current = loginAttempts.get(ip);

    if (current && current.blockedUntil > Date.now()) {
      return res.status(429).json({ message: "Too many login attempts. Try again later." });
    }

    const input = api.users.login.input.parse(req.body);
    const normalizedUsername = input.username.trim();

    // Database admin login.
    // Only active users with isAdmin=true and a valid PIN hash can access the Admin Portal.
    const allUsers = await storage.getAllUsers();
    const dbUser = allUsers.find((user) => user.username?.trim() === normalizedUsername);

    if (
      dbUser &&
      dbUser.isAdmin &&
      dbUser.isActive &&
      dbUser.pinHash &&
      await verifyPin(input.password, dbUser.pinHash)
    ) {
      loginAttempts.delete(ip);
      req.session.user = { username: dbUser.username || normalizedUsername };
      return res.json({ username: dbUser.username || normalizedUsername });
    }

    // Optional fallback for emergency/admin bootstrap from .env ACCESS_USERS.
    const authorizedUsers = parseAuthorizedUsers();
    if (
      authorizedUsers[normalizedUsername] &&
      safeSecretEquals(authorizedUsers[normalizedUsername], input.password)
    ) {
      loginAttempts.delete(ip);
      req.session.user = { username: normalizedUsername };
      return res.json({ username: normalizedUsername });
    }

    const count = (current?.count || 0) + 1;
    loginAttempts.set(ip, {
      count,
      blockedUntil: count >= 5 ? Date.now() + 15 * 60_000 : 0,
    });

    return res.status(401).json({ message: "Invalid credentials" });
  }));

  app.post(api.users.logout.path, (req, res) => {
    req.session.destroy(() => res.json({ success: true }));
  });

  app.get(api.users.me.path, (req, res) => {
    if (!req.session.user) return res.status(401).json({ message: "Not logged in" });
    return res.json(req.session.user);
  });

  app.get("/api/settings/diagnostics", requireAuth, asyncRoute(async (_req, res) => {
    const database = await databasePing();
    res.json({
      serverTime: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        ...database,
        connectionTimeoutMs: databaseTimeouts.connectionTimeoutMillis,
        queryTimeoutMs: databaseTimeouts.queryTimeoutMillis,
      },
      telegram: getBotDiagnostics(),
    });
  }));

  // Department administration and department-specific break policies
  app.get("/api/departments", requireAuth, asyncRoute(async (_req, res) => {
    res.json(await storage.getDepartments());
  }));

  app.post("/api/departments", requireAuth, asyncRoute(async (req, res) => {
    const input = departmentInput.parse(req.body);
    const existing = await storage.getDepartmentByName(input.name);
    if (existing) return res.status(409).json({ message: "A department with this name already exists" });
    res.status(201).json(await storage.createDepartment({
      name: input.name,
      description: input.description || null,
      isActive: input.isActive ?? true,
    }));
  }));

  app.patch("/api/departments/:id", requireAuth, asyncRoute(async (req, res) => {
    const departmentId = Number(req.params.id);
    const input = departmentInput.partial().parse(req.body);
    if (input.name) {
      const existing = await storage.getDepartmentByName(input.name);
      if (existing && existing.id !== departmentId) {
        return res.status(409).json({ message: "A department with this name already exists" });
      }
    }
    const department = await storage.getDepartment(departmentId);
    if (!department) return res.status(404).json({ message: "Department not found" });
    res.json(await storage.updateDepartment(departmentId, input));
  }));

  app.get("/api/departments/:id/policies", requireAuth, asyncRoute(async (req, res) => {
    const departmentId = Number(req.params.id);
    const department = await storage.getDepartment(departmentId);
    if (!department) return res.status(404).json({ message: "Department not found" });
    res.json(await storage.getDepartmentBreakPolicies(departmentId));
  }));

  app.put("/api/departments/:id/policies", requireAuth, asyncRoute(async (req, res) => {
    const departmentId = Number(req.params.id);
    const input = departmentPoliciesInput.parse(req.body);
    const categories = await storage.getBreakCategories();
    const validIds = new Set(categories.map((category) => category.id));
    if (input.policies.some((policy) => !validIds.has(policy.categoryId))) {
      return res.status(400).json({ message: "One or more break types are invalid" });
    }
    res.json(await storage.saveDepartmentBreakPolicies(departmentId, input.policies));
  }));

  // Employee administration
  app.get(api.users.list.path, requireAuth, asyncRoute(async (_req, res) => {
    res.json((await storage.getAllUsers()).map(publicEmployee));
  }));

  app.get(api.users.get.path, requireAuth, asyncRoute(async (req, res) => {
    const user = await storage.getUser(Number(req.params.id));
    if (!user) return res.status(404).json({ message: "Employee not found" });
    res.json(publicEmployee(user));
  }));

  const employeeInput = z.object({
    employeeCode: z.string().trim().min(2).max(40),
    fullName: z.string().trim().min(2).max(120),
    email: z.string().email().optional().or(z.literal("")),
    departmentId: z.coerce.number().int().positive().optional().nullable(),
    // Accepted for compatibility with older clients; departmentId is authoritative.
    department: z.string().trim().max(100).optional(),
    telegramId: z.string().max(40).optional().or(z.literal("")),
    pin: z.string().regex(/^\d{4,12}$/).optional().or(z.literal("")),
    timezone: z.string().optional(),
    country: z.string().optional(),
    isActive: z.boolean().optional(),
    isAdmin: z.boolean().optional(),
  });

  app.post("/api/users", requireAuth, asyncRoute(async (req, res) => {
    const input = employeeInput.parse(req.body);
    let department = input.departmentId
      ? await storage.getDepartment(input.departmentId)
      : input.department
        ? await storage.getDepartmentByName(input.department)
        : undefined;
    if ((input.departmentId || input.department) && !department) {
      return res.status(400).json({ message: "Select a valid department" });
    }
    const employee = await storage.createUser({
      employeeCode: input.employeeCode,
      fullName: input.fullName,
      email: input.email || null,
      departmentId: department?.id || null,
      department: department?.name || null,
      telegramId: input.telegramId || null,
      pinHash: input.pin ? await hashPin(input.pin) : null,
      timezone: input.timezone || "Asia/Colombo",
      country: input.country || null,
      isActive: input.isActive ?? true,
      isAdmin: input.isAdmin ?? false,
    });
    res.status(201).json(publicEmployee(employee));
  }));

  app.patch("/api/users/:id", requireAuth, asyncRoute(async (req, res) => {
    const input = employeeInput.partial().parse(req.body);
    const updates: any = { ...input };
    delete updates.pin;
    delete updates.department;

    const departmentWasProvided = Object.prototype.hasOwnProperty.call(input, "departmentId") ||
      Object.prototype.hasOwnProperty.call(input, "department");
    if (departmentWasProvided) {
      const department = input.departmentId
        ? await storage.getDepartment(input.departmentId)
        : input.department
          ? await storage.getDepartmentByName(input.department)
          : undefined;
      if ((input.departmentId || input.department) && !department) {
        return res.status(400).json({ message: "Select a valid department" });
      }
      updates.departmentId = department?.id || null;
      updates.department = department?.name || null;
    }

    if (input.pin) updates.pinHash = await hashPin(input.pin);
    if (input.telegramId === "") updates.telegramId = null;
    if (input.email === "") updates.email = null;
    const employee = await storage.updateUser(Number(req.params.id), updates);
    res.json(publicEmployee(employee));
  }));

  app.get("/api/users/:id/photo", requireAuth, asyncRoute(async (req, res) => {
    const user = await storage.getUser(Number(req.params.id));
    if (!user?.telegramId) return res.status(404).end();
    let fileId = user.photoFileId || (await refreshUserPhoto(user.telegramId));
    if (!fileId) return res.status(404).end();
    const file = await getTelegramFileStream(fileId);
    if (!file) return res.status(404).end();
    const response = await fetch(file.url);
    if (!response.ok) return res.status(404).end();
    res.setHeader("Content-Type", response.headers.get("content-type") || "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.send(Buffer.from(await response.arrayBuffer()));
  }));

  // Attendance and reporting APIs
  app.get("/api/shifts", requireAuth, asyncRoute(async (req, res) => {
    res.json(await storage.getShifts({
      userId: req.query.userId ? Number(req.query.userId) : undefined,
      date: req.query.date ? String(req.query.date) : undefined,
      activeOnly: req.query.active === "true",
    }));
  }));

  app.get(api.breaks.list.path, requireAuth, asyncRoute(async (req, res) => {
    res.json(await storage.getBreaks({
      userId: req.query.userId ? Number(req.query.userId) : undefined,
      shiftId: req.query.shiftId ? Number(req.query.shiftId) : undefined,
      date: req.query.date ? String(req.query.date) : undefined,
    }));
  }));

  app.get(api.breaks.active.path, requireAuth, asyncRoute(async (_req, res) => {
    res.json(await storage.getAllActiveBreaks());
  }));

  app.get(api.stats.summary.path, requireAuth, asyncRoute(async (_req, res) => {
    const now = new Date();
    const settings = await storage.getBotSettings();
    const timezone = settings?.officeTimezone || "Asia/Colombo";
    const today = formatInTimeZone(now, timezone, "yyyy-MM-dd");
    const [breakRows, activeBreaks, employees, todayShifts, activeShifts] = await Promise.all([
      storage.getBreaks({ date: today }),
      storage.getAllActiveBreaks(),
      storage.getAllUsers(),
      storage.getShifts({ date: today }),
      storage.getShifts({ activeOnly: true }),
    ]);
    // console.log("========== DASHBOARD STATS DEBUG ==========");
    // console.log("Today:", today);
    // console.log("Active shifts count:", activeShifts.length);
    // console.log(
    //   "Active shifts:",
    //   activeShifts.map((shift) => ({
    //     id: shift.id,
    //     userId: shift.userId,
    //     startTime: shift.startTime,
    //     endTime: shift.endTime,
    //     status: shift.status,
    //     date: shift.date,
    //   }))
    // );
    // console.log("Breaks today:", breakRows.length);
    // console.log("Active breaks:", activeBreaks.length);
    // console.log("Shifts today:", todayShifts.length);
    // console.log("===========================================");

    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const lastWeek = await storage.getBreaks({ startDate: new Date(Date.now() - 7 * 86400_000) });
    const weeklyActivity = days.map((name, index) => ({
      name,
      breaks: lastWeek.filter((record) => record.startTime.getDay() === index).length,
    }));
    res.json({
      totalBreaks: breakRows.length,
      totalDuration: breakRows.reduce((total, record) => total + (record.duration || 0), 0),
      activeUsers: employees.filter((employee) => employee.isActive).length,
      onBreak: activeBreaks.length,
      activeShifts: activeShifts.length,
      shiftsToday: todayShifts.length,
      weeklyActivity: [...weeklyActivity.slice(1), weeklyActivity[0]],
    });
  }));

  app.get(api.export.excel.path, requireAuth, asyncRoute(async (req, res) => {
    const startDate = req.query.startDate ? new Date(String(req.query.startDate)) : undefined;
    const endDate = req.query.endDate ? new Date(String(req.query.endDate)) : undefined;
    const report = await buildAttendanceWorkbook(startDate, endDate);
    res.setHeader("Content-Disposition", 'attachment; filename="attendance_report.xlsx"');
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(report.buffer);
  }));

  // Categories and policy
  app.get(api.settings.categories.list.path, requireAuth, asyncRoute(async (_req, res) => {
    res.json(await storage.getBreakCategories());
  }));

  app.post(api.settings.categories.create.path, requireAuth, asyncRoute(async (req, res) => {
    const input = breakCategoryInput.parse(req.body);

    const created = await storage.createBreakCategory({
      ...input,
      includeInTotalAllowance: input.includeInTotalAllowance ?? true,
      countsTowardAllowance: input.countsTowardAllowance ?? true,
      isActive: input.isActive ?? true,
    });

    res.status(201).json(created);
  }));

  app.patch("/api/settings/categories/:id", requireAuth, asyncRoute(async (req, res) => {
    const categoryId = Number(req.params.id);
    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      return res.status(400).json({ message: "Invalid break category ID" });
    }

    // partial().strict() preserves false values and rejects unknown fields.
    // This prevents includeInTotalAllowance=false from being silently dropped.
    const input = breakCategoryInput.partial().strict().parse(req.body);

    const updated = await storage.updateBreakCategory(categoryId, input);
    if (!updated) {
      return res.status(404).json({ message: "Break category not found" });
    }

    res.json(updated);
  }));

  app.delete(api.settings.categories.delete.path, requireAuth, asyncRoute(async (req, res) => {
    await storage.deleteBreakCategory(Number(req.params.id));
    res.sendStatus(204);
  }));

  app.get("/api/settings/bot", requireAuth, asyncRoute(async (_req, res) => {
    const settings = await storage.getBotSettings();
    res.json(settings ? {
      ...settings,
      botToken: settings.botToken ? "••••••••" : "",
      webhookSecret: settings.webhookSecret ? "••••••••" : "",
    } : {});
  }));

  app.post("/api/settings/bot", requireAuth, asyncRoute(async (req, res) => {
    const input = z.object({
      botToken: z.string().optional(),
      reportEmails: z.array(z.string().email()).optional(),
      reportTelegramIds: z.array(z.string()).optional(),
      reportSchedule: z.string().optional(),
      officeTimezone: z.string().optional(),
      defaultBreakAllowanceMinutes: z.coerce.number().int().min(0).max(480).optional(),
      requireNetworkVerification: z.boolean().optional(),
      allowBreakOverage: z.boolean().optional(),
      miniAppUrl: z.string().url().optional().or(z.literal("")),
      webhookSecret: z.string().min(16).optional().or(z.literal("")),
      triggerCatchup: z.boolean().optional(),
      testEmail: z.string().email().optional(),
    }).parse(req.body);
    const { triggerCatchup, testEmail, ...updates } = input;
    if (!updates.botToken || updates.botToken.includes("•")) delete updates.botToken;
    if (!updates.webhookSecret || updates.webhookSecret.includes("•")) delete updates.webhookSecret;
    const settings = await storage.updateBotSettings(updates);
    if (triggerCatchup) getBotUpdates().catch((error) => console.error("Bot catch-up failed:", error));
    if (testEmail) {
      const report = await buildAttendanceWorkbook(new Date(Date.now() - 7 * 86400_000), new Date());
      await sendMail({
        to: testEmail,
        subject: "Attendance Manager SMTP Test",
        text: "SMTP and attendance report generation are working.",
        attachments: [{ filename: "attendance_test.xlsx", content: report.buffer }],
      });
    }
    res.json({ ...settings, botToken: settings.botToken ? "••••••••" : "", webhookSecret: settings.webhookSecret ? "••••••••" : "" });
  }));

  // Office network administration
  app.get("/api/settings/networks", requireAuth, asyncRoute(async (_req, res) => {
    res.json(await storage.getOfficeNetworks());
  }));

  app.post("/api/settings/networks", requireAuth, asyncRoute(async (req, res) => {
    const input = officeNetworkInput.omit({ isActive: true }).parse(req.body);
    if (!isValidCidr(input.cidr)) return res.status(400).json({ message: "Enter a valid IPv4 or IPv6 CIDR, for example 203.0.113.10/32" });
    res.status(201).json(await storage.createOfficeNetwork({ ...input, isActive: true }));
  }));

  app.patch("/api/settings/networks/:id", requireAuth, asyncRoute(async (req, res) => {
    const input = officeNetworkInput.partial().parse(req.body);
    if (input.cidr && !isValidCidr(input.cidr)) return res.status(400).json({ message: "Invalid CIDR" });
    res.json(await storage.updateOfficeNetwork(Number(req.params.id), input));
  }));

  app.delete("/api/settings/networks/:id", requireAuth, asyncRoute(async (req, res) => {
    await storage.deleteOfficeNetwork(Number(req.params.id));
    res.sendStatus(204);
  }));

  // Shared Telegram workstation administration
  app.get("/api/settings/workstations", requireAuth, asyncRoute(async (_req, res) => {
    res.json(await storage.getWorkstations());
  }));

  app.post("/api/settings/workstations", requireAuth, asyncRoute(async (req, res) => {
    const input = workstationInput.omit({ isActive: true }).parse(req.body);
    res.status(201).json(await storage.createWorkstation({ ...input, isActive: true }));
  }));

  app.patch("/api/settings/workstations/:id", requireAuth, asyncRoute(async (req, res) => {
    const input = workstationInput.partial().parse(req.body);
    res.json(await storage.updateWorkstation(Number(req.params.id), input));
  }));

  // Telegram groups
  app.get("/api/settings/groups", requireAuth, asyncRoute(async (_req, res) => res.json(await storage.getGroups())));
  app.post("/api/settings/groups", requireAuth, asyncRoute(async (req, res) => {
    res.json(await storage.addGroup(telegramGroupInput.parse(req.body)));
  }));
  app.patch("/api/settings/groups/:chatId", requireAuth, asyncRoute(async (req, res) => {
    const input = telegramGroupInput.omit({ chatId: true }).partial().parse(req.body);
    res.json(await storage.updateGroup(String(req.params.chatId), input));
  }));
  app.post("/api/settings/groups/sync", requireAuth, asyncRoute(async (_req, res) => {
    await getBotUpdates();
    res.json(await storage.getGroups());
  }));

  // Telegram Mini App employee authentication and actions
  app.post("/api/attendance/session", asyncRoute(async (req, res) => {
    const input = z.object({
      initData: z.string(),
      employeeCode: z.string().optional(),
      pin: z.string().optional(),
    }).parse(req.body);
    const settings = await storage.getBotSettings();
    const token = settings?.botToken || process.env.BOT_TOKEN;
    if (!token) return res.status(503).json({ message: "Telegram bot is not configured" });
    let telegramUser;
    try {
      telegramUser = validateTelegramInitData(input.initData, token);
    } catch {
      return res.status(401).json({ message: "Telegram authentication is invalid or expired" });
    }
    const telegramId = String(telegramUser.id);
    const pinAttemptKey = `${telegramId}:${requestIp(req)}`;
    const pinAttempt = employeePinAttempts.get(pinAttemptKey);
    if (pinAttempt && pinAttempt.blockedUntil > Date.now()) {
      return res.status(429).json({ message: "Too many employee verification attempts. Try again later." });
    }
    const workstation = await storage.getWorkstationByTelegramId(telegramId);
    let employee;

    if (workstation) {
      if (!workstation.isActive) return res.status(403).json({ message: "This workstation is disabled" });
      // Never infer the real person from a shared Telegram account. Every Mini App
      // opening on a shared station requires that employee's own code and PIN.
      if (!input.employeeCode || !input.pin) {
        return res.status(428).json({
          message: "Employee code and PIN are required on this shared workstation",
          sharedWorkstation: true,
          workstation: { id: workstation.id, name: workstation.name },
        });
      }
      employee = await storage.getUserByEmployeeCode(input.employeeCode);
      if (!employee || !employee.isActive || !(await verifyPin(input.pin, employee.pinHash))) {
        const count = (pinAttempt?.count || 0) + 1;
        employeePinAttempts.set(pinAttemptKey, {
          count,
          blockedUntil: count >= 5 ? Date.now() + 15 * 60_000 : 0,
        });
        return res.status(401).json({ message: "Invalid employee code or PIN" });
      }
      employeePinAttempts.delete(pinAttemptKey);

      const employeeShift = await storage.getActiveShift(employee.id);
      if (employeeShift && employeeShift.workstationId !== workstation.id) {
        return res.status(409).json({ message: "This employee already has an active shift on another workstation" });
      }
      const stationShift = await storage.getActiveShiftByWorkstation(workstation.id);
      if (stationShift && stationShift.userId !== employee.id) {
        return res.status(409).json({ message: "This workstation is occupied by another active employee" });
      }

      req.session.employee = { userId: employee.id, telegramId, workstationId: workstation.id };
    } else {
      employee = await storage.getUserByTelegramId(telegramId);
      if (!employee) {
        employee = await storage.createUser({
          telegramId,
          username: telegramUser.username || null,
          fullName: `${telegramUser.first_name || ""} ${telegramUser.last_name || ""}`.trim() || null,
          isActive: false,
          timezone: "Asia/Colombo",
        });
      }
      if (!employee.isActive) return res.status(403).json({ message: "Your employee account is awaiting approval" });
      req.session.employee = { userId: employee.id, telegramId };
    }

    const network = await networkContext(req);
    res.json({
      status: await getAttendanceStatus(employee.id, requestArrivalTime(req)),
      network,
      sharedWorkstation: Boolean(workstation),
    });
  }));

  app.post("/api/attendance/logout", requireEmployee, asyncRoute(async (req, res) => {
    const workstationId = req.session.employee?.workstationId;
    if (workstationId) {
      const employeeId = req.session.employee!.userId;
      if (await storage.getActiveShift(employeeId)) {
        return res.status(409).json({ message: "End the active shift before releasing the workstation" });
      }
      await storage.releaseWorkstation(workstationId);
    }
    delete req.session.employee;
    res.json({ success: true });
  }));

  app.get("/api/attendance/status", requireEmployee, asyncRoute(async (req, res) => {
    const statusAt = requestArrivalTime(req);
    const network = await networkContext(req);
    res.json({ status: await getAttendanceStatus(req.session.employee!.userId, statusAt), network });
  }));

  app.post("/api/attendance/start-shift", requireEmployee, asyncRoute(async (req, res) => {
    const actionAt = requestArrivalTime(req);
    const network = await networkContext(req);
    await startShift(req.session.employee!.userId, {
      ipAddress: network.ipAddress,
      networkVerified: network.networkVerified,
      workstationId: req.session.employee!.workstationId,
    }, actionAt);
    res.json({ status: await getAttendanceStatus(req.session.employee!.userId, actionAt), network });
  }));

  app.post("/api/attendance/end-shift", requireEmployee, asyncRoute(async (req, res) => {
    const actionAt = requestArrivalTime(req);
    const network = await networkContext(req);
    await endShift(req.session.employee!.userId, {
      ipAddress: network.ipAddress,
      networkVerified: network.networkVerified,
      workstationId: req.session.employee!.workstationId,
    }, actionAt);
    delete req.session.employee;
    res.json({ success: true, network });
  }));

  app.post("/api/attendance/start-break", requireEmployee, asyncRoute(async (req, res) => {
    const actionAt = requestArrivalTime(req);
    const network = await networkContext(req);
    if (network.requireNetworkVerification && !network.rawNetworkMatch) {
      throw new AttendanceError("Break actions are only allowed from an approved office network", 403, "NETWORK_REQUIRED");
    }
    const input = z.object({ categoryId: z.coerce.number().int().positive() }).parse(req.body);
    await startBreak(req.session.employee!.userId, input.categoryId, actionAt);
    res.json({ status: await getAttendanceStatus(req.session.employee!.userId, actionAt), network });
  }));

  app.post("/api/attendance/end-break", requireEmployee, asyncRoute(async (req, res) => {
    const actionAt = requestArrivalTime(req);
    const network = await networkContext(req);
    if (network.requireNetworkVerification && !network.rawNetworkMatch) {
      throw new AttendanceError("Break actions are only allowed from an approved office network", 403, "NETWORK_REQUIRED");
    }
    await endBreak(req.session.employee!.userId, actionAt);
    res.json({ status: await getAttendanceStatus(req.session.employee!.userId, actionAt), network });
  }));

  let botInstance: Awaited<ReturnType<typeof setupBot>> = null;
  try {
    botInstance = await setupBot();
  } catch (error: any) {
    console.error(
      "Telegram integration failed to start; the web dashboard will continue without the bot:",
      error?.message || error,
    );
  }
  verifyMailTransport().catch(() => undefined);

  if (process.env.RUN_SCHEDULER !== "false") {
    const settings = await storage.getBotSettings();
    if (settings?.reportSchedule && (settings.reportEmails?.length || settings.reportTelegramIds?.length)) {
      if (cron.validate(settings.reportSchedule)) {
        cron.schedule(settings.reportSchedule, async () => {
          try {
            const endDate = new Date();
            const startDate = new Date(endDate.getTime() - 7 * 86400_000);
            const report = await buildAttendanceWorkbook(startDate, endDate);
            const filename = `attendance_${format(startDate, "yyyyMMdd")}_${format(endDate, "yyyyMMdd")}.xlsx`;
            const summary = `${report.shiftCount} shift(s) and ${report.breakCount} break(s).`;
            if (settings.reportTelegramIds?.length && botInstance) {
              for (const telegramId of settings.reportTelegramIds) {
                await botInstance.sendDocument(
                  telegramId,
                  report.buffer,
                  { caption: `📊 Attendance Report\n${summary}` },
                  { filename, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
                ).catch((error: any) => console.error("Telegram report failed:", error?.message || error));
              }
            }
            for (const email of settings.reportEmails || []) {
              await sendMail({
                to: email,
                subject: "Scheduled Attendance Report",
                text: summary,
                attachments: [{ filename, content: report.buffer }],
              }).catch((error: any) => console.error("Email report failed:", error?.message || error));
            }
          } catch (error) {
            console.error("Scheduled attendance report failed:", error);
          }
        });
      } else {
        console.error("REPORT SCHEDULE is invalid and was not registered:", settings.reportSchedule);
      }
    }
  }

  app.post("/api/telegram/webhook", asyncRoute(async (req, res) => {
    const settings = await storage.getBotSettings();
    const expectedSecret = settings?.webhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET;
    const providedSecret = String(req.header("x-telegram-bot-api-secret-token") || "");
    if (!expectedSecret || !safeSecretEquals(expectedSecret, providedSecret)) {
      return res.status(401).json({ message: "Invalid Telegram webhook secret" });
    }
    await processUpdate(req.body);
    res.sendStatus(200);
  }));

  return httpServer;
}
