import { db } from "./db";
import {
  users,
  departments,
  departmentBreakPolicies,
  breaks,
  breakCategories,
  botSettings,
  telegramGroups,
  shifts,
  workstations,
  workstationBindings,
  officeNetworks,
  telegramUpdates,
  auditLogs,
  type User,
  type InsertUser,
  type Department,
  type InsertDepartment,
  type DepartmentBreakPolicy,
  type Break,
  type InsertBreak,
  type BreakCategory,
  type InsertBreakCategory,
  type BotSettings,
  type TelegramGroup,
  type InsertTelegramGroup,
  type Shift,
  type Workstation,
  type OfficeNetwork,
} from "@shared/schema";
import { eq, and, isNull, desc, gte, lte, sql, asc } from "drizzle-orm";

export type BreakFilters = {
  userId?: number;
  shiftId?: number;
  date?: string;
  startDate?: Date;
  endDate?: Date;
};

export type ShiftFilters = {
  userId?: number;
  date?: string;
  startDate?: Date;
  endDate?: Date;
  activeOnly?: boolean;
};

export type DepartmentSummary = Department & { employeeCount: number };

export type DepartmentBreakPolicyView = {
  policyId: number | null;
  departmentId: number;
  categoryId: number;
  name: string;
  icon: string | null;
  startCommand: string;
  endCommand: string;
  includeInTotalAllowance: boolean;
  countsTowardAllowance: boolean;
  globalIsActive: boolean;
  defaultDuration: number;
  defaultMaxOccurrences: number | null;
  duration: number;
  maxOccurrences: number | null;
  isActive: boolean;
};

export type EffectiveBreakCategory = BreakCategory & {
  departmentId: number | null;
  departmentPolicyId: number | null;
  defaultDuration: number;
  defaultMaxOccurrences: number | null;
};

export type DepartmentPolicyUpdate = {
  categoryId: number;
  duration: number;
  maxOccurrences: number | null;
  isActive: boolean;
};

