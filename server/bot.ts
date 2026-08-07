import {
  TelegramBot,
  type User as TelegramUser,
  type Message as TelegramMessage,
} from "node-telegram-bot-api";
import { storage } from "./storage";
import {
  AttendanceError,
  endBreak,
  endShift,
  getAttendanceStatus,
  startBreak,
  startShift,
} from "./attendance";
import { formatInTimeZone } from "date-fns-tz";

let bot: TelegramBot | null = null;
let botMode: "polling" | "webhook" = "polling";

function positiveIntegerEnv(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const pollingIntervalMs = positiveIntegerEnv("TELEGRAM_POLL_INTERVAL_MS", 300);
const pollingTimeoutSeconds = positiveIntegerEnv("TELEGRAM_POLL_TIMEOUT_SECONDS", 20);
const slowTelegramLagMs = positiveIntegerEnv("TELEGRAM_SLOW_UPDATE_MS", 5_000);

const botDiagnostics = {
  startedAt: null as string | null,
  lastMessageEventAt: null as string | null,
  lastMessageReceivedAt: null as string | null,
  lastMessageProcessedAt: null as string | null,
  lastMessageLagMs: null as number | null,
  lastProcessingMs: null as number | null,
  lastQueueWaitMs: null as number | null,
  maxQueueWaitMs: 0,
  maxMessageLagMs: 0,
  slowMessageCount: 0,
  slowProcessingCount: 0,
  slowQueueCount: 0,
  processedMessageCount: 0,
  lastPollingErrorAt: null as string | null,
  lastPollingError: null as string | null,
};

function telegramMessageActionTime(msg: TelegramMessage): Date {
  const telegramTime = Number(msg.date) * 1000;
  return Number.isFinite(telegramTime) && telegramTime > 0
    ? new Date(telegramTime)
    : new Date();
}

function recordTelegramMessageArrival(msg: TelegramMessage): Date {
  const receivedAt = new Date();
  const eventAt = telegramMessageActionTime(msg);
  const lagMs = Math.max(0, receivedAt.getTime() - eventAt.getTime());

  botDiagnostics.lastMessageEventAt = eventAt.toISOString();
  botDiagnostics.lastMessageReceivedAt = receivedAt.toISOString();
  botDiagnostics.lastMessageLagMs = lagMs;
  botDiagnostics.maxMessageLagMs = Math.max(botDiagnostics.maxMessageLagMs, lagMs);
  botDiagnostics.processedMessageCount += 1;

  if (lagMs >= slowTelegramLagMs) {
    botDiagnostics.slowMessageCount += 1;
    console.warn(
      `[telegram] delayed update: ${lagMs}ms between Telegram event and server handling`,
    );
  }

  return eventAt;
}

const BUTTONS = {
  startShift: "🟢 Start Shift",
  endShift: "🔴 End Shift",
  endBreak: "✅ End Break",
  status: "📊 My Status",
  openPanel: "🏢 Open Attendance Panel",
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function sanitizeTelegramError(error: unknown): string {
  return String((error as any)?.message || error || "Unknown Telegram error")
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot<redacted>")
    .replace(/token=[^&\s]+/gi, "token=<redacted>")
    .slice(0, 500);
}

function safeSend(chatId: string | number, text: string, options?: any) {
  if (!bot) return Promise.resolve(undefined);
  return bot.sendMessage(chatId, text, options).catch((error: any) => {
    console.error(`Failed to send Telegram message to ${chatId}:`, error?.message || error);
    return undefined;
  });
}

async function fetchProfilePhotoFileId(telegramUserId: number): Promise<string | null> {
  if (!bot) return null;
  try {
    const photos = await bot.getUserProfilePhotos(telegramUserId, { limit: 1 });
    const sizes = photos.photos[0];
    return sizes?.[sizes.length - 1]?.file_id || null;
  } catch (error: any) {
    console.error(`Failed to fetch Telegram profile photo for ${telegramUserId}:`, error?.message || error);
    return null;
  }
}

async function ensurePersonalEmployee(from: TelegramUser) {
  const telegramId = String(from.id);
  const fullName = `${from.first_name || ""} ${from.last_name || ""}`.trim() || null;
  const username = from.username || null;
  let user = await storage.getUserByTelegramId(telegramId);
  if (!user) {
    // New Telegram identities are deliberately inactive until an administrator approves them.
    user = await storage.createUser({
      telegramId,
      username,
      fullName,
      isActive: false,
      isAdmin: false,
      country: "Unknown",
      timezone: "Asia/Colombo",
    });
  } else if (user.username !== username || user.fullName !== fullName) {
    user = await storage.updateUser(user.id, { username, fullName });
  }

  if (!user.photoFileId) {
    // Profile photos are cosmetic. Never block an attendance action on a
    // Telegram file/profile API request, because an external API slowdown can
    // otherwise shift the recorded attendance time by tens of seconds.
    const userId = user.id;
    void fetchProfilePhotoFileId(from.id)
      .then(async (fileId) => {
        if (fileId) await storage.updateUser(userId, { photoFileId: fileId });
      })
      .catch((error: any) =>
        console.error(
          `Failed to refresh Telegram profile photo for ${from.id}:`,
          error?.message || error,
        ),
      );
  }
  return user;
}

async function resolveEmployee(from: TelegramUser) {
  const telegramId = String(from.id);
  const workstation = await storage.getWorkstationByTelegramId(telegramId);
  if (workstation) {
    const binding = await storage.getActiveBindingByWorkstation(workstation.id);
    const employee = binding ? await storage.getUser(binding.userId) : undefined;
    return { employee, workstation, isSharedWorkstation: true };
  }
  const employee = await ensurePersonalEmployee(from);
  return { employee, workstation: undefined, isSharedWorkstation: false };
}

function formatMinutes(minutes: number) {
  const safe = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}

function buttonText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function breakButtonText(category: { icon?: string | null; name: string }): string {
  return `${category.icon || "☕"} ${category.name}`;
}

function endBreakButtonText(category: { icon?: string | null; name: string }): string {
  return `${category.icon || "✅"} End ${category.name}`;
}

export async function buildMenu(
  from: TelegramUser,
  isPrivate: boolean,
  statusAt = new Date(),
) {
  const settings = await storage.getBotSettings();
  const { employee, workstation, isSharedWorkstation } = await resolveEmployee(from);
  const rows: any[][] = [];
  const miniAppUrl = settings?.miniAppUrl || process.env.MINI_APP_URL;

  if (miniAppUrl && isPrivate) {
    rows.push([{ text: BUTTONS.openPanel, web_app: { url: miniAppUrl } }]);
  }

  if (isSharedWorkstation && !employee) {
    return {
      employee,
      rows,
      message: `🖥 <b>${escapeHtml(workstation?.name || "Shared workstation")}</b>\n\nOpen the attendance panel and verify the real employee using their employee code and PIN.`,
    };
  }

  if (!employee?.isActive) {
    return {
      employee,
      rows,
      message:
        "Your Telegram identity has been registered, but your employee account is awaiting administrator approval.",
    };
  }

  const status = await getAttendanceStatus(employee.id, statusAt);
  const requirePanel = Boolean(settings?.requireNetworkVerification);
  if (!requirePanel) {
    if (status.state === "OFF_SHIFT") {
      rows.push([{ text: BUTTONS.startShift }]);
    } else if (status.state === "ON_BREAK") {
      const category = status.categories.find(
        (item) => item.id === status.activeBreak?.categoryId,
      );

      const breakName = category?.name || status.activeBreak?.type || "Break";
      const breakIcon = category?.icon || "✅";

      rows.push([
        {
          text: `${breakIcon} End ${breakName}`,
        },
      ]);
    } else {
      const breakButtons: Array<{ text: string }> = [];
      const breakCountsByCategory = new Map<number, number>();

      if (status.shift) {
        const shiftBreaks = await storage.getBreaks({ shiftId: status.shift.id });
        for (const record of shiftBreaks) {
          if (!record.categoryId) continue;
          breakCountsByCategory.set(
            record.categoryId,
            (breakCountsByCategory.get(record.categoryId) || 0) + 1,
          );
        }
      }

      for (const category of status.categories) {
        if (!category.isActive) continue;

        if (
          category.maxOccurrences &&
          (breakCountsByCategory.get(category.id) || 0) >= category.maxOccurrences
        ) {
          continue;
        }

        breakButtons.push({
          text: breakButtonText(category),
        });
      }

      for (let index = 0; index < breakButtons.length; index += 2) {
        rows.push(breakButtons.slice(index, index + 2));
      }

      rows.push([{ text: BUTTONS.endShift }]);
    }
  }
  rows.push([{ text: BUTTONS.status }]);

  const employeeName = employee.fullName || employee.employeeCode || employee.username || `Employee ${employee.id}`;
  const statusText =
    status.state === "OFF_SHIFT"
      ? "Off shift"
      : status.state === "ON_BREAK"
        ? `On ${status.activeBreak?.type || "break"}`
        : "Working";
  const networkNote = requirePanel
    ? "\n🔐 Attendance actions must be completed in the secure panel so the office network can be verified."
    : "";
  const timezone = settings?.officeTimezone || "Asia/Colombo";
  const shiftStarted = status.shift
    ? formatInTimeZone(status.shift.startTime, timezone, "HH:mm")
    : null;

  return {
    employee,
    rows,
    message:
      `👤 <b>${escapeHtml(employeeName)}</b>\n` +
      `Status: <b>${escapeHtml(statusText)}</b>\n` +
      (status.shift
        ? (() => {
            const usageLines = status.breakUsageByType
              .filter((item) => item.minutes > 0)
              .map(
                (item) =>
                  `${item.icon || "☕"} ${escapeHtml(item.name)}: ${formatMinutes(item.minutes)}` +
                  (item.countsTowardAllowance ? "" : " (tracked only)"),
              )
              .join("\n");

            return (
              `Shift started: ${shiftStarted}\n` +
              `Break allowance: ${formatMinutes(status.breakAllowanceMinutes)}\n` +
              (usageLines ? `${usageLines}\n` : "") +
              `Used: ${formatMinutes(status.usedBreakMinutes)}\n` +
              `Remaining: ${formatMinutes(status.remainingBreakMinutes)}`
            );
          })()
        : "Tap Start Shift when you begin work.") +
      networkNote,
  };
}

async function sendMenu(
  msg: TelegramMessage,
  header?: string,
  statusAt = telegramMessageActionTime(msg),
) {
  if (!msg.from) return;
  const isPrivate = msg.chat.type === "private";
  const menu = await buildMenu(msg.from, isPrivate, statusAt);
  if (!menu.rows.length && !isPrivate) {
    return safeSend(
      msg.chat.id,
      `${header ? `${header}\n\n` : ""}${menu.message}\n\nOpen a private chat with the bot to access the secure attendance panel.`,
      { parse_mode: "HTML", reply_to_message_id: msg.message_id },
    );
  }
  return safeSend(msg.chat.id, `${header ? `${header}\n\n` : ""}${menu.message}`, {
    parse_mode: "HTML",
    reply_to_message_id: !isPrivate ? msg.message_id : undefined,
    reply_markup: {
      keyboard: menu.rows,
      resize_keyboard: true,
      is_persistent: true,
      selective: !isPrivate,
    },
  });
}

function friendlyError(error: unknown): string {
  if (error instanceof AttendanceError) return error.message;
  console.error("Attendance action failed:", error);
  return "The attendance action could not be completed. Please try again or contact an administrator.";
}

async function handleAction(
  msg: TelegramMessage,
  employeeId: number,
  text: string,
  actionAt = telegramMessageActionTime(msg),
) {
  const settings = await storage.getBotSettings();
  if (settings?.requireNetworkVerification && text !== BUTTONS.status) {
    await safeSend(
      msg.chat.id,
      "🔐 Open the secure attendance panel. Telegram buttons cannot verify whether your device is connected to the office Wi-Fi.",
    );
    return;
  }

  let refreshMenu = true;

  try {
    if (text === BUTTONS.startShift) {
      await startShift(employeeId, {}, actionAt);
      await safeSend(msg.chat.id, "✅ Your shift has started.");
    } else if (text === BUTTONS.endShift) {
      const completed = await endShift(employeeId, {}, actionAt);
      await safeSend(
        msg.chat.id,
        `✅ Shift completed. Total break time: ${formatMinutes(completed.totalBreakMinutes)}.`,
      );
    } else if (
      text === BUTTONS.endBreak ||
      buttonText(text).includes(" end ")
    ) {
      const completed = await endBreak(employeeId, actionAt);
      await safeSend(
        msg.chat.id,
        `✅ ${completed.type} ended. Duration: ${formatMinutes(completed.duration || 0)}.`,
      );
    } else if (text === BUTTONS.status) {
      // Send one status bubble and refresh the reply keyboard at the same time.
      refreshMenu = false;
      await sendMenu(msg, "📊 <b>Attendance status</b>", actionAt);
    } else {
      const normalizedText = buttonText(text);
      const category = (
        await storage.getEffectiveBreakCategoriesForUser(employeeId)
      ).find((item) => {
        if (!item.isActive) return false;

        const dynamicButtonText = buttonText(breakButtonText(item));
        const legacyButtonText = buttonText(`☕ ${item.name}`);
        const plainName = buttonText(item.name);

        return (
          normalizedText === dynamicButtonText ||
          normalizedText === legacyButtonText ||
          normalizedText === plainName
        );
      });

      if (!category) {
        throw new AttendanceError(
          "This break type is unavailable for your department",
          404,
          "BREAK_TYPE_NOT_FOUND",
        );
      }

      await startBreak(employeeId, category.id, actionAt);
      await safeSend(
        msg.chat.id,
        `✅ ${breakButtonText(category)} started. Recommended maximum: ${category.duration} minutes.`,
      );
    }
  } catch (error) {
    await safeSend(msg.chat.id, `⚠️ ${friendlyError(error)}`);
  }

  if (refreshMenu) await sendMenu(msg, undefined, actionAt);
}

async function handleMessage(
  msg: TelegramMessage,
  actionAt = telegramMessageActionTime(msg),
) {
  if (!msg.from || msg.from.is_bot || !msg.text) return;
  const chatId = String(msg.chat.id);
  const isPrivate = msg.chat.type === "private";

  if (!isPrivate) {
    const group = await storage.getGroupById(chatId);
    if (!group) {
      await storage.addGroup({
        chatId,
        title: msg.chat.title || msg.chat.username || `Telegram group ${chatId}`,
        isActive: true,
      });
    } else if (!group.isActive) {
      return;
    }
  }

  const normalized = msg.text.split("@")[0].trim().toLowerCase();
  if (["/start", "/menu", "/help", "menu", "break"].includes(normalized)) {
    await sendMenu(msg, "👋 Welcome to the Attendance Manager", actionAt);
    return;
  }

  const { employee, isSharedWorkstation } = await resolveEmployee(msg.from);
  if (isSharedWorkstation && !employee) {
    await sendMenu(msg, undefined, actionAt);
    return;
  }
  if (!employee?.isActive) {
    await sendMenu(msg, undefined, actionAt);
    return;
  }

  // Handle the fixed attendance buttons before loading the department break
  // menu. This removes an unnecessary policy query from Start/End/Status.
  if ([BUTTONS.startShift, BUTTONS.endShift, BUTTONS.endBreak, BUTTONS.status].includes(msg.text)) {
    await handleAction(msg, employee.id, msg.text, actionAt);
    return;
  }

  const categories = await storage.getEffectiveBreakCategoriesForUser(employee.id);
  const legacyCommand = normalized.startsWith("/") ? normalized.slice(1) : "";

  if (legacyCommand) {
    const effectiveCategory =
      await storage.getEffectiveBreakCategoryByCommandForUser(
        employee.id,
        legacyCommand,
      );

    if (effectiveCategory) {
      if (
        legacyCommand ===
        effectiveCategory.startCommand.toLowerCase()
      ) {
        await handleAction(
          msg,
          employee.id,
          breakButtonText(effectiveCategory),
          actionAt,
        );
      } else {
        await handleAction(msg, employee.id, BUTTONS.endBreak, actionAt);
      }
      return;
    }

    // A policy can be hidden while an employee is already on that break.
    // In that case its legacy end command must still be allowed.
    const activeBreak = await storage.getActiveBreak(employee.id);
    const globalCategory = await storage.getBreakCategoryByCommand(legacyCommand);
    if (
      activeBreak &&
      globalCategory &&
      activeBreak.categoryId === globalCategory.id &&
      legacyCommand === globalCategory.endCommand.toLowerCase()
    ) {
      await handleAction(msg, employee.id, BUTTONS.endBreak, actionAt);
      return;
    }

    if (globalCategory) {
      await safeSend(
        msg.chat.id,
        "⚠️ This break type is unavailable for your department.",
      );
      await sendMenu(msg, undefined, actionAt);
      return;
    }
  }

  const normalizedMessageText = buttonText(msg.text);

  const isBreakButton = categories.some((category) => {
    if (!category.isActive) return false;

    return (
      normalizedMessageText === buttonText(breakButtonText(category)) ||
      normalizedMessageText === buttonText(`☕ ${category.name}`)
    );
  });

  const isEndBreakButton = categories.some((category) =>
    normalizedMessageText === buttonText(endBreakButtonText(category)),
  ) || normalizedMessageText.includes(" end ");

  if (
    [BUTTONS.startShift, BUTTONS.endShift, BUTTONS.endBreak, BUTTONS.status].includes(msg.text) ||
    isBreakButton ||
    isEndBreakButton
  ) {
    await handleAction(msg, employee.id, msg.text, actionAt);
    return;
  }

  if (isPrivate) await sendMenu(msg, undefined, actionAt);
}

export async function getTelegramFileStream(fileId: string): Promise<{ url: string; token: string } | null> {
  if (!bot) return null;
  try {
    const file = await bot.getFile(fileId);
    if (!file.file_path) return null;
    const settings = await storage.getBotSettings();
    const token = settings?.botToken || process.env.BOT_TOKEN || "";
    return { url: `https://api.telegram.org/file/bot${token}/${file.file_path}`, token };
  } catch (error: any) {
    console.error(`Failed to resolve Telegram file ${fileId}:`, error?.message || error);
    return null;
  }
}

export async function refreshUserPhoto(telegramId: string): Promise<string | null> {
  const user = await storage.getUserByTelegramId(telegramId);
  if (!user) return null;
  const fileId = await fetchProfilePhotoFileId(Number(telegramId));
  if (fileId && fileId !== user.photoFileId) await storage.updateUser(user.id, { photoFileId: fileId });
  return fileId;
}

let botCatchupPromise: Promise<any[]> | null = null;

async function runBotCatchup(): Promise<any[]> {
  if (!bot) return [];
  if (botMode === "webhook") {
    throw new Error("Manual getUpdates is disabled while Telegram webhook mode is active");
  }

  // Do not stop a healthy polling loop just to run an admin group sync.
  // Stopping/restarting polling can create a delivery gap and, depending on
  // Telegram offsets, can also make old keyboard messages eligible for a
  // second fetch. Live polling already receives and records group messages.
  if (Boolean((bot as any).isPolling?.())) return [];

  const updates = await bot.getUpdates({ limit: 100, timeout: 0 });
  for (const update of updates) await processUpdate(update);
  if (updates.length) {
    await bot.getUpdates({
      offset: updates[updates.length - 1].update_id + 1,
      limit: 1,
      timeout: 0,
    });
  }
  return updates;
}

export async function getBotUpdates() {
  // Prevent overlapping manual catch-up operations.
  if (botCatchupPromise) return botCatchupPromise;
  botCatchupPromise = runBotCatchup();
  try {
    return await botCatchupPromise;
  } finally {
    botCatchupPromise = null;
  }
}

export async function setupBot() {
  const settings = await storage.getBotSettings();
  const token = settings?.botToken || process.env.BOT_TOKEN;
  if (!token) {
    console.log("BOT_TOKEN is not configured. Telegram integration is disabled.");
    return null;
  }
  if (bot) return bot;

  botMode = (process.env.TELEGRAM_MODE === "webhook" ? "webhook" : "polling");
  bot = new TelegramBot(token, { polling: false });
  botDiagnostics.startedAt = new Date().toISOString();
  const messageQueues = new Map<string, Promise<void>>();
  bot.on("message", (msg: TelegramMessage) => {
    if (!msg.from || msg.from.is_bot || !msg.text) return;

    // Capture Telegram's timestamp immediately when this process receives the
    // update, then serialize messages for the same employee. node-telegram-bot-api
    // emits events synchronously and async handlers can otherwise finish out of
    // order when the database or network is slow.
    const actionAt = recordTelegramMessageArrival(msg);
    const queueKey = String(msg.from.id);
    const enqueuedAt = Date.now();
    const previous = messageQueues.get(queueKey) || Promise.resolve();

    const current = previous
      .catch(() => undefined)
      .then(async () => {
        const queueWaitMs = Date.now() - enqueuedAt;
        botDiagnostics.lastQueueWaitMs = queueWaitMs;
        botDiagnostics.maxQueueWaitMs = Math.max(
          botDiagnostics.maxQueueWaitMs,
          queueWaitMs,
        );
        if (queueWaitMs >= slowTelegramLagMs) {
          botDiagnostics.slowQueueCount += 1;
          console.warn(
            `[telegram] slow per-user queue: ${queueWaitMs}ms before processing`,
          );
        }

        const processingStartedAt = Date.now();
        try {
          await handleMessage(msg, actionAt);
        } catch (error) {
          console.error("Telegram message error:", error);
        } finally {
          const processingMs = Date.now() - processingStartedAt;
          botDiagnostics.lastProcessingMs = processingMs;
          botDiagnostics.lastMessageProcessedAt = new Date().toISOString();
          if (processingMs >= slowTelegramLagMs) {
            botDiagnostics.slowProcessingCount += 1;
            console.warn(
              `[telegram] slow processing: ${processingMs}ms after update entered the worker`,
            );
          }
        }
      });

    messageQueues.set(queueKey, current);
    void current.finally(() => {
      if (messageQueues.get(queueKey) === current) {
        messageQueues.delete(queueKey);
      }
    });
  });
  bot.on("polling_error", (error: any) => {
    const safeError = sanitizeTelegramError(error);
    botDiagnostics.lastPollingErrorAt = new Date().toISOString();
    botDiagnostics.lastPollingError = safeError;
    console.error("Telegram polling error:", safeError);
  });

  await bot.setMyCommands([
    { command: "menu", description: "Open attendance controls" },
    { command: "start", description: "Open attendance controls" },
    { command: "help", description: "Show attendance help" },
  ]).catch((error: any) => console.error("Unable to sync Telegram commands:", error?.message || error));

  if (botMode === "polling") {
    const deleteWebhook =
      (bot as any).deleteWebhook ||
      (bot as any).deleteWebHook;
    if (typeof deleteWebhook === "function") {
      await deleteWebhook
        .call(bot, { drop_pending_updates: false })
        .catch(() => undefined);
    }
    await (bot as any).startPolling({
      interval: pollingIntervalMs,
      params: { timeout: pollingTimeoutSeconds },
    });
    console.log("Telegram bot started in polling mode.");
  } else {
    console.log("Telegram bot initialized in webhook mode.");
  }
  return bot;
}

export async function processUpdate(update: any) {
  if (!bot || !Number.isSafeInteger(update?.update_id)) return false;
  const claimed = await storage.claimTelegramUpdate(update.update_id);
  if (!claimed) return false;
  bot.processUpdate(update);
  return true;
}

export function getBotDiagnostics() {
  return {
    configured: Boolean(bot),
    mode: botMode,
    isPolling: Boolean((bot as any)?.isPolling?.()),
    pollingIntervalMs,
    pollingTimeoutSeconds,
    slowUpdateThresholdMs: slowTelegramLagMs,
    ...botDiagnostics,
  };
}

export function getBot() {
  return bot;
}
