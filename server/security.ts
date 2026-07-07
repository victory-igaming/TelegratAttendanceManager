import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "crypto";
import { promisify } from "util";
import ipaddr from "ipaddr.js";

const scrypt = promisify(scryptCallback);
const PIN_KEY_LENGTH = 64;

export async function hashPin(pin: string): Promise<string> {
  const normalized = pin.trim();
  if (!/^\d{4,12}$/.test(normalized)) {
    throw new Error("PIN must contain 4 to 12 digits");
  }
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(normalized, salt, PIN_KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export async function verifyPin(pin: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash) return false;
  const [algorithm, salt, expectedHex] = storedHash.split("$");
  if (algorithm !== "scrypt" || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = (await scrypt(pin.trim(), salt, expected.length)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type TelegramWebAppUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
};

export function validateTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 15 * 60,
): TelegramWebAppUser {
  if (!initData || !botToken) throw new Error("Telegram authentication is not configured");

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) throw new Error("Telegram authentication hash is missing");
  params.delete("hash");

  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const expectedBuffer = Buffer.from(expectedHash, "hex");
  const receivedBuffer = Buffer.from(receivedHash, "hex");
  if (
    expectedBuffer.length !== receivedBuffer.length ||
    !timingSafeEqual(expectedBuffer, receivedBuffer)
  ) {
    throw new Error("Telegram authentication is invalid");
  }

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate)) throw new Error("Telegram authentication date is invalid");
  const ageSeconds = Math.floor(Date.now() / 1000) - authDate;
  if (ageSeconds < -30 || ageSeconds > maxAgeSeconds) {
    throw new Error("Telegram authentication has expired");
  }

  const userRaw = params.get("user");
  if (!userRaw) throw new Error("Telegram user information is missing");
  const user = JSON.parse(userRaw) as TelegramWebAppUser;
  if (!Number.isSafeInteger(user.id)) throw new Error("Telegram user ID is invalid");
  return user;
}

export function normalizeIp(rawIp: string | undefined | null): string {
  if (!rawIp) return "";
  let value = rawIp.trim();
  if (value.includes(",")) value = value.split(",")[0].trim();
  if (value.startsWith("::ffff:")) value = value.slice(7);
  const zoneIndex = value.indexOf("%");
  if (zoneIndex >= 0) value = value.slice(0, zoneIndex);
  return value;
}

export function isIpInCidr(ipInput: string, cidrInput: string): boolean {
  try {
    const ip = ipaddr.parse(normalizeIp(ipInput));
    const [range, bits] = ipaddr.parseCIDR(cidrInput.trim());
    const normalizedIp =
      ip.kind() === "ipv6" && (ip as ipaddr.IPv6).isIPv4MappedAddress()
        ? (ip as ipaddr.IPv6).toIPv4Address()
        : ip;
    const normalizedRange =
      range.kind() === "ipv6" && (range as ipaddr.IPv6).isIPv4MappedAddress()
        ? (range as ipaddr.IPv6).toIPv4Address()
        : range;
    if (normalizedIp.kind() !== normalizedRange.kind()) return false;
    return normalizedIp.match(normalizedRange, bits);
  } catch {
    return false;
  }
}

export function isValidCidr(cidr: string): boolean {
  try {
    ipaddr.parseCIDR(cidr.trim());
    return true;
  } catch {
    return false;
  }
}