export class DatabaseStorage {
  // Employees
  async getUser(id: number): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByTelegramId(telegramId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.telegramId, telegramId));
    return user;
  }

  async getUserByEmployeeCode(employeeCode: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.employeeCode, employeeCode.trim().toUpperCase()));
    return user;
  }

  async createUser(user: InsertUser): Promise<User> {
    const values = {
      ...user,
      employeeCode: user.employeeCode?.trim().toUpperCase() || null,
      updatedAt: new Date(),
    };
    const [newUser] = await db.insert(users).values(values).returning();
    return newUser;
  }

  async updateUser(id: number, updates: Partial<User>): Promise<User> {
    const normalized = {
      ...updates,
      employeeCode: updates.employeeCode?.trim().toUpperCase() || updates.employeeCode,
      updatedAt: new Date(),
    };
    const [updatedUser] = await db
      .update(users)
      .set(normalized)
      .where(eq(users.id, id))
      .returning();
    return updatedUser;
  }

  async getAllUsers(): Promise<User[]> {
    return db.select().from(users).orderBy(users.fullName);
  }

  // Departments and department-specific break rules
  async getDepartments(): Promise<DepartmentSummary[]> {
    const rows = await db
      .select({
        id: departments.id,
        name: departments.name,
        description: departments.description,
        isActive: departments.isActive,
        createdAt: departments.createdAt,
        updatedAt: departments.updatedAt,
        employeeCount: sql<number>`count(${users.id})::int`,
      })
      .from(departments)
      .leftJoin(users, eq(users.departmentId, departments.id))
      .groupBy(departments.id)
      .orderBy(asc(departments.name));

    return rows.map((row) => ({ ...row, employeeCount: Number(row.employeeCount || 0) }));
  }

  async getDepartment(id: number): Promise<Department | undefined> {
    const [department] = await db.select().from(departments).where(eq(departments.id, id));
    return department;
  }

  async getDepartmentByName(name: string): Promise<Department | undefined> {
    const normalized = name.trim();
    if (!normalized) return undefined;
    const [department] = await db
      .select()
      .from(departments)
      .where(sql`lower(${departments.name}) = lower(${normalized})`);
    return department;
  }

  async createDepartment(values: InsertDepartment): Promise<Department> {
    const department = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(departments)
        .values({
          ...values,
          name: values.name.trim(),
          description: values.description?.trim() || null,
          isActive: values.isActive ?? true,
          updatedAt: new Date(),
        })
        .returning();

      const categories = await tx.select().from(breakCategories);
      if (categories.length) {
        await tx.insert(departmentBreakPolicies).values(
          categories.map((category) => ({
            departmentId: created.id,
            categoryId: category.id,
            duration: category.duration,
            maxOccurrences: category.maxOccurrences,
            isActive: true,
            updatedAt: new Date(),
          })),
        );
      }
      return created;
    });
    return department;
  }

  async updateDepartment(id: number, updates: Partial<Department>): Promise<Department> {
    return db.transaction(async (tx) => {
      const normalized = {
        ...updates,
        name: updates.name?.trim(),
        description:
          updates.description === undefined ? undefined : updates.description?.trim() || null,
        updatedAt: new Date(),
      };
      const [updated] = await tx
        .update(departments)
        .set(normalized)
        .where(eq(departments.id, id))
        .returning();
      if (!updated) throw new Error("Department not found");

      if (updates.name !== undefined) {
        await tx
          .update(users)
          .set({ department: updated.name, updatedAt: new Date() })
          .where(eq(users.departmentId, id));
      }
      return updated;
    });
  }

  async getDepartmentBreakPolicies(departmentId: number): Promise<DepartmentBreakPolicyView[]> {
    const [categories, policies] = await Promise.all([
      this.getBreakCategories(),
      db
        .select()
        .from(departmentBreakPolicies)
        .where(eq(departmentBreakPolicies.departmentId, departmentId)),
    ]);
    const policyMap = new Map(policies.map((policy) => [policy.categoryId, policy]));

    return categories.map((category) => {
      const policy = policyMap.get(category.id);
      return {
        policyId: policy?.id ?? null,
        departmentId,
        categoryId: category.id,
        name: category.name,
        icon: category.icon,
        startCommand: category.startCommand,
        endCommand: category.endCommand,
        includeInTotalAllowance: category.includeInTotalAllowance !== false,
        countsTowardAllowance: category.countsTowardAllowance !== false,
        globalIsActive: category.isActive !== false,
        defaultDuration: category.duration,
        defaultMaxOccurrences: category.maxOccurrences,
        duration: policy?.duration ?? category.duration,
        maxOccurrences: policy ? policy.maxOccurrences : category.maxOccurrences,
        isActive: policy?.isActive ?? true,
      };
    });
  }

  async saveDepartmentBreakPolicies(
    departmentId: number,
    policies: DepartmentPolicyUpdate[],
  ): Promise<DepartmentBreakPolicyView[]> {
    const department = await this.getDepartment(departmentId);
    if (!department) throw new Error("Department not found");

    await db.transaction(async (tx) => {
      for (const policy of policies) {
        await tx
          .insert(departmentBreakPolicies)
          .values({
            departmentId,
            categoryId: policy.categoryId,
            duration: policy.duration,
            maxOccurrences: policy.maxOccurrences,
            isActive: policy.isActive,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [
              departmentBreakPolicies.departmentId,
              departmentBreakPolicies.categoryId,
            ],
            set: {
              duration: policy.duration,
              maxOccurrences: policy.maxOccurrences,
              isActive: policy.isActive,
              updatedAt: new Date(),
            },
          });
      }
    });

    return this.getDepartmentBreakPolicies(departmentId);
  }

  async getEffectiveBreakCategoriesForUser(userId: number): Promise<EffectiveBreakCategory[]> {
    const user = await this.getUser(userId);
    if (!user) return [];

    const categories = (await this.getBreakCategories()).filter(
      (category) => category.isActive !== false,
    );
    if (!user.departmentId) {
      return categories.map((category) => ({
        ...category,
        departmentId: null,
        departmentPolicyId: null,
        defaultDuration: category.duration,
        defaultMaxOccurrences: category.maxOccurrences,
      }));
    }

    const policies = await db
      .select()
      .from(departmentBreakPolicies)
      .where(eq(departmentBreakPolicies.departmentId, user.departmentId));
    const policyMap = new Map(policies.map((policy) => [policy.categoryId, policy]));

    return categories
      .map((category): EffectiveBreakCategory | null => {
        const policy = policyMap.get(category.id);
        if (policy?.isActive === false) return null;
        return {
          ...category,
          duration: policy?.duration ?? category.duration,
          maxOccurrences: policy ? policy.maxOccurrences : category.maxOccurrences,
          isActive: true,
          departmentId: user.departmentId,
          departmentPolicyId: policy?.id ?? null,
          defaultDuration: category.duration,
          defaultMaxOccurrences: category.maxOccurrences,
        };
      })
      .filter((category): category is EffectiveBreakCategory => Boolean(category));
  }

  async getEffectiveBreakCategoryForUser(
    userId: number,
    categoryId: number,
  ): Promise<EffectiveBreakCategory | undefined> {
    return (await this.getEffectiveBreakCategoriesForUser(userId)).find(
      (category) => category.id === categoryId,
    );
  }

  async getEffectiveBreakCategoryByCommandForUser(
    userId: number,
    command: string,
  ): Promise<EffectiveBreakCategory | undefined> {
    const normalized = command.toLowerCase();
    return (await this.getEffectiveBreakCategoriesForUser(userId)).find(
      (category) =>
        category.startCommand.toLowerCase() === normalized ||
        category.endCommand.toLowerCase() === normalized,
    );
  }

  // Shifts
  async createShift(values: typeof shifts.$inferInsert): Promise<Shift> {
    const [shift] = await db.insert(shifts).values(values).returning();
    return shift;
  }

  async getShift(id: number): Promise<Shift | undefined> {
    const [shift] = await db.select().from(shifts).where(eq(shifts.id, id));
    return shift;
  }

  async getActiveShift(userId: number): Promise<Shift | undefined> {
    const [shift] = await db
      .select()
      .from(shifts)
      .where(and(eq(shifts.userId, userId), isNull(shifts.endTime)))
      .orderBy(desc(shifts.startTime));
    return shift;
  }

  async updateShiftBreakAllowance(
    id: number,
    breakAllowanceMinutes: number,
  ): Promise<Shift> {
    const normalizedAllowance = Math.max(
      0,
      Math.floor(Number(breakAllowanceMinutes) || 0),
    );

    const [shift] = await db
      .update(shifts)
      .set({ breakAllowanceMinutes: normalizedAllowance })
      .where(eq(shifts.id, id))
      .returning();

    if (!shift) throw new Error("Shift not found");
    return shift;
  }

  async updateShiftBreakTotal(
    id: number,
    totalBreakMinutes: number,
  ): Promise<Shift> {
    const normalizedTotal = Math.max(
      0,
      Math.floor(Number(totalBreakMinutes) || 0),
    );

    const [shift] = await db
      .update(shifts)
      .set({ totalBreakMinutes: normalizedTotal })
      .where(eq(shifts.id, id))
      .returning();

    if (!shift) throw new Error("Shift not found");
    return shift;
  }

  async getActiveShiftByWorkstation(workstationId: number): Promise<Shift | undefined> {
    const [shift] = await db
      .select()
      .from(shifts)
      .where(and(eq(shifts.workstationId, workstationId), isNull(shifts.endTime)))
      .orderBy(desc(shifts.startTime));
    return shift;
  }

  async endShift(id: number, values: Partial<Shift>): Promise<Shift> {
    const [shift] = await db.update(shifts).set(values).where(eq(shifts.id, id)).returning();
    return shift;
  }

  async getShifts(filters?: ShiftFilters): Promise<Shift[]> {
    const conditions = [];
    if (filters?.userId) conditions.push(eq(shifts.userId, filters.userId));
    if (filters?.date) conditions.push(eq(shifts.date, filters.date));
    if (filters?.startDate) conditions.push(gte(shifts.startTime, filters.startDate));
    if (filters?.endDate) conditions.push(lte(shifts.startTime, filters.endDate));
    if (filters?.activeOnly) conditions.push(isNull(shifts.endTime));
    return db
      .select()
      .from(shifts)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(shifts.startTime));
  }

  async refreshShiftBreakTotal(shiftId: number): Promise<number> {
    const rows = await db
      .select({ total: sql<number>`coalesce(sum(${breaks.duration}), 0)::int` })
      .from(breaks)
      .where(
        and(
          eq(breaks.shiftId, shiftId),
          eq(breaks.countsTowardAllowance, true),
          sql`${breaks.duration} is not null`,
        ),
      );
    const total = Number(rows[0]?.total || 0);
    await db.update(shifts).set({ totalBreakMinutes: total }).where(eq(shifts.id, shiftId));
    return total;
  }

  // Breaks
  async createBreak(breakRecord: InsertBreak): Promise<Break> {
    const [newBreak] = await db.insert(breaks).values(breakRecord).returning();
    return newBreak;
  }

  async endBreak(
    id: number,
    endTime: Date,
    duration: number,
    exceededAllowance = false,
  ): Promise<Break> {
    const [updatedBreak] = await db
      .update(breaks)
      .set({ endTime, duration, exceededAllowance })
      .where(eq(breaks.id, id))
      .returning();
    return updatedBreak;
  }

  async getActiveBreak(userId: number): Promise<Break | undefined> {
    const [activeBreak] = await db
      .select()
      .from(breaks)
      .where(and(eq(breaks.userId, userId), isNull(breaks.endTime)))
      .orderBy(desc(breaks.startTime));
    return activeBreak;
  }

  async getBreaks(filters?: BreakFilters): Promise<Break[]> {
    const conditions = [];
    if (filters?.userId) conditions.push(eq(breaks.userId, filters.userId));
    if (filters?.shiftId) conditions.push(eq(breaks.shiftId, filters.shiftId));
    if (filters?.date) conditions.push(eq(breaks.date, filters.date));
    if (filters?.startDate) conditions.push(gte(breaks.startTime, filters.startDate));
    if (filters?.endDate) conditions.push(lte(breaks.startTime, filters.endDate));

    return db
      .select()
      .from(breaks)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(breaks.startTime));
  }

  async getAllActiveBreaks(): Promise<(Break & { user?: User })[]> {
    const activeBreaks = await db.select().from(breaks).where(isNull(breaks.endTime));
    return Promise.all(
      activeBreaks.map(async (record) => ({ ...record, user: await this.getUser(record.userId) })),
    );
  }

  async countBreaksByCategoryForShift(shiftId: number, categoryId: number): Promise<number> {
    const rows = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(breaks)
      .where(and(eq(breaks.shiftId, shiftId), eq(breaks.categoryId, categoryId)));
    return Number(rows[0]?.total || 0);
  }

  // Company-default break categories
  async getBreakCategories(): Promise<BreakCategory[]> {
    return db.select().from(breakCategories).orderBy(breakCategories.name);
  }

  async getBreakCategory(id: number): Promise<BreakCategory | undefined> {
    const [category] = await db.select().from(breakCategories).where(eq(breakCategories.id, id));
    return category;
  }

  async getBreakCategoryByCommand(command: string): Promise<BreakCategory | undefined> {
    const categories = await db
      .select()
      .from(breakCategories)
      .where(eq(breakCategories.isActive, true));
    return categories.find(
      (category) =>
        category.startCommand.toLowerCase() === command.toLowerCase() ||
        category.endCommand.toLowerCase() === command.toLowerCase(),
    );
  }

  async createBreakCategory(category: InsertBreakCategory): Promise<BreakCategory> {
    return db.transaction(async (tx) => {
      const [newCategory] = await tx.insert(breakCategories).values(category).returning();
      const allDepartments = await tx.select({ id: departments.id }).from(departments);
      if (allDepartments.length) {
        await tx.insert(departmentBreakPolicies).values(
          allDepartments.map((department) => ({
            departmentId: department.id,
            categoryId: newCategory.id,
            duration: newCategory.duration,
            maxOccurrences: newCategory.maxOccurrences,
            isActive: newCategory.isActive !== false,
            updatedAt: new Date(),
          })),
        );
      }
      return newCategory;
    });
  }

  async updateBreakCategory(id: number, updates: Partial<BreakCategory>): Promise<BreakCategory> {
    const [category] = await db
      .update(breakCategories)
      .set(updates)
      .where(eq(breakCategories.id, id))
      .returning();
    return category;
  }

  async deleteBreakCategory(id: number): Promise<void> {
    await db.update(breakCategories).set({ isActive: false }).where(eq(breakCategories.id, id));
  }

  async ensureDefaults(): Promise<void> {
    const settings = await this.getBotSettings();
    if (!settings) {
      await db.insert(botSettings).values({
        officeTimezone: "Asia/Colombo",
        defaultBreakAllowanceMinutes: 60,
        requireNetworkVerification: false,
        allowBreakOverage: true,
      });
    }

    const defaults: InsertBreakCategory[] = [
      {
        name: "Meal Break",
        startCommand: "meal",
        endCommand: "endmeal",
        duration: 30,
        maxOccurrences: 1,
        includeInTotalAllowance: true,
        countsTowardAllowance: true,
        icon: "🍽️",
        isActive: true,
      },
      {
        name: "Smoke Break",
        startCommand: "smoke",
        endCommand: "endsmoke",
        duration: 10,
        maxOccurrences: 3,
        includeInTotalAllowance: true,
        countsTowardAllowance: true,
        icon: "🚬",
        isActive: true,
      },
      {
        name: "Tea Break",
        startCommand: "tea",
        endCommand: "endtea",
        duration: 10,
        maxOccurrences: null,
        includeInTotalAllowance: true,
        countsTowardAllowance: true,
        icon: "🫖",
        isActive: true,
      },
    ];

    for (const category of defaults) {
      await db
        .insert(breakCategories)
        .values(category)
        .onConflictDoNothing({ target: breakCategories.startCommand });
    }

    // Upgrade any legacy text-only department assignments that escaped the SQL migration.
    const allUsers = await this.getAllUsers();
    for (const user of allUsers) {
      if (user.departmentId || !user.department?.trim()) continue;
      let department = await this.getDepartmentByName(user.department);
      if (!department) {
        department = await this.createDepartment({
          name: user.department.trim(),
          description: null,
          isActive: true,
        });
      }
      await this.updateUser(user.id, {
        departmentId: department.id,
        department: department.name,
      });
    }

    // Fill any missing policy rows without overwriting department-specific changes.
    const [allDepartments, categories] = await Promise.all([
      db.select().from(departments),
      this.getBreakCategories(),
    ]);
    for (const department of allDepartments) {
      for (const category of categories) {
        await db
          .insert(departmentBreakPolicies)
          .values({
            departmentId: department.id,
            categoryId: category.id,
            duration: category.duration,
            maxOccurrences: category.maxOccurrences,
            isActive: true,
            updatedAt: new Date(),
          })
          .onConflictDoNothing({
            target: [
              departmentBreakPolicies.departmentId,
              departmentBreakPolicies.categoryId,
            ],
          });
      }
    }
  }

  // Settings
  async getBotSettings(): Promise<BotSettings | undefined> {
    const [settings] = await db.select().from(botSettings);
    return settings;
  }

  async updateBotSettings(updates: Partial<BotSettings>): Promise<BotSettings> {
    const existing = await this.getBotSettings();
    const cleanUpdates = Object.fromEntries(
      Object.entries(updates).filter(([, value]) => value !== undefined),
    ) as Partial<BotSettings>;
    if (existing) {
      if (!Object.keys(cleanUpdates).length) return existing;
      const [updated] = await db
        .update(botSettings)
        .set(cleanUpdates)
        .where(eq(botSettings.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(botSettings).values(cleanUpdates).returning();
    return created;
  }

  // Telegram groups
  async getGroups(): Promise<TelegramGroup[]> {
    return db.select().from(telegramGroups).orderBy(telegramGroups.title);
  }

  async addGroup(group: InsertTelegramGroup): Promise<TelegramGroup> {
    const [newGroup] = await db
      .insert(telegramGroups)
      .values(group)
      .onConflictDoUpdate({ target: telegramGroups.chatId, set: { title: group.title } })
      .returning();
    return newGroup;
  }

  async updateGroup(chatId: string, updates: Partial<TelegramGroup>): Promise<TelegramGroup> {
    const [updated] = await db
      .update(telegramGroups)
      .set(updates)
      .where(eq(telegramGroups.chatId, chatId))
      .returning();
    return updated;
  }

  async getGroupById(chatId: string): Promise<TelegramGroup | undefined> {
    const [group] = await db.select().from(telegramGroups).where(eq(telegramGroups.chatId, chatId));
    return group;
  }

  // Workstations and real employee binding
  async getWorkstations(): Promise<Workstation[]> {
    return db.select().from(workstations).orderBy(workstations.name);
  }

  async getWorkstation(id: number): Promise<Workstation | undefined> {
    const [workstation] = await db.select().from(workstations).where(eq(workstations.id, id));
    return workstation;
  }

  async getWorkstationByTelegramId(telegramId: string): Promise<Workstation | undefined> {
    const [workstation] = await db
      .select()
      .from(workstations)
      .where(eq(workstations.telegramId, telegramId));
    return workstation;
  }

  async createWorkstation(values: typeof workstations.$inferInsert): Promise<Workstation> {
    const [workstation] = await db.insert(workstations).values(values).returning();
    return workstation;
  }

  async updateWorkstation(id: number, values: Partial<Workstation>): Promise<Workstation> {
    const [workstation] = await db
      .update(workstations)
      .set(values)
      .where(eq(workstations.id, id))
      .returning();
    return workstation;
  }

  async getActiveBindingByWorkstation(workstationId: number) {
    const [binding] = await db
      .select()
      .from(workstationBindings)
      .where(
        and(
          eq(workstationBindings.workstationId, workstationId),
          isNull(workstationBindings.unboundAt),
        ),
      );
    return binding;
  }

  async getActiveBindingByUser(userId: number) {
    const [binding] = await db
      .select()
      .from(workstationBindings)
      .where(
        and(eq(workstationBindings.userId, userId), isNull(workstationBindings.unboundAt)),
      );
    return binding;
  }

  async bindWorkstation(workstationId: number, userId: number) {
    const stationBinding = await this.getActiveBindingByWorkstation(workstationId);
    if (stationBinding?.userId === userId) return stationBinding;
    if (stationBinding) {
      const boundEmployeeShift = await this.getActiveShift(stationBinding.userId);
      if (boundEmployeeShift) throw new Error("Workstation is already occupied by an active employee");
      await db
        .update(workstationBindings)
        .set({ unboundAt: new Date() })
        .where(eq(workstationBindings.id, stationBinding.id));
    }

    const employeeBinding = await this.getActiveBindingByUser(userId);
    if (employeeBinding && employeeBinding.workstationId !== workstationId) {
      const employeeShift = await this.getActiveShift(userId);
      if (employeeShift) throw new Error("Employee is already assigned to another workstation");
      await db
        .update(workstationBindings)
        .set({ unboundAt: new Date() })
        .where(eq(workstationBindings.id, employeeBinding.id));
    }

    const [binding] = await db
      .insert(workstationBindings)
      .values({ workstationId, userId, boundAt: new Date() })
      .returning();
    return binding;
  }

  async releaseWorkstation(workstationId: number): Promise<void> {
    await db
      .update(workstationBindings)
      .set({ unboundAt: new Date() })
      .where(
        and(
          eq(workstationBindings.workstationId, workstationId),
          isNull(workstationBindings.unboundAt),
        ),
      );
  }

  // Office networks
  async getOfficeNetworks(): Promise<OfficeNetwork[]> {
    return db.select().from(officeNetworks).orderBy(officeNetworks.name);
  }

  async createOfficeNetwork(values: typeof officeNetworks.$inferInsert): Promise<OfficeNetwork> {
    const [network] = await db.insert(officeNetworks).values(values).returning();
    return network;
  }

  async updateOfficeNetwork(id: number, values: Partial<OfficeNetwork>): Promise<OfficeNetwork> {
    const [network] = await db
      .update(officeNetworks)
      .set(values)
      .where(eq(officeNetworks.id, id))
      .returning();
    return network;
  }

  async deleteOfficeNetwork(id: number): Promise<void> {
    await db.delete(officeNetworks).where(eq(officeNetworks.id, id));
  }

  // Idempotency and auditing
  async claimTelegramUpdate(updateId: number | string): Promise<boolean> {
    const rows = await db
      .insert(telegramUpdates)
      .values({ updateId: String(updateId) })
      .onConflictDoNothing({ target: telegramUpdates.updateId })
      .returning();
    return rows.length > 0;
  }

  async addAuditLog(values: typeof auditLogs.$inferInsert): Promise<void> {
    await db.insert(auditLogs).values(values);
  }
}

export const storage = new DatabaseStorage();
