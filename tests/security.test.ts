import test from "node:test";
import assert from "node:assert/strict";
import { hashPin, verifyPin, isIpInCidr, isValidCidr, normalizeIp } from "../server/security";

test("PIN hashing verifies the correct PIN and rejects another PIN", async () => {
  const hash = await hashPin("4829");
  assert.equal(await verifyPin("4829", hash), true);
  assert.equal(await verifyPin("4828", hash), false);
  assert.equal(hash.includes("4829"), false);
});

test("PIN policy rejects weak or malformed values", async () => {
  await assert.rejects(() => hashPin("12"));
  await assert.rejects(() => hashPin("abcd"));
});

test("IPv4 and mapped IPv4 addresses match CIDR correctly", () => {
  assert.equal(isIpInCidr("192.168.1.55", "192.168.1.0/24"), true);
  assert.equal(isIpInCidr("192.168.2.55", "192.168.1.0/24"), false);
  assert.equal(isIpInCidr("::ffff:203.0.113.25", "203.0.113.25/32"), true);
});

test("IPv6 CIDR validation and matching works", () => {
  assert.equal(isValidCidr("2001:db8::/32"), true);
  assert.equal(isIpInCidr("2001:db8::1234", "2001:db8::/32"), true);
  assert.equal(isValidCidr("not-a-network"), false);
});

test("proxy-style IP values are normalized", () => {
  assert.equal(normalizeIp("203.0.113.25, 10.0.0.1"), "203.0.113.25");
  assert.equal(normalizeIp("::ffff:203.0.113.25"), "203.0.113.25");
});

import { createHmac } from "node:crypto";
import { validateTelegramInitData } from "../server/security";

test("Telegram Mini App initData is authenticated, time-limited, and tamper resistant", () => {
  const botToken = "123:test-token";
  const authDate = Math.floor(Date.now() / 1000);
  const values = new URLSearchParams({
    auth_date: String(authDate),
    query_id: "AAEAAAE",
    user: JSON.stringify({ id: 1001, first_name: "Test", username: "employee" }),
  });
  const checkString = Array.from(values.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(checkString).digest("hex");
  values.set("hash", hash);

  assert.equal(validateTelegramInitData(values.toString(), botToken).id, 1001);

  const tampered = new URLSearchParams(values);
  tampered.set("user", JSON.stringify({ id: 9999, first_name: "Impostor" }));
  assert.throws(() => validateTelegramInitData(tampered.toString(), botToken));

  const expired = new URLSearchParams(values);
  expired.set("auth_date", String(authDate - 3600));
  const expiredCheck = Array.from(expired.entries())
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  expired.set("hash", createHmac("sha256", secret).update(expiredCheck).digest("hex"));
  assert.throws(() => validateTelegramInitData(expired.toString(), botToken, 900));
});
