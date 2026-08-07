import {
  pgTable,
  text,
  serial,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { relations, sql } from "drizzle-orm";

export const departments = pgTable(
  "departments",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    nameIdx: uniqueIndex("departments_name_idx").on(table.name),
  }),
);

/**
 * Employees are the real people whose attendance is tracked.
 * telegramId is nullable because an employee may authenticate on a shared
 * workstation Telegram account using an employee code and PIN.
 *
 * department remains as a compatibility/display snapshot for older reports.
 * departmentId is the authoritative link used for department break policies.
 */
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    telegramId: text("telegram_id").unique(),
    employeeCode: text("employee_code").unique(),
    pinHash: text("pin_hash"),
    username: text("username"),
    fullName: text("full_name"),
    email: text("email"),
    departmentId: integer("department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    department: text("department"),
    timezone: text("timezone").default("Asia/Colombo"),
    country: text("country"),
    isAdmin: boolean("is_admin").default(false),
    isActive: boolean("is_active").default(true),
    photoFileId: text("photo_file_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    employeeCodeIdx: uniqueIndex("users_employee_code_idx").on(table.employeeCode),
    telegramIdx: uniqueIndex("users_telegram_id_idx").on(table.telegramId),
    departmentIdx: index("users_department_id_idx").on(table.departmentId),
  }),
);

export const breakCategories = pgTable("break_categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  startCommand: text("start_command").notNull().unique(),
  endCommand: text("end_command").notNull().unique(),
  duration: integer("duration").notNull(), // company default recommended/max duration in minutes
  maxOccurrences: integer("max_occurrences"), // company default uses per shift
  /**
   * Controls whether this break type's configured duration contributes to the
   * employee's total break allowance.
   *
   * Example:
   * - ON: Meal Break 30m adds 30m to the total allowance.
   * - OFF: Wash Room does not increase the total allowance.
   */
  includeInTotalAllowance: boolean("include_in_total_allowance")
    .notNull()
    .default(true),

  /**
   * Controls whether the employee's actual time on this break contributes to
   * Used and reduces Remaining.
   *
   * This is separate from includeInTotalAllowance.
   */
  countsTowardAllowance: boolean("counts_toward_allowance").default(true),
  notificationTime: text("notification_time"),
  country: text("country"),
  icon: text("icon").default("☕"),
  isActive: boolean("is_active").default(true),
});

/**
 * One row per department and global break category. Values are copied from the
 * company defaults when a department/category is created, then can be changed
 * independently for that department.
 */
export const departmentBreakPolicies = pgTable(
  "department_break_policies",
  {
    id: serial("id").primaryKey(),
    departmentId: integer("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "cascade" }),
    categoryId: integer("category_id")
      .notNull()
      .references(() => breakCategories.id, { onDelete: "cascade" }),
    duration: integer("duration").notNull(),
    maxOccurrences: integer("max_occurrences"),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    departmentCategoryIdx: uniqueIndex("department_break_policies_department_category_idx").on(
      table.departmentId,
      table.categoryId,
    ),
    departmentIdx: index("department_break_policies_department_idx").on(table.departmentId),
  }),
);

export const botSettings = pgTable("bot_settings", {
  id: serial("id").primaryKey(),
  botToken: text("bot_token"),
  reportEmails: text("report_emails").array(),
  reportTelegramIds: text("report_telegram_ids").array(),
  reportSchedule: text("report_schedule"),
  officeTimezone: text("office_timezone").default("Asia/Colombo"),
  defaultBreakAllowanceMinutes: integer("default_break_allowance_minutes").default(60),
  requireNetworkVerification: boolean("require_network_verification").default(false),
  allowBreakOverage: boolean("allow_break_overage").default(true),
  miniAppUrl: text("mini_app_url"),
  webhookSecret: text("webhook_secret"),
});

export const telegramGroups = pgTable("telegram_groups", {
  id: serial("id").primaryKey(),
  chatId: text("chat_id").notNull().unique(),
  title: text("title"),
  isActive: boolean("is_active").default(true),
});

export const workstations = pgTable("workstations", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  telegramId: text("telegram_id").notNull().unique(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const workstationBindings = pgTable(
  "workstation_bindings",
  {
    id: serial("id").primaryKey(),
    workstationId: integer("workstation_id")
      .notNull()
      .references(() => workstations.id),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    boundAt: timestamp("bound_at", { withTimezone: true }).notNull().defaultNow(),
    unboundAt: timestamp("unbound_at", { withTimezone: true }),
  },
  (table) => ({
    activeWorkstationBinding: uniqueIndex("workstation_bindings_active_workstation_idx")
      .on(table.workstationId)
      .where(sql`${table.unboundAt} is null`),
    activeEmployeeBinding: uniqueIndex("workstation_bindings_active_employee_idx")
      .on(table.userId)
      .where(sql`${table.unboundAt} is null`),
  }),
);

export const officeNetworks = pgTable("office_networks", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  cidr: text("cidr").notNull().unique(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const shifts = pgTable(
  "shifts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    workstationId: integer("workstation_id").references(() => workstations.id),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true }),
    date: text("date").notNull(),
    breakAllowanceMinutes: integer("break_allowance_minutes").notNull().default(60),
    totalBreakMinutes: integer("total_break_minutes").notNull().default(0),
    startIp: text("start_ip"),
    endIp: text("end_ip"),
    startNetworkVerified: boolean("start_network_verified").default(false),
    endNetworkVerified: boolean("end_network_verified").default(false),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    activeShiftPerEmployee: uniqueIndex("shifts_active_employee_idx")
      .on(table.userId)
      .where(sql`${table.endTime} is null`),
    activeShiftPerWorkstation: uniqueIndex("shifts_active_workstation_idx")
      .on(table.workstationId)
      .where(sql`${table.endTime} is null and ${table.workstationId} is not null`),
    dateIdx: index("shifts_date_idx").on(table.date),
  }),
);

export const breaks = pgTable(
  "breaks",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    shiftId: integer("shift_id").references(() => shifts.id),
    categoryId: integer("category_id").references(() => breakCategories.id),
    type: text("type").notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true }),
    duration: integer("duration"),
    date: text("date").notNull(),
    countsTowardAllowance: boolean("counts_toward_allowance").default(true),
    exceededAllowance: boolean("exceeded_allowance").default(false),
  },
  (table) => ({
    activeBreakPerEmployee: uniqueIndex("breaks_active_employee_idx")
      .on(table.userId)
      .where(sql`${table.endTime} is null`),
    shiftIdx: index("breaks_shift_idx").on(table.shiftId),
  }),
);

