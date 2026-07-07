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
    const fileId = await fetchProfilePhotoFileId(from.id);
    if (fileId) user = await storage.updateUser(user.id, { photoFileId: fileId });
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

async function buildMenu(from: TelegramUser, isPrivate: boolean) {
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

  const status = await getAttendanceStatus(employee.id);
  const requirePanel = Boolean(settings?.requireNetworkVerification);
  if (!requirePanel) {
    if (status.state === "OFF_SHIFT") {
      rows.push([{ text: BUTTONS.startShift }]);
    } else if (status.state === "ON_BREAK") {
      rows.push([{ text: BUTTONS.endBreak }]);
    } else {
      const breakButtons = status.categories.map((category) => ({ text: `☕ ${category.name}` }));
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

  return {
    employee,
    rows,
    message:
      `👤 <b>${escapeHtml(employeeName)}</b>\n` +
      `Status: <b>${statusText}</b>\n` +
      (status.shift
        ? `Break allowance: ${formatMinutes(status.breakAllowanceMinutes)}\nUsed: ${formatMinutes(status.usedBreakMinutes)}\nRemaining: ${formatMinutes(status.remainingBreakMinutes)}`
        : "Tap Start Shift when you begin work.") +
      networkNote,
  };
}

async function sendMenu(msg: TelegramMessage, header?: string) {
  if (!msg.from) return;
  const isPrivate = msg.chat.type === "private";
  const menu = await buildMenu(msg.from, isPrivate);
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

async function handleAction(msg: TelegramMessage, employeeId: number, text: string) {
  const settings = await storage.getBotSettings();
  if (settings?.requireNetworkVerification && text !== BUTTONS.status) {
    await safeSend(
      msg.chat.id,
      "🔐 Open the secure attendance panel. Telegram buttons cannot verify whether your device is connected to the office Wi-Fi.",
    );
    return;
  }

  try {
    if (text === BUTTONS.startShift) {
      await startShift(employeeId);
      await safeSend(msg.chat.id, "✅ Your shift has started.");
    } else if (text === BUTTONS.endShift) {
      const completed = await endShift(employeeId);
      await safeSend(
        msg.chat.id,
        `✅ Shift completed. Total break time: ${formatMinutes(completed.totalBreakMinutes)}.`,
      );
    } else if (text === BUTTONS.endBreak) {
      const completed = await endBreak(employeeId);
      await safeSend(
        msg.chat.id,
        `✅ ${completed.type} ended. Duration: ${formatMinutes(completed.duration || 0)}.`,
      );
    } else if (text.startsWith("☕ ")) {
      const categoryName = text.slice(2).trim();
      const category = (await storage.getBreakCategories()).find(
        (item) => item.isActive && item.name.toLowerCase() === categoryName.toLowerCase(),
      );
      if (!category) throw new AttendanceError("This break type is unavailable", 404);
      await startBreak(employeeId, category.id);
      await safeSend(
        msg.chat.id,
        `✅ ${category.name} started. Recommended maximum: ${category.duration} minutes.`,
      );
    } else if (text === BUTTONS.status) {
      const status = await getAttendanceStatus(employeeId);
      const timezone = (await storage.getBotSettings())?.officeTimezone || "Asia/Colombo";
      const shiftStarted = status.shift
        ? formatInTimeZone(status.shift.startTime, timezone, "HH:mm")
        : "Not started";
      await safeSend(
        msg.chat.id,
        `📊 <b>Attendance status</b>\nState: ${status.state}\nShift started: ${shiftStarted}\nBreak used: ${formatMinutes(status.usedBreakMinutes)}\nBreak remaining: ${formatMinutes(status.remainingBreakMinutes)}`,
        { parse_mode: "HTML" },
      );
    }
  } catch (error) {
    await safeSend(msg.chat.id, `⚠️ ${friendlyError(error)}`);
  }
  await sendMenu(msg);
}

async function handleMessage(msg: TelegramMessage) {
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
    await sendMenu(msg, "👋 Welcome to the Attendance Manager");
    return;
  }

  const { employee, isSharedWorkstation } = await resolveEmployee(msg.from);
  if (isSharedWorkstation && !employee) {
    await sendMenu(msg);
    return;
  }
  if (!employee?.isActive) {
    await sendMenu(msg);
    return;
  }

  const categories = await storage.getBreakCategories();
  const legacyCommand = normalized.startsWith("/") ? normalized.slice(1) : "";
  const category = legacyCommand
    ? categories.find(
        (item) =>
          item.startCommand.toLowerCase() === legacyCommand ||
          item.endCommand.toLowerCase() === legacyCommand,
      )
    : undefined;

  if (category) {
    if (legacyCommand === category.startCommand.toLowerCase()) {
      await handleAction(msg, employee.id, `☕ ${category.name}`);
    } else {
      await handleAction(msg, employee.id, BUTTONS.endBreak);
    }
    return;
  }

  if (
    [BUTTONS.startShift, BUTTONS.endShift, BUTTONS.endBreak, BUTTONS.status].includes(msg.text) ||
    msg.text.startsWith("☕ ")
  ) {
    await handleAction(msg, employee.id, msg.text);
    return;
  }

  if (isPrivate) await sendMenu(msg);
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

export async function getBotUpdates() {
  if (!bot) return [];
  if (botMode === "webhook") {
    throw new Error("Manual getUpdates is disabled while Telegram webhook mode is active");
  }
  const wasPolling = Boolean((bot as any).isPolling?.());
  if (wasPolling) await bot.stopPolling();
  try {
    const updates = await bot.getUpdates({ limit: 100, timeout: 0 });
    for (const update of updates) await processUpdate(update);
    if (updates.length) {
      await bot.getUpdates({ offset: updates[updates.length - 1].update_id + 1, limit: 1, timeout: 0 });
    }
    return updates;
  } finally {
    if (wasPolling) await (bot as any).startPolling({ interval: 2000, params: { timeout: 10 } });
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
  bot.on("message", (msg: TelegramMessage) => {
    handleMessage(msg).catch((error) => console.error("Telegram message error:", error));
  });
  bot.on("polling_error", (error: any) => console.error("Telegram polling error:", error?.message || error));

  await bot.setMyCommands([
    { command: "menu", description: "Open attendance controls" },
    { command: "start", description: "Open attendance controls" },
    { command: "help", description: "Show attendance help" },
  ]).catch((error: any) => console.error("Unable to sync Telegram commands:", error?.message || error));

  if (botMode === "polling") {
    await bot.deleteWebHook({ drop_pending_updates: false }).catch(() => undefined);
    await (bot as any).startPolling({ interval: 2000, params: { timeout: 10 } });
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

export function getBot() {
  return bot;
}