export const telegramUpdates = pgTable("telegram_updates", {
  id: serial("id").primaryKey(),
  updateId: text("update_id").notNull().unique(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  action: text("action").notNull(),
  details: text("details"),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const departmentsRelations = relations(departments, ({ many }) => ({
  users: many(users),
  breakPolicies: many(departmentBreakPolicies),
}));

export const departmentBreakPoliciesRelations = relations(
  departmentBreakPolicies,
  ({ one }) => ({
    department: one(departments, {
      fields: [departmentBreakPolicies.departmentId],
      references: [departments.id],
    }),
    category: one(breakCategories, {
      fields: [departmentBreakPolicies.categoryId],
      references: [breakCategories.id],
    }),
  }),
);

export const breakCategoriesRelations = relations(breakCategories, ({ many }) => ({
  breaks: many(breaks),
  departmentPolicies: many(departmentBreakPolicies),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  departmentRecord: one(departments, {
    fields: [users.departmentId],
    references: [departments.id],
  }),
  breaks: many(breaks),
  shifts: many(shifts),
  workstationBindings: many(workstationBindings),
}));

export const shiftsRelations = relations(shifts, ({ one, many }) => ({
  user: one(users, { fields: [shifts.userId], references: [users.id] }),
  workstation: one(workstations, {
    fields: [shifts.workstationId],
    references: [workstations.id],
  }),
  breaks: many(breaks),
}));

export const breaksRelations = relations(breaks, ({ one }) => ({
  user: one(users, { fields: [breaks.userId], references: [users.id] }),
  shift: one(shifts, { fields: [breaks.shiftId], references: [shifts.id] }),
  category: one(breakCategories, {
    fields: [breaks.categoryId],
    references: [breakCategories.id],
  }),
}));

export const workstationsRelations = relations(workstations, ({ many }) => ({
  bindings: many(workstationBindings),
  shifts: many(shifts),
}));

export const workstationBindingsRelations = relations(workstationBindings, ({ one }) => ({
  workstation: one(workstations, {
    fields: [workstationBindings.workstationId],
    references: [workstations.id],
  }),
  user: one(users, {
    fields: [workstationBindings.userId],
    references: [users.id],
  }),
}));

export const insertDepartmentSchema = createInsertSchema(departments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertDepartmentBreakPolicySchema = createInsertSchema(departmentBreakPolicies).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertBotSettingsSchema = createInsertSchema(botSettings).omit({ id: true });
export const insertTelegramGroupSchema = createInsertSchema(telegramGroups).omit({ id: true });
export const insertBreakCategorySchema = createInsertSchema(breakCategories).omit({ id: true });
export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true, updatedAt: true });
export const insertBreakSchema = createInsertSchema(breaks).omit({ id: true, duration: true, exceededAllowance: true });
export const insertShiftSchema = createInsertSchema(shifts).omit({ id: true, totalBreakMinutes: true, createdAt: true });
export const insertWorkstationSchema = createInsertSchema(workstations).omit({ id: true, createdAt: true });
export const insertOfficeNetworkSchema = createInsertSchema(officeNetworks).omit({ id: true, createdAt: true });

export type Department = typeof departments.$inferSelect;
export type InsertDepartment = z.infer<typeof insertDepartmentSchema>;
export type DepartmentBreakPolicy = typeof departmentBreakPolicies.$inferSelect;
export type InsertDepartmentBreakPolicy = z.infer<typeof insertDepartmentBreakPolicySchema>;
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type Break = typeof breaks.$inferSelect;
export type InsertBreak = z.infer<typeof insertBreakSchema>;
export type BreakCategory = typeof breakCategories.$inferSelect;
export type InsertBreakCategory = z.infer<typeof insertBreakCategorySchema>;
export type BotSettings = typeof botSettings.$inferSelect;
export type InsertBotSettings = z.infer<typeof insertBotSettingsSchema>;
export type TelegramGroup = typeof telegramGroups.$inferSelect;
export type InsertTelegramGroup = z.infer<typeof insertTelegramGroupSchema>;
export type Shift = typeof shifts.$inferSelect;
export type InsertShift = z.infer<typeof insertShiftSchema>;
export type Workstation = typeof workstations.$inferSelect;
export type OfficeNetwork = typeof officeNetworks.$inferSelect;
